import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './storyline-analysis.module.css';
import pageServer from '../../lib/server/ordinary-analysis-page.js';
import { OrdinaryDraftView } from '../../components/storylines/OrdinaryDraftView.js';
import { ReadScopeView } from '../../components/storylines/ReadScopeView.js';
import Link from 'next/link';
import analysisClient from '../../lib/client/ordinary-analysis-client.js';
import draftPages from '../../lib/client/ordinary-analysis-draft-pages.js';

const { selectionResponse, jobResponse, loadLinkedAnalysis, loadOrdinaryDraftPage,
  assertOrdinaryDraftPageMatchesJob } = analysisClient;
const { startOrdinaryAnalysisDraftAssembly, appendOrdinaryAnalysisDraftPage,
  verifyOrdinaryAnalysisDraftPageSet } = draftPages;
export const { pollDelay, statusMessage, loadSavedJob, readyResult,
  decodeResultResponse, loadOrdinaryEvidence } = analysisClient;
export { loadLinkedAnalysis };

const STORAGE_KEY = 'storylines:ordinary-analysis-request:v1';
const STORAGE_SCHEMA = 'storylines-ordinary-analysis-browser-request/1.0.0';
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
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

export async function loadLinkedPageState(linkedJobId,
  fetcher = window.fetch.bind(window)) {
  const linked = await loadLinkedAnalysis({ job_id: linkedJobId, draft_page: true }, fetcher);
  return { job: linked.job, recoveryHistory: linked.recovery_history,
    scopeView: linked.scope_view, draftPage: linked.draft_page || null,
    message: linked.result_pending
      ? 'Analysis complete. The saved result has not been delivered yet.'
      : linked.scope_view ? 'Analysis complete.' : statusMessage(linked.job) };
}

export async function loadSavedReadyDraftPage(request,
  fetcher = window.fetch.bind(window)) {
  const nextJob = await loadSavedJob(request, fetcher);
  if (nextJob.status !== 'READY') return { job: nextJob, page: null };
  const page = await loadOrdinaryDraftPage({ jobId: request.job_id, fetcher });
  if (page.status !== 'pending') assertOrdinaryDraftPageMatchesJob(page, nextJob);
  return { job: nextJob, page };
}

export function AnalysisPageView({ selections, job, message, error, busy, stopped,
  requestStateReady, hasSavedRequest, savedJobId, onStart, onCheck, onClear,
  onRetryStorage, recoveryHistory = [], linkedMode = false }) {
  const replaceable = REPLACEABLE.has(job?.status);
  const canStart = requestStateReady && selections.length === 1
    && (!hasSavedRequest || replaceable) && !busy;
  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Private lawyer workspace</p>
      <h1>Analyse a deal</h1>
      <nav className={styles.navigation} aria-label="Analysis pages">
        <Link prefetch={false} href="/admin/storyline-ingest">Analyse a filing from an SEC URL</Link>
      </nav>
    </header>
    <section className={`${styles.card}${error ? ` ${styles.error}` : ''}`}>
      <p className={styles.label}>Source</p>
      <p className={styles.choice}>{selections[0]?.label || 'Loading available source…'}</p>
      <p className={styles.message} role="status">{error || message}</p>
      {recoveryHistory.length > 1 && <ol aria-label="Recovery history">
        {recoveryHistory.map((item, index) => <li key={item.ordinary_analysis_job_id}>
          {index === recoveryHistory.length - 1 ? 'Current attempt' : `Prior attempt ${index + 1}`}: {
            item.status.toLowerCase()}.</li>)}
      </ol>}
      <div className={styles.actions}>
        {canStart && <button type="button" onClick={onStart}>
          {replaceable ? 'Start new analysis' : 'Start analysis'}
        </button>}
        {stopped && hasSavedRequest
          && (linkedMode || !job || ACTIVE.has(job.status) || job.status === 'READY')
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

export function PagedDraftView({ assembly, busy, error, title, evidenceLoader, onLoadMore,
  onLoadAll }) {
  return <>
    <p role="status">Loaded {assembly.loaded} of {assembly.total} proposals.</p>
    {!assembly.complete && <div className={styles.actions}>
      <button type="button" disabled={busy} onClick={onLoadMore}>Load more</button>
      <button className={styles.secondary} type="button" disabled={busy} onClick={onLoadAll}>
        Load all remaining rows
      </button>
    </div>}
    {assembly.result.reference_followup && <p>
      Saved analysis correction check: {assembly.result.reference_followup.status}. Showing {
        assembly.loaded} of {assembly.total} proposals.
    </p>}
    {error && <p role="alert">{error}</p>}
    <ReadScopeView scopeView={assembly.result} navigation={null}
      displayTitle={title} evidenceLoader={evidenceLoader} selectedReview={null} />
  </>;
}

export async function acceptDraftPage(current, page, jobId) {
  const next = current ? appendOrdinaryAnalysisDraftPage(current, page)
    : startOrdinaryAnalysisDraftAssembly(page);
  if (!next.complete) return { assembly: next, scopeView: null };
  const complete = await verifyOrdinaryAnalysisDraftPageSet(next, page);
  return { assembly: current, scopeView: readyResult(complete, jobId).result };
}

export async function loadRemainingDraftPages({ assembly, job, jobId, fetcher,
  loadAll = false, isCurrent = () => true, onProgress = () => {} }) {
  let current = assembly;
  while (current.state.next_cursor) {
    if (!isCurrent()) return { assembly: current, scopeView: null, cancelled: true };
    const page = await loadOrdinaryDraftPage({ jobId,
      cursor: current.state.next_cursor, fetcher });
    assertOrdinaryDraftPageMatchesJob(page, job);
    const accepted = await acceptDraftPage(current, page, jobId);
    if (!isCurrent()) return { assembly: current, scopeView: null, cancelled: true };
    if (accepted.scopeView) return { assembly: current,
      scopeView: accepted.scopeView, cancelled: false };
    current = accepted.assembly;
    onProgress(current);
    if (!loadAll) break;
  }
  return { assembly: current, scopeView: null, cancelled: false };
}

export async function getServerSideProps(context) {
  return pageServer.resolveOrdinaryAnalysisPage(context, { allowJobLink: true });
}

export function StorylineAnalysisSession({ unavailable, linkedJobId = null }) {
  const [selections, setSelections] = useState([]);
  const [saved, setSaved] = useState(null);
  const [job, setJob] = useState(null);
  const [scopeView, setScopeView] = useState(null);
  const [draftAssembly, setDraftAssembly] = useState(null);
  const [pageError, setPageError] = useState('');
  const [recoveryHistory, setRecoveryHistory] = useState([]);
  const [message, setMessage] = useState('Loading available source…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [requestStateReady, setRequestStateReady] = useState(false);
  const [resetInvalid, setResetInvalid] = useState(false);
  const [storageReadFailed, setStorageReadFailed] = useState(false);
  const mounted = useRef(true);
  const pageRequest = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pageRequest.current += 1; };
  }, []);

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
    if (unavailable || linkedJobId) return;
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
  }, [restoreFromStorage, unavailable, linkedJobId]);

  useEffect(() => {
    if (!linkedJobId || stopped || scopeView || error || unavailable) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const loaded = await loadLinkedPageState(linkedJobId,
          (url, options) => window.fetch(url, { ...options, signal: controller.signal }));
        if (controller.signal.aborted) return;
        setJob(loaded.job); setRecoveryHistory(loaded.recoveryHistory);
        if (loaded.draftPage) {
          const accepted = await acceptDraftPage(null, loaded.draftPage,
            loaded.job.ordinary_analysis_job_id);
          if (controller.signal.aborted) return;
          if (accepted.scopeView) setScopeView(accepted.scopeView);
          else setDraftAssembly(accepted.assembly);
        } else setScopeView(loaded.scopeView);
        setMessage(loaded.draftPage ? 'Analysis complete. Draft page loaded.' : loaded.message);
        const again = ACTIVE.has(loaded.job.status)
          || (loaded.job.status === 'READY' && loaded.scopeView === null && !loaded.draftPage);
        if (again && pollAttempt + 1 < MAX_POLLS) setPollAttempt(value => value + 1);
        else setStopped(true);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure.message === 'ORDINARY_ANALYSIS_JOB_RECHECK_REQUIRED'
          ? 'The saved analysis changed while it was opening. Check its status again.'
          : 'The linked analysis could not be verified. No new request was created.');
        setStopped(true);
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }, pollAttempt === 0 ? 0 : pollDelay(pollAttempt - 1));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [linkedJobId, stopped, scopeView, error, unavailable, pollAttempt]);

  const selectionLabel = useMemo(() => selections.find(row =>
    row.selection_key === saved?.selection_key)?.label
      || (linkedJobId ? 'Saved analysis' : selections[0]?.label || 'Saved analysis'),
  [linkedJobId, selections, saved?.selection_key]);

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
    const loaded = await loadSavedReadyDraftPage(request);
    const nextJob = loaded.job;
    if (!isCurrent()) return false;
    setJob(nextJob); setMessage(statusMessage(nextJob));
    if (nextJob.status !== 'READY') return ACTIVE.has(nextJob.status);
    const resultResponse = loaded.page;
    if (resultResponse.status === 'pending') {
      setMessage('Analysis complete. The saved result has not been delivered yet.');
      return true;
    }
    if (!isCurrent()) return false;
    const accepted = await acceptDraftPage(null, resultResponse, request.job_id);
    if (!isCurrent()) return false;
    if (accepted.scopeView) setScopeView(accepted.scopeView);
    else setDraftAssembly(accepted.assembly);
    setMessage(accepted.scopeView ? 'Analysis complete.' : 'Analysis complete. Draft page loaded.');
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
  const displayedJobId = linkedJobId ? job?.ordinary_analysis_job_id : saved?.job_id;
  const evidenceLoader = ({ readScope, evidenceSpanId }) =>
    loadOrdinaryEvidence({ jobId: displayedJobId, readScope, evidenceSpanId });
  if (scopeView) return <OrdinaryDraftView jobId={displayedJobId} scopeView={scopeView} navigation={null}
      displayTitle={selectionLabel} evidenceLoader={({ readScope, evidenceSpanId }) =>
      loadOrdinaryEvidence({ jobId: displayedJobId, readScope, evidenceSpanId })} />;
  if (draftAssembly) {
    const loadPages = async loadAll => {
      if (!draftAssembly.state.next_cursor || busy) return;
      const requestNumber = pageRequest.current + 1;
      pageRequest.current = requestNumber;
      setBusy(true); setPageError('');
      try {
        const accepted = await loadRemainingDraftPages({ assembly: draftAssembly, job,
          jobId: displayedJobId, fetcher: window.fetch.bind(window), loadAll,
          isCurrent: () => mounted.current && pageRequest.current === requestNumber,
          onProgress: next => setDraftAssembly(next) });
        if (!mounted.current || pageRequest.current !== requestNumber) return;
        if (accepted.scopeView) setScopeView(accepted.scopeView);
        else setDraftAssembly(accepted.assembly);
      } catch {
        if (mounted.current && pageRequest.current === requestNumber) {
          setPageError('The next saved page could not be verified. Loaded proposals remain open.');
        }
      } finally {
        if (mounted.current && pageRequest.current === requestNumber) setBusy(false);
      }
    };
    return <PagedDraftView assembly={draftAssembly} busy={busy} error={pageError}
      title={selectionLabel} evidenceLoader={evidenceLoader}
      onLoadMore={() => loadPages(false)} onLoadAll={() => loadPages(true)} />;
  }
  const displayedSelections = linkedJobId
    ? [{ selection_key: job?.selection_key || 'linked', label: selectionLabel }] : selections;
  return <AnalysisPageView selections={displayedSelections} job={job} message={message} error={error}
    busy={busy} stopped={stopped} requestStateReady={requestStateReady}
    hasSavedRequest={linkedJobId !== null || saved !== null}
    savedJobId={displayedJobId || linkedJobId} onStart={start}
    onCheck={() => { setError(''); setStopped(false); setPollAttempt(0); }}
    onClear={resetInvalid ? clear : null}
    onRetryStorage={storageReadFailed ? () => restoreFromStorage(selections) : null}
    recoveryHistory={recoveryHistory} linkedMode={linkedJobId !== null} />;
}

export default function StorylineAnalysis(props) {
  const sessionKey = props.linkedJobId ? `job:${props.linkedJobId}` : 'new-analysis';
  return <StorylineAnalysisSession key={sessionKey} {...props} />;
}
