'use strict';

const { isDeepStrictEqual } = require('node:util');
const { ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA,
  assertOrdinaryNegativeDisclosureJob }
  = require('../storylines/ordinary-negative-disclosure-job');

const TABLE = 'storyline_negative_disclosure_jobs';
const SAVE_RPC = 'storyline_save_negative_disclosure_job';
const JOB_ID = /^ordinary-negative-disclosure-job:[a-f0-9]{64}$/;
const ORDINARY_JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const BASE_REQUEST_KEYS = ['ordinary_analysis_job_id', 'analysis_snapshot_id', 'source_bundle_id',
  'background_examination_scope_id', 'audit_profile_identity', 'ordinary_result_receipt_id',
  'host_id', 'provider_settings_digest'];

function fail(code, cause) {
  const error = new Error(`ORDINARY_NEGATIVE_DISCLOSURE_JOB_STORE_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function response(result, operation) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
    || result.data === undefined || result.error === undefined) fail(`${operation}_RESULT_INVALID`);
  if (result.error !== null) fail(`${operation}_FAILED`, result.error);
  return result.data;
}
function canonicalJob(value, operation, allowNull = false) {
  if (value === null && allowNull) return null;
  try { return assertOrdinaryNegativeDisclosureJob(value); }
  catch (error) { fail(`${operation}_RESULT_INVALID`, error); }
}
function safeInteger(value, minimum, maximum) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function createSupabaseOrdinaryNegativeDisclosureJobStore({ client } = {}) {
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    fail('CLIENT_REQUIRED');
  }

  async function callSave(job, expectedVersion, claimToken, operation, allowNull = false) {
    const args = { p_job_id: job.negative_disclosure_job_id,
      p_expected_version: expectedVersion, p_next_state: job, p_claim_token: claimToken };
    let firstError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await client.rpc(SAVE_RPC, structuredClone(args));
        return canonicalJob(response(result, operation), operation, allowNull);
      } catch (error) {
        firstError ||= error;
      }
    }
    fail(`${operation}_UNCERTAIN`, firstError);
  }

  async function get(jobId) {
    if (!JOB_ID.test(jobId || '')) fail('GET_INPUT_INVALID');
    let result;
    try {
      result = await client.from(TABLE).select('state').eq('negative_disclosure_job_id', jobId)
        .maybeSingle();
    } catch (error) { fail('GET_FAILED', error); }
    const row = response(result, 'GET');
    if (row === null) return null;
    if (!exactObject(row, ['state'])) fail('GET_RESULT_INVALID');
    return canonicalJob(row.state, 'GET');
  }

  return Object.freeze({
    async create(job) {
      canonicalJob(job, 'CREATE');
      if (job.status !== 'QUEUED' || job.version !== 0) fail('CREATE_INPUT_INVALID');
      const saved = await callSave(job, null, null, 'CREATE');
      if (!isDeepStrictEqual(saved.request, job.request)) fail('CREATE_CONFLICT');
      return saved;
    },
    async createRetry({ predecessorJobId, job } = {}) {
      canonicalJob(job, 'RETRY');
      if (!JOB_ID.test(predecessorJobId || '')
        || job.schema !== ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA
        || job.status !== 'QUEUED' || job.version !== 0
        || job.request.retry_of_negative_disclosure_job_id !== predecessorJobId) {
        fail('RETRY_INPUT_INVALID');
      }
      const predecessor = await get(predecessorJobId);
      if (!predecessor || predecessor.status !== 'FAILED') fail('RETRY_PREDECESSOR_INVALID');
      const copiedRequest = Object.fromEntries(BASE_REQUEST_KEYS.map(key => [key, job.request[key]]));
      const predecessorRequest = Object.fromEntries(BASE_REQUEST_KEYS.map(key =>
        [key, predecessor.request[key]]));
      if (!isDeepStrictEqual(copiedRequest, predecessorRequest)) fail('RETRY_INPUT_INVALID');
      const saved = await callSave(job, null, null, 'RETRY');
      if (!isDeepStrictEqual(saved.request, job.request)) fail('RETRY_CONFLICT');
      return saved;
    },
    get,
    async listClaimable({ hostId, limit = 25 } = {}) {
      if (typeof hostId !== 'string' || !/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(hostId)
        || !safeInteger(limit, 1, 50)) fail('LIST_CLAIMABLE_INPUT_INVALID');
      let result;
      try {
        result = await client.from(TABLE).select('state').eq('host_id', hostId)
          .in('state->>status', ['QUEUED', 'PAUSED', 'RUNNING'])
          .order('negative_disclosure_job_id', { ascending: true }).limit(limit);
      } catch (error) { fail('LIST_CLAIMABLE_FAILED', error); }
      const rows = response(result, 'LIST_CLAIMABLE');
      if (!Array.isArray(rows) || rows.length > limit) fail('LIST_CLAIMABLE_RESULT_INVALID');
      const jobs = rows.map(row => exactObject(row, ['state'])
        ? canonicalJob(row.state, 'LIST_CLAIMABLE') : fail('LIST_CLAIMABLE_RESULT_INVALID'));
      if (jobs.some(job => job.request.host_id !== hostId
        || !['QUEUED', 'PAUSED', 'RUNNING'].includes(job.status))) {
        fail('LIST_CLAIMABLE_RESULT_INVALID');
      }
      return jobs;
    },
    async listForOrdinaryJob({ ordinaryAnalysisJobId, limit = 10 } = {}) {
      if (!ORDINARY_JOB_ID.test(ordinaryAnalysisJobId || '') || !safeInteger(limit, 1, 50)) {
        fail('LIST_ORDINARY_INPUT_INVALID');
      }
      const projection = 'negative_disclosure_job_id,ordinary_analysis_job_id,host_id,version,'
        + 'schema:state->schema,analysis_snapshot_id:state->request->>analysis_snapshot_id,'
        + 'status:state->status,created_at:state->created_at,'
        + 'updated_at:state->updated_at';
      let result;
      try {
        result = await client.from(TABLE).select(projection)
          .eq('ordinary_analysis_job_id', ordinaryAnalysisJobId)
          .order('state->>updated_at', { ascending: false }).limit(limit);
      } catch (error) { fail('LIST_ORDINARY_FAILED', error); }
      const rows = response(result, 'LIST_ORDINARY');
      const keys = ['schema', 'negative_disclosure_job_id', 'ordinary_analysis_job_id', 'host_id',
        'analysis_snapshot_id', 'status', 'version', 'created_at', 'updated_at'];
      if (!Array.isArray(rows) || rows.length > limit || rows.some(row => !exactObject(row, keys)
        || row.ordinary_analysis_job_id !== ordinaryAnalysisJobId
        || !JOB_ID.test(row.negative_disclosure_job_id || '')
        || !/^analysis-snapshot:[a-f0-9]{64}$/.test(row.analysis_snapshot_id || '')
        || !['QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED']
          .includes(row.status)
        || !safeInteger(row.version, 0, Number.MAX_SAFE_INTEGER))) {
        fail('LIST_ORDINARY_RESULT_INVALID');
      }
      return structuredClone(rows);
    },
    async compareAndSwap({ jobId, expectedVersion, nextState, claimToken = null } = {}) {
      if (!JOB_ID.test(jobId || '') || !safeInteger(expectedVersion, 0,
        Number.MAX_SAFE_INTEGER - 1) || (claimToken !== null && !UUID_V4.test(claimToken || ''))) {
        fail('COMPARE_AND_SWAP_INPUT_INVALID');
      }
      canonicalJob(nextState, 'COMPARE_AND_SWAP');
      if (nextState.negative_disclosure_job_id !== jobId
        || nextState.version !== expectedVersion + 1) fail('COMPARE_AND_SWAP_INPUT_INVALID');
      return callSave(nextState, expectedVersion, claimToken, 'COMPARE_AND_SWAP', true);
    }
  });
}

module.exports = { createSupabaseOrdinaryNegativeDisclosureJobStore };
