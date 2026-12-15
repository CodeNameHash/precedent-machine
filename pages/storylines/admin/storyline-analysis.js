import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import styles from './storyline-analysis.module.css';
import pageServer from '../../../storylines/lib/server/ordinary-analysis-page.js';
import { OrdinaryDraftView } from '../../../storylines/components/storylines/OrdinaryDraftView.js';
import { OrdinaryProgressiveDraftView } from '../../../storylines/components/storylines/OrdinaryProgressiveDraftView.js';
import Link from 'next/link';
import analysisClient from '../../../storylines/lib/client/ordinary-analysis-client.js';
import progressiveDraft from '../../../storylines/lib/client/ordinary-progressive-draft.js';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation.js';
import { InitialRunReview } from '../../../storylines/components/storylines/InitialRunReview.js';

const { selectionResponse, jobResponse, loadLinkedAnalysis, loadOrdinaryDraftPage,
  assertOrdinaryDraftPageMatchesJob, loadOrdinaryLinkedProposals,
  loadOrdinaryReviewedRelease } = analysisClient;
const { acceptDraftPage, loadRemainingDraftPages, commitDraftAssemblyForReview } = progressiveDraft;
export const { pollDelay, statusMessage, loadSavedJob, readyResult,
  decodeResultResponse, loadOrdinaryEvidence } = analysisClient;
export { loadLinkedAnalysis };

const STORAGE_KEY = 'storylines:ordinary-analysis-request:v1';
const SELECTION_STORAGE_KEY = 'storylines:ordinary-analysis-selection:v1';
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

export function removeStoredBrowserSelection(storage) {
  try { storage.removeItem(SELECTION_STORAGE_KEY); } catch {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_STORAGE_REMOVE_FAILED');
  }
}

export function resolveBrowserSelection(storage, selections, restoredRequest = null) {
  const available = new Set(selections.map(row => row.selection_key));
  if (restoredRequest) {
    if (!available.has(restoredRequest.selection_key)) throw new Error('SAVED_SELECTION_UNAVAILABLE');
    return restoredRequest.selection_key;
  }
  let preferred;
  try { preferred = storage.getItem(SELECTION_STORAGE_KEY); } catch {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_STORAGE_READ_FAILED');
  }
  if (preferred === null) return selections[0].selection_key;
  if (!SAFE_NAME.test(preferred) || !available.has(preferred)) {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_STATE_INVALID');
  }
  return preferred;
}

export function persistBrowserSelection(storage, selectionKey, selections) {
  if (!SAFE_NAME.test(selectionKey || '')
    || !selections.some(row => row.selection_key === selectionKey)) {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_STATE_INVALID');
  }
  try { storage.setItem(SELECTION_STORAGE_KEY, selectionKey); } catch {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_STORAGE_WRITE_FAILED');
  }
  return selectionKey;
}

export function selectBrowserSource({ storage, selections, selectionKey, busy, saved, job }) {
  if (busy) return null;
  const durableRequest = readStoredBrowserRequest(storage);
  if (durableRequest !== null && (saved === null
    || JSON.stringify(durableRequest) !== JSON.stringify(saved)
    || saved.job_id === null || saved.job_id !== job?.ordinary_analysis_job_id
    || saved.selection_key !== job?.selection_key || !REPLACEABLE.has(job?.status))) return null;
  if (durableRequest === null && saved !== null) return null;
  persistBrowserSelection(storage, selectionKey, selections);
  return { selectedSelectionKey: selectionKey, requestStateReady: true,
    resetInvalid: false, storageReadFailed: false, error: '' };
}

export async function loadLinkedPageState(linkedJobId, linkedStorylineReleaseId = null,
  fetcher = window.fetch.bind(window)) {
  if (typeof linkedStorylineReleaseId === 'function') {
    fetcher = linkedStorylineReleaseId;
    linkedStorylineReleaseId = null;
  }
  const linked = await loadLinkedAnalysis({ job_id: linkedJobId, draft_page: true }, fetcher);
  if (linkedStorylineReleaseId !== null && linked.job.status === 'READY') {
    const reviewed = await loadOrdinaryReviewedRelease({
      jobId: linked.job.ordinary_analysis_job_id, storylineReleaseId: linkedStorylineReleaseId,
      fetcher
    });
    if (reviewed.analysis_run_id !== linked.job.outcome?.analysis_run_id
      || reviewed.analysis_snapshot_id !== linked.job.outcome?.analysis_snapshot_id) {
      throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED');
    }
    return { job: linked.job, recoveryHistory: linked.recovery_history,
      scopeView: reviewed.result, draftPage: null, message: 'Reviewed release loaded.' };
  }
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
  onRetryStorage, recoveryHistory = [], linkedMode = false, selectedSelectionKey,
  onSelectSelection }) {
  const replaceable = REPLACEABLE.has(job?.status);
  const effectiveSelectionKey = selectedSelectionKey || selections[0]?.selection_key || null;
  const selected = selections.find(row => row.selection_key === effectiveSelectionKey);
  const canStart = requestStateReady && Boolean(selected)
    && (!hasSavedRequest || replaceable) && !busy;
  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Private lawyer workspace</p>
      <h1>Analyse a deal</h1>
      <nav className={styles.navigation} aria-label="Analysis pages">
        <Link prefetch={false} href="/storylines/admin/storyline-ingest">Analyse a filing from an SEC URL</Link>
      </nav>
    </header>
    <section className={`${styles.card}${error ? ` ${styles.error}` : ''}`}>
      <p className={styles.label}>Source</p>
      {selections.length > 1 ? <select aria-label="Source" value={effectiveSelectionKey || ''}
        disabled={busy || (hasSavedRequest && !replaceable)}
        onChange={event => onSelectSelection?.(event.target.value)}>
        {selections.map(row => <option key={row.selection_key} value={row.selection_key}>
          {row.label}</option>)}
      </select> : <p className={styles.choice}>{selected?.label || selections[0]?.label
        || 'Loading available source…'}</p>}
      <p className={styles.message} role="status">{error || message}</p>
      {recoveryHistory.length > 1 && <ol aria-label="Recovery history">
        {recoveryHistory.map((item, index) => <li key={item.ordinary_analysis_job_id}>
          {index === recoveryHistory.length - 1 ? 'Current attempt' : `Prior attempt ${index + 1}`}: {
            item.status.toLowerCase()}.</li>)}
      </ol>}
      <div className={styles.actions}>
        {canStart && <button type="button" onClick={() => onStart(selected.selection_key)}>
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

export function PagedDraftView({ assembly, jobId, busy, error, title, evidenceLoader,
  linkedProposalsLoader, onLoadMore, onLoadAll, reviewScopeExtensionRef }) {
  return <OrdinaryProgressiveDraftView {...{ assembly, jobId, busy, error, title, evidenceLoader,
    linkedProposalsLoader, onLoadMore, onLoadAll, reviewScopeExtensionRef }} styles={styles} />;
}
export { acceptDraftPage, loadRemainingDraftPages };

export async function getServerSideProps(context) {
  return pageServer.resolveOrdinaryAnalysisPage(context, { allowJobLink: true });
}

export function analysisSelectionLabel({ linkedJobId, selections, job, saved, selectedSelectionKey }) {
  if (linkedJobId) return selections.find(row => row.selection_key === job?.selection_key)?.label
    || require('../../../storylines/lib/client/saved-analysis-labels').savedAnalysisLabel(job)
    || 'Saved analysis';
  return selections.find(row => row.selection_key === saved?.selection_key)?.label
    || selections.find(row => row.selection_key === selectedSelectionKey)?.label
    || selections[0]?.label || 'Saved analysis';
}

export function StorylineAnalysisSession({ unavailable, linkedJobId = null,
  linkedStorylineReleaseId = null }) {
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
  const [selectedSelectionKey, setSelectedSelectionKey] = useState(null);
  const mounted = useRef(true);
  const pageRequest = useRef(0);
  const reviewScopeExtensionRef = useRef({ state: 'PENDING' });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pageRequest.current += 1; };
  }, []);

  const restoreFromStorage = useCallback(rows => {
    try {
      const restored = readStoredBrowserRequest(window.localStorage);
      const selectedKey = resolveBrowserSelection(window.localStorage, rows, restored);
      setStorageReadFailed(false); setResetInvalid(false); setError('');
      setRequestStateReady(true); setSaved(restored); setSelectedSelectionKey(selectedKey);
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
        const response = await window.fetch('/api/storylines/analysis-jobs', { credentials: 'same-origin' });
        const body = await response.json();
        if (!response.ok) throw new Error('SELECTIONS_UNAVAILABLE');
        const rows = selectionResponse(body);
        if (cancelled) return;
        setSelections(rows);
        if (!linkedJobId) restoreFromStorage(rows);
      } catch {
        if (!cancelled && !linkedJobId) setError('The available source could not be verified.');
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
        const loaded = await loadLinkedPageState(linkedJobId, linkedStorylineReleaseId,
          (url, options) => window.fetch(url, { ...options, signal: controller.signal }));
        if (controller.signal.aborted) return;
        setJob(loaded.job); setRecoveryHistory(loaded.recoveryHistory);
        if (loaded.draftPage) {
          const accepted = await acceptDraftPage(null, loaded.draftPage,
            loaded.job.ordinary_analysis_job_id);
          if (controller.signal.aborted) return;
          setDraftAssembly(accepted.assembly);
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
  }, [linkedJobId, linkedStorylineReleaseId, stopped, scopeView, error, unavailable, pollAttempt]);

  const selectionLabel = useMemo(() => analysisSelectionLabel({ linkedJobId, selections,
    job, saved, selectedSelectionKey }),
  [linkedJobId, selections, job, saved, selectedSelectionKey]);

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
    setDraftAssembly(accepted.assembly);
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

  function start(selectionKey) {
    if (!requestStateReady || !selections.some(row => row.selection_key === selectionKey) || busy
      || (saved && !REPLACEABLE.has(job?.status))) return;
    pageRequest.current += 1;
    let next;
    try {
      next = persistNewBrowserRequest(window.localStorage, selectionKey);
    } catch {
      setError('The browser could not save this request. No analysis was submitted. Retry when browser storage is available.');
      return;
    }
    setSaved(next); setJob(null); setScopeView(null); setDraftAssembly(null); setPageError('');
    setError(''); setStopped(false);
    setPollAttempt(0); setMessage('Submitting the saved analysis request.');
  }
  function clear() {
    if (!resetInvalid) return;
    pageRequest.current += 1;
    try {
      removeStoredBrowserSelection(window.localStorage);
      removeStoredBrowserRequest(window.localStorage);
    } catch {
      setError('Invalid saved browser state could not be reset. No new request was created.');
      return;
    }
    setSaved(null); setJob(null); setScopeView(null); setDraftAssembly(null); setPageError('');
    setError(''); setStopped(false);
    setPollAttempt(0); setResetInvalid(false); setRequestStateReady(true);
    setMessage('Ready to start.');
  }
  function selectSelection(selectionKey) {
    try {
      const next = selectBrowserSource({ storage: window.localStorage, selections,
        selectionKey, busy, saved, job });
      if (!next) return;
      setSelectedSelectionKey(next.selectedSelectionKey); setRequestStateReady(next.requestStateReady);
      setResetInvalid(next.resetInvalid); setStorageReadFailed(next.storageReadFailed);
      setError(next.error);
    } catch {
      setError('The browser could not save the selected source. No analysis was submitted.');
    }
  }
  const withNavigation = content => <><Head><title>{selectionLabel || 'Saved analysis'} | Deal Storylines</title></Head>
    <ProductNavigation pathname="/storylines/admin/storyline-analysis"
    jobId={linkedJobId} dealId={scopeView?.transaction_id || null}
    storylineReleaseId={linkedStorylineReleaseId} privateTools />{content}</>;
  if (unavailable) return withNavigation(<main className={styles.unavailable}><h1>Analysis unavailable</h1>
    <p>{unavailable}</p></main>);
  const displayedJobId = linkedJobId ? job?.ordinary_analysis_job_id : saved?.job_id;
  const evidenceLoader = ({ readScope, evidenceSpanId }) =>
    loadOrdinaryEvidence({ jobId: displayedJobId, readScope, evidenceSpanId });
  const linkedProposalsLoader = ({ analysisSnapshotId, anchorCandidateId,
    statedRevisionId, referencedCandidateId, cursor }) => loadOrdinaryLinkedProposals({
    jobId: displayedJobId, analysisSnapshotId, anchorCandidateId, statedRevisionId,
    referencedCandidateId, cursor });
  if (scopeView) return withNavigation(<OrdinaryDraftView jobId={displayedJobId} scopeView={scopeView} navigation={null}
      displayTitle={selectionLabel} evidenceLoader={evidenceLoader}
      linkedProposalsLoader={linkedProposalsLoader} />);
  if (draftAssembly) {
    const loadPages = async loadAll => {
      if (!draftAssembly.state.next_cursor || busy) return;
      const requestNumber = pageRequest.current + 1;
      pageRequest.current = requestNumber;
      setBusy(true); setPageError('');
      try {
        let committedAssembly = draftAssembly;
        const acceptForReview = next => {
          committedAssembly = commitDraftAssemblyForReview({ current: committedAssembly, next,
            reviewScopeAuthority: reviewScopeExtensionRef.current, commit: setDraftAssembly });
        };
        const accepted = await loadRemainingDraftPages({ assembly: draftAssembly, job,
          jobId: displayedJobId, fetcher: window.fetch.bind(window), loadAll,
          isCurrent: () => mounted.current && pageRequest.current === requestNumber,
          onProgress: acceptForReview });
        if (!mounted.current || pageRequest.current !== requestNumber) return;
        if (accepted.assembly !== committedAssembly) acceptForReview(accepted.assembly);
      } catch {
        if (mounted.current && pageRequest.current === requestNumber) {
          setPageError('The next saved page could not be verified. Loaded proposals remain open.');
        }
      } finally {
        if (mounted.current && pageRequest.current === requestNumber) setBusy(false);
      }
    };
    return withNavigation(<PagedDraftView assembly={draftAssembly} jobId={displayedJobId} busy={busy} error={pageError}
      title={selectionLabel} evidenceLoader={evidenceLoader}
      linkedProposalsLoader={linkedProposalsLoader}
      reviewScopeExtensionRef={reviewScopeExtensionRef}
      onLoadMore={() => loadPages(false)} onLoadAll={() => loadPages(true)} />);
  }
  const displayedSelections = linkedJobId
    ? [{ selection_key: job?.selection_key || 'linked', label: selectionLabel }] : selections;
  return withNavigation(<AnalysisPageView selections={displayedSelections} job={job} message={message} error={error}
    busy={busy} stopped={stopped} requestStateReady={requestStateReady}
    selectedSelectionKey={linkedJobId ? displayedSelections[0].selection_key : selectedSelectionKey}
    onSelectSelection={selectSelection}
    hasSavedRequest={linkedJobId !== null || saved !== null}
    savedJobId={displayedJobId || linkedJobId} onStart={start}
    onCheck={() => { setError(''); setStopped(false); setPollAttempt(0); }}
    onClear={resetInvalid ? clear : null}
    onRetryStorage={storageReadFailed ? () => restoreFromStorage(selections) : null}
    recoveryHistory={recoveryHistory} linkedMode={linkedJobId !== null} />);
}

export default function StorylineAnalysis(props) {
  if(props.evaluationKey)return <InitialRunReview key={props.evaluationKey} evaluationKey={props.evaluationKey} unavailable={props.unavailable} />;
  const sessionKey = props.linkedJobId
    ? `job:${props.linkedJobId}${props.linkedStorylineReleaseId
      ? `:release:${props.linkedStorylineReleaseId}` : ''}`
    : 'new-analysis';
  return <StorylineAnalysisSession key={sessionKey} {...props} />;
}
