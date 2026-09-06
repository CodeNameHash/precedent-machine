'use strict';

const { assertOrdinaryDraftDiagnostics } = require('../storylines/ordinary-draft-diagnostics-public');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function pollDelay(attempt) {
  return [1000, 2000, 4000, 8000][attempt] || 15000;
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
  if (!exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expectedId || !RUN_ID.test(body.analysis_run_id || '')
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || !exactKeys(body.result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', ...(hasDiagnostics ? ['diagnostics'] : [])])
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

async function loadOrdinaryEvidence({ jobId, readScope, evidenceSpanId, fetcher = fetch }) {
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

module.exports = { pollDelay, statusMessage, selectionResponse, jobResponse, loadSavedJob,
  readyResult, decodeResultResponse, loadOrdinaryEvidence };
