import { useCallback, useEffect, useMemo, useState } from 'react';
import styles from './storyline-analysis.module.css';
import pageServer from '../../lib/server/ordinary-analysis-page.js';
import { ReadScopeView } from '../../components/storylines/ReadScopeView.js';

const STORAGE_KEY = 'storylines:ordinary-analysis-request:v1';
const STORAGE_SCHEMA = 'storylines-ordinary-analysis-browser-request/1.0.0';
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const ACTIVE = new Set(['QUEUED', 'RUNNING', 'PAUSED']);
const REPLACEABLE = new Set(['FAILED', 'RECOVERY_REQUIRED']);
const MAX_POLLS = 40;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

export function parseStoredRequest(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw new Error('ORDINARY_ANALYSIS_BROWSER_STATE_INVALID'); }
  if (!exactKeys(value, ['schema', 'selection_key', 'request_nonce', 'job_id'])
    || value.schema !== STORAGE_SCHEMA || !SAFE_NAME.test(value.selection_key || '')
    || !UUID.test(value.request_nonce || '') || (value.job_id !== null && !JOB_ID.test(value.job_id || ''))) {
    throw new Error('ORDINARY_ANALYSIS_BROWSER_STATE_INVALID');
  }
  return value;
}

export function readStoredBrowserRequest(storage) {
  let text;
  try { text = storage.getItem(STORAGE_KEY); } catch {
    throw new Error('ORDINARY_ANALYSIS_STORAGE_READ_FAILED');
  }
  return text === null ? null : parseStoredRequest(text);
}

export function persistNewBrowserRequest(storage, selectionKey,
  nonceFactory = () => crypto.randomUUID()) {
  const next = parseStoredRequest(JSON.stringify({ schema: STORAGE_SCHEMA,
    selection_key: selectionKey, request_nonce: nonceFactory(), job_id: null }));
  try { storage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {
    throw new Error('ORDINARY_ANALYSIS_STORAGE_WRITE_FAILED');
  }
  return next;
}

export function removeStoredBrowserRequest(storage) {
  try { storage.removeItem(STORAGE_KEY); } catch {
    throw new Error('ORDINARY_ANALYSIS_STORAGE_REMOVE_FAILED');
  }
}

export function pollDelay(attempt) {
  return [1000, 2000, 4000, 8000][attempt] || 15000;
}

export function statusMessage(job) {
  if (job?.status === 'QUEUED') return 'Queued. The local analysis worker has not started yet.';
  if (job?.status === 'RUNNING') return 'Running locally. This page only reads saved progress.';
  if (job?.status === 'PAUSED') return `Paused after ${job.outcome?.completed_source_units || 0} of ${
    job.outcome?.total_source_units || 0} source passages.`;
  if (job?.status === 'READY') return 'Analysis complete. Opening the saved result.';
  if (job?.status === 'RECOVERY_REQUIRED') return 'Recovery is needed before this analysis can continue.';
  if (job?.status === 'FAILED') return 'Analysis failed. No draft result was presented.';
  return 'Ready to start.';
}

function selectionResponse(body) {
  if (!exactKeys(body, ['selections']) || !Array.isArray(body.selections)
    || body.selections.length !== 1 || !exactKeys(body.selections[0], ['selection_key', 'label'])
    || !SAFE_NAME.test(body.selections[0].selection_key || '')
    || typeof body.selections[0].label !== 'string' || !body.selections[0].label.trim()) {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_RESPONSE_INVALID');
  }
  return body.selections;
}

function jobResponse(body, expectedId = null) {
  if (!exactKeys(body, ['ordinary_analysis_job_id', 'selection_key', 'status', 'version',
    'created_at', 'updated_at', 'outcome']) || !JOB_ID.test(body.ordinary_analysis_job_id || '')
    || (expectedId && body.ordinary_analysis_job_id !== expectedId)
    || !SAFE_NAME.test(body.selection_key || '')
    || !['QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(body.status)
    || !Number.isSafeInteger(body.version) || body.version < 0) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RESPONSE_INVALID');
  }
  return body;
}

export async function loadSavedJob(request, fetcher = fetch) {
  if (!request || !JOB_ID.test(request.job_id || '') || !SAFE_NAME.test(request.selection_key || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  const response = await fetcher(`/api/storylines/analysis-jobs?job_id=${
    encodeURIComponent(request.job_id)}`, { credentials: 'same-origin' });
  const body = await response.json();
  if (!response.ok) throw new Error('ORDINARY_ANALYSIS_JOB_UNAVAILABLE');
  const job = jobResponse(body, request.job_id);
  if (job.selection_key !== request.selection_key) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  return job;
}

function pendingResult(body, expectedId) {
  const valid = exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
    && body.status === 'pending' && body.ordinary_analysis_job_id === expectedId
    && ['QUEUED', 'RUNNING', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED', 'READY']
      .includes(body.analysis_status)
    && ['ANALYSIS_NOT_READY', 'RESULT_NOT_DELIVERED'].includes(body.reason)
    && (body.reason === 'RESULT_NOT_DELIVERED' ? body.analysis_status === 'READY'
      : body.analysis_status !== 'READY');
  if (!valid) throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
  return body;
}

export function readyResult(body, expectedId) {
  if (!exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expectedId || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(body.result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids'])
    || body.result.schema !== 'storylines-read-scope/1.0.0'
    || !exactKeys(body.result.read_scope, ['analysis_run_id'])
    || body.result.scope_kind !== 'ANALYSIS_RUN'
    || body.result?.read_scope?.analysis_run_id !== body.analysis_run_id
    || body.result.analysis_snapshot_id !== body.analysis_snapshot_id
    || body.result.status !== 'ready' || body.result.release !== null
    || !Array.isArray(body.result.facts) || body.result.facts.length !== 0
    || !Array.isArray(body.result.proposals) || !Array.isArray(body.result.evidence_span_ids)) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
  }
  return body;
}

export function decodeResultResponse(status, body, expectedId) {
  if (status === 202) return pendingResult(body, expectedId);
  if (status === 200) return readyResult(body, expectedId);
  throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
}

export async function loadOrdinaryEvidence({ jobId, readScope, evidenceSpanId, fetcher = fetch }) {
  if (!JOB_ID.test(jobId || '') || !exactKeys(readScope, ['analysis_run_id'])
    || !RUN_ID.test(readScope.analysis_run_id || '') || !EVIDENCE_ID.test(evidenceSpanId || '')) {
    throw new Error('ORDINARY_ANALYSIS_EVIDENCE_NOT_VERIFIED');
  }
  const query = new URLSearchParams({ job_id: jobId, evidence_span_id: evidenceSpanId });
  const response = await fetcher(`/api/storylines/analysis-result?${query}`, {
    credentials: 'same-origin'
  });
  const body = await response.json();
  if (!response.ok || response.status !== 200
    || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== jobId || !RUN_ID.test(body.analysis_run_id || '')
    || body.analysis_run_id !== readScope.analysis_run_id
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(body.result, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
      'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
      'context_end_byte', 'context_text'])
    || body.result.schema !== 'storylines-scoped-evidence/1.0.0'
    || !exactKeys(body.result.read_scope, ['analysis_run_id'])
    || body.result.read_scope.analysis_run_id !== readScope.analysis_run_id
    || body.result?.evidence_span_id !== evidenceSpanId
    || !DOCUMENT_ID.test(body.result.document_id || '')
    || !SOURCE_UNIT_ID.test(body.result.source_unit_id || '')
    || !Number.isSafeInteger(body.result.start_byte) || body.result.start_byte < 0
    || !Number.isSafeInteger(body.result.end_byte) || body.result.end_byte <= body.result.start_byte
    || !Number.isSafeInteger(body.result.context_start_byte)
    || body.result.context_start_byte < 0
    || !Number.isSafeInteger(body.result.context_end_byte)
    || body.result.context_end_byte < body.result.end_byte
    || body.result.context_start_byte > body.result.start_byte
    || typeof body.result?.quotation !== 'string' || typeof body.result?.context_text !== 'string') {
    throw new Error('ORDINARY_ANALYSIS_EVIDENCE_NOT_VERIFIED');
  }
  return body.result;
}

export function AnalysisPageView({ selections, job, message, error, busy, stopped,
  requestStateReady, hasSavedRequest, savedJobId, onStart, onCheck, onClear,
  onRetryStorage }) {
  const replaceable = REPLACEABLE.has(job?.status);
  const canStart = requestStateReady && selections.length === 1
    && (!hasSavedRequest || replaceable) && !busy;
  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Private lawyer workspace</p>
      <h1>Analyse a deal</h1>
    </header>
    <section className={`${styles.card}${error ? ` ${styles.error}` : ''}`}>
      <p className={styles.label}>Source</p>
      <p className={styles.choice}>{selections[0]?.label || 'Loading available source…'}</p>
      <p className={styles.message} role="status">{error || message}</p>
      <div className={styles.actions}>
        {canStart && <button type="button" onClick={onStart}>
          {replaceable ? 'Start new analysis' : 'Start analysis'}
        </button>}
        {stopped && hasSavedRequest && (!job || ACTIVE.has(job.status) || job.status === 'READY')
          && <button className={styles.secondary} type="button" onClick={onCheck}>
            {savedJobId ? 'Check status' : 'Retry saved request'}</button>}
        {error && onRetryStorage && <button className={styles.secondary}
          type="button" onClick={onRetryStorage}>Retry saved state</button>}
        {error && onClear && <button className={styles.secondary}
          type="button" onClick={onClear}>Reset invalid saved state</button>}
      </div>
    </section>
  </main>;
}

export async function getServerSideProps(context) {
  return pageServer.resolveOrdinaryAnalysisPage(context);
}

export default function StorylineAnalysis({ unavailable }) {
  const [selections, setSelections] = useState([]);
  const [saved, setSaved] = useState(null);
  const [job, setJob] = useState(null);
  const [scopeView, setScopeView] = useState(null);
  const [message, setMessage] = useState('Loading available source…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [requestStateReady, setRequestStateReady] = useState(false);
  const [resetInvalid, setResetInvalid] = useState(false);
  const [storageReadFailed, setStorageReadFailed] = useState(false);

  const restoreFromStorage = useCallback(rows => {
    try {
      const restored = readStoredBrowserRequest(window.localStorage);
      if (restored && restored.selection_key !== rows[0].selection_key) {
        throw new Error('SAVED_SELECTION_UNAVAILABLE');
      }
      setStorageReadFailed(false); setResetInvalid(false); setError('');
      setRequestStateReady(true); setSaved(restored);
      setMessage(restored ? 'Restoring the saved analysis request.' : 'Ready to start.');
    } catch (storageError) {
      setRequestStateReady(false);
      if (storageError.message === 'ORDINARY_ANALYSIS_STORAGE_READ_FAILED') {
        setStorageReadFailed(true); setResetInvalid(false);
        setError('Saved browser state could not be read. No new request was created.');
      } else {
        setStorageReadFailed(false); setResetInvalid(true);
        setError('Saved browser state is invalid. It may describe an existing analysis. Reset it only if you intend to start another request.');
      }
    }
  }, []);

  useEffect(() => {
    if (unavailable) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/storylines/analysis-jobs', { credentials: 'same-origin' });
        const body = await response.json();
        if (!response.ok) throw new Error('SELECTIONS_UNAVAILABLE');
        const rows = selectionResponse(body);
        if (cancelled) return;
        setSelections(rows);
        restoreFromStorage(rows);
      } catch {
        if (!cancelled) setError('The available source could not be verified.');
      }
    })();
    return () => { cancelled = true; };
  }, [restoreFromStorage, unavailable]);

  const selectionLabel = useMemo(() => selections.find(row =>
    row.selection_key === saved?.selection_key)?.label || selections[0]?.label || 'Saved analysis',
  [selections, saved?.selection_key]);

  const poll = useCallback(async (request, isCurrent) => {
    if (!request) return false;
    if (request.job_id === null) {
      const response = await fetch('/api/storylines/analysis-jobs', { method: 'POST',
        credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selection_key: request.selection_key,
          request_nonce: request.request_nonce }) });
      const body = await response.json();
      if (response.status !== 202) throw new Error('SUBMISSION_UNCERTAIN');
      const nextJob = jobResponse(body);
      if (nextJob.selection_key !== request.selection_key) throw new Error('JOB_SCOPE_MISMATCH');
      if (!isCurrent()) return false;
      const nextSaved = { ...request, job_id: nextJob.ordinary_analysis_job_id };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSaved));
      setBusy(false); setSaved(nextSaved); setJob(nextJob); setMessage(statusMessage(nextJob));
      return true;
    }
    const nextJob = await loadSavedJob(request);
    if (!isCurrent()) return false;
    setJob(nextJob); setMessage(statusMessage(nextJob));
    if (nextJob.status !== 'READY') return ACTIVE.has(nextJob.status);
    const resultResponse = await fetch(`/api/storylines/analysis-result?job_id=${encodeURIComponent(request.job_id)}`,
      { credentials: 'same-origin' });
    const resultBody = await resultResponse.json();
    if (!isCurrent()) return false;
    if (resultResponse.status === 202) {
      const pending = decodeResultResponse(resultResponse.status, resultBody, request.job_id);
      setMessage(pending.reason === 'RESULT_NOT_DELIVERED'
        ? 'Analysis complete. The saved result has not been delivered yet.'
        : 'The analysis result is not ready yet.');
      return true;
    }
    if (!resultResponse.ok) throw new Error('RESULT_UNAVAILABLE');
    const ready = decodeResultResponse(resultResponse.status, resultBody, request.job_id);
    setScopeView(ready.result); setMessage('Analysis complete.');
    return false;
  }, []);

  useEffect(() => {
    if (!saved || stopped || scopeView || error || unavailable) return undefined;
    let cancelled = false;
    const request = saved;
    const isCurrent = () => !cancelled;
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const again = await poll(request, isCurrent);
        if (!isCurrent()) return;
        if (again && pollAttempt + 1 < MAX_POLLS) setPollAttempt(value => value + 1);
        else if (again) setStopped(true);
        else setStopped(true);
      } catch {
        if (!cancelled) {
          setError(saved.job_id === null
            ? 'The submission result is uncertain. Refresh to retry the same saved request.'
            : 'Saved analysis status is unavailable. No new request was created.');
          setStopped(true);
        }
      } finally { if (isCurrent()) setBusy(false); }
    }, pollAttempt === 0 ? 0 : pollDelay(pollAttempt - 1));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [poll, pollAttempt, stopped, scopeView, error, unavailable, saved]);

  function start() {
    if (!requestStateReady || selections.length !== 1 || busy
      || (saved && !REPLACEABLE.has(job?.status))) return;
    let next;
    try {
      next = persistNewBrowserRequest(window.localStorage, selections[0].selection_key);
    } catch {
      setError('The browser could not save this request. No analysis was submitted. Retry when browser storage is available.');
      return;
    }
    setSaved(next); setJob(null); setScopeView(null); setError(''); setStopped(false);
    setPollAttempt(0); setMessage('Submitting the saved analysis request.');
  }
  function clear() {
    if (!resetInvalid) return;
    try { removeStoredBrowserRequest(window.localStorage); } catch {
      setError('Invalid saved browser state could not be reset. No new request was created.');
      return;
    }
    setSaved(null); setJob(null); setScopeView(null); setError(''); setStopped(false);
    setPollAttempt(0); setResetInvalid(false); setRequestStateReady(true);
    setMessage('Ready to start.');
  }
  if (unavailable) return <main className={styles.unavailable}><h1>Analysis unavailable</h1>
    <p>{unavailable}</p></main>;
  if (scopeView) return <ReadScopeView scopeView={scopeView} navigation={null}
    displayTitle={selectionLabel} evidenceLoader={({ readScope, evidenceSpanId }) =>
      loadOrdinaryEvidence({ jobId: saved.job_id, readScope, evidenceSpanId })} />;
  return <AnalysisPageView selections={selections} job={job} message={message} error={error}
    busy={busy} stopped={stopped} requestStateReady={requestStateReady}
    hasSavedRequest={saved !== null} savedJobId={saved?.job_id || null} onStart={start}
    onCheck={() => { setError(''); setStopped(false); setPollAttempt(0); }}
    onClear={resetInvalid ? clear : null}
    onRetryStorage={storageReadFailed ? () => restoreFromStorage(selections) : null} />;
}
