import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import styles from './storyline-analysis.module.css';
import pageServer from '../../lib/server/ordinary-analysis-page.js';
import { OrdinaryDraftView } from '../../components/storylines/OrdinaryDraftView.js';
import analysisClient from '../../lib/client/ordinary-analysis-client.js';
import intakeClient from '../../lib/client/ordinary-source-intake-client.js';

const { pollDelay, loadOrdinaryEvidence, retryFailedJob } = analysisClient;
const { MAX_POLLS, getBrowserStorage, readStoredIntakeRequest, persistNewIntakeRequest, removeStoredIntakeRequest,
  sourceChoicesResponse, createIntakeFetcher, pollIntakeRequest } = intakeClient;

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
  if (error?.message === 'ORDINARY_SOURCE_INTAKE_BROWSER_IDENTITY_UNAVAILABLE') {
    return 'The browser could not verify the request identity. No new request was created.';
  }
  return saved?.intake_id ? 'Saved progress could not be verified. No new request was created.'
    : 'The submission result is uncertain. Retry the same saved request.';
}

export function IntakePageView({ selections, selectionKey, sourceUrl, saved, intake, analysisJob,
  recoveryHistory = [], message, error, choicesError, busy, stopped, storageReady, editingNew,
  onSelection, onUrl, onStart, onCheck, onRetryFailed, onChooseNew, onBack, onReset,
  onRetryStorage }) {
  const locked = saved !== null && !editingNew;
  const configured = selections.some(row => row.source_selection_key === selectionKey);
  const canStart = storageReady && configured && !locked && !busy;
  const canReplace = ['SOURCE_UNSUPPORTED', 'FAILED'].includes(intake?.status)
    || analysisJob?.status === 'FAILED';
  return <main className={styles.page}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Private lawyer workspace</p>
      <h1>Analyse a filing</h1>
      <nav className={styles.navigation} aria-label="Analysis pages">
        <Link prefetch={false} href="/admin/storyline-analysis">Use the prepared source</Link>
      </nav>
    </header>
    <section className={`${styles.card}${error ? ` ${styles.error}` : ''}`}>
      <form onSubmit={event => { event.preventDefault(); onStart(); }}>
        <div className={styles.field}>
          <label htmlFor="filing-source">Deal and source</label>
          <select id="filing-source" value={selectionKey} disabled={locked || busy || !storageReady}
            required onChange={event => onSelection(event.target.value)}>
            <option value="" disabled>Choose a source</option>
            {selectionKey && !configured && <option value={selectionKey}>Saved source</option>}
            {selections.map(row => <option key={row.source_selection_key}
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
          {canStart && <button type="submit">Analyse filing</button>}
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

function IntakeResult({ scopeView, jobId, title, onChooseNew }) {
  const lifetime = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [jobId]);
  return <>
    <nav className={styles.resultNavigation} aria-label="Analysis pages">
      <Link prefetch={false} href="/admin/storyline-analysis">Use the prepared source</Link>
      <button type="button" onClick={onChooseNew}>Analyse another filing</button>
    </nav>
    <OrdinaryDraftView jobId={jobId} scopeView={scopeView} navigation={null} displayTitle={title}
      evidenceLoader={({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({ jobId, readScope,
        evidenceSpanId, fetcher: createIntakeFetcher({ signal: lifetime.current?.signal }) })} />
  </>;
}

export async function getServerSideProps(context) {
  return pageServer.resolveOrdinaryAnalysisPage(context);
}

export default function StorylineIngest({ unavailable }) {
  const [selections, setSelections] = useState([]);
  const [selectionKey, setSelectionKey] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [saved, setSaved] = useState(null);
  const [intake, setIntake] = useState(null);
  const [analysisJob, setAnalysisJob] = useState(null);
  const [recoveryHistory, setRecoveryHistory] = useState([]);
  const [scopeView, setScopeView] = useState(null);
  const [message, setMessage] = useState('Choose a source and filing.');
  const [error, setError] = useState('');
  const [choicesError, setChoicesError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageReadFailed, setStorageReadFailed] = useState(false);
  const [resetInvalid, setResetInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [editingNew, setEditingNew] = useState(false);
  const recoveryRequest = useRef(null);

  useEffect(() => () => recoveryRequest.current?.abort(), []);

  const restore = useCallback(() => {
    try {
      const restored = readStoredIntakeRequest(getBrowserStorage());
      setSaved(restored); setStorageReady(true); setStorageReadFailed(false); setResetInvalid(false);
      setError(''); setStopped(false); setPollAttempt(0); setEditingNew(false);
      setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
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
        const response = await createIntakeFetcher({ signal: controller.signal })(
          '/api/storylines/source-intakes', { credentials: 'same-origin' });
        if (response.status !== 200) throw new Error();
        const rows = sourceChoicesResponse(await response.json());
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
        setScopeView(result.scopeView); setMessage(result.message);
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
    let next;
    try { next = persistNewIntakeRequest(getBrowserStorage(),
      { source_selection_key: selectionKey, source_url: sourceUrl }); }
    catch (failure) { setError(browserErrorMessage(failure, null)); return; }
    setSaved(next); setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
    setError(''); setStopped(false); setPollAttempt(0); setEditingNew(false);
    setMessage('Submitting your saved request.');
  }
  function reset() {
    if (!resetInvalid) return;
    try { removeStoredIntakeRequest(getBrowserStorage()); }
    catch { setError('Saved browser state could not be reset. No new request was created.'); return; }
    setSaved(null); setIntake(null); setAnalysisJob(null); setRecoveryHistory([]); setScopeView(null);
    setStorageReady(true); setResetInvalid(false); setError(''); setStopped(false); setPollAttempt(0);
    setMessage('Choose a source and filing.');
  }
  function chooseNew() {
    setEditingNew(true); setStopped(true); setError('');
    setSelectionKey(selections[0]?.source_selection_key || ''); setSourceUrl('');
    setMessage('Choose a filing for a new analysis. Your previous request stays saved until you submit.');
  }
  function back() {
    setEditingNew(false); setSelectionKey(saved.source_selection_key); setSourceUrl(saved.source_url);
    setError(''); setStopped(false); setPollAttempt(0);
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
  if (scopeView && !editingNew) return <IntakeResult scopeView={scopeView}
    jobId={analysisJob.ordinary_analysis_job_id} onChooseNew={chooseNew}
    title={selections.find(row => row.source_selection_key === saved.source_selection_key)?.label || 'Saved filing analysis'} />;
  return <IntakePageView selections={selections} selectionKey={selectionKey} sourceUrl={sourceUrl}
    saved={saved} intake={intake} analysisJob={analysisJob} recoveryHistory={recoveryHistory}
    message={message} error={error}
    choicesError={choicesError} busy={busy} stopped={stopped} storageReady={storageReady}
    editingNew={editingNew} onSelection={setSelectionKey} onUrl={setSourceUrl} onStart={start}
    onCheck={() => { setError(''); setStopped(false); setPollAttempt(0); }}
    onRetryFailed={retryFailed}
    onChooseNew={chooseNew} onBack={saved ? back : null} onReset={resetInvalid ? reset : null}
    onRetryStorage={storageReadFailed ? restore : null} />;
}
