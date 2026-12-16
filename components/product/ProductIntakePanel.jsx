import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { displayIdentityParties } from '../../lib/product/identity-display';
import { activeSubmissionVersion } from '../../lib/product/legal-schema-selection';

export { displayIdentityParties } from '../../lib/product/identity-display';

const csrfHeaders = { 'Content-Type': 'application/json', 'X-PM-CSRF': 'same-origin' };

export function productRunId(value, fallbackRunId = null) {
  return value?.run_id || value?.analysis_run_id || fallbackRunId || null;
}

export function shouldPollProductRun(value) {
  return Boolean(productRunId(value)
    && (['QUEUED', 'RUNNING', 'PARTIAL'].includes(value.status)
      || (value.status === 'FAILED' && value.progress?.running > 0))
    && value.stage !== 'DOCUMENT_IDENTITY_REVIEW');
}

// A run-route failure as the panel says it (plan finding (140)): the pool
// of worker sandboxes is held by other live runs, so the analysis waits for
// a free one; every other error is shown as the route gave it.
export function describeProductRunError(value, fallback = 'Analysis could not continue') {
  if (value?.error === 'PRODUCT_SANDBOX_POOL_BUSY') {
    const holders = (Array.isArray(value.sandboxes) ? value.sandboxes : []).filter((entry) => entry && entry.run_id)
      .map((entry) => `${entry.sandbox_name} (run ${String(entry.run_id).slice(0, 8)}, ${entry.run_status || 'live'})`);
    return `Every worker sandbox is busy${holders.length ? `: ${holders.join('; ')}` : ''}. The submission is saved; press Continue analysis when one finishes.`;
  }
  return value?.error || fallback;
}

export function canAdvanceProductRun(value) {
  return Boolean(productRunId(value)
    && ['QUEUED', 'RUNNING'].includes(value.status)
    && value.stage !== 'DOCUMENT_IDENTITY_REVIEW');
}

export async function acceptProductRunResponse({
  value, fallbackRunId = null, previousRun = null, navigate = null,
}) {
  const runId = productRunId(value, fallbackRunId || productRunId(previousRun));
  const previous = previousRun && productRunId(previousRun) === runId ? previousRun : null;
  const nextRun = { ...(previous || {}), ...value, ...(runId ? { run_id: runId } : {}) };
  if (nextRun.status === 'READY' && runId && navigate) {
    await navigate(`/review/product/${runId}`);
  }
  return nextRun;
}

export async function refreshProductRunStatus({
  runId, readRun, acceptRun, currentRunId, inFlight, setReadError,
}) {
  if (inFlight.current || currentRunId() !== runId) return false;
  inFlight.current = true;
  try {
    const value = await readRun(runId);
    if (currentRunId() !== runId) return false;
    await acceptRun(value, runId);
    if (currentRunId() !== runId) return false;
    setReadError('');
    return true;
  } catch (failure) {
    if (currentRunId() === runId) {
      setReadError(failure instanceof Error ? failure.message : String(failure));
    }
    return false;
  } finally {
    inFlight.current = false;
  }
}

// `?generation=1` on the intake page starts a fresh generation of the same
// submission (explicit_generation is part of the run's deduplication key), for
// when a run must be redone without any change to source, schema, bundle or
// model config. Anything else, including no value, is generation 0.
export function explicitGenerationFromQuery(query) {
  const raw = Array.isArray(query?.generation) ? query.generation[0] : query?.generation;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

export default function ProductIntakePanel() {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusReadError, setStatusReadError] = useState('');
  const active = useRef(true);
  const runRef = useRef(null);
  const statusReadInFlight = useRef(false);
  useEffect(() => () => { active.current = false; }, []);
  useEffect(() => {
    const savedRun = Array.isArray(router.query.productRun) ? router.query.productRun[0] : router.query.productRun;
    if (router.isReady && savedRun && !run) {
      readRun(savedRun).then((value) => {
        if (!['READY', 'FAILED'].includes(value.status) && value.stage !== 'DOCUMENT_IDENTITY_REVIEW') {
          return advance(savedRun);
        }
        return null;
      }).catch((failure) => setError(failure.message));
    }
  }, [router.isReady, router.query.productRun]);

  async function acceptRun(value, fallbackRunId = null) {
    const nextRun = await acceptProductRunResponse({
      value,
      fallbackRunId,
      previousRun: runRef.current,
      navigate: (route) => router.push(route),
    });
    runRef.current = nextRun;
    if (active.current) setRun(nextRun);
    return nextRun;
  }

  async function fetchRun(runId) {
    const response = await fetch(`/api/product/analysis/${runId}`, { cache: 'no-store' });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || 'Could not read analysis');
    return value;
  }

  async function readRun(runId) {
    return acceptRun(await fetchRun(runId), runId);
  }

  function refreshStatus(runId) {
    return refreshProductRunStatus({
      runId,
      readRun: fetchRun,
      acceptRun,
      currentRunId: () => active.current ? productRunId(runRef.current) : null,
      inFlight: statusReadInFlight,
      setReadError: (message) => { if (active.current) setStatusReadError(message); },
    });
  }

  async function advance(runId, retry = false) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/product/analysis/${runId}/run`, { method: 'POST', headers: csrfHeaders, body: JSON.stringify(retry ? { retry: true, idempotency_key: crypto.randomUUID() } : {}) });
      const value = await response.json();
      if (!response.ok) throw new Error(describeProductRunError(value));
      const nextRun = await acceptRun(value, runId);
      if (nextRun.status !== 'READY' && value.execution_mode !== 'HOSTED' && canAdvanceProductRun(nextRun)
        && nextRun.progress?.failed === 0 && nextRun.progress?.completed < nextRun.progress?.total) {
        setTimeout(() => { if (active.current) advance(runId); }, 250);
      }
    } catch (failure) {
      if (active.current) setError(failure.message);
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function confirmIdentity() {
    setBusy(true); setError('');
    try {
      const runId = productRunId(runRef.current || run);
      const response = await fetch(`/api/product/analysis/${runId}/identity`, { method: 'POST', headers: csrfHeaders, body: '{}' });
      const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Identity confirmation failed');
      await acceptRun(value, runId); await advance(runId);
    } catch (failure) { setError(failure.message); setBusy(false); }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/product/intake', {
        method: 'POST', headers: csrfHeaders,
        body: JSON.stringify({
          url: url.trim(), idempotencyKey: crypto.randomUUID(), ...activeSubmissionVersion(),
          explicitGeneration: explicitGenerationFromQuery(router.query), maxAttempts: 3,
        }),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || 'SEC submission failed');
      const submitted = await acceptRun({ ...value, progress: { total: 0, completed: 0, failed: 0, cost_microusd: 0 } });
      const runId = productRunId(submitted);
      await router.replace({ pathname: '/review', query: { productRun: runId } }, undefined, { shallow: true });
      await advance(runId);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  const activeRunId = productRunId(run);
  useEffect(() => {
    if (!shouldPollProductRun(run)) return undefined;
    const timer = setInterval(() => { refreshStatus(activeRunId); }, 1500);
    return () => clearInterval(timer);
  }, [activeRunId, run?.status, run?.stage, run?.progress?.running]);

  const progress = run?.progress;
  const draftAssemblyFailed = run?.status === 'FAILED' && run?.stage === 'DRAFT_FINALIZATION';
  const allSectionsSaved = progress?.total > 0 && progress.completed === progress.total && progress.failed === 0;
  return (
    <section className="border-y border-[color:var(--pw-navy)] bg-white py-6">
      <h2 className="m-0 font-[750] text-[1.5rem] leading-tight tracking-[-0.03em] text-[color:var(--pw-navy)]">Analyse an SEC agreement</h2>
      <p className="mt-1 text-[1rem] text-[color:var(--pw-ink)]">Paste the exact SEC exhibit URL. Analysis saves one section at a time.</p>
      <form onSubmit={submit} className="mt-4 flex flex-wrap gap-3">
        <input aria-label="SEC exhibit URL" type="url" required value={url} onChange={(event) => setUrl(event.target.value)}
          placeholder="https://www.sec.gov/Archives/edgar/data/.../exhibit.htm"
          className="min-h-[42px] min-w-0 flex-[1_1_320px] border border-[color:var(--pw-mist)] bg-white px-3 py-2 text-[14px] text-[color:var(--pw-navy)]" />
        <button type="submit" disabled={busy} className="min-h-[42px] cursor-pointer border border-[color:var(--pw-navy)] bg-[color:var(--pw-navy)] px-5 py-2 text-[14px] font-semibold text-white disabled:cursor-default disabled:opacity-50">
          {busy ? 'Working…' : 'Analyse'}
        </button>
      </form>
      {error ? <p role="alert" className="mt-3 text-sm text-[color:var(--pw-error)]">{error}</p> : null}
      {statusReadError ? <p role="alert" className="mt-3 text-sm text-[color:var(--pw-error)]">Status refresh failed. Displaying the last known status. {statusReadError}<button type="button" onClick={() => refreshStatus(activeRunId)} className="ml-3 underline">Retry status</button></p> : null}
      {run ? (
        <div className="mt-5 border-l-[3px] border-[color:var(--pw-navy)] bg-[color:var(--pw-wash)] px-4 py-3 text-sm text-[color:var(--pw-ink)]" data-testid="product-run-status">
          <div className="flex flex-wrap justify-between gap-2"><strong>{run.status}</strong><span>{run.stage}</span></div>
          {run.sandbox?.sandbox_name && run.sandbox.live !== false && run.status !== 'READY' ? <p className="mt-1 text-xs text-[color:var(--pw-grey)]" data-testid="product-run-sandbox">Worker sandbox: {run.sandbox.sandbox_name}</p> : null}
          {progress ? <p className="mt-1">{progress.completed}/{progress.total} sections, {progress.failed} failed, ${(Number(progress.cost_microusd || 0) / 1000000).toFixed(4)} model cost</p> : null}
          {draftAssemblyFailed ? <p className="mt-2">{allSectionsSaved ? 'All section results are saved, but assembling the review draft failed.' : 'The review draft could not be assembled. Saved section results are retained.'}</p> : null}
          {run.stage === 'DOCUMENT_IDENTITY_REVIEW' ? <div className="mt-3 border border-[color:var(--pw-steel)] bg-white p-3"><p className="font-semibold text-[color:var(--pw-navy)]">Confirm document identity</p><dl className="mt-2 grid gap-1 text-xs"><div><dt className="inline font-semibold">Parties: </dt><dd className="inline">{displayIdentityParties(run.source_identity?.parties)}</dd></div><div><dt className="inline font-semibold">Filing: </dt><dd className="inline">{run.source_identity?.filing_accession || 'Unknown'} · {run.source_identity?.exhibit_filename || 'Unknown exhibit'}</dd></div><div><dt className="inline font-semibold">Agreement date: </dt><dd className="inline">{run.source_identity?.agreement_date || 'Not identified'}</dd></div></dl>{run.identity_review?.reasons?.length ? <ul className="mt-2 list-disc pl-4 text-xs text-[color:var(--pw-ink)]">{run.identity_review.reasons.map((reason) => <li key={typeof reason === 'string' ? reason : JSON.stringify(reason)}>{typeof reason === 'string' ? reason : reason.message || reason.code || JSON.stringify(reason)}</li>)}</ul> : null}<button type="button" onClick={confirmIdentity} disabled={busy} className="mt-3 border border-[color:var(--pw-navy)] bg-[color:var(--pw-navy)] px-3 py-1 font-semibold text-white">Confirm this agreement</button></div> : null}
          {(progress?.failed > 0 || run.status === 'PARTIAL' || run.status === 'FAILED') ? (
            <button type="button" onClick={() => advance(activeRunId, true)} disabled={busy} className="mt-3 mr-3 border border-[color:var(--pw-navy)] bg-white px-3 py-1 font-semibold text-[color:var(--pw-navy)]">{draftAssemblyFailed ? 'Retry draft assembly' : 'Retry failed sections'}</button>
          ) : null}
          {!busy && canAdvanceProductRun(run) ? <button type="button" onClick={() => advance(activeRunId)} className="mt-3 mr-3 border border-[color:var(--pw-navy)] bg-white px-3 py-1 font-semibold text-[color:var(--pw-navy)]">Continue analysis</button> : null}
        </div>
      ) : null}
    </section>
  );
}
