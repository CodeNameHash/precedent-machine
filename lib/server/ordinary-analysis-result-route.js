'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');
const { assertOrdinaryDraftDiagnostics }
  = require('../storylines/ordinary-draft-diagnostics-public');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function validQuery(query) {
  const keys = query?.evidence_span_id === undefined
    ? ['job_id'] : ['job_id', 'evidence_span_id'];
  return exactKeys(query, keys) && typeof query.job_id === 'string' && JOB_ID.test(query.job_id)
    && (query.evidence_span_id === undefined || (typeof query.evidence_span_id === 'string'
      && EVIDENCE_ID.test(query.evidence_span_id)));
}

function containsPrivateKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivateKey);
  const forbidden = new Set(['receipt', 'receipt_id', 'request_binding', 'binding', 'directory',
    'model_runs', 'raw_response', 'stdout', 'stderr', 'reviewer_id', 'sealed_by',
    'published_by', 'activated_by']);
  return Object.entries(value).some(([key, item]) => forbidden.has(key) || containsPrivateKey(item));
}

function validReadScope(value, analysisRunId) {
  return exactKeys(value, ['analysis_run_id']) && value.analysis_run_id === analysisRunId;
}

function validProjection(result, value, query) {
  if (query.evidence_span_id === undefined) {
    const hasDiagnostics = Object.hasOwn(result, 'diagnostics');
    if (hasDiagnostics) assertOrdinaryDraftDiagnostics(result.diagnostics, result);
    return exactKeys(result, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
      'trust', 'evidence_span_ids', ...(hasDiagnostics ? ['diagnostics'] : [])])
      && result.scope_kind === 'ANALYSIS_RUN'
      && result.analysis_snapshot_id === value.analysis_snapshot_id
      && result.status === 'ready' && result.release === null
      && validReadScope(result.read_scope, value.analysis_run_id)
      && typeof result.transaction_id === 'string' && result.transaction_id.length > 0
      && Array.isArray(result.facts) && result.facts.length === 0
      && Array.isArray(result.proposals) && Array.isArray(result.evidence_span_ids);
  }
  return exactKeys(result, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
    'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
    'context_end_byte', 'context_text'])
    && validReadScope(result.read_scope, value.analysis_run_id)
    && result.evidence_span_id === query.evidence_span_id
    && typeof result.document_id === 'string' && DOCUMENT_ID.test(result.document_id)
    && typeof result.source_unit_id === 'string' && SOURCE_UNIT_ID.test(result.source_unit_id)
    && typeof result.quotation === 'string' && result.quotation.length > 0
    && typeof result.context_text === 'string' && result.context_text.length > 0
    && [result.start_byte, result.end_byte, result.context_start_byte, result.context_end_byte]
      .every(number => Number.isSafeInteger(number) && number >= 0)
    && result.context_start_byte <= result.start_byte && result.start_byte < result.end_byte
    && result.end_byte <= result.context_end_byte;
}

function publicReady(value, query) {
  const resultSchema = query.evidence_span_id === undefined
    ? 'storylines-read-scope/1.0.0' : 'storylines-scoped-evidence/1.0.0';
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || value.state !== 'READY'
    || value.ordinary_analysis_job_id !== query.job_id
    || !RUN_ID.test(value.analysis_run_id || '') || !SNAPSHOT_ID.test(value.analysis_snapshot_id || '')
    || !value.result || typeof value.result !== 'object' || Array.isArray(value.result)
    || value.result.schema !== resultSchema
    || value.result.read_scope?.analysis_run_id !== value.analysis_run_id
    || !validProjection(value.result, value, query)
    || containsPrivateKey(value.result)) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
  }
  const { state, ...safe } = value;
  return { status: state.toLowerCase(), ...safe };
}

function publicPending(value, query) {
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
    || value.state !== 'PENDING' || value.ordinary_analysis_job_id !== query.job_id
    || !['QUEUED', 'RUNNING', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED', 'READY']
      .includes(value.analysis_status)
    || !['ANALYSIS_NOT_READY', 'RESULT_NOT_DELIVERED'].includes(value.reason)
    || (value.reason === 'RESULT_NOT_DELIVERED' && value.analysis_status !== 'READY')
    || (value.reason === 'ANALYSIS_NOT_READY' && value.analysis_status === 'READY')) {
    throw new Error('ORDINARY_ANALYSIS_RESULT_PUBLIC_RESULT_INVALID');
  }
  const { state, ...safe } = value;
  return { status: state.toLowerCase(), ...safe };
}

function createOrdinaryAnalysisResultHandler({ env = process.env,
  runtimeProvider = () => createOrdinaryAnalysisResultRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      authenticateReviewer(req, env);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return reject(405, 'method_not_allowed');
      }
      const query = req.query || {};
      if (!validQuery(query)) return reject(400, 'invalid_request');
      const runtime = await runtimeProvider();
      if (!runtime || typeof runtime.read !== 'function') {
        throw new Error('ORDINARY_ANALYSIS_RESULT_RUNTIME_INVALID');
      }
      const result = await runtime.read(query.evidence_span_id === undefined
        ? { job_id: query.job_id }
        : { job_id: query.job_id, evidence_span_id: query.evidence_span_id });
      if (exactKeys(result, ['state']) && result.state === 'NOT_FOUND') {
        return reject(404, 'job_not_found');
      }
      if (result?.state === 'PENDING') return res.status(202).json(publicPending(result, query));
      return res.status(200).json(publicReady(result, query));
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      return reject(503, 'analysis_result_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisResultHandler };
