'use strict';

const { assertOrdinarySourceIntakeRequest } = require('./ordinary-source-intake-request');

const ORDINARY_SOURCE_INTAKE_JOB_SCHEMA = 'storylines-ordinary-source-intake-job/1.0.0';
const OUTCOME_CODES = Object.freeze({
  SOURCE_UNSUPPORTED: Object.freeze(['ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED']),
  FAILED: Object.freeze(['ORDINARY_SOURCE_INTAKE_SOURCE_REFUSED',
    'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT', 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED']),
  RECOVERY_REQUIRED: Object.freeze(['ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN',
    'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED', 'ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN'])
});
const RECORD_KEYS = ['schema', 'ordinary_source_intake_id', 'intake_request', 'host_id',
  'status', 'version', 'created_at', 'updated_at', 'claim', 'outcome'];
const CLAIM_KEYS = ['claim_token', 'worker_id', 'host_id', 'claimed_at', 'lease_expires_at'];
const STATUSES = new Set(['QUEUED', 'FETCH_RESERVED', 'SOURCE_UNSUPPORTED', 'FAILED',
  'RECOVERY_REQUIRED', 'ANALYSIS_ENQUEUED']);
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ANALYSIS_JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function fail(code) { throw new Error(`ORDINARY_SOURCE_INTAKE_JOB_${code}`); }
function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function exactKeys(value, keys) {
  return plainObject(value) && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => dataProperty(value, key));
}
function canonicalTimestamp(value) {
  return typeof value === 'string' && TIMESTAMP.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function validName(value) { return typeof value === 'string' && SAFE_NAME.test(value); }
function validateRequest(value) {
  try { assertOrdinarySourceIntakeRequest(value); } catch { fail('REQUEST_INVALID'); }
}
function validClaim(job) {
  const claim = job.claim;
  return exactKeys(claim, CLAIM_KEYS)
    && typeof claim.claim_token === 'string' && UUID.test(claim.claim_token)
    && validName(claim.worker_id) && claim.host_id === job.host_id
    && canonicalTimestamp(claim.claimed_at) && canonicalTimestamp(claim.lease_expires_at)
    && claim.claimed_at >= job.created_at && claim.claimed_at <= job.updated_at
    && claim.lease_expires_at > claim.claimed_at;
}
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function assertOrdinarySourceIntakeJob(job) {
  if (!plainObject(job) || !dataProperty(job, 'status')) fail('RECORD_INVALID');
  const keys = job.status === 'ANALYSIS_ENQUEUED'
    ? [...RECORD_KEYS, 'analysis_job_id'] : RECORD_KEYS;
  if (!exactKeys(job, keys) || job.schema !== ORDINARY_SOURCE_INTAKE_JOB_SCHEMA
    || !STATUSES.has(job.status) || !validName(job.host_id)
    || !Number.isSafeInteger(job.version) || job.version < 0
    || !canonicalTimestamp(job.created_at) || !canonicalTimestamp(job.updated_at)
    || job.updated_at < job.created_at) fail('RECORD_INVALID');
  validateRequest(job.intake_request);
  if (job.ordinary_source_intake_id !== job.intake_request.ordinary_source_intake_id) fail('ID_INVALID');
  if (job.status === 'QUEUED') {
    if (job.version !== 0 || job.claim !== null || job.outcome !== null
      || job.created_at !== job.updated_at) fail('STATE_INVALID');
  } else {
    if (!validClaim(job)) fail('STATE_INVALID');
    if (job.status === 'FETCH_RESERVED') {
      if (job.version !== 1 || job.updated_at !== job.claim.claimed_at) fail('STATE_INVALID');
    } else if (job.status === 'RECOVERY_REQUIRED') {
      if (job.version !== 2) fail('STATE_INVALID');
    } else if (![2, 3].includes(job.version)
      || (job.version === 2 && job.updated_at > job.claim.lease_expires_at)) fail('STATE_INVALID');
    if (job.status === 'FETCH_RESERVED' || job.status === 'ANALYSIS_ENQUEUED') {
      if (job.outcome !== null) fail('STATE_INVALID');
      if (job.status === 'ANALYSIS_ENQUEUED'
        && (typeof job.analysis_job_id !== 'string' || !ANALYSIS_JOB_ID.test(job.analysis_job_id))) {
        fail('ANALYSIS_JOB_INVALID');
      }
    } else {
      if (!exactKeys(job.outcome, ['code']) || typeof job.outcome.code !== 'string'
        || !OUTCOME_CODES[job.status].includes(job.outcome.code)) fail('OUTCOME_INVALID');
      if (job.status === 'RECOVERY_REQUIRED'
        && job.outcome.code === 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED'
        && job.updated_at < job.claim.lease_expires_at) fail('STATE_INVALID');
    }
  }
  return job;
}

function createOrdinarySourceIntakeJob(input = {}) {
  if (!plainObject(input)) fail('INPUT_INVALID');
  const keys = Object.hasOwn(input, 'clock')
    ? ['intake_request', 'host_id', 'clock'] : ['intake_request', 'host_id'];
  if (!exactKeys(input, keys)) fail('INPUT_INVALID');
  validateRequest(input.intake_request);
  if (!validName(input.host_id)) fail('HOST_INVALID');
  const request = structuredClone(input.intake_request);
  validateRequest(request);
  const hostId = input.host_id;
  const clock = Object.hasOwn(input, 'clock') ? input.clock : () => new Date().toISOString();
  if (typeof clock !== 'function') fail('CLOCK_INVALID');
  let timestamp;
  try { timestamp = clock(); } catch { fail('CLOCK_INVALID'); }
  if (!canonicalTimestamp(timestamp)) fail('CLOCK_INVALID');
  return deepFreeze(assertOrdinarySourceIntakeJob({
    schema: ORDINARY_SOURCE_INTAKE_JOB_SCHEMA,
    ordinary_source_intake_id: request.ordinary_source_intake_id,
    intake_request: request, host_id: hostId,
    status: 'QUEUED', version: 0, created_at: timestamp, updated_at: timestamp,
    claim: null, outcome: null
  }));
}

module.exports = { ORDINARY_SOURCE_INTAKE_JOB_SCHEMA, OUTCOME_CODES,
  assertOrdinarySourceIntakeJob, createOrdinarySourceIntakeJob };
