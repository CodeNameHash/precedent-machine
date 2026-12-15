import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import styles from './storyline-analysis.module.css';
import pageServer from '../../../storylines/lib/server/ordinary-analysis-page.js';
import { OrdinaryDraftView } from '../../../storylines/components/storylines/OrdinaryDraftView.js';
import { OrdinaryProgressiveDraftView } from '../../../storylines/components/storylines/OrdinaryProgressiveDraftView.js';
import analysisClient from '../../../storylines/lib/client/ordinary-analysis-client.js';
import intakeClient from '../../../storylines/lib/client/ordinary-source-intake-client.js';
import progressiveDraft from '../../../storylines/lib/client/ordinary-progressive-draft.js';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation.js';
import Head from 'next/head';

const { pollDelay, loadOrdinaryEvidence, retryFailedJob, loadOrdinaryAnalysisWorkerHealth }
  = analysisClient;
const { MAX_POLLS, getBrowserStorage, readStoredIntakeRequest, persistNewIntakeRequest, removeStoredIntakeRequest,
  loadSourceChoices, createIntakeFetcher, pollIntakeRequest } = intakeClient;
const { acceptDraftPage, loadRemainingDraftPages, commitDraftAssemblyForReview } = progressiveDraft;
const PROCESSING_HEALTH_RETRY_MS = 30_000;

export function browserErrorMessage(error, saved) {
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STORAGE_READ_FAILED') {
    return 'Saved browser state could not be read. No new request was created.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STATE_CHANGED') {
    return 'Another request is saved in this browser. Reload to open it. No saved request was replaced.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_INPUT_INVALID') {
    return 'Choose a source and enter its exact SEC filing URL, without a query or section link.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STORAGE_WRITE_FAILED') {
    return saved ? 'The browser could not save the response. Your original request is retained. Retry the same saved request.'
      : 'The browser could not save this request. No filing was submitted.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_SELECTION_UNAVAILABLE') {
    return 'This source choice is no longer available. Your saved request has been retained.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_SELECTION_CHANGED') {
    return 'The source configuration changed before this request was saved. Choose another filing to review the current configuration. Your original request is retained.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_REQUEST_CHANGED') {
    return 'Another request already uses this saved request identity. Your original request is retained.';
  }
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_IDENTITY_UNAVAILABLE') {
    return 'The browser could not verify the request identity. No new request was created.';
  }
  return saved?.intake_id ? 'Saved progress could not be verified. No new request was created.'
    : 'The submission result is uncertain. Retry the same saved request.';
}

function roleName(role) {
  const names = { MERGER_PROXY_DEFINITIVE: 'definitive merger proxy',
    MERGER_PROXY_PRELIMINARY: 'preliminary merger proxy' };
  if (names[role]) return names[role];
  return role.toLowerCase().replaceAll('_', ' ');
}

export function processingServiceMessage(status) {
  if (status === 'AVAILABLE') return 'Processing is available.';
  if (status === 'OFFLINE') {
    return 'Processing is offline. A saved request will wait until processing restarts.';
  }
  if (status === 'BUDGET_EXHAUSTED') {
    return 'Processing has reached its saved call budget. A saved request will wait until processing restarts with available capacity.';
  }
  if (status === 'RECOVERY_REQUIRED') {
    return 'Processing needs recovery before it can continue. A saved request will wait until recovery is complete.';
  }
  if (status === 'SAFE_STOPPED') {
    return 'Processing stopped safely. A saved request will wait until processing restarts.';
  }
  if (status === 'CHECKING') return 'Checking processing availability.';
  return 'Processing status is unavailable. You can save a request, but processing may not start immediately.';
}

export function currentProcessingServiceStatus(health, now = Date.now()) {
  if (!health || typeof health !== 'object') return 'UNAVAILABLE';
  if (health.status === 'OFFLINE') return 'OFFLINE';
  const expiresAt = Date.parse(health.expires_at);
  return Number.isFinite(expiresAt) && expiresAt > now ? health.status : 'UNAVAILABLE';
}

export function processingServiceRefreshDelay(health, now = Date.now()) {
  const expiresAt = Date.parse(health?.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return PROCESSING_HEALTH_RETRY_MS;
  return Math.min(PROCESSING_HEALTH_RETRY_MS, expiresAt - now);
}

export function IntakePageView({ selections, selectionKey, sourceUrl, saved, intake, analysisJob,
  recoveryHistory = [], message, error, choicesError, busy, stopped, storageReady, editingNew,
  workerHealthStatus = 'CHECKING',
  onSelection, onUrl, onStart, onCheck, onRetryFailed, onChooseNew, onBack, onReset,
  onRetryStorage }) {
  const locked = saved !== null && !editingNew;
  const selectedSource = selections.find(row => row.source_selection_key === selectionKey) || null;
  const configured = selectedSource !== null;
  const savedSelectionMatches = locked && selectedSource
    && typeof saved?.selection_revision === 'string'
    && saved.selection_revision === selectedSource.selection_revision;
  const showBoundSource = selectedSource && (!locked || savedSelectionMatches);
  const missingRoles = selectedSource
    ? selectedSource.expected_source_roles.filter(role => role !== selectedSource.source_role) : [];
  const canStart = storageReady && configured && !locked && !busy;
  const canReplace = ['SOURCE_UNSUPPORTED', 'FAILED', 'SELECTION_CHANGED'].includes(intake?.status)
    || analysisJob?.status === 'FAILED';
  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Private lawyer workspace</p>
      <h1>Analyse a filing</h1>
      <nav className={styles.navigation} aria-label="Analysis pages">
        <Link prefetch={false} href="/storylines/admin/storyline-analysis">Use the prepared source</Link>
      </nav>
    </header>
    <section className={`${styles.card}${error ? ` ${styles.error}` : ''}`}>
      <form onSubmit={event => { event.preventDefault(); onStart(); }}>
        <section className={styles.notice} aria-label="Processing service">
          <p><strong>Processing service</strong></p>
          <p role="status">{processingServiceMessage(workerHealthStatus)}</p>
        </section>
        <div className={styles.field}>
          <label htmlFor="filing-source">Deal and source</label>
          <select id="filing-source" value={selectionKey} disabled={locked || busy || !storageReady}
            required onChange={event => onSelection(event.target.value)}>
            <option value="" disabled>Choose a source</option>
            {locked && selectionKey && <option value={selectionKey}>Saved source</option>}
            {!locked && selectionKey && !configured && <option value={selectionKey}>Saved source</option>}
            {!locked && selections.map(row => <option key={row.source_selection_key}
              value={row.source_selection_key}>{row.label}</option>)}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="filing-url">SEC filing URL</label>
          <input id="filing-url" type="url" required maxLength={2048} value={sourceUrl}
            placeholder="https://www.sec.gov/Archives/edgar/data/…"
            disabled={locked || busy || !storageReady} onChange={event => onUrl(event.target.value)}
            aria-describedby="filing-url-help" />
          <p id="filing-url-help" className={styles.help}>Use the link to the filing document.</p>
        </div>
        {showBoundSource && <section className={styles.notice}
          aria-label={locked ? 'Frozen source set' : 'Source set to freeze'}>
          <p><strong>{locked ? 'Frozen source set' : 'Source set to freeze'}</strong></p>
          <p>A source set is the filing and document role that this analysis will use.</p>
          <p>Deal and source: {selectedSource.label}.</p>
          <p>SEC filing URL: <code>{sourceUrl || 'Enter the exact filing URL above.'}</code></p>
          <p>Document role: {roleName(selectedSource.source_role)} (<code>{selectedSource.source_role}</code>).</p>
          <p>Expected document roles: {selectedSource.expected_source_roles.map(role =>
            <span key={role}>{roleName(role)} (<code>{role}</code>)</span>).reduce((parts, role, index) =>
            index === 0 ? [role] : [...parts, ', ', role], [])}.</p>
          {missingRoles.length === 0
            ? <p>No configured expected source role is missing from this source set.</p>
            : <ul aria-label="Typed source gaps">{missingRoles.map(role =>
              <li key={role}>Configured source gap: missing expected document role, {roleName(role)} (<code>{role}</code>).</li>)}</ul>}
          <p>These warnings compare the selected role with configured expected roles. They do not confirm legal completeness.</p>
          <p>{locked ? 'This saved request is bound to the displayed source configuration.'
            : 'Freezing binds this displayed source configuration to the request.'} The filing is admitted only after source capture succeeds.</p>
        </section>}
        {locked && !savedSelectionMatches && <p className={styles.help}>This saved request is locked. Current document-role configuration is not shown as the role saved with this request.</p>}
        {choicesError && <p role="status">{choicesError}</p>}
        <p className={styles.message} role={error ? 'alert' : 'status'}>{error || message}</p>
        {stopped && saved && !error && !editingNew && <p className={styles.help}>
          Automatic checks have stopped. You can check the saved progress again.</p>}
        {recoveryHistory.length > 1 && <ol aria-label="Recovery history">
          {recoveryHistory.map((job, index) => <li key={job.ordinary_analysis_job_id}>
            {index === recoveryHistory.length - 1 ? 'Current attempt' : `Prior attempt ${index + 1}`}: {
              job.status.toLowerCase()}.</li>)}
        </ol>}
        <div className={styles.actions}>
          {canStart && <button type="submit">Freeze source set and analyse</button>}
          {stopped && saved && storageReady && !editingNew && <button type="button" className={styles.secondary}
            disabled={busy} onClick={onCheck}>{saved.intake_id ? 'Check saved progress' : 'Retry saved request'}</button>}
          {analysisJob?.status === 'FAILED'
            && analysisJob?.outcome?.code === 'ORDINARY_ANALYSIS_RUN_FAILED'
            && saved?.intake_id && !editingNew
            && <button type="button" disabled={busy} onClick={onRetryFailed}>Retry saved response</button>}
          {canReplace && !editingNew && <button type="button" className={styles.secondary}
            disabled={busy} onClick={onChooseNew}>Choose another filing</button>}
          {editingNew && onBack && <button type="button" className={styles.secondary}
            onClick={onBack}>Back to saved request</button>}
          {onRetryStorage && <button type="button" className={styles.secondary}
            onClick={onRetryStorage}>Retry saved state</button>}
          {onReset && <button type="button" className={styles.secondary}
            onClick={onReset}>Reset invalid saved state</button>}
        </div>
      </form>
    </section>
  </main>;
}

export function IntakeResult({ scopeView, assembly, jobId, title, onChooseNew, busy, error,
  onLoadMore, onLoadAll, reviewScopeExtensionRef }) {
  const lifetime = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [jobId]);
  return <>
    <nav className={styles.resultNavigation} aria-label="Analysis pages">
      <Link prefetch={false} href="/storylines/admin/storyline-analysis">Use the prepared source</Link>
      <Link prefetch={false}
        href={`/storylines/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}`}>Open saved analysis</Link>
      <button type="button" onClick={onChooseNew}>Analyse another filing</button>
    </nav>
    {assembly ? <OrdinaryProgressiveDraftView assembly={assembly} jobId={jobId} busy={busy}
      error={error} title={title} styles={styles} onLoadMore={onLoadMore} onLoadAll={onLoadAll}
      reviewScopeExtensionRef={reviewScopeExtensionRef}
      evidenceLoader={({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({ jobId, readScope,
        evidenceSpanId, fetcher: createIntakeFetcher({ signal: lifetime.current?.signal }) })} />
      : <OrdinaryDraftView jobId={jobId} scopeView={scopeView} navigation={null} displayTitle={title}
      evidenceLoader={({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({ jobId, readScope,
        evidenceSpanId, fetcher: createIntakeFetcher({ signal: lifetime.current?.signal }) })} />}
  </>;
}

export async function getServerSideProps(context) {
  return pageServer.resolveOrdinaryAnalysisPage(context);
}

export function StorylineIngestContent({ unavailable }) {
  const [selections, setSelections] = useState([]);
  const [selectionKey, setSelectionKey] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [saved, setSaved] = useState(null);
  const [intake, setIntake] = useState(null);
  const [analysisJob, setAnalysisJob] = useState(null);
  const [recoveryHistory, setRecoveryHistory] = useState([]);
  const [scopeView, setScopeView] = useState(null);
  const [draftAssembly, setDraftAssembly] = useState(null);
  const [pageError, setPageError] = useState('');
  const [message, setMessage] = useState('Choose a source and filing.');
  const [error, setError] = useState('');
  const [choicesError, setChoicesError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageReadFailed, setStorageReadFailed] = useState(false);
  const [resetInvalid, setResetInvalid] = useState(false);
  const [workerHealthStatus, setWorkerHealthStatus] = useState('CHECKING');
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [editingNew, setEditingNew] = useState(false);
  const recoveryRequest = useRef(null);
  const pageRequest = useRef(0);
  const mounted = useRef(true);
  const reviewScopeExtensionRef = useRef({ state: 'PENDING' });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pageRequest.current += 1;
      recoveryRequest.current?.abort(); };
  }, []);

  useEffect(() => {
    if (unavailable) return undefined;
    const controller = new AbortController();
    const fetcher = createIntakeFetcher({ signal: controller.signal });
    let timer = null;
    let latest = null;
    const schedule = value => {
      timer = setTimeout(() => {
        if (value?.status !== 'OFFLINE') setWorkerHealthStatus('CHECKING');
        void read();
      }, processingServiceRefreshDelay(value));
    };
    const read = async () => {
      try {
        latest = await loadOrdinaryAnalysisWorkerHealth({ fetcher });
        if (controller.signal.aborted) return;
        setWorkerHealthStatus(currentProcessingServiceStatus(latest));
      } catch {
        if (controller.signal.aborted) return;
        latest = null;
        setWorkerHealthStatus('UNAVAILABLE');
      }
      if (!controller.signal.aborted) schedule(latest);
    };
    void read();
    return () => { controller.abort(); if (timer !== null) clearTimeout(timer); };
  }, [unavailable]);

  const restore = useCallback(() => {
    pageRequest.current += 1;
    try {
      const restored = readStoredIntakeRequest(getBrowserStorage());
      setSaved(restored); setStorageReady(true); setStorageReadFailed(false); setResetInvalid(false);
      setError(''); setStopped(false); setPollAttempt(0); setEditingNew(false); setBusy(false);
      setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
      setDraftAssembly(null); setPageError('');
      if (restored) {
        setSelectionKey(restored.source_selection_key); setSourceUrl(restored.source_url);
        setMessage('Opening your saved request.');
      }
    } catch (failure) {
      setStorageReady(false); setStopped(true);
      const readFailed = failure.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STORAGE_READ_FAILED';
      setStorageReadFailed(readFailed); setResetInvalid(!readFailed);
      setError(readFailed ? 'Saved browser state could not be read. No new request was created.'
        : 'Saved browser state is invalid. It may describe an existing request. Reset it only if you intend to start another request.');
    }
  }, []);

  useEffect(() => {
    if (unavailable) return undefined;
    const controller = new AbortController();
    restore();
    (async () => {
      try {
        const rows = await loadSourceChoices(createIntakeFetcher({ signal: controller.signal }));
        if (controller.signal.aborted) return;
        setSelections(rows); setSelectionKey(current => current || rows[0].source_selection_key);
        setChoicesError('');
      } catch {
        if (!controller.signal.aborted) setChoicesError('Available source choices could not be verified. Saved progress can still be checked.');
      }
    })();
    return () => controller.abort();
  }, [restore, unavailable]);

  useEffect(() => {
    if (!saved || stopped || scopeView || error || editingNew || unavailable) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const result = await pollIntakeRequest(saved, { storage: getBrowserStorage(),
          signal: controller.signal });
        if (controller.signal.aborted) return;
        if (saved.intake_id !== result.request.intake_id) setSaved(result.request);
        setIntake(result.intake); setAnalysisJob(result.analysisJob);
        setRecoveryHistory(result.recoveryHistory);
        if (result.draftPage) {
          const accepted = await acceptDraftPage(null, result.draftPage,
            result.analysisJob.ordinary_analysis_job_id);
          if (controller.signal.aborted) return;
          setDraftAssembly(accepted.assembly);
        }
        setMessage(result.message);
        if (result.again && pollAttempt + 1 < MAX_POLLS) setPollAttempt(value => value + 1);
        else setStopped(true);
      } catch (failure) {
        if (!controller.signal.aborted) {
          if (failure.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STATE_INVALID') {
            setStorageReady(false); setResetInvalid(true);
            setError('Saved browser state does not match its request identity. Reset it only if you intend to start another request.');
          } else if (failure.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_STORAGE_READ_FAILED') {
            setStorageReady(false); setStorageReadFailed(true);
            setError(browserErrorMessage(failure, saved));
          } else if (failure.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_SELECTION_CHANGED') {
            setIntake({ status: 'SELECTION_CHANGED' });
            setError(browserErrorMessage(failure, saved));
            try {
              const rows = await loadSourceChoices(createIntakeFetcher({ signal: controller.signal }));
              if (!controller.signal.aborted) { setSelections(rows); setChoicesError(''); }
            } catch {
              if (!controller.signal.aborted) setChoicesError('Current source choices could not be loaded. Your original request is retained.');
            }
          } else setError(browserErrorMessage(failure, saved));
          setStopped(true);
        }
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }, pollAttempt === 0 ? 0 : pollDelay(pollAttempt - 1));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [saved, stopped, scopeView, error, editingNew, unavailable, pollAttempt]);

  function start() {
    if (!storageReady || busy || (saved && !editingNew)
      || !selections.some(row => row.source_selection_key === selectionKey)) return;
    pageRequest.current += 1;
    let next;
    try { next = persistNewIntakeRequest(getBrowserStorage(),
      { source_selection_key: selectionKey, source_url: sourceUrl,
        selection_revision: selections.find(row => row.source_selection_key === selectionKey).selection_revision }); }
    catch (failure) { setError(browserErrorMessage(failure, null)); return; }
    setBusy(false); setSaved(next); setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
    setDraftAssembly(null); setPageError('');
    setError(''); setStopped(false); setPollAttempt(0); setEditingNew(false);
    setMessage('Submitting your saved request.');
  }
  function reset() {
    if (!resetInvalid) return;
    pageRequest.current += 1;
    try { removeStoredIntakeRequest(getBrowserStorage()); }
    catch { setError('Saved browser state could not be reset. No new request was created.'); return; }
    setBusy(false); setSaved(null); setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
    setDraftAssembly(null); setPageError('');
    setStorageReady(true); setResetInvalid(false); setError(''); setStopped(false); setPollAttempt(0);
    setMessage('Choose a source and filing.');
  }
  function chooseNew() {
    pageRequest.current += 1;
    setBusy(false); setEditingNew(true); setStopped(true); setError('');
    setSelectionKey(selections[0]?.source_selection_key || ''); setSourceUrl('');
    setMessage('Choose a filing for a new analysis. Your previous request stays saved until you submit.');
  }
  function back() {
    pageRequest.current += 1;
    setBusy(false); setEditingNew(false); setSelectionKey(saved.source_selection_key); setSourceUrl(saved.source_url);
    setError(''); setStopped(Boolean(scopeView || draftAssembly)); setPollAttempt(0);
  }
  async function retryFailed() {
    if (busy || analysisJob?.status !== 'FAILED' || !saved?.intake_id) return;
    const controller = new AbortController();
    recoveryRequest.current?.abort();
    recoveryRequest.current = controller;
    setBusy(true); setError('');
    try {
      const job = await retryFailedJob({ ordinarySourceIntakeId: saved.intake_id,
        failedJobId: analysisJob.ordinary_analysis_job_id, storage: getBrowserStorage(),
        fetcher: createIntakeFetcher({ signal: controller.signal }) });
      if (controller.signal.aborted || recoveryRequest.current !== controller) return;
      setAnalysisJob(job); setMessage('Saved response recovery queued.');
      setRecoveryHistory(history => [...history, job]);
      setStopped(false); setPollAttempt(0);
    } catch {
      if (controller.signal.aborted || recoveryRequest.current !== controller) return;
      setError('Recovery could not be confirmed. Retry the same saved response.');
      setStopped(true);
    } finally {
      if (recoveryRequest.current === controller) {
        recoveryRequest.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }
  if (unavailable) return <main className={styles.unavailable}><h1>Analysis unavailable</h1>
    <p>{unavailable}</p></main>;
  if ((scopeView || draftAssembly) && !editingNew) {
    const loadPages = async loadAll => {
      if (!draftAssembly?.state.next_cursor || busy) return;
      const requestNumber = pageRequest.current + 1;
      pageRequest.current = requestNumber; setBusy(true); setPageError('');
      try {
        let committedAssembly = draftAssembly;
        const acceptForReview = next => {
          committedAssembly = commitDraftAssemblyForReview({ current: committedAssembly, next,
            reviewScopeAuthority: reviewScopeExtensionRef.current, commit: setDraftAssembly });
        };
        const accepted = await loadRemainingDraftPages({ assembly: draftAssembly, job: analysisJob,
          jobId: analysisJob.ordinary_analysis_job_id, fetcher: createIntakeFetcher(), loadAll,
          isCurrent: () => mounted.current && pageRequest.current === requestNumber,
          onProgress: acceptForReview });
        if (!mounted.current || pageRequest.current !== requestNumber) return;
        if (accepted.assembly !== committedAssembly) acceptForReview(accepted.assembly);
      } catch {
        if (mounted.current && pageRequest.current === requestNumber) {
          setPageError('The next saved page could not be verified. Loaded proposals and review work remain open.');
        }
      } finally {
        if (mounted.current && pageRequest.current === requestNumber) setBusy(false);
      }
    };
    return <IntakeResult scopeView={scopeView} assembly={draftAssembly}
    jobId={analysisJob.ordinary_analysis_job_id} onChooseNew={chooseNew} busy={busy} error={pageError}
    onLoadMore={() => loadPages(false)} onLoadAll={() => loadPages(true)}
    reviewScopeExtensionRef={reviewScopeExtensionRef}
    title={selections.find(row => row.source_selection_key === saved.source_selection_key)?.label || 'Saved filing analysis'} />;
  }
  return <IntakePageView selections={selections} selectionKey={selectionKey} sourceUrl={sourceUrl}
    saved={saved} intake={intake} analysisJob={analysisJob} recoveryHistory={recoveryHistory}
    message={message} error={error}
    choicesError={choicesError} busy={busy} stopped={stopped} storageReady={storageReady}
    editingNew={editingNew} workerHealthStatus={workerHealthStatus}
    onSelection={setSelectionKey} onUrl={setSourceUrl} onStart={start}
    onCheck={() => { setError(''); setStopped(false); setPollAttempt(0); }}
    onRetryFailed={retryFailed}
    onChooseNew={chooseNew} onBack={saved ? back : null} onReset={resetInvalid ? reset : null}
    onRetryStorage={storageReadFailed ? restore : null} />;
}

export default function StorylineIngest(props) {
  return <><Head><title>Analyse a filing | Deal Storylines</title></Head>
    <ProductNavigation pathname="/storylines/admin/storyline-ingest" jobId={props.linkedJobId || null} privateTools />
    <StorylineIngestContent {...props} /></>;
}
