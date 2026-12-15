'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE }
  = require('./phase1c-candidate-source-audit');

const ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA
  = 'storylines-ordinary-negative-disclosure-job/1.0.0';
const ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA
  = 'storylines-ordinary-negative-disclosure-job/1.1.0';
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const HEX = /^[a-f0-9]{64}$/;
const CANONICAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const REQUEST_KEYS = ['ordinary_analysis_job_id', 'analysis_snapshot_id', 'source_bundle_id',
  'background_examination_scope_id', 'audit_profile_identity', 'ordinary_result_receipt_id',
  'host_id', 'provider_settings_digest'];
const RETRY_REQUEST_KEYS = [...REQUEST_KEYS, 'retry_of_negative_disclosure_job_id'];
const JOB_KEYS = ['schema', 'negative_disclosure_job_id', 'request', 'status', 'version',
  'created_at', 'updated_at', 'claim', 'outcome'];
const TERMINAL_CODES = Object.freeze({
  FAILED: Object.freeze(['ORDINARY_NEGATIVE_DISCLOSURE_AUDIT_FAILED',
    'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT',
    'ORDINARY_NEGATIVE_DISCLOSURE_INPUT_INVALID']),
  RECOVERY_REQUIRED: Object.freeze(['ORDINARY_NEGATIVE_DISCLOSURE_LEASE_EXPIRED',
    'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN',
    'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN'])
});
const EXPECTED_AUDIT_PROFILE_IDENTITY = Object.freeze({
  profile_id: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.profile_id,
  version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.version,
  contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.contract_version,
  digest: contentId('ordinary-analysis-profile',
    NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE).split(':')[1]
});

function fail(code) { throw new Error(`ORDINARY_NEGATIVE_DISCLOSURE_JOB_${code}`); }
function clone(value) { return structuredClone(value); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  if (![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors).filter(key => key !== 'length');
  const valid = keys.every(key => typeof key === 'string'
    && descriptors[key].enumerable && Object.hasOwn(descriptors[key], 'value')
    && plainData(descriptors[key].value, seen));
  seen.delete(value);
  return valid && (!Array.isArray(value) || keys.length === value.length
    && keys.every((key, index) => key === String(index)));
}
function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && plainData(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}
function canonicalTime(value) {
  if (typeof value !== 'string' || !CANONICAL_TIME.test(value)) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}

function assertRequest(request, schema = ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA) {
  const keys = schema === ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA ? REQUEST_KEYS
    : schema === ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA ? RETRY_REQUEST_KEYS : null;
  if (!keys || !exactObject(request, keys)
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(request.ordinary_analysis_job_id || '')
    || !/^analysis-snapshot:[a-f0-9]{64}$/.test(request.analysis_snapshot_id || '')
    || !/^local-source-bundle:[a-f0-9]{64}$/.test(request.source_bundle_id || '')
    || !/^background-examination-scope:[a-f0-9]{64}$/
      .test(request.background_examination_scope_id || '')
    || !/^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/
      .test(request.ordinary_result_receipt_id || '')
    || !SAFE_NAME.test(request.host_id || '')
    || !HEX.test(request.provider_settings_digest || '')
    || (schema === ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA
      && !/^ordinary-negative-disclosure-job:[a-f0-9]{64}$/
        .test(request.retry_of_negative_disclosure_job_id || ''))
    || !isDeepStrictEqual(request.audit_profile_identity, EXPECTED_AUDIT_PROFILE_IDENTITY)) {
    fail('REQUEST_INVALID');
  }
  return request;
}

function assertClaim(job) {
  if (job.status !== 'RUNNING') {
    if (job.claim !== null) fail('CLAIM_INVALID');
    return;
  }
  const claim = job.claim;
  if (!exactObject(claim, ['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
    'claimed_at', 'lease_expires_at'])
    || !UUID_V4.test(claim.claim_token || '') || !SAFE_NAME.test(claim.worker_id || '')
    || claim.host_id !== job.request.host_id
    || !Number.isSafeInteger(claim.provider_timeout_ms)
    || claim.provider_timeout_ms < 1000 || claim.provider_timeout_ms > 600000
    || !canonicalTime(claim.claimed_at) || !canonicalTime(claim.lease_expires_at)
    || Date.parse(claim.lease_expires_at) - Date.parse(claim.claimed_at)
      !== claim.provider_timeout_ms + 60000) fail('CLAIM_INVALID');
}

function assertOutcome(job) {
  const { status, outcome } = job;
  if (['QUEUED', 'RUNNING'].includes(status)) {
    if (outcome !== null) fail('OUTCOME_INVALID');
  } else if (status === 'PAUSED') {
    if (!exactObject(outcome, ['audit_run_id'])
      || !/^candidate-source-audit-run:[a-f0-9]{64}$/.test(outcome.audit_run_id || '')) {
      fail('OUTCOME_INVALID');
    }
  } else if (status === 'READY') {
    if (!exactObject(outcome, ['receipt']) || !plainData(outcome.receipt)
      || !outcome.receipt || Array.isArray(outcome.receipt)) fail('OUTCOME_INVALID');
  } else if (['FAILED', 'RECOVERY_REQUIRED'].includes(status)) {
    if (!exactObject(outcome, ['code']) || !TERMINAL_CODES[status].includes(outcome.code)) {
      fail('OUTCOME_INVALID');
    }
  } else fail('STATUS_INVALID');
}

function assertOrdinaryNegativeDisclosureJob(job) {
  if (!exactObject(job, JOB_KEYS)
    || ![ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA,
      ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA].includes(job.schema)
    || !/^ordinary-negative-disclosure-job:[a-f0-9]{64}$/
      .test(job.negative_disclosure_job_id || '')
    || !Number.isSafeInteger(job.version) || job.version < 0
    || !canonicalTime(job.created_at) || !canonicalTime(job.updated_at)
    || Date.parse(job.updated_at) < Date.parse(job.created_at)) fail('INVALID');
  assertRequest(job.request, job.schema);
  if (job.negative_disclosure_job_id !== contentId('ordinary-negative-disclosure-job', job.request)) {
    fail('ID_MISMATCH');
  }
  if ((job.status === 'QUEUED') !== (job.version === 0)) fail('VERSION_INVALID');
  if (!['QUEUED', 'RUNNING'].includes(job.status) && job.version < 2) fail('VERSION_INVALID');
  assertClaim(job);
  assertOutcome(job);
  return job;
}

function createOrdinaryNegativeDisclosureJob({ request, clock = () => new Date().toISOString() } = {}) {
  assertRequest(request);
  const createdAt = clock();
  if (!canonicalTime(createdAt)) fail('CLOCK_INVALID');
  const job = { schema: ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA,
    negative_disclosure_job_id: contentId('ordinary-negative-disclosure-job', request),
    request: clone(request), status: 'QUEUED', version: 0, created_at: createdAt,
    updated_at: createdAt, claim: null, outcome: null };
  return deepFreeze(assertOrdinaryNegativeDisclosureJob(job));
}

function createOrdinaryNegativeDisclosureRetryJob({ predecessor,
  clock = () => new Date().toISOString() } = {}) {
  assertOrdinaryNegativeDisclosureJob(predecessor);
  if (predecessor.status !== 'FAILED') fail('RETRY_PREDECESSOR_INVALID');
  const request = { ...clone(predecessor.request),
    retry_of_negative_disclosure_job_id: predecessor.negative_disclosure_job_id };
  assertRequest(request, ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA);
  const createdAt = clock();
  if (!canonicalTime(createdAt) || Date.parse(createdAt) < Date.parse(predecessor.updated_at)) {
    fail('CLOCK_INVALID');
  }
  const job = { schema: ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA,
    negative_disclosure_job_id: contentId('ordinary-negative-disclosure-job', request),
    request, status: 'QUEUED', version: 0, created_at: createdAt,
    updated_at: createdAt, claim: null, outcome: null };
  return deepFreeze(assertOrdinaryNegativeDisclosureJob(job));
}

function transitionOrdinaryNegativeDisclosureJob({ job, status, claim = null, outcome = null,
  clock = () => new Date().toISOString() } = {}) {
  assertOrdinaryNegativeDisclosureJob(job);
  const permitted = (['QUEUED', 'PAUSED'].includes(job.status) && status === 'RUNNING')
    || (job.status === 'RUNNING'
      && ['PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(status));
  if (!permitted || job.version >= Number.MAX_SAFE_INTEGER) fail('TRANSITION_INVALID');
  const updatedAt = clock();
  if (!canonicalTime(updatedAt) || Date.parse(updatedAt) < Date.parse(job.updated_at)) {
    fail('CLOCK_INVALID');
  }
  const next = { ...clone(job), status, version: job.version + 1, updated_at: updatedAt,
    claim: clone(claim), outcome: clone(outcome) };
  return deepFreeze(assertOrdinaryNegativeDisclosureJob(next));
}

module.exports = { EXPECTED_AUDIT_PROFILE_IDENTITY, ORDINARY_NEGATIVE_DISCLOSURE_JOB_SCHEMA,
  ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA, TERMINAL_CODES,
  assertOrdinaryNegativeDisclosureJob, createOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureRetryJob, transitionOrdinaryNegativeDisclosureJob };
