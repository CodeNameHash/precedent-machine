'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');

const SCHEMA = 'storylines-scoped-trust-report/1.0.0';
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const PRIVATE_KEYS = new Set(['activated_by', 'batch_ids', 'binding', 'directory',
  'model_runs', 'prompt', 'published_by', 'raw_response', 'receipt', 'receipt_id',
  'request', 'request_binding', 'response', 'reviewer_id', 'sealed_by', 'stderr',
  'stdout', 'verified_artifact']);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function privateData(value) {
  if (Array.isArray(value)) return value.some(privateData);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => PRIVATE_KEYS.has(key) || privateData(item));
}

function parseScopedTrustQuery(query) {
  const keys = ['job_id', ...(query?.storyline_release_id === undefined
    ? [] : ['storyline_release_id'])];
  if (!exactKeys(query, keys) || typeof query.job_id !== 'string'
    || !JOB_ID.test(query.job_id)
    || (query.storyline_release_id !== undefined
      && (typeof query.storyline_release_id !== 'string'
        || !RELEASE_ID.test(query.storyline_release_id)))) {
    throw new Error('SCOPED_TRUST_QUERY_INVALID');
  }
  return clone(query);
}

function safeRelease(release, selected, result) {
  if (release === null) return null;
  const fields = ['analysis_snapshot_id', 'parent_release_id', 'published_at',
    'release_state', 'reviewed_snapshot_id', 'storyline_release_id', 'transaction_id'];
  if (!release || typeof release !== 'object'
    || !fields.every(field => Object.hasOwn(release, field))
    || release.storyline_release_id !== selected.storyline_release_id
    || release.analysis_snapshot_id !== result.analysis_snapshot_id
    || release.transaction_id !== result.transaction_id
    || release.release_state !== 'REVIEWED') {
    throw new Error('SCOPED_TRUST_RESULT_INVALID');
  }
  return Object.fromEntries(fields.map(field => [field, clone(release[field])]));
}

function projectScopedTrustResult(value, selected) {
  if (!value || value.state !== 'READY'
    || value.ordinary_analysis_job_id !== selected.job_id
    || !value.result || !(value.result.schema === 'storylines-read-scope/1.0.0'
      || (selected.storyline_release_id !== undefined
        && value.result.schema === 'storylines-read-scope/2.0.0'))) {
    throw new Error('SCOPED_TRUST_RESULT_INVALID');
  }
  const result = value.result;
  const releaseRead = selected.storyline_release_id !== undefined;
  const expectedScope = releaseRead
    ? { storyline_release_id: selected.storyline_release_id }
    : { analysis_run_id: value.analysis_run_id };
  if (JSON.stringify(result.read_scope) !== JSON.stringify(expectedScope)
    || result.scope_kind !== (releaseRead ? 'STORYLINE_RELEASE' : 'ANALYSIS_RUN')
    || releaseRead !== (result.release !== null)
    || result.analysis_snapshot_id !== value.analysis_snapshot_id
    || !result.execution_coverage || typeof result.execution_coverage !== 'object'
    || Array.isArray(result.execution_coverage)
    || !['COMPLETE', 'PARTIAL'].includes(result.execution_coverage.status)
    || !Array.isArray(result.execution_coverage.processed_source_unit_ids)
    || !Array.isArray(result.execution_coverage.failed_source_unit_ids)
    || !Array.isArray(result.execution_coverage.source_gaps)
    || !result.trust || typeof result.trust !== 'object' || Array.isArray(result.trust)) {
    throw new Error('SCOPED_TRUST_RESULT_INVALID');
  }
  const trustExcludedItems = result.trust.excluded_items ?? [];
  const extractionExclusions = result.candidate_exclusions ?? [];
  const humanReviewScope = result.trust.human_review_scope ?? null;
  if (!Array.isArray(trustExcludedItems) || !Array.isArray(extractionExclusions)
    || (humanReviewScope !== null
      && (!humanReviewScope || typeof humanReviewScope !== 'object'
        || Array.isArray(humanReviewScope)))) {
    throw new Error('SCOPED_TRUST_RESULT_INVALID');
  }
  const projected = {
    schema: SCHEMA,
    read_scope: clone(result.read_scope),
    scope_kind: result.scope_kind,
    transaction_id: result.transaction_id,
    analysis_snapshot_id: result.analysis_snapshot_id,
    status: result.status,
    release: safeRelease(result.release, selected, result),
    execution_coverage: clone(result.execution_coverage),
    recorded_exclusions: {
      trust_excluded_items: clone(trustExcludedItems),
      extraction_exclusions: clone(extractionExclusions)
    },
    provenance: {
      machine_draft: !releaseRead,
      reviewed_release: releaseRead,
      human_review_scope: clone(humanReviewScope)
    },
    trust: clone(result.trust)
  };
  if (privateData(projected)) throw new Error('SCOPED_TRUST_RESULT_INVALID');
  return projected;
}

function privateEnvironment(env) {
  return env.VERCEL_ENV !== 'production'
    && (env.VERCEL_ENV === 'preview' || env.NODE_ENV === 'development');
}

function projectServingTrust(value, selected) {
  const report = value?.result;
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || value.state !== 'READY'
    || value.ordinary_analysis_job_id !== selected.job_id
    || typeof value.analysis_run_id !== 'string' || !RUN_ID.test(value.analysis_run_id)
    || typeof value.analysis_snapshot_id !== 'string'
    || !SNAPSHOT_ID.test(value.analysis_snapshot_id)
    || !exactKeys(report, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
      'analysis_snapshot_id', 'status', 'release', 'execution_coverage',
      'recorded_exclusions', 'provenance', 'trust'])
    || report.schema !== SCHEMA
    || !exactKeys(report.read_scope, ['analysis_run_id'])
    || report.read_scope.analysis_run_id !== value.analysis_run_id
    || report.scope_kind !== 'ANALYSIS_RUN' || report.release !== null
    || report.analysis_snapshot_id !== value.analysis_snapshot_id
    || report.status !== 'ready' || typeof report.transaction_id !== 'string'
    || report.transaction_id.length === 0
    || !exactKeys(report.execution_coverage,
      ['status', 'processed_source_unit_ids', 'failed_source_unit_ids', 'source_gaps'])
    || !['COMPLETE', 'PARTIAL'].includes(report.execution_coverage.status)
    || !Array.isArray(report.execution_coverage.processed_source_unit_ids)
    || !Array.isArray(report.execution_coverage.failed_source_unit_ids)
    || !Array.isArray(report.execution_coverage.source_gaps)
    || !exactKeys(report.recorded_exclusions,
      ['trust_excluded_items', 'extraction_exclusions'])
    || !Array.isArray(report.recorded_exclusions.trust_excluded_items)
    || !Array.isArray(report.recorded_exclusions.extraction_exclusions)
    || !exactKeys(report.provenance,
      ['machine_draft', 'reviewed_release', 'human_review_scope'])
    || report.provenance.machine_draft !== true
    || report.provenance.reviewed_release !== false
    || report.provenance.human_review_scope !== null
    || !report.trust || typeof report.trust !== 'object' || Array.isArray(report.trust)
    || privateData(report)) throw new Error('SCOPED_TRUST_RESULT_INVALID');
  return clone(report);
}

async function readReport(getRuntime, getServingRuntime, selected) {
  const useServing = selected.storyline_release_id === undefined && getServingRuntime !== null;
  let value;
  let historicalFallback = false;
  if (useServing) {
    const serving = await getServingRuntime();
    if (!serving || typeof serving.readTrust !== 'function') {
      throw new Error('SCOPED_TRUST_SERVING_RUNTIME_INVALID');
    }
    value = await serving.readTrust({ job_id: selected.job_id });
    if (value?.state === 'HISTORICAL_NO_ATTACHMENT') {
      if (!exactKeys(value, ['state', 'ordinary_analysis_job_id'])
        || value.ordinary_analysis_job_id !== selected.job_id) {
        throw new Error('SCOPED_TRUST_HISTORICAL_INVALID');
      }
      historicalFallback = true;
    } else if (value?.state === 'READY') {
      return { state: 'READY', report: projectServingTrust(value, selected) };
    }
  }
  if (!useServing || historicalFallback) {
    const runtime = await getRuntime();
    if (!runtime || typeof runtime.read !== 'function') {
      throw new Error('SCOPED_TRUST_RUNTIME_INVALID');
    }
    value = await runtime.read(selected);
  }
  if (value?.state === 'NOT_FOUND') return { state: 'NOT_FOUND' };
  if (value?.state === 'PENDING') return { state: 'PENDING' };
  return { state: 'READY', report: projectScopedTrustResult(value, selected) };
}

function providers(env, runtimeProvider, servingRuntimeProvider) {
  let retainedRuntime; let retainedServingRuntime;
  const createRuntime = runtimeProvider || (() => createOrdinaryAnalysisResultRuntime({ env }));
  const getRuntime = () => {
    retainedRuntime ??= createRuntime();
    return retainedRuntime;
  };
  const createServing = servingRuntimeProvider || (runtimeProvider ? null
    : () => {
      const { createOrdinaryAnalysisServingReadRuntime }
        = require('./ordinary-analysis-serving-read-runtime');
      return createOrdinaryAnalysisServingReadRuntime({ env });
    });
  const getServingRuntime = createServing === null ? null : () => {
    retainedServingRuntime ??= createServing();
    return retainedServingRuntime;
  };
  return { getRuntime, getServingRuntime };
}

function createScopedTrustReportHandler({ env = process.env, runtimeProvider,
  servingRuntimeProvider } = {}) {
  const { getRuntime, getServingRuntime } = providers(env, runtimeProvider,
    servingRuntimeProvider);
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (!privateEnvironment(env)) return reject(404, 'not_found');
    try { authenticateReviewer(req, env); } catch {
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return reject(401, 'authentication_required');
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return reject(405, 'method_not_allowed');
    }
    let selected;
    try { selected = parseScopedTrustQuery(req.query || {}); }
    catch { return reject(400, 'invalid_request'); }
    try {
      const loaded = await readReport(getRuntime, getServingRuntime, selected);
      if (loaded.state === 'NOT_FOUND') return reject(404, 'job_not_found');
      if (loaded.state === 'PENDING') return reject(409, 'trust_not_ready');
      return res.status(200).json(loaded.report);
    } catch {
      return reject(503, 'trust_unavailable');
    }
  };
}

function createScopedTrustPageLoader({ env = process.env, runtimeProvider,
  servingRuntimeProvider } = {}) {
  const { getRuntime, getServingRuntime } = providers(env, runtimeProvider,
    servingRuntimeProvider);
  return async function load({ req, res, query = {} }) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    if (!privateEnvironment(env)) return { notFound: true };
    try { authenticateReviewer(req, env); } catch {
      res.statusCode = 401;
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { report: null, errorCode: 'authentication_required' } };
    }
    let selected;
    try { selected = parseScopedTrustQuery(query); }
    catch { return { notFound: true }; }
    try {
      const loaded = await readReport(getRuntime, getServingRuntime, selected);
      if (loaded.state === 'NOT_FOUND') return { notFound: true };
      if (loaded.state === 'PENDING') {
        res.statusCode = 409;
        return { props: { report: null, errorCode: 'trust_not_ready' } };
      }
      return { props: { report: loaded.report, errorCode: null } };
    } catch {
      res.statusCode = 503;
      return { props: { report: null, errorCode: 'trust_unavailable' } };
    }
  };
}

module.exports = { SCHEMA, createScopedTrustPageLoader, createScopedTrustReportHandler,
  parseScopedTrustQuery, projectScopedTrustResult };
