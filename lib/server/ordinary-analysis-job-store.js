'use strict';

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');

const PREVIEW_PROJECT_REF = 'ioszocoyphyxbgsugumg';
const PRODUCTION_PROJECT_REF = 'ngbhshfsnghfwsoemshf';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function loadOrdinaryAnalysisJobStoreConfig(env = process.env) {
  if (typeof window !== 'undefined') throw new Error('ORDINARY_ANALYSIS_JOB_STORE_SERVER_ONLY');
  if (env.VERCEL_ENV === 'production') throw new Error('ORDINARY_ANALYSIS_JOB_STORE_PRODUCTION_FORBIDDEN');
  if (env.STORYLINES_ANALYSIS_JOB_STORE_ENV !== 'preview') {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_PREVIEW_REQUIRED');
  }
  const url = env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL;
  const serviceKey = env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CREDENTIALS_REQUIRED');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_PROJECT_REF_INVALID');
  }
  const projectRef = parsed.hostname.split('.')[0];
  if (parsed.origin !== `https://${PREVIEW_PROJECT_REF}.supabase.co` || parsed.port
    || parsed.hostname !== `${PREVIEW_PROJECT_REF}.supabase.co`
    || projectRef === PRODUCTION_PROJECT_REF || parsed.username || parsed.password
    || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_PROJECT_REF_INVALID');
  }
  return { url, serviceKey };
}

function storeError(operation, error) {
  const wrapped = new Error(`ORDINARY_ANALYSIS_JOB_STORE_${operation}_FAILED`);
  wrapped.cause = error;
  return wrapped;
}

function validateJob(value, operation, allowNull = false) {
  if (value === null && allowNull) return null;
  try {
    return assertOrdinaryAnalysisJob(value);
  } catch (error) {
    throw storeError(`${operation}_RESULT_INVALID`, error);
  }
}

function canonicalTimestamp(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? new Date(value).toISOString() : value;
}

function validateTableJob(value, operation) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return validateJob(value, operation);
  }
  const { schema_version: schema, ...job } = value;
  return validateJob({ schema, ...job,
    created_at: canonicalTimestamp(job.created_at),
    updated_at: canonicalTimestamp(job.updated_at) }, operation);
}

function responseData(result, operation) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
    || result.data === undefined || result.error === undefined) {
    throw storeError(`${operation}_RESULT_INVALID`, new Error('MALFORMED_DATABASE_RESPONSE'));
  }
  if (result.error !== null) throw storeError(operation, result.error);
  return result.data;
}

async function rpc(client, name, args, operation, allowNull = false) {
  let result;
  try {
    result = await client.rpc(name, args);
  } catch (error) {
    throw storeError(operation, error);
  }
  return validateJob(responseData(result, operation), operation, allowNull);
}

function createSupabaseOrdinaryAnalysisJobStore({ client } = {}) {
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CLIENT_REQUIRED');
  }
  return Object.freeze({
    async ensureJob(job) {
      assertOrdinaryAnalysisJob(job);
      return rpc(client, 'storyline_ensure_analysis_job', { p_job: job }, 'ENSURE');
    },
    async readJob(jobId) {
      let result;
      try {
        result = await client.from('storyline_analysis_jobs')
          .select('schema_version,ordinary_analysis_job_id,request,status,version,created_at,updated_at,claim,outcome')
          .eq('ordinary_analysis_job_id', jobId).maybeSingle();
      } catch (error) {
        throw storeError('READ', error);
      }
      const data = responseData(result, 'READ');
      if (data === null) return null;
      return validateTableJob(data, 'READ');
    },
    async readJobByClaimToken(claimToken) {
      if (!UUID.test(claimToken || '')) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CLAIM_TOKEN_INVALID');
      }
      let result;
      try {
        result = await client.from('storyline_analysis_jobs')
          .select('schema_version,ordinary_analysis_job_id,request,status,version,created_at,updated_at,claim,outcome')
          .eq('status', 'RUNNING').contains('claim', { claim_token: claimToken }).maybeSingle();
      } catch (error) {
        throw storeError('READ_CLAIM', error);
      }
      const data = responseData(result, 'READ_CLAIM');
      if (data === null) return null;
      const job = validateTableJob(data, 'READ_CLAIM');
      if (job.status !== 'RUNNING' || job.claim?.claim_token !== claimToken) {
        throw storeError('READ_CLAIM_RESULT_INVALID', new Error('CLAIM_TOKEN_MISMATCH'));
      }
      return job;
    },
    async claimNext(input) {
      const args = {
        p_host_id: input.host_id,
        p_worker_id: input.worker_id,
        p_provider_timeout_ms: input.provider_timeout_ms,
        p_claim_token: input.claim_token,
        p_claimed_at: input.claimed_at,
        p_lease_expires_at: input.lease_expires_at
      };
      try {
        return await rpc(client, 'storyline_claim_analysis_job', args, 'CLAIM', true);
      } catch (error) {
        let result;
        try {
          result = await client.from('storyline_analysis_jobs')
            .select('schema_version,ordinary_analysis_job_id,request,status,version,created_at,updated_at,claim,outcome')
            .eq('status', 'RUNNING').contains('claim', { claim_token: input.claim_token }).maybeSingle();
        } catch (readError) {
          throw storeError('CLAIM_READBACK', readError);
        }
        const data = responseData(result, 'CLAIM_READBACK');
        if (data === null) throw error;
        const recovered = validateTableJob(data, 'CLAIM_READBACK');
        if (recovered.claim.claim_token !== input.claim_token
          || recovered.claim.worker_id !== input.worker_id
          || recovered.claim.host_id !== input.host_id
          || recovered.claim.provider_timeout_ms !== input.provider_timeout_ms
          || recovered.claim.claimed_at !== input.claimed_at
          || recovered.claim.lease_expires_at !== input.lease_expires_at) throw error;
        return recovered;
      }
    },
    async compareAndSwapClaim(input) {
      return rpc(client, 'storyline_compare_and_swap_analysis_job_claim', {
        p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        p_expected_version: input.expected_version,
        p_claim_token: input.claim_token,
        p_must_be_unexpired_at: input.must_be_unexpired_at,
        p_patch: input.patch
      }, 'COMPARE_AND_SWAP');
    },
    async recoverExpiredClaim(input) {
      return rpc(client, 'storyline_recover_expired_analysis_job', {
        p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        p_expected_version: input.expected_version,
        p_claim_token: input.claim_token
      }, 'RECOVER_EXPIRED');
    },
    async recoverNextExpired(input) {
      return rpc(client, 'storyline_recover_next_expired_analysis_job', {
        p_host_id: input.host_id
      }, 'RECOVER_NEXT_EXPIRED', true);
    }
  });
}

module.exports = { PREVIEW_PROJECT_REF, PRODUCTION_PROJECT_REF,
  createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig };
