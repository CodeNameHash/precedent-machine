'use strict';

const { assertLawyerFactPublicProjection }
  = require('../storylines/ordinary-lawyer-fact-public-contract');

const { assertOrdinaryDraftDiagnostics } = require('../storylines/ordinary-draft-diagnostics-public');
const { isValidPublicReferenceFollowup }
  = require('../storylines/public-reference-followup');
const { decodeOrdinaryAnalysisDraftPage }
  = require('./ordinary-analysis-draft-pages');
const { validCandidateExclusionPublic } = require('./candidate-exclusion-public');
const { projectScopedDealOverview } = require('../storylines/scoped-deal-overview');
const { validChronologicalLaterRevisions }
  = require('./ordinary-chronological-account-contract');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const LINKED_CURSOR = /^linked-proposals-page-cursor:[a-f0-9]{64}$/;
const ACCOUNT_CURSOR = /^ordinary-chronological-account-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_CURSOR = /^ordinary-chronological-occurrence-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const ACCOUNT_ID = /^ordinary-chronological-account:[a-f0-9]{64}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const REVIEWED_SNAPSHOT_ID = /^reviewed-snapshot:[a-f0-9]{64}$/;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const RECOVERY_STORAGE_KEY = 'storylines:ordinary-analysis-recovery:v1';
const RECOVERY_STORAGE_SCHEMA = 'storylines-ordinary-analysis-recovery-browser-request/1.0.0';
const WORKER_HEALTH_STATES = new Set([
  'AVAILABLE', 'OFFLINE', 'BUDGET_EXHAUSTED', 'RECOVERY_REQUIRED', 'SAFE_STOPPED'
]);

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function containsPrivateReviewKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivateReviewKey);
  const privateKeys = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
    'receipt', 'receipt_id', 'request_binding', 'binding', 'directory', 'model_runs',
    'raw_response', 'stdout', 'stderr']);
  return Object.entries(value).some(([key, child]) => privateKeys.has(key)
    || containsPrivateReviewKey(child));
}

function pollDelay(attempt) {
  return [1000, 2000, 4000, 8000][attempt] || 15000;
}

function workerHealthTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function workerHealthResponse(body) {
  const timestampsAbsent = body?.checked_at === null && body?.expires_at === null;
  const timestampsValid = workerHealthTimestamp(body?.checked_at)
    && workerHealthTimestamp(body?.expires_at)
    && Date.parse(body.expires_at) > Date.parse(body.checked_at);
  const countsAbsent = body?.total_durable_reserved_calls === null
    && body?.absolute_call_ceiling === null;
  const countsValid = Number.isSafeInteger(body?.total_durable_reserved_calls)
    && body.total_durable_reserved_calls >= 0
    && Number.isSafeInteger(body?.absolute_call_ceiling)
    && body.absolute_call_ceiling >= body.total_durable_reserved_calls;
  const stopReason = body?.stop_reason;
  const safeStopReason = typeof stopReason === 'string'
    && /^[A-Z][A-Z0-9_]{0,63}$/.test(stopReason);
  if (!exactKeys(body, ['schema', 'status', 'checked_at', 'expires_at',
    'total_durable_reserved_calls', 'absolute_call_ceiling', 'stop_reason'])
    || body.schema !== 'storylines-ordinary-analysis-worker-health-public/1.0.0'
    || !WORKER_HEALTH_STATES.has(body.status)
    || (!(body.status === 'OFFLINE' && timestampsAbsent) && !timestampsValid)
    || (!countsAbsent && !countsValid)
    || (body.status === 'AVAILABLE' && stopReason !== null)
    || (body.status === 'BUDGET_EXHAUSTED'
      && (!safeStopReason
        || body.total_durable_reserved_calls !== body.absolute_call_ceiling))
    || (['RECOVERY_REQUIRED', 'SAFE_STOPPED'].includes(body.status)
      && !safeStopReason)
    || (body.status === 'OFFLINE' && stopReason !== null
      && !safeStopReason)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_HEALTH_UNAVAILABLE');
  }
  return structuredClone(body);
}

async function loadOrdinaryAnalysisWorkerHealth({ fetcher = fetch } = {}) {
  let response;
  let body;
  try {
    response = await fetcher('/api/storylines/analysis-worker-health', {
      credentials: 'same-origin'
    });
    body = await response.json();
  } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_HEALTH_UNAVAILABLE');
  }
  if (!response.ok || response.status !== 200) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_HEALTH_UNAVAILABLE');
  }
  return workerHealthResponse(body);
}

function recoveryStorageKey(ordinarySourceIntakeId) {
  if (!/^ordinary-source-intake:[a-f0-9]{64}$/.test(ordinarySourceIntakeId || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_INVALID');
  }
  return `${RECOVERY_STORAGE_KEY}:${ordinarySourceIntakeId}`;
}

function statusMessage(job) {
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
    || body.selections.length === 0 || body.selections.length > 100
    || body.selections.some(row => !exactKeys(row, ['selection_key', 'label'])
      || !SAFE_NAME.test(row.selection_key || '') || typeof row.label !== 'string'
      || !row.label.trim() || row.label.length > 160 || /[\u0000-\u001f\u007f]/.test(row.label))
    || new Set(body.selections.map(row => row.selection_key)).size !== body.selections.length) {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_RESPONSE_INVALID');
  }
  return structuredClone(body.selections);
}

function jobResponse(body, expectedId = null) {
  const retry = Object.hasOwn(body || {}, 'retry_of_job_id');
  if (!exactKeys(body, ['ordinary_analysis_job_id', 'selection_key', 'status', 'version',
    'created_at', 'updated_at', 'outcome', ...(retry ? ['retry_of_job_id'] : [])])
    || !JOB_ID.test(body.ordinary_analysis_job_id || '')
    || (retry && !JOB_ID.test(body.retry_of_job_id || ''))
    || (expectedId && body.ordinary_analysis_job_id !== expectedId)
    || !SAFE_NAME.test(body.selection_key || '')
    || !['QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(body.status)
    || !Number.isSafeInteger(body.version) || body.version < 0) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RESPONSE_INVALID');
  }
  return body;
}

async function loadRecoveryChain(request, fetcher = fetch) {
  if (!request || !JOB_ID.test(request.root_job_id || '')
    || !SAFE_NAME.test(request.selection_key || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  const response = await fetcher(`/api/storylines/analysis-jobs?root_job_id=${
    encodeURIComponent(request.root_job_id)}`, { credentials: 'same-origin' });
  const body = await response.json();
  if (!response.ok || !exactKeys(body, ['jobs']) || !Array.isArray(body.jobs)
    || body.jobs.length < 1 || body.jobs.length > 17) {
    throw new Error('ORDINARY_ANALYSIS_JOB_UNAVAILABLE');
  }
  const jobs = body.jobs.map((job, index) => jobResponse(job,
    index === 0 ? request.root_job_id : null));
  if (jobs.some(job => job.selection_key !== request.selection_key)
    || jobs.slice(1).some((job, index) => job.retry_of_job_id
      !== jobs[index].ordinary_analysis_job_id)) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  return jobs;
}

function recoveryIntent(storage, ordinarySourceIntakeId, failedJobId, nonceFactory) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || typeof storage.removeItem !== 'function' || typeof nonceFactory !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE');
  }
  const storageKey = recoveryStorageKey(ordinarySourceIntakeId);
  let existing;
  try { existing = storage.getItem(storageKey); } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE');
  }
  if (existing !== null) {
    let parsed;
    try { parsed = JSON.parse(existing); } catch {
      throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STATE_INVALID');
    }
    if (exactKeys(parsed, ['schema', 'ordinary_source_intake_id', 'failed_job_id', 'request_nonce'])
      && parsed.schema === RECOVERY_STORAGE_SCHEMA
      && parsed.ordinary_source_intake_id === ordinarySourceIntakeId
      && parsed.failed_job_id === failedJobId && UUID.test(parsed.request_nonce || '')) return parsed;
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STATE_INVALID');
  }
  let nonce;
  try { nonce = nonceFactory(); } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_IDENTITY_UNAVAILABLE');
  }
  if (!UUID.test(nonce || '')) throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_IDENTITY_UNAVAILABLE');
  const intent = { schema: RECOVERY_STORAGE_SCHEMA,
    ordinary_source_intake_id: ordinarySourceIntakeId, failed_job_id: failedJobId,
    request_nonce: nonce };
  try {
    storage.setItem(storageKey, JSON.stringify(intent));
    if (storage.getItem(storageKey) !== JSON.stringify(intent)) throw new Error();
  } catch { throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE'); }
  return intent;
}

function clearConfirmedRecoveryIntent(storage, ordinarySourceIntakeId, jobs) {
  const storageKey = recoveryStorageKey(ordinarySourceIntakeId);
  let text;
  try { text = storage.getItem(storageKey); } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE');
  }
  if (text === null) return;
  let intent;
  try { intent = JSON.parse(text); } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STATE_INVALID');
  }
  if (!exactKeys(intent, ['schema', 'ordinary_source_intake_id', 'failed_job_id', 'request_nonce'])
    || intent.schema !== RECOVERY_STORAGE_SCHEMA || !UUID.test(intent.request_nonce || '')
    || !JOB_ID.test(intent.failed_job_id || '')
    || !/^ordinary-source-intake:[a-f0-9]{64}$/.test(intent.ordinary_source_intake_id || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STATE_INVALID');
  }
  if (!jobs.some(job => job.retry_of_job_id === intent.failed_job_id)) return;
  try {
    if (storage.getItem(storageKey) === text) storage.removeItem(storageKey);
  } catch { throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE'); }
}

async function retryFailedJob({ ordinarySourceIntakeId, failedJobId, storage,
  nonceFactory = () => globalThis.crypto.randomUUID(), fetcher = fetch }) {
  if (!/^ordinary-source-intake:[a-f0-9]{64}$/.test(ordinarySourceIntakeId || '')
    || !JOB_ID.test(failedJobId || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_INVALID');
  }
  const intent = recoveryIntent(storage, ordinarySourceIntakeId, failedJobId, nonceFactory);
  const response = await fetcher('/api/storylines/analysis-jobs', { method: 'POST',
    credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'RETRY_FAILED',
      ordinary_source_intake_id: ordinarySourceIntakeId,
      failed_job_id: failedJobId, request_nonce: intent.request_nonce }) });
  const body = await response.json();
  if (!response.ok) throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_UNAVAILABLE');
  const job = jobResponse(body);
  const expectedSelectionKey = `intake/${ordinarySourceIntakeId.split(':')[1]}`;
  if (job.retry_of_job_id !== failedJobId || job.selection_key !== expectedSelectionKey) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  try {
    const storageKey = recoveryStorageKey(ordinarySourceIntakeId);
    if (storage.getItem(storageKey) === JSON.stringify(intent)) {
      storage.removeItem(storageKey);
    }
  } catch { throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_STORAGE_UNAVAILABLE'); }
  return job;
}

async function loadSavedJob(request, fetcher = fetch) {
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

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function samePublicJob(left, right) {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

async function loadJobById(jobId, fetcher) {
  if (!JOB_ID.test(jobId || '')) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  const response = await fetcher(`/api/storylines/analysis-jobs?job_id=${
    encodeURIComponent(jobId)}`, { credentials: 'same-origin' });
  let body;
  try { body = await response.json(); } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_UNAVAILABLE');
  }
  if (!response.ok || response.status !== 200) throw new Error('ORDINARY_ANALYSIS_JOB_UNAVAILABLE');
  return jobResponse(body, jobId);
}

async function loadLinkedAnalysis(input, fetcher = fetch) {
  if (!exactKeys(input, ['job_id', ...(input?.draft_page ? ['draft_page'] : [])])
    || (input.draft_page !== undefined && input.draft_page !== true)
    || !JOB_ID.test(input.job_id || '')
    || typeof fetcher !== 'function') throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  const ancestors = [];
  const seen = new Set();
  let cursor = input.job_id;
  let selectionKey = null;
  for (let depth = 0; depth < 17; depth += 1) {
    if (seen.has(cursor)) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
    seen.add(cursor);
    const job = await loadJobById(cursor, fetcher);
    if (selectionKey === null) selectionKey = job.selection_key;
    if (job.selection_key !== selectionKey) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
    ancestors.push(job);
    if (!job.retry_of_job_id) break;
    if (depth === 16) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
    cursor = job.retry_of_job_id;
  }
  const root = ancestors[ancestors.length - 1];
  if (root.retry_of_job_id) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  const history = await loadRecoveryChain({ root_job_id: root.ordinary_analysis_job_id,
    selection_key: selectionKey }, fetcher);
  const historyIds = history.map(job => job.ordinary_analysis_job_id);
  if (history[0].retry_of_job_id || new Set(historyIds).size !== historyIds.length) {
    throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  }
  const linked = history.find(job => job.ordinary_analysis_job_id === input.job_id);
  if (!linked) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
  for (const ancestor of ancestors) {
    const current = history.find(job =>
      job.ordinary_analysis_job_id === ancestor.ordinary_analysis_job_id);
    if (!current) throw new Error('ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
    if (!samePublicJob(current, ancestor)) {
      const sameIdentity = current.ordinary_analysis_job_id === ancestor.ordinary_analysis_job_id
        && current.selection_key === ancestor.selection_key
        && (current.retry_of_job_id || null) === (ancestor.retry_of_job_id || null);
      throw new Error(sameIdentity ? 'ORDINARY_ANALYSIS_JOB_RECHECK_REQUIRED'
        : 'ORDINARY_ANALYSIS_JOB_SCOPE_MISMATCH');
    }
  }
  const job = history[history.length - 1];
  let scopeView = null;
  let draftPage = null;
  let resultPending = false;
  if (job.status === 'READY') {
    if (input.draft_page) {
      draftPage = await loadOrdinaryDraftPage({ jobId: job.ordinary_analysis_job_id, fetcher });
      if (draftPage.status === 'pending') return { linked_job_id: input.job_id,
        root_job_id: root.ordinary_analysis_job_id, selection_key: selectionKey, job,
        recovery_history: history, scope_view: null, draft_page: null, result_pending: true };
      assertOrdinaryDraftPageMatchesJob(draftPage, job);
      return { linked_job_id: input.job_id, root_job_id: root.ordinary_analysis_job_id,
        selection_key: selectionKey, job, recovery_history: history, scope_view: null,
        draft_page: draftPage, result_pending: false };
    }
    const response = await fetcher(`/api/storylines/analysis-result?job_id=${
      encodeURIComponent(job.ordinary_analysis_job_id)}`, { credentials: 'same-origin' });
    let body;
    try { body = await response.json(); } catch {
      throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
    }
    const result = decodeResultResponse(response.status, body, job.ordinary_analysis_job_id);
    const diagnostics = result.status === 'ready' ? result.result.diagnostics : null;
    const expectedAuditId = job.outcome?.candidate_source_audit_id;
    if (result.status === 'ready' && (result.analysis_run_id !== job.outcome.analysis_run_id
      || result.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
      || (expectedAuditId && !diagnostics)
      || (diagnostics && diagnostics.candidate_source_audit_id !== expectedAuditId))) {
      throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
    }
    scopeView = result.status === 'ready' ? result.result : null;
    resultPending = result.status === 'pending';
  }
  return { linked_job_id: input.job_id, root_job_id: root.ordinary_analysis_job_id,
    selection_key: selectionKey, job, recovery_history: history,
    scope_view: scopeView, result_pending: resultPending };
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

function readyResult(body, expectedId) {
  const hasDiagnostics = body?.result && Object.hasOwn(body.result, 'diagnostics');
  const hasReferenceFollowup = body?.result && Object.hasOwn(body.result, 'reference_followup');
  const hasExclusions = body?.result && Object.hasOwn(body.result, 'candidate_exclusions');
  if (!exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expectedId || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(body.result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', ...(hasDiagnostics ? ['diagnostics'] : []),
      ...(hasReferenceFollowup ? ['reference_followup'] : []),
      ...(hasExclusions ? ['candidate_exclusions', 'semantic_coverage'] : [])])
    || body.result.schema !== 'storylines-read-scope/1.0.0'
    || !exactKeys(body.result.read_scope, ['analysis_run_id'])
    || body.result.scope_kind !== 'ANALYSIS_RUN'
    || body.result?.read_scope?.analysis_run_id !== body.analysis_run_id
    || body.result.analysis_snapshot_id !== body.analysis_snapshot_id
    || body.result.status !== 'ready' || body.result.release !== null
    || !Array.isArray(body.result.facts) || body.result.facts.length !== 0
    || !Array.isArray(body.result.proposals) || !Array.isArray(body.result.evidence_span_ids)
    || !validCandidateExclusionPublic(body.result)
    || (hasReferenceFollowup
      && !isValidPublicReferenceFollowup(body.result.reference_followup, body.result))) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
  }
  if (hasDiagnostics) {
    try { assertOrdinaryDraftDiagnostics(body.result.diagnostics, body.result); }
    catch { throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID'); }
  }
  return body;
}

function decodeResultResponse(status, body, expectedId) {
  if (status === 202) return pendingResult(body, expectedId);
  if (status === 200) return readyResult(body, expectedId);
  throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
}

async function loadOrdinaryDraftPage({ jobId, cursor = null, fetcher = fetch }) {
  if (!JOB_ID.test(jobId || '') || (cursor !== null
    && !/^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/.test(cursor))) {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID');
  }
  const query = new URLSearchParams({ job_id: jobId, draft_page: '1',
    ...(cursor ? { cursor } : {}) });
  const response = await fetcher(`/api/storylines/analysis-result?${query}`, {
    credentials: 'same-origin'
  });
  let body;
  try { body = await response.json(); } catch {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID');
  }
  if (response.status === 202) return pendingResult(body, jobId);
  return decodeOrdinaryAnalysisDraftPage(response.status, body, jobId);
}

function validChronologicalTiming(value) {
  return exactKeys(value, ['state', 'field', 'label', 'sort_key'])
    && ['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED'].includes(value.state)
    && (value.field === null || typeof value.field === 'string')
    && typeof value.label === 'string'
    && (value.state === 'EXACT_DATE'
      ? validChronologicalIsoDate(value.sort_key) : value.sort_key === null);
}

function validChronologicalIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}

function validChronologicalCoverage(value) {
  return exactKeys(value, ['status', 'source_gaps_present', 'source_scope', 'qualification'])
    && typeof value.status === 'string' && value.status.length > 0
    && typeof value.source_gaps_present === 'boolean'
    && (value.source_scope === null || value.source_scope
      && typeof value.source_scope === 'object' && !Array.isArray(value.source_scope))
    && ['UNQUALIFIED_DRAFT', 'REVIEWED_RELEASE'].includes(value.qualification);
}

function validChronologicalSummary(row) {
  return exactKeys(row, ['occurrence_id', 'timing', 'record_count', 'concept_id',
    'heading', 'lead', 'qualifiers', 'summary_requires_details', 'evidence_count',
    'later_revision_count', 'review_states', 'qualifications', 'automation_outcomes'])
    && OCCURRENCE_ID.test(row.occurrence_id || '') && validChronologicalTiming(row.timing)
    && Number.isSafeInteger(row.record_count) && row.record_count > 0
    && typeof row.concept_id === 'string' && row.concept_id.length > 0
    && typeof row.heading === 'string' && row.heading.length > 0
    && (row.lead === null || typeof row.lead === 'string')
    && Array.isArray(row.qualifiers) && row.qualifiers.every(item =>
      exactKeys(item, ['field', 'text']) && typeof item.field === 'string'
        && typeof item.text === 'string')
    && typeof row.summary_requires_details === 'boolean'
    && Number.isSafeInteger(row.evidence_count) && row.evidence_count >= 0
    && Number.isSafeInteger(row.later_revision_count) && row.later_revision_count >= 0
    && [row.review_states, row.qualifications, row.automation_outcomes]
      .every(items => Array.isArray(items) && items.every(item => typeof item === 'string'));
}

function validChronologicalRecord(row, occurrenceId) {
  const omitted = row?.inspection_required === true;
  const keys = ['record_id', 'record_kind', 'concept_id', 'occurrence_id',
    'selected_revision_id', 'review_state', 'qualification', 'exception_state',
    'automation_outcome', 'value', 'evidence_span_ids', 'later_revisions',
    ...(omitted ? ['inspection_required'] : [])];
  return exactKeys(row, keys) && PUBLIC_ID.test(row.record_id || '')
    && PUBLIC_ID.test(row.selected_revision_id || '') && row.occurrence_id === occurrenceId
    && ['DRAFT_PROPOSAL', 'REVIEWED_FACT', 'LAWYER_AUTHORED_FACT'].includes(row.record_kind)
    && typeof row.concept_id === 'string' && row.concept_id.length > 0
    && (row.review_state === null || typeof row.review_state === 'string')
    && (row.qualification === null || typeof row.qualification === 'string')
    && (row.exception_state === null || typeof row.exception_state === 'string')
    && (row.automation_outcome === null || typeof row.automation_outcome === 'string')
    && (omitted ? row.value === null : row.value && typeof row.value === 'object'
      && !Array.isArray(row.value))
    && Array.isArray(row.evidence_span_ids)
    && row.evidence_span_ids.every(id => PUBLIC_ID.test(id || ''))
    && Array.isArray(row.later_revisions)
    && (omitted ? row.later_revisions.length === 0
      : validChronologicalLaterRevisions(row.later_revisions, row.record_id,
        row.occurrence_id, row.selected_revision_id));
}

function chronologicalAccountPage(status, body, expectedId, expectedOccurrenceId = null,
  expectedCursor = null, expectedAccountId = null, expectedReleaseId = null) {
  const result = body?.result;
  const page = result?.schema === 'storylines-ordinary-chronological-account-page/1.0.0';
  const detail = result?.schema === 'storylines-ordinary-chronological-occurrence-page/1.0.0';
  if (status !== 200 || !exactKeys(body, ['status', 'ordinary_analysis_job_id',
    'analysis_run_id', 'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expectedId || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '') || (!page && !detail)
    || !ACCOUNT_ID.test(result.ordinary_chronological_account_id || '')
    || (expectedAccountId !== null
      && result.ordinary_chronological_account_id !== expectedAccountId)
    || result.analysis_snapshot_id !== body.analysis_snapshot_id
    || !result.read_scope || typeof result.read_scope !== 'object'
    || Array.isArray(result.read_scope) || containsPrivateReviewKey(result)
    || (expectedReleaseId === null
      ? !exactKeys(result.read_scope, ['analysis_run_id'])
        || result.read_scope.analysis_run_id !== body.analysis_run_id
      : !exactKeys(result.read_scope, ['storyline_release_id'])
        || result.read_scope.storyline_release_id !== expectedReleaseId)
    || !Number.isSafeInteger(result.start_ordinal) || result.start_ordinal < 0
    || result.cursor !== expectedCursor
    || (result.cursor === null) !== (result.start_ordinal === 0)
    || !Array.isArray(page ? result.occurrences : result.records)
    || (result.cursor !== null && !(page ? ACCOUNT_CURSOR : OCCURRENCE_CURSOR)
      .test(result.cursor || ''))
    || (result.next_cursor !== null && !(page ? ACCOUNT_CURSOR : OCCURRENCE_CURSOR)
      .test(result.next_cursor || ''))
    || (page && (!exactKeys(result, ['schema', 'ordinary_chronological_account_id',
      'scope_kind', 'read_scope', 'transaction_id', 'analysis_snapshot_id', 'coverage',
      'total_occurrences', 'total_records', 'start_ordinal', 'cursor', 'occurrences',
      'next_cursor']) || expectedOccurrenceId !== null
      || !Number.isSafeInteger(result.total_occurrences) || result.total_occurrences < 0
      || !Number.isSafeInteger(result.total_records) || result.total_records < 0
      || !validChronologicalCoverage(result.coverage)
      || result.start_ordinal + result.occurrences.length > result.total_occurrences
      || (result.next_cursor === null) !== (result.start_ordinal + result.occurrences.length
        === result.total_occurrences)
      || result.occurrences.some(row => !validChronologicalSummary(row))
      || new Set(result.occurrences.map(row => row.occurrence_id)).size
        !== result.occurrences.length))
    || (detail && (!exactKeys(result, ['schema', 'ordinary_chronological_account_id',
      'analysis_snapshot_id', 'read_scope', 'occurrence_id', 'timing', 'total_records',
      'start_ordinal', 'cursor', 'records', 'next_cursor'])
      || result.occurrence_id !== expectedOccurrenceId
      || !validChronologicalTiming(result.timing)
      || !Number.isSafeInteger(result.total_records) || result.total_records < 1
      || result.records.length < 1
      || result.records.some(row => !validChronologicalRecord(row, result.occurrence_id))
      || new Set(result.records.map(row => row.record_id)).size !== result.records.length
      || result.start_ordinal + result.records.length > result.total_records
      || (result.next_cursor === null) !== (result.start_ordinal + result.records.length
        === result.total_records)))
    || new TextEncoder().encode(JSON.stringify(result)).byteLength > 250000) {
    throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  }
  return body;
}

async function loadOrdinaryChronologicalAccountPage({ jobId, cursor = null,
  occurrenceId = null, accountId = null, storylineReleaseId = null, fetcher = fetch }) {
  if (!JOB_ID.test(jobId || '') || (occurrenceId !== null && !OCCURRENCE_ID.test(occurrenceId))
    || (accountId !== null && !ACCOUNT_ID.test(accountId))
    || (storylineReleaseId !== null && !RELEASE_ID.test(storylineReleaseId))
    || (cursor !== null && !(occurrenceId === null ? ACCOUNT_CURSOR : OCCURRENCE_CURSOR)
      .test(cursor))) throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  const query = new URLSearchParams({ job_id: jobId, account_page: '1',
    ...(storylineReleaseId === null ? {} : { storyline_release_id: storylineReleaseId }),
    ...(occurrenceId === null ? {} : { occurrence_id: occurrenceId }),
    ...(cursor === null ? {} : { account_cursor: cursor }) });
  const response = await fetcher('/api/storylines/analysis-result?' + query,
    { credentials: 'same-origin' });
  let body;
  try { body = await response.json(); } catch {
    throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  }
  return chronologicalAccountPage(response.status, body, jobId, occurrenceId, cursor,
    accountId, storylineReleaseId);
}

function containsPrivateLinkedKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivateLinkedKey);
  const keys = new Set(['activated_by', 'batch_ids', 'binding', 'directory', 'model_runs',
    'prompt', 'published_by', 'raw_response', 'receipt', 'receipt_id', 'request',
    'request_binding', 'response', 'reviewer_id', 'sealed_by', 'stderr', 'stdout',
    'verified_artifact']);
  return Object.entries(value).some(([key, child]) => keys.has(key)
    || containsPrivateLinkedKey(child));
}

function linkedProposalPage(body, expected) {
  const result = body?.result;
  const rowValid = row => exactKeys(row, ['relation', 'references', 'proposal',
    'relation_revisions', 'diagnostic'])
    && ['STATED_REFERENCED_PROPOSAL', 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID']
      .includes(row.relation)
    && Array.isArray(row.references) && row.references.length > 0
    && CANDIDATE_ID.test(row.proposal?.candidate_id || '')
    && typeof row.proposal.concept_id === 'string'
    && row.proposal.value && typeof row.proposal.value === 'object'
    && !Array.isArray(row.proposal.value) && row.proposal.review_state === 'PROPOSED'
    && Array.isArray(row.proposal.revisions) && Array.isArray(row.proposal.evidence_span_ids)
    && Array.isArray(row.relation_revisions)
    && row.proposal.evidence_span_ids.every(id => EVIDENCE_ID.test(id || ''))
    && row.proposal.revisions.every(revision => REVISION_ID.test(revision?.revision_id || '')
      && revision.candidate_id === row.proposal.candidate_id
      && revision.proposed_value && typeof revision.proposed_value === 'object'
      && !Array.isArray(revision.proposed_value) && revision.review_state === 'PROPOSED')
    && row.relation_revisions.every(revision => row.proposal.revisions.some(saved =>
      JSON.stringify(saved) === JSON.stringify(revision)))
    && (row.relation === 'STATED_REFERENCED_PROPOSAL'
      ? row.relation_revisions.length === 0
      : row.relation_revisions.length > 0
        && new Set(row.relation_revisions.map(revision => revision.revision_id)).size
          === row.relation_revisions.length
        && row.relation_revisions.every(revision => row.references.some(reference =>
          reference.owner_revision_id === revision.revision_id)))
    && (row.diagnostic === null || row.diagnostic?.candidate_id === row.proposal.candidate_id)
    && row.references.every(reference => exactKeys(reference, ['owner_candidate_id',
      'owner_revision_id', 'kind', 'candidate_id', 'concept_id', 'evidence_span_id'])
      && CANDIDATE_ID.test(reference.owner_candidate_id || '')
      && REVISION_ID.test(reference.owner_revision_id || '')
      && reference.kind === 'CANDIDATE'
      && reference.candidate_id === result.referenced_candidate_id
      && reference.concept_id === 'bid.proposal'
      && EVIDENCE_ID.test(reference.evidence_span_id || '')
      && (row.relation === 'STATED_REFERENCED_PROPOSAL'
        ? reference.owner_candidate_id === result.anchor_candidate_id
          && reference.owner_revision_id === result.stated_revision_id
        : reference.owner_candidate_id === row.proposal.candidate_id
          && row.relation_revisions.some(revision =>
            revision.revision_id === reference.owner_revision_id)));
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 250000
    || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
      'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expected.jobId
    || !RUN_ID.test(body.analysis_run_id || '')
    || body.analysis_snapshot_id !== expected.analysisSnapshotId
    || !exactKeys(result, ['schema', 'ordinary_analysis_job_id', 'read_scope', 'analysis_snapshot_id',
      'anchor_candidate_id', 'stated_revision_id', 'referenced_candidate_id',
      'total_rows', 'start_ordinal', 'cursor', 'rows', 'next_cursor'])
    || result.schema !== 'storylines-linked-proposals-page/1.0.0'
    || result.ordinary_analysis_job_id !== expected.jobId
    || !exactKeys(result.read_scope, ['analysis_run_id'])
    || result.read_scope.analysis_run_id !== body.analysis_run_id
    || result.analysis_snapshot_id !== expected.analysisSnapshotId
    || result.anchor_candidate_id !== expected.anchorCandidateId
    || result.stated_revision_id !== expected.statedRevisionId
    || result.referenced_candidate_id !== expected.referencedCandidateId
    || !Number.isSafeInteger(result.total_rows) || result.total_rows < 1
    || !Number.isSafeInteger(result.start_ordinal) || result.start_ordinal < 0
    || !Array.isArray(result.rows) || result.rows.length < 1
    || result.rows.length > 25
    || new Set(result.rows.map(row => row?.proposal?.candidate_id)).size !== result.rows.length
    || result.start_ordinal + result.rows.length > result.total_rows
    || (result.cursor !== null && !LINKED_CURSOR.test(result.cursor || ''))
    || result.cursor !== expected.cursor
    || (result.next_cursor !== null && !LINKED_CURSOR.test(result.next_cursor || ''))
    || (result.start_ordinal + result.rows.length < result.total_rows
      ? result.next_cursor === null : result.next_cursor !== null)
    || result.rows.some(row => !rowValid(row))
    || (result.start_ordinal === 0
      ? result.rows[0].relation !== 'STATED_REFERENCED_PROPOSAL'
        || result.rows[0].proposal.candidate_id !== result.referenced_candidate_id
      : result.rows.some(row => row.relation !== 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID'))
    || result.rows.slice(result.start_ordinal === 0 ? 1 : 0)
      .some(row => row.proposal.candidate_id === result.referenced_candidate_id)
    || containsPrivateLinkedKey(result)) {
    throw new Error('ORDINARY_ANALYSIS_LINKED_PROPOSALS_NOT_VERIFIED');
  }
  return result;
}

async function loadOrdinaryLinkedProposals({ jobId, analysisSnapshotId, anchorCandidateId,
  statedRevisionId, referencedCandidateId, cursor = null, fetcher = fetch }) {
  if (!JOB_ID.test(jobId || '') || !SNAPSHOT_ID.test(analysisSnapshotId || '')
    || !CANDIDATE_ID.test(anchorCandidateId || '') || !REVISION_ID.test(statedRevisionId || '')
    || !CANDIDATE_ID.test(referencedCandidateId || '')
    || (cursor !== null && !LINKED_CURSOR.test(cursor || '')) || typeof fetcher !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_LINKED_PROPOSALS_NOT_VERIFIED');
  }
  const query = new URLSearchParams({ job_id: jobId, linked_proposals: '1',
    analysis_snapshot_id: analysisSnapshotId, anchor_candidate_id: anchorCandidateId,
    stated_revision_id: statedRevisionId, referenced_candidate_id: referencedCandidateId,
    ...(cursor ? { linked_cursor: cursor } : {}) });
  const response = await fetcher(`/api/storylines/analysis-result?${query}`, {
    credentials: 'same-origin'
  });
  let body;
  try { body = await response.json(); } catch {
    throw new Error('ORDINARY_ANALYSIS_LINKED_PROPOSALS_NOT_VERIFIED');
  }
  if (!response.ok || response.status !== 200) {
    throw new Error('ORDINARY_ANALYSIS_LINKED_PROPOSALS_NOT_VERIFIED');
  }
  return linkedProposalPage(body, { jobId, analysisSnapshotId, anchorCandidateId,
    statedRevisionId, referencedCandidateId, cursor });
}

function assertOrdinaryDraftPageMatchesJob(page, job) {
  const expected = job?.outcome;
  const diagnostics = page?.result?.diagnostics;
  const expectedAuditId = expected?.candidate_source_audit_id;
  if (!expected || page.analysis_run_id !== expected.analysis_run_id
    || page.analysis_snapshot_id !== expected.analysis_snapshot_id
    || Boolean(diagnostics) !== Boolean(expectedAuditId)
    || (diagnostics && diagnostics.candidate_source_audit_id !== expectedAuditId)) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_RESPONSE_INVALID');
  }
  return page;
}

async function loadOrdinaryEvidence({ jobId, readScope, evidenceSpanId, sourceContext = false,
  analysisSnapshotId, occurrenceId, recordId, fetcher = fetch }) {
  const runScope = exactKeys(readScope, ['analysis_run_id']) && RUN_ID.test(readScope.analysis_run_id || '');
  const releaseScope = exactKeys(readScope, ['storyline_release_id'])
    && RELEASE_ID.test(readScope.storyline_release_id || '');
  const contextual = sourceContext === true && SNAPSHOT_ID.test(analysisSnapshotId || '')
    && OCCURRENCE_ID.test(occurrenceId || '') && PUBLIC_ID.test(recordId || '');
  if (!JOB_ID.test(jobId || '') || (!runScope && !releaseScope)
    || !EVIDENCE_ID.test(evidenceSpanId || '') || (sourceContext !== false && !contextual)
    || (!sourceContext && [analysisSnapshotId, occurrenceId, recordId]
      .some(value => value !== undefined))) {
    throw new Error('ORDINARY_ANALYSIS_EVIDENCE_NOT_VERIFIED');
  }
  const query = new URLSearchParams({ job_id: jobId,
    ...(releaseScope ? { storyline_release_id: readScope.storyline_release_id } : {}),
    evidence_span_id: evidenceSpanId,
    ...(contextual ? { source_context: '1', analysis_snapshot_id: analysisSnapshotId,
      occurrence_id: occurrenceId, record_id: recordId } : {}) });
  const response = await fetcher(`/api/storylines/analysis-result?${query}`, {
    credentials: 'same-origin'
  });
  const body = await response.json();
  if (!response.ok || response.status !== 200
    || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== jobId || !RUN_ID.test(body.analysis_run_id || '')
    || (runScope && body.analysis_run_id !== readScope.analysis_run_id)
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || (contextual && body.analysis_snapshot_id !== analysisSnapshotId)
    || !exactKeys(body.result, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
      'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
      'context_end_byte', 'context_text'])
    || body.result.schema !== 'storylines-scoped-evidence/1.0.0'
    || JSON.stringify(body.result.read_scope) !== JSON.stringify(readScope)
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

async function loadOrdinaryReviewedRelease({ jobId, storylineReleaseId, fetcher = fetch }) {
  if (!JOB_ID.test(jobId || '') || !RELEASE_ID.test(storylineReleaseId || '')) {
    throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED');
  }
  const query = new URLSearchParams({ job_id: jobId, storyline_release_id: storylineReleaseId });
  const response = await fetcher(`/api/storylines/analysis-result?${query}`, { credentials: 'same-origin' });
  const body = await response.json();
  const result = body?.result;
  const negative = result?.schema === 'storylines-read-scope/3.0.0';
  const authored = result?.schema === 'storylines-read-scope/2.0.0'
    || (negative && Object.hasOwn(result, 'lawyer_authored_facts'));
  if (!response.ok || response.status !== 200
    || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
      'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== jobId || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', ...(authored ? ['lawyer_authored_facts'] : []),
      ...(negative ? ['negative_disclosures'] : [])])
    || (!authored && !negative && result.schema !== 'storylines-read-scope/1.0.0')
    || !exactKeys(result.read_scope, ['storyline_release_id'])
    || result.read_scope.storyline_release_id !== storylineReleaseId
    || result.scope_kind !== 'STORYLINE_RELEASE' || result.analysis_snapshot_id !== body.analysis_snapshot_id
    || result.status !== 'ready' || !exactKeys(result.release, ['analysis_snapshot_id',
      'parent_release_id', 'published_at', 'release_state', 'reviewed_snapshot_id',
      'storyline_release_id', 'transaction_id'])
    || result.release.storyline_release_id !== storylineReleaseId
    || result.release.analysis_snapshot_id !== body.analysis_snapshot_id
    || (result.release.parent_release_id !== null
      && !RELEASE_ID.test(result.release.parent_release_id || ''))
    || !REVIEWED_SNAPSHOT_ID.test(result.release.reviewed_snapshot_id || '')
    || result.release.release_state !== 'REVIEWED'
    || typeof result.release.published_at !== 'string'
    || typeof result.release.transaction_id !== 'string'
    || !Array.isArray(result.facts) || !Array.isArray(result.proposals) || result.proposals.length !== 0
    || !Array.isArray(result.evidence_span_ids) || containsPrivateReviewKey(result)) {
    throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED');
  }
  if (authored) {
    if (!Array.isArray(result.lawyer_authored_facts) || result.lawyer_authored_facts.length < 1
      || result.lawyer_authored_facts.length > 1000) {
      throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED');
    }
    const ids = new Set();
    try {
      for (const fact of result.lawyer_authored_facts) {
        assertLawyerFactPublicProjection(fact);
        if (ids.has(fact.lawyer_fact_id)
          || fact.evidence_span_ids.some(id => !result.evidence_span_ids.includes(id))) throw new Error();
        ids.add(fact.lawyer_fact_id);
      }
      const human = result.trust?.human_review_scope;
      if (!(negative ? ['storylines-selected-human-review-scope/2.0.0',
        'storylines-selected-human-review-scope/3.0.0'] : ['storylines-selected-human-review-scope/2.0.0'])
        .includes(human?.schema)
        || !Array.isArray(human.included_lawyer_fact_ids)
        || human.included_lawyer_fact_ids.length !== ids.size
        || new Set(human.included_lawyer_fact_ids).size !== ids.size
        || human.included_lawyer_fact_ids.some(id => !ids.has(id))) throw new Error();
      const evidence = new Set([...result.facts.flatMap(fact => fact.evidence_span_ids
        || [fact.evidence_span_id]), ...result.lawyer_authored_facts.flatMap(fact => fact.evidence_span_ids)]);
      if (result.evidence_span_ids.length !== evidence.size
        || new Set(result.evidence_span_ids).size !== evidence.size
        || result.evidence_span_ids.some(id => !EVIDENCE_ID.test(id) || !evidence.has(id))) throw new Error();
    } catch { throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED'); }
  }
  if (negative) {
    try { projectScopedDealOverview(result); }
    catch { throw new Error('ORDINARY_ANALYSIS_RELEASE_NOT_VERIFIED'); }
  }
  return body;
}

module.exports = { RECOVERY_STORAGE_KEY, recoveryStorageKey, clearConfirmedRecoveryIntent,
  pollDelay, statusMessage, loadOrdinaryAnalysisWorkerHealth,
  selectionResponse, jobResponse, loadSavedJob,
  loadRecoveryChain, loadLinkedAnalysis, retryFailedJob, readyResult, decodeResultResponse, loadOrdinaryEvidence,
  assertOrdinaryDraftPageMatchesJob, loadOrdinaryDraftPage, loadOrdinaryLinkedProposals,
  loadOrdinaryChronologicalAccountPage, loadOrdinaryReviewedRelease };
