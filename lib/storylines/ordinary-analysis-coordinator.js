const { assertOrdinaryAnalysisJob, assertOrdinaryAnalysisOutcome, createOrdinaryAnalysisJob }
  = require('./ordinary-analysis-job');

const ABORT_MARGIN_MS = 30_000;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function now(clock) {
  const value = clock();
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_CLOCK_INVALID');
  }
  return value;
}

function publicJob(job) {
  assertOrdinaryAnalysisJob(job);
  return {
    ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    selection_key: job.request.public.selection_key,
    status: job.status,
    version: job.version,
    created_at: job.created_at,
    updated_at: job.updated_at,
    outcome: clone(job.outcome)
  };
}

function assertStore(store) {
  if (!store || ['ensureJob', 'readJob', 'claimNext', 'compareAndSwapClaim']
    .some(method => typeof store[method] !== 'function')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_REQUIRED');
  }
}

function assertWorkerIdentity(hostId, workerId) {
  if (!SAFE_NAME.test(hostId || '') || !SAFE_NAME.test(workerId || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_WORKER_INVALID');
  }
}

function assertLease(providerTimeoutMs, leaseMs) {
  if (!Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs <= 0
    || !Number.isSafeInteger(leaseMs) || leaseMs <= providerTimeoutMs + ABORT_MARGIN_MS) {
    throw new Error('ORDINARY_ANALYSIS_JOB_LEASE_INVALID');
  }
}

function assertClaimInput(input) {
  if (!JOB_ID.test(input?.ordinary_analysis_job_id || '') || !UUID.test(input?.claim_token || '')
    || !Number.isSafeInteger(input?.version) || input.version < 1) {
    throw new Error('ORDINARY_ANALYSIS_JOB_CLAIM_INVALID');
  }
}

function assertStoredJob(job, expectedId, expectedRequest) {
  assertOrdinaryAnalysisJob(job);
  if (job.ordinary_analysis_job_id !== expectedId
    || (expectedRequest && JSON.stringify(job.request) !== JSON.stringify(expectedRequest))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_STORE_BINDING_MISMATCH');
  }
  return job;
}

function createOrdinaryAnalysisCoordinator({ store, catalogue, clock = () => new Date().toISOString(),
  randomUUID = require('node:crypto').randomUUID } = {}) {
  assertStore(store);
  if (!catalogue || typeof catalogue.resolve !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_JOB_CATALOGUE_REQUIRED');
  }
  return {
    async enqueue(request) {
      const job = createOrdinaryAnalysisJob({ request, catalogue, clock });
      const saved = assertStoredJob(await store.ensureJob(job), job.ordinary_analysis_job_id, job.request);
      return publicJob(saved);
    },
    async read(jobId) {
      if (!JOB_ID.test(jobId || '')) throw new Error('ORDINARY_ANALYSIS_JOB_ID_INVALID');
      const job = await store.readJob(jobId);
      return job == null ? null : publicJob(assertStoredJob(job, jobId));
    },
    async claimNext({ host_id: hostId, worker_id: workerId,
      provider_timeout_ms: providerTimeoutMs, lease_ms: leaseMs } = {}) {
      assertWorkerIdentity(hostId, workerId);
      assertLease(providerTimeoutMs, leaseMs);
      const claimedAt = now(clock);
      const claimToken = randomUUID();
      if (!UUID.test(claimToken || '')) throw new Error('ORDINARY_ANALYSIS_JOB_CLAIM_TOKEN_INVALID');
      const expectedClaim = { claim_token: claimToken, worker_id: workerId, host_id: hostId,
        provider_timeout_ms: providerTimeoutMs, claimed_at: claimedAt,
        lease_expires_at: new Date(Date.parse(claimedAt) + leaseMs).toISOString() };
      const job = await store.claimNext({ host_id: hostId, worker_id: workerId,
        provider_timeout_ms: providerTimeoutMs, claim_token: claimToken, claimed_at: claimedAt,
        lease_expires_at: expectedClaim.lease_expires_at });
      if (job == null) return null;
      assertOrdinaryAnalysisJob(job);
      if (job.status !== 'RUNNING' || JSON.stringify(job.claim) !== JSON.stringify(expectedClaim)
        || job.request.binding.host_id !== hostId) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CLAIM_INVALID');
      }
      return { job: clone(job), claim_token: claimToken };
    },
    async renew(input) {
      assertClaimInput(input);
      const current = await store.readJob(input.ordinary_analysis_job_id);
      if (!current) throw new Error('ORDINARY_ANALYSIS_JOB_NOT_RUNNING');
      assertStoredJob(current, input.ordinary_analysis_job_id);
      if (current.status !== 'RUNNING') throw new Error('ORDINARY_ANALYSIS_JOB_NOT_RUNNING');
      if (current.claim?.claim_token !== input.claim_token || current.version !== input.version) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STALE_CLAIM');
      }
      assertLease(current.claim.provider_timeout_ms, input.lease_ms);
      const updatedAt = now(clock);
      if (Date.parse(current.claim.lease_expires_at) <= Date.parse(updatedAt)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_LEASE_EXPIRED');
      }
      const nextClaim = { ...clone(current.claim),
        lease_expires_at: new Date(Date.parse(updatedAt) + input.lease_ms).toISOString() };
      const job = await store.compareAndSwapClaim({
        ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        expected_version: input.version,
        claim_token: input.claim_token,
        must_be_unexpired_at: updatedAt,
        patch: { updated_at: updatedAt, claim: nextClaim }
      });
      assertStoredJob(job, input.ordinary_analysis_job_id, current.request);
      if (job.version !== input.version + 1 || job.status !== 'RUNNING'
        || JSON.stringify(job.claim) !== JSON.stringify(nextClaim) || job.outcome !== null) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CLAIM_INVALID');
      }
      return { job: clone(job), claim_token: input.claim_token };
    },
    async finalise(input) {
      assertClaimInput(input);
      if (!['PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(input.status)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_FINAL_STATUS_INVALID');
      }
      assertOrdinaryAnalysisOutcome(input.status, input.outcome);
      const current = await store.readJob(input.ordinary_analysis_job_id);
      if (!current) throw new Error('ORDINARY_ANALYSIS_JOB_NOT_RUNNING');
      assertStoredJob(current, input.ordinary_analysis_job_id);
      if (current.status !== 'RUNNING') throw new Error('ORDINARY_ANALYSIS_JOB_NOT_RUNNING');
      if (current.claim?.claim_token !== input.claim_token || current.version !== input.version) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STALE_CLAIM');
      }
      const updatedAt = now(clock);
      if (Date.parse(current.claim.lease_expires_at) <= Date.parse(updatedAt)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_LEASE_EXPIRED');
      }
      const job = await store.compareAndSwapClaim({
        ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        expected_version: input.version,
        claim_token: input.claim_token,
        must_be_unexpired_at: updatedAt,
        patch: { status: input.status, updated_at: updatedAt, claim: null, outcome: clone(input.outcome) }
      });
      assertStoredJob(job, input.ordinary_analysis_job_id, current.request);
      if (job.version !== input.version + 1 || job.status !== input.status || job.claim !== null
        || JSON.stringify(job.outcome) !== JSON.stringify(input.outcome)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STORE_CLAIM_INVALID');
      }
      return publicJob(job);
    }
  };
}

module.exports = { ABORT_MARGIN_MS, createOrdinaryAnalysisCoordinator };
