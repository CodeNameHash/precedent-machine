'use strict';

const { contentId } = require('./phase0-analysis');

const SCHEMA = 'storylines-ordinary-narrative-generation-job/1.0.0';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HEX_ID = prefix => new RegExp(`^${prefix}:[a-f0-9]{64}$`);
const SAFE = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const REQUEST_KEYS = ['ordinary_analysis_job_id', 'analysis_snapshot_id', 'source_bundle_id',
  'ordinary_result_receipt_id', 'storyline_release_id', 'reviewed_snapshot_id',
  'narrative_input_id', 'expected_narrative_head_id', 'operation_id', 'host_id',
  'provider_settings_digest'];
const JOB_KEYS = ['schema', 'narrative_generation_job_id', 'request', 'status', 'version',
  'created_at', 'updated_at', 'claim', 'outcome'];

function fail(code) { throw new Error(`ORDINARY_NARRATIVE_GENERATION_JOB_${code}`); }
function plain(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  if (![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors).filter(key => key !== 'length');
  const valid = keys.every((key, index) => typeof key === 'string' && descriptors[key].enumerable
    && Object.hasOwn(descriptors[key], 'value') && (!Array.isArray(value) || key === String(index))
    && plain(descriptors[key].value, seen));
  seen.delete(value);
  return valid && (!Array.isArray(value) || keys.length === value.length);
}
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && plain(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function canonicalTime(value) {
  if (typeof value !== 'string' || !TIME.test(value)) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function assertRequest(request) {
  if (!exact(request, REQUEST_KEYS)
    || !HEX_ID('ordinary-analysis-job').test(request.ordinary_analysis_job_id)
    || !HEX_ID('analysis-snapshot').test(request.analysis_snapshot_id)
    || !HEX_ID('local-source-bundle').test(request.source_bundle_id)
    || !HEX_ID('ordinary-analysis-result-package-receipt').test(request.ordinary_result_receipt_id)
    || !HEX_ID('storyline-release').test(request.storyline_release_id)
    || !HEX_ID('reviewed-snapshot').test(request.reviewed_snapshot_id)
    || !HEX_ID('narrative-input').test(request.narrative_input_id)
    || (request.expected_narrative_head_id !== null
      && !HEX_ID('narrative-revision').test(request.expected_narrative_head_id))
    || !UUID.test(request.operation_id) || !SAFE.test(request.host_id)
    || !/^[a-f0-9]{64}$/.test(request.provider_settings_digest)) fail('REQUEST_INVALID');
  return request;
}
function assertClaim(claim, request) {
  if (!exact(claim, ['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
    'claimed_at', 'lease_expires_at']) || !UUID.test(claim.claim_token)
    || !SAFE.test(claim.worker_id) || claim.host_id !== request.host_id
    || !Number.isSafeInteger(claim.provider_timeout_ms) || claim.provider_timeout_ms < 1000
    || claim.provider_timeout_ms > 600000 || !canonicalTime(claim.claimed_at)
    || !canonicalTime(claim.lease_expires_at)
    || Date.parse(claim.lease_expires_at) !== Date.parse(claim.claimed_at)
      + claim.provider_timeout_ms + 60000) fail('CLAIM_INVALID');
}
function assertOutcome(status, outcome) {
  if (status === 'READY') {
    if (!exact(outcome, ['narrative_revision_id', 'narrative_model_run_id',
      'narrative_input_id']) || !HEX_ID('narrative-revision').test(outcome.narrative_revision_id)
      || !HEX_ID('narrative-model-run').test(outcome.narrative_model_run_id)
      || !HEX_ID('narrative-input').test(outcome.narrative_input_id)) fail('OUTCOME_INVALID');
  } else if (!exact(outcome, ['code']) || !/^[A-Z][A-Z0-9_]{0,127}$/.test(outcome.code)) {
    fail('OUTCOME_INVALID');
  }
}
function assertOrdinaryNarrativeGenerationJob(job) {
  if (!exact(job, JOB_KEYS) || job.schema !== SCHEMA
    || !HEX_ID('ordinary-narrative-generation-job').test(job.narrative_generation_job_id)
    || !Number.isSafeInteger(job.version) || job.version < 0
    || !canonicalTime(job.created_at) || !canonicalTime(job.updated_at)
    || Date.parse(job.updated_at) < Date.parse(job.created_at)) fail('INVALID');
  assertRequest(job.request);
  const body = { schema: SCHEMA, request: job.request };
  if (job.narrative_generation_job_id !== contentId('ordinary-narrative-generation-job', body)) {
    fail('IDENTITY_INVALID');
  }
  if (job.status === 'QUEUED') {
    if (job.version !== 0 || job.claim !== null || job.outcome !== null) fail('STATE_INVALID');
  } else if (job.status === 'RUNNING') {
    if (job.version < 1 || job.outcome !== null) fail('STATE_INVALID');
    assertClaim(job.claim, job.request);
  } else if (['READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(job.status)) {
    if (job.version < 2 || job.claim !== null) fail('STATE_INVALID');
    assertOutcome(job.status, job.outcome);
    if (job.status === 'READY' && job.outcome.narrative_input_id !== job.request.narrative_input_id) {
      fail('OUTCOME_INVALID');
    }
  } else fail('STATE_INVALID');
  return job;
}
function createOrdinaryNarrativeGenerationJob({ request, clock = () => new Date().toISOString() }) {
  assertRequest(request);
  const created_at = clock();
  if (!canonicalTime(created_at)) fail('TIME_INVALID');
  const body = { schema: SCHEMA, request: structuredClone(request) };
  const job = { schema: SCHEMA,
    narrative_generation_job_id: contentId('ordinary-narrative-generation-job', body),
    request: body.request, status: 'QUEUED', version: 0, created_at, updated_at: created_at,
    claim: null, outcome: null };
  assertOrdinaryNarrativeGenerationJob(job);
  return structuredClone(job);
}
function transitionOrdinaryNarrativeGenerationJob({ job, status, claim = null, outcome = null,
  clock = () => new Date().toISOString() }) {
  assertOrdinaryNarrativeGenerationJob(job);
  if (!((job.status === 'QUEUED' && status === 'RUNNING')
    || (job.status === 'RUNNING' && status === 'RUNNING')
    || (job.status === 'RUNNING' && ['READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(status)))) {
    fail('TRANSITION_INVALID');
  }
  const updated_at = clock();
  const next = { ...structuredClone(job), status, version: job.version + 1, updated_at,
    claim: status === 'RUNNING' ? structuredClone(claim) : null,
    outcome: status === 'RUNNING' ? null : structuredClone(outcome) };
  assertOrdinaryNarrativeGenerationJob(next);
  return next;
}

module.exports = { SCHEMA, assertOrdinaryNarrativeGenerationJob,
  createOrdinaryNarrativeGenerationJob, transitionOrdinaryNarrativeGenerationJob };
