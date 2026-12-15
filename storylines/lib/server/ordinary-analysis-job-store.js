'use strict';

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { validateAuditRecoveryTerminalisationProof, validateAuditRecoveryTerminalisation }
  = require('../storylines/ordinary-analysis-audit-recovery-terminalisation');
const { isDeepStrictEqual } = require('node:util');
const { validateCompletedAuditRetryReconciliation,
  validateCompletedAuditRetryReconciliationProof }
  = require('../storylines/ordinary-analysis-completed-audit-retry-reconciliation');

const PREVIEW_PROJECT_REF = 'ioszocoyphyxbgsugumg';
const PRODUCTION_PROJECT_REF = 'ngbhshfsnghfwsoemshf';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HOST_ID = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const HOST_LIST_STATUSES = new Set(['QUEUED', 'PAUSED', 'RUNNING', 'RECOVERY_REQUIRED', 'READY']);
const HOST_LIST_FIELDS = ['schema_version', 'ordinary_analysis_job_id', 'request', 'status',
  'version', 'created_at', 'updated_at', 'claim', 'outcome'];
const AUDIT_RETRY_INPUT_KEYS = ['ordinary_analysis_job_id', 'expected_version',
  'expected_request', 'claim'];
const CLAIM_KEYS = ['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
  'claimed_at', 'lease_expires_at'];
const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || seen.has(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors).filter(key => key !== 'length');
    const valid = keys.length === value.length && keys.every((key, index) => key === String(index)
      && Object.hasOwn(descriptors[key], 'value') && descriptors[key].enumerable
      && plainData(descriptors[key].value, seen));
    seen.delete(value);
    return valid;
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  const valid = keys.every(key => typeof key === 'string'
    && Object.hasOwn(descriptors[key], 'value')
    && descriptors[key].enumerable
    && plainData(descriptors[key].value, seen));
  seen.delete(value);
  return valid;
}

function exactTimestamp(value) {
  if (typeof value !== 'string' || !CANONICAL_TIMESTAMP.test(value)) return false;
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

function auditRetryClaimInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !plainData(input)
    || Reflect.ownKeys(input).length !== AUDIT_RETRY_INPUT_KEYS.length
    || !AUDIT_RETRY_INPUT_KEYS.every(key => Object.hasOwn(input, key))
    || !JOB_ID.test(input.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(input.expected_version) || input.expected_version < 1
    || !input.expected_request || Array.isArray(input.expected_request)
    || !input.claim || Array.isArray(input.claim)
    || Reflect.ownKeys(input.claim).length !== CLAIM_KEYS.length
    || !CLAIM_KEYS.every(key => Object.hasOwn(input.claim, key))
    || !UUID.test(input.claim.claim_token || '')
    || typeof input.claim.worker_id !== 'string' || !HOST_ID.test(input.claim.worker_id)
    || typeof input.claim.host_id !== 'string' || !HOST_ID.test(input.claim.host_id)
    || input.claim.provider_timeout_ms !== 600_000
    || !exactTimestamp(input.claim.claimed_at)
    || !exactTimestamp(input.claim.lease_expires_at)
    || Date.parse(input.claim.lease_expires_at) - Date.parse(input.claim.claimed_at) !== 660_000) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RETRY_CLAIM_INPUT_INVALID');
  }
  return structuredClone(input);
}

function exactAuditRetryClaim(job, input) {
  return job.ordinary_analysis_job_id === input.ordinary_analysis_job_id
    && job.status === 'RUNNING'
    && job.version === input.expected_version + 1
    && isDeepStrictEqual(job.request, input.expected_request)
    && isDeepStrictEqual(job.claim, input.claim)
    && job.outcome === null;
}

function hostListInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || !Object.hasOwn(input, 'host_id') || !Object.hasOwn(input, 'status')
    || !Reflect.ownKeys(input).every(key => ['host_id', 'status', 'after_job_id', 'limit'].includes(key))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_LIST_HOST_INPUT_INVALID');
  }
  const hostId = input.host_id;
  const status = input.status;
  const afterId = Object.hasOwn(input, 'after_job_id') ? input.after_job_id : null;
  const limit = Object.hasOwn(input, 'limit') ? input.limit : 25;
  if (typeof hostId !== 'string' || !HOST_ID.test(hostId) || hostId.trim() !== hostId
    || !HOST_LIST_STATUSES.has(status)
    || (afterId !== null && (typeof afterId !== 'string'
      || afterId.length !== 'ordinary-analysis-job:'.length + 64 || !JOB_ID.test(afterId)))
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_LIST_HOST_INPUT_INVALID');
  }
  return { hostId, status, afterId, limit };
}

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
    async failExhaustedAuditRecovery(input) {
      if (!exactKeys(input, ['proof']) || !plainData(input.proof)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RECOVERY_EXHAUSTED_INPUT_INVALID');
      }
      let proof;
      try { proof = structuredClone(validateAuditRecoveryTerminalisationProof(input.proof)); }
      catch { throw new Error('ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RECOVERY_EXHAUSTED_INPUT_INVALID'); }
      function checked(value, operation) {
        if (!exactKeys(value, ['job', 'terminalisation'])) {
          throw storeError(`${operation}_RESULT_INVALID`, new Error('PAIR_INVALID'));
        }
        try {
          if (!isDeepStrictEqual(value.terminalisation?.proof, proof)) {
            throw new Error('PROOF_MISMATCH');
          }
          return validateAuditRecoveryTerminalisation(value);
        }
        catch (error) { throw storeError(`${operation}_RESULT_INVALID`, error); }
      }
      let initialError;
      try {
        const result = await client.rpc('storyline_fail_exhausted_analysis_audit_recovery',
          { p_proof: proof });
        return checked(responseData(result, 'AUDIT_RECOVERY_EXHAUSTED'),
          'AUDIT_RECOVERY_EXHAUSTED');
      } catch (error) {
        initialError = /^ORDINARY_ANALYSIS_JOB_STORE_/.test(error?.message || '')
          ? error : storeError('AUDIT_RECOVERY_EXHAUSTED', error);
      }
      let proofResult;
      let jobResult;
      try {
        proofResult = await client.from('storyline_analysis_audit_recovery_terminalisations')
          .select('terminalisation').eq('terminalisation_proof_id',
            proof.terminalisation_proof_id).maybeSingle();
        jobResult = await client.from('storyline_analysis_jobs').select(HOST_LIST_FIELDS.join(','))
          .eq('ordinary_analysis_job_id', proof.ordinary_analysis_job_id).maybeSingle();
      } catch { throw initialError; }
      let terminalisation;
      let job;
      try {
        const proofRow = responseData(proofResult, 'AUDIT_RECOVERY_EXHAUSTED_READBACK');
        const jobRow = responseData(jobResult, 'AUDIT_RECOVERY_EXHAUSTED_READBACK');
        if (!exactKeys(proofRow, ['terminalisation']) || jobRow === null) throw initialError;
        terminalisation = proofRow.terminalisation;
        job = validateTableJob(jobRow, 'AUDIT_RECOVERY_EXHAUSTED_READBACK');
        return checked({ job, terminalisation }, 'AUDIT_RECOVERY_EXHAUSTED_READBACK');
      } catch (error) {
        if (error === initialError) throw error;
        throw initialError;
      }
    },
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
    async readJobSuccessor(parentJobId) {
      if (!JOB_ID.test(parentJobId || '')) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_SUCCESSOR_ID_INVALID');
      }
      let result;
      try {
        result = await client.from('storyline_analysis_jobs')
          .select('schema_version,ordinary_analysis_job_id,request,status,version,created_at,updated_at,claim,outcome')
          .eq('retry_of_job_id', parentJobId).maybeSingle();
      } catch (error) {
        throw storeError('READ_SUCCESSOR', error);
      }
      const data = responseData(result, 'READ_SUCCESSOR');
      if (data === null) return null;
      const job = validateTableJob(data, 'READ_SUCCESSOR');
      if (job.request.public.retry_of_job_id !== parentJobId) {
        throw storeError('READ_SUCCESSOR_RESULT_INVALID', new Error('SUCCESSOR_PARENT_MISMATCH'));
      }
      return job;
    },
    async retryFailedJob(input) {
      assertOrdinaryAnalysisJob(input?.proposed_job);
      return rpc(client, 'storyline_retry_failed_analysis_job', {
        p_ordinary_source_intake_id: input.ordinary_source_intake_id,
        p_failed_job_id: input.failed_job_id,
        p_request_nonce: input.request_nonce,
        p_requested_at: input.requested_at,
        p_proposed_job: input.proposed_job
      }, 'RETRY_FAILED');
    },
    async listHostJobs(input) {
      const { hostId, status, afterId, limit } = hostListInput(input);
      let result;
      try {
        let query = client.from('storyline_analysis_jobs').select(HOST_LIST_FIELDS.join(','))
          .eq('host_id', hostId).eq('status', status);
        if (afterId !== null) query = query.gt('ordinary_analysis_job_id', afterId);
        result = await query.order('ordinary_analysis_job_id', { ascending: true }).limit(limit + 1);
      } catch (error) {
        throw storeError('LIST_HOST', error);
      }
      const data = responseData(result, 'LIST_HOST');
      if (!Array.isArray(data) || data.length > limit + 1) {
        throw storeError('LIST_HOST_RESULT_INVALID', new Error('HOST_PAGE_INVALID'));
      }
      const jobs = [];
      let previousId = afterId;
      for (const row of data) {
        if (!row || typeof row !== 'object' || Array.isArray(row)
          || Reflect.ownKeys(row).length !== HOST_LIST_FIELDS.length
          || !Reflect.ownKeys(row).every(key => HOST_LIST_FIELDS.includes(key))) {
          throw storeError('LIST_HOST_RESULT_INVALID', new Error('HOST_PAGE_ROW_INVALID'));
        }
        const job = validateTableJob(row, 'LIST_HOST');
        if (job.request.binding.host_id !== hostId || job.status !== status
          || (previousId !== null && job.ordinary_analysis_job_id <= previousId)) {
          throw storeError('LIST_HOST_RESULT_INVALID', new Error('HOST_PAGE_SCOPE_OR_ORDER_INVALID'));
        }
        jobs.push(job);
        previousId = job.ordinary_analysis_job_id;
      }
      return { jobs: jobs.slice(0, limit),
        next_after_job_id: jobs.length > limit ? jobs[limit - 1].ordinary_analysis_job_id : null };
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
    async claimAuditRetry(value) {
      const input = auditRetryClaimInput(value);
      const args = {
        p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        p_expected_version: input.expected_version,
        p_expected_request: input.expected_request,
        p_claim: input.claim
      };
      let initialError;
      let result;
      try {
        result = await client.rpc('storyline_claim_analysis_job_audit_retry', args);
      } catch (error) {
        initialError = storeError('AUDIT_RETRY_CLAIM', error);
      }
      if (!initialError) {
        if (!result || typeof result !== 'object' || Array.isArray(result)
          || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
          || result.data === undefined || result.error === undefined) {
          throw storeError('AUDIT_RETRY_CLAIM_RESULT_INVALID',
            new Error('MALFORMED_DATABASE_RESPONSE'));
        }
        if (result.error !== null) {
          initialError = storeError('AUDIT_RETRY_CLAIM', result.error);
        } else {
          const claimed = validateJob(result.data, 'AUDIT_RETRY_CLAIM');
          if (!exactAuditRetryClaim(claimed, input)) {
            throw storeError('AUDIT_RETRY_CLAIM_RESULT_INVALID',
              new Error('AUDIT_RETRY_CLAIM_BINDING_MISMATCH'));
          }
          return claimed;
        }
      }
      try {
        result = await client.from('storyline_analysis_jobs')
          .select(HOST_LIST_FIELDS.join(','))
          .eq('ordinary_analysis_job_id', input.ordinary_analysis_job_id)
          .eq('status', 'RUNNING')
          .contains('claim', { claim_token: input.claim.claim_token }).maybeSingle();
      } catch (error) {
        throw storeError('AUDIT_RETRY_CLAIM_READBACK', error);
      }
      const data = responseData(result, 'AUDIT_RETRY_CLAIM_READBACK');
      if (data === null) throw initialError;
      const recovered = validateTableJob(data, 'AUDIT_RETRY_CLAIM_READBACK');
      if (!exactAuditRetryClaim(recovered, input)) throw initialError;
      return recovered;
    },
    async claimProviderUncertainAuditRetry(value) {
      const input = auditRetryClaimInput(value);
      const args = {
        p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        p_expected_version: input.expected_version,
        p_expected_request: input.expected_request,
        p_claim: input.claim
      };
      let initialError;
      let result;
      try {
        result = await client.rpc('storyline_claim_analysis_job_provider_uncertain_audit_retry', args);
      } catch (error) {
        initialError = storeError('PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM', error);
      }
      if (!initialError) {
        if (!result || typeof result !== 'object' || Array.isArray(result)
          || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
          || result.data === undefined || result.error === undefined) {
          throw storeError('PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM_RESULT_INVALID',
            new Error('MALFORMED_DATABASE_RESPONSE'));
        }
        if (result.error !== null) {
          initialError = storeError('PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM', result.error);
        } else {
          const claimed = validateJob(result.data, 'PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM');
          if (!exactAuditRetryClaim(claimed, input)) {
            throw storeError('PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM_RESULT_INVALID',
              new Error('AUDIT_RETRY_CLAIM_BINDING_MISMATCH'));
          }
          return claimed;
        }
      }
      try {
        result = await client.from('storyline_analysis_jobs')
          .select(HOST_LIST_FIELDS.join(','))
          .eq('ordinary_analysis_job_id', input.ordinary_analysis_job_id)
          .eq('status', 'RUNNING')
          .contains('claim', { claim_token: input.claim.claim_token }).maybeSingle();
      } catch (error) {
        throw storeError('PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM_READBACK', error);
      }
      const data = responseData(result, 'PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM_READBACK');
      if (data === null) throw initialError;
      const recovered = validateTableJob(data, 'PROVIDER_UNCERTAIN_AUDIT_RETRY_CLAIM_READBACK');
      if (!exactAuditRetryClaim(recovered, input)) throw initialError;
      return recovered;
    },
    async reconcileCompletedAuditRetry(proof) {
      try { validateCompletedAuditRetryReconciliationProof(proof); } catch {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_COMPLETED_AUDIT_RETRY_INPUT_INVALID');
      }
      let result;
      let initialError;
      try {
        result = await client.rpc('storyline_reconcile_completed_analysis_audit_retry',
          { p_proof: structuredClone(proof) });
      } catch (error) {
        initialError = storeError('COMPLETED_AUDIT_RETRY_RECONCILIATION', error);
      }
      if (!initialError && result?.error === null && result?.data) {
        const job = validateJob(result.data.job, 'COMPLETED_AUDIT_RETRY_RECONCILIATION');
        const reconciliation = result.data.reconciliation;
        if (!reconciliation || !isDeepStrictEqual(reconciliation.proof, proof)
          || reconciliation.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
          || reconciliation.resulting_job_version !== job.version
          || reconciliation.resulting_status !== job.status
          || !isDeepStrictEqual(reconciliation.resulting_outcome, job.outcome)) {
          throw storeError('COMPLETED_AUDIT_RETRY_RECONCILIATION_RESULT_INVALID',
            new Error('RECONCILIATION_BINDING_MISMATCH'));
        }
        return validateCompletedAuditRetryReconciliation({ job,
          reconciliation: structuredClone(reconciliation) });
      }
      if (!initialError) initialError = storeError('COMPLETED_AUDIT_RETRY_RECONCILIATION',
        result?.error || new Error('MALFORMED_DATABASE_RESPONSE'));
      try {
        result = await client.from('storyline_analysis_completed_audit_retry_reconciliations')
          .select('reconciliation')
          .eq('reconciliation_proof_id', proof.reconciliation_proof_id).maybeSingle();
      } catch (error) {
        throw storeError('COMPLETED_AUDIT_RETRY_RECONCILIATION_READBACK', error);
      }
      const rows = responseData(result, 'COMPLETED_AUDIT_RETRY_RECONCILIATION_READBACK');
      if (rows === null) throw initialError;
      const reconciliation = rows.reconciliation;
      if (!reconciliation || !isDeepStrictEqual(reconciliation.proof, proof)) throw initialError;
      let jobResult;
      try {
        jobResult = await client.from('storyline_analysis_jobs')
          .select(HOST_LIST_FIELDS.join(','))
          .eq('ordinary_analysis_job_id', proof.ordinary_analysis_job_id).maybeSingle();
      } catch (error) {
        throw storeError('COMPLETED_AUDIT_RETRY_RECONCILIATION_READBACK', error);
      }
      const job = validateTableJob(responseData(jobResult,
        'COMPLETED_AUDIT_RETRY_RECONCILIATION_READBACK'),
      'COMPLETED_AUDIT_RETRY_RECONCILIATION_READBACK');
      if (reconciliation.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
        || reconciliation.resulting_job_version !== job.version
        || reconciliation.resulting_status !== job.status
        || !isDeepStrictEqual(reconciliation.resulting_outcome, job.outcome)) throw initialError;
      return validateCompletedAuditRetryReconciliation({ job,
        reconciliation: structuredClone(reconciliation) });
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
