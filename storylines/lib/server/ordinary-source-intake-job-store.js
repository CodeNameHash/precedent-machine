'use strict';

const { createClient } = require('@supabase/supabase-js');
const { isDeepStrictEqual } = require('node:util');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { assertOrdinarySourceIntakeJob, ORDINARY_SOURCE_INTAKE_JOB_SCHEMA, OUTCOME_CODES }
  = require('../storylines/ordinary-source-intake-job');

const INTAKE_ID = /^ordinary-source-intake:[a-f0-9]{64}$/;
const ANALYSIS_JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STATUSES = new Set(['QUEUED', 'FETCH_RESERVED', 'SOURCE_UNSUPPORTED', 'FAILED',
  'RECOVERY_REQUIRED', 'ANALYSIS_ENQUEUED']);
const FINISH_STATUSES = new Set(['SOURCE_UNSUPPORTED', 'FAILED', 'RECOVERY_REQUIRED',
  'ANALYSIS_ENQUEUED']);
const ROW_FIELDS = ['ordinary_source_intake_id', 'intake_request', 'host_id', 'status',
  'version', 'created_at', 'updated_at', 'claim', 'outcome', 'analysis_job_id'];
const ROW_SELECTION = ROW_FIELDS.join(',');

function failure(code, cause) {
  const error = new Error(`ORDINARY_SOURCE_INTAKE_JOB_STORE_${code}`);
  if (cause !== undefined) error.cause = cause;
  return error;
}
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
function closedArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!dataProperty(value, index)) return false;
  }
  return true;
}
function timestamp(value) {
  return typeof value === 'string' && TIMESTAMP.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function canonicalTimestamp(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(value).toISOString();
  return value;
}
function exactResponse(result, operation) {
  const minimal = exactKeys(result, ['data', 'error']);
  const supabase = exactKeys(result, ['success', 'error', 'data', 'count', 'status', 'statusText'])
    && typeof result.success === 'boolean'
    && (result.count === null || (Number.isSafeInteger(result.count) && result.count >= 0))
    && Number.isSafeInteger(result.status) && result.status >= 100 && result.status <= 599
    && typeof result.statusText === 'string'
    && result.success === (result.error === null && result.status >= 200 && result.status < 300);
  if ((!minimal && !supabase) || result.data === undefined || result.error === undefined) {
    throw failure(`${operation}_RESULT_INVALID`);
  }
  if (result.error !== null) throw failure(operation, result.error);
  return result.data;
}
function validateRow(row, operation, allowNull = false) {
  if (row === null && allowNull) return null;
  if (!exactKeys(row, ROW_FIELDS)) throw failure(`${operation}_RESULT_INVALID`);
  const value = {
    schema: ORDINARY_SOURCE_INTAKE_JOB_SCHEMA,
    ordinary_source_intake_id: row.ordinary_source_intake_id,
    intake_request: row.intake_request,
    host_id: row.host_id,
    status: row.status,
    version: row.version,
    created_at: canonicalTimestamp(row.created_at),
    updated_at: canonicalTimestamp(row.updated_at),
    claim: row.claim,
    outcome: row.outcome
  };
  if (row.status === 'ANALYSIS_ENQUEUED') value.analysis_job_id = row.analysis_job_id;
  else if (row.analysis_job_id !== null) throw failure(`${operation}_RESULT_INVALID`);
  try {
    assertOrdinarySourceIntakeJob(value);
    return structuredClone(value);
  } catch (error) {
    if (error.message?.startsWith('ORDINARY_SOURCE_INTAKE_JOB_STORE_')) throw error;
    throw failure(`${operation}_RESULT_INVALID`, error);
  }
}
function validId(value) { return typeof value === 'string' && INTAKE_ID.test(value); }
function validName(value) { return typeof value === 'string' && SAFE_NAME.test(value); }
function validateEnsureJob(job) {
  try { assertOrdinarySourceIntakeJob(job); } catch (error) { throw failure('ENSURE_INPUT_INVALID', error); }
  if (job.status !== 'QUEUED') throw failure('ENSURE_INPUT_INVALID');
  const copy = structuredClone(job);
  try { assertOrdinarySourceIntakeJob(copy); } catch (error) { throw failure('ENSURE_INPUT_INVALID', error); }
  return copy;
}
function validateReserve(input) {
  if (!exactKeys(input, ['host_id', 'worker_id', 'claim_token', 'claimed_at', 'lease_expires_at'])
    || !validName(input.host_id) || !validName(input.worker_id)
    || typeof input.claim_token !== 'string' || !UUID.test(input.claim_token)
    || !timestamp(input.claimed_at) || !timestamp(input.lease_expires_at)
    || input.lease_expires_at <= input.claimed_at) throw failure('RESERVE_INPUT_INVALID');
  return structuredClone(input);
}
function validateFind(input) {
  if (!exactKeys(input, ['host_id', 'worker_id', 'claim_token'])
    || !validName(input.host_id) || !validName(input.worker_id)
    || typeof input.claim_token !== 'string' || !UUID.test(input.claim_token)) {
    throw failure('FIND_CLAIM_INPUT_INVALID');
  }
  return structuredClone(input);
}
function validateFinish(input) {
  const keys = ['ordinary_source_intake_id', 'claim_token', 'expected_version', 'status',
    'outcome', 'analysis_job_id', 'updated_at'];
  if (!exactKeys(input, keys) || !validId(input.ordinary_source_intake_id)
    || typeof input.claim_token !== 'string' || !UUID.test(input.claim_token)
    || !Number.isSafeInteger(input.expected_version) || ![1, 2].includes(input.expected_version)
    || !FINISH_STATUSES.has(input.status) || !timestamp(input.updated_at)) {
    throw failure('FINISH_INPUT_INVALID');
  }
  if (input.status === 'ANALYSIS_ENQUEUED') {
    if (input.outcome !== null || typeof input.analysis_job_id !== 'string'
      || !ANALYSIS_JOB_ID.test(input.analysis_job_id)) throw failure('FINISH_INPUT_INVALID');
  } else if (input.analysis_job_id !== null || !exactKeys(input.outcome, ['code'])
    || !OUTCOME_CODES[input.status]?.includes(input.outcome.code)) throw failure('FINISH_INPUT_INVALID');
  return structuredClone(input);
}
function validateList(input) {
  if (!plainObject(input) || !Reflect.ownKeys(input).every(key =>
    ['host_id', 'status', 'after_intake_id', 'limit'].includes(key))
    || !dataProperty(input, 'host_id') || !dataProperty(input, 'status')) {
    throw failure('LIST_HOST_INPUT_INVALID');
  }
  const afterId = Object.hasOwn(input, 'after_intake_id') ? input.after_intake_id : null;
  const limit = Object.hasOwn(input, 'limit') ? input.limit : 25;
  if (!validName(input.host_id) || !STATUSES.has(input.status)
    || (afterId !== null && !validId(afterId))
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw failure('LIST_HOST_INPUT_INVALID');
  }
  return { hostId: input.host_id, status: input.status, afterId, limit };
}

function createSupabaseOrdinarySourceIntakeJobStore({ env = process.env,
  clientFactory = createClient } = {}) {
  if (typeof clientFactory !== 'function') throw failure('CONFIG_INVALID');
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const client = clientFactory(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    throw failure('CONFIG_INVALID');
  }

  async function readJob(intakeId, operation = 'READ') {
    if (!validId(intakeId)) throw failure(`${operation}_INPUT_INVALID`);
    let result;
    try {
      result = await client.from('storyline_source_intakes').select(ROW_SELECTION)
        .eq('ordinary_source_intake_id', intakeId).maybeSingle();
    } catch (error) { throw failure(operation, error); }
    const job = validateRow(exactResponse(result, operation), operation, true);
    if (job !== null && job.ordinary_source_intake_id !== intakeId) {
      throw failure(`${operation}_RESULT_INVALID`);
    }
    return job;
  }
  async function recoverEnsure(job, original) {
    let saved;
    try { saved = await readJob(job.ordinary_source_intake_id, 'ENSURE_READBACK'); }
    catch { throw original; }
    if (saved && ensureResultMatches(saved, job)) return saved;
    throw original;
  }
  function ensureResultMatches(saved, job) {
    return saved.ordinary_source_intake_id === job.ordinary_source_intake_id
      && saved.host_id === job.host_id
      && isDeepStrictEqual(saved.intake_request, job.intake_request);
  }
  async function recoverFinish(input, original) {
    let saved;
    try { saved = await readJob(input.ordinary_source_intake_id, 'FINISH_READBACK'); }
    catch { throw original; }
    if (saved && saved.status === input.status && saved.version === input.expected_version + 1
      && saved.updated_at === input.updated_at
      && saved.claim?.claim_token === input.claim_token
      && isDeepStrictEqual(saved.outcome, input.outcome)
      && (saved.analysis_job_id || null) === input.analysis_job_id) return saved;
    throw original;
  }

  return Object.freeze({
    async ensureJob(input) {
      const job = validateEnsureJob(input);
      let result;
      try {
        result = await client.rpc('source_intake_ensure', { p_intake_request: job.intake_request,
          p_host_id: job.host_id, p_created_at: job.created_at });
        const saved = validateRow(exactResponse(result, 'ENSURE'), 'ENSURE');
        if (!ensureResultMatches(saved, job)) throw failure('ENSURE_RESULT_INVALID');
        return saved;
      } catch (error) { return recoverEnsure(job, error); }
    },
    async readJob(intakeId) { return readJob(intakeId); },
    async reserveNext(input) {
      const selected = validateReserve(input);
      let result;
      try {
        result = await client.rpc('source_intake_reserve_next', {
          p_host_id: selected.host_id, p_worker_id: selected.worker_id,
          p_claim_token: selected.claim_token, p_claimed_at: selected.claimed_at,
          p_lease_expires_at: selected.lease_expires_at
        });
      } catch (error) { throw failure('RESERVE_UNCERTAIN', error); }
      let data;
      try { data = exactResponse(result, 'RESERVE'); }
      catch (error) { throw failure('RESERVE_UNCERTAIN', error); }
      if (data === null) return null;
      let job;
      try { job = validateRow(data, 'RESERVE'); }
      catch (error) { throw failure('RESERVE_UNCERTAIN', error); }
      if (job.status !== 'FETCH_RESERVED' || job.claim.claim_token !== selected.claim_token
        || job.claim.worker_id !== selected.worker_id || job.claim.host_id !== selected.host_id
        || job.claim.claimed_at !== selected.claimed_at
        || job.claim.lease_expires_at !== selected.lease_expires_at) {
        throw failure('RESERVE_UNCERTAIN');
      }
      return job;
    },
    async finish(input) {
      const selected = validateFinish(input);
      let result;
      try {
        result = await client.rpc('source_intake_finish', {
          p_intake_id: selected.ordinary_source_intake_id,
          p_claim_token: selected.claim_token, p_expected_version: selected.expected_version,
          p_status: selected.status, p_outcome: selected.outcome,
          p_analysis_job_id: selected.analysis_job_id, p_updated_at: selected.updated_at
        });
        const job = validateRow(exactResponse(result, 'FINISH'), 'FINISH');
        if (job.ordinary_source_intake_id !== selected.ordinary_source_intake_id
          || job.status !== selected.status || job.version !== selected.expected_version + 1
          || job.updated_at !== selected.updated_at
          || job.claim?.claim_token !== selected.claim_token
          || !isDeepStrictEqual(job.outcome, selected.outcome)
          || (job.analysis_job_id || null) !== selected.analysis_job_id) {
          throw failure('FINISH_RESULT_INVALID');
        }
        return job;
      } catch (error) { return recoverFinish(selected, error); }
    },
    async findByClaimToken(input) {
      const selected = validateFind(input);
      let result;
      try {
        result = await client.from('storyline_source_intakes').select(ROW_SELECTION)
          .eq('host_id', selected.host_id).contains('claim', {
            claim_token: selected.claim_token, worker_id: selected.worker_id,
            host_id: selected.host_id
          }).maybeSingle();
      } catch (error) { throw failure('FIND_CLAIM', error); }
      const job = validateRow(exactResponse(result, 'FIND_CLAIM'), 'FIND_CLAIM', true);
      if (job !== null && (job.host_id !== selected.host_id
        || job.claim?.claim_token !== selected.claim_token
        || job.claim?.worker_id !== selected.worker_id
        || job.claim?.host_id !== selected.host_id)) throw failure('FIND_CLAIM_RESULT_INVALID');
      return job;
    },
    async listHostIntakes(input) {
      const { hostId, status, afterId, limit } = validateList(input);
      let result;
      try {
        let query = client.from('storyline_source_intakes').select(ROW_SELECTION)
          .eq('host_id', hostId).eq('status', status);
        if (afterId !== null) query = query.gt('ordinary_source_intake_id', afterId);
        result = await query.order('ordinary_source_intake_id', { ascending: true }).limit(limit + 1);
      } catch (error) { throw failure('LIST_HOST', error); }
      const data = exactResponse(result, 'LIST_HOST');
      if (!closedArray(data) || data.length > limit + 1) throw failure('LIST_HOST_RESULT_INVALID');
      const intakes = [];
      let previous = afterId;
      for (const row of data) {
        const job = validateRow(row, 'LIST_HOST');
        if (job.host_id !== hostId || job.status !== status
          || (previous !== null && job.ordinary_source_intake_id <= previous)) {
          throw failure('LIST_HOST_RESULT_INVALID');
        }
        intakes.push(job);
        previous = job.ordinary_source_intake_id;
      }
      return { intakes: intakes.slice(0, limit),
        next_after_intake_id: intakes.length > limit
          ? intakes[limit - 1].ordinary_source_intake_id : null };
    }
  });
}

module.exports = { createSupabaseOrdinarySourceIntakeJobStore };
