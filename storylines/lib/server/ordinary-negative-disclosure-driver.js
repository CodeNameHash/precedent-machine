'use strict';

const { assertOrdinaryNegativeDisclosureJob, transitionOrdinaryNegativeDisclosureJob }
  = require('../storylines/ordinary-negative-disclosure-job');
const { assertOrdinaryNegativeDisclosureReceipt,
  createOrdinaryNegativeDisclosureReceipt }
  = require('./ordinary-negative-disclosure-receipt');

const RESULT_STATES = new Set(['IDLE', 'WAITING', 'PROGRESSED', 'STOPPED',
  'RECOVERY_REQUIRED', 'FAILED', 'BUDGET_EXHAUSTED']);
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function fail(code, cause) {
  const error = new Error(`ORDINARY_NEGATIVE_DISCLOSURE_DRIVER_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function validateInspection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== 2
    || !Object.hasOwn(value, 'total_durable_reserved_calls')
    || !Object.hasOwn(value, 'recovery_required')
    || !Number.isSafeInteger(value.total_durable_reserved_calls)
    || value.total_durable_reserved_calls < 0 || typeof value.recovery_required !== 'boolean') {
    fail('INSPECTION_INVALID');
  }
  return Object.freeze({ ...value });
}
function result(state, ordinaryAnalysisJobId) {
  if (!RESULT_STATES.has(state)
    || (state === 'IDLE' && ordinaryAnalysisJobId !== null)
    || (state !== 'IDLE' && state !== 'STOPPED'
      && !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(ordinaryAnalysisJobId || ''))
    || (state === 'STOPPED' && ordinaryAnalysisJobId !== null
      && !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(ordinaryAnalysisJobId))) {
    fail('RESULT_INVALID');
  }
  return Object.freeze({ state, ordinary_analysis_job_id: ordinaryAnalysisJobId });
}
function claimFor(job, workerId, providerTimeoutMs, claimToken, now) {
  if (!UUID_V4.test(claimToken || '')) fail('CLAIM_TOKEN_INVALID');
  return { claim_token: claimToken, worker_id: workerId, host_id: job.request.host_id,
    provider_timeout_ms: providerTimeoutMs, claimed_at: now,
    lease_expires_at: new Date(Date.parse(now) + providerTimeoutMs + 60000).toISOString() };
}
function uncertaintyPause(auditResult) {
  return ['BATCH_OWNERSHIP_UNRESOLVED', 'SAVED_RESPONSE_AWAITING_RECOVERY']
    .includes(auditResult?.pause_reason);
}

function createOrdinaryNegativeDisclosureDriver({ store, workerId, hostId,
  providerTimeoutMs = 600000, clock = () => new Date().toISOString(), randomUUID,
  inspectAuditUsage, loadJobContext, runAudit } = {}) {
  if (!store || !['listClaimable', 'compareAndSwap'].every(name => typeof store[name] === 'function')
    || typeof workerId !== 'string' || !/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(workerId)
    || typeof hostId !== 'string' || !/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(hostId)
    || !Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs < 1000
    || providerTimeoutMs > 600000 || typeof randomUUID !== 'function'
    || typeof inspectAuditUsage !== 'function' || typeof loadJobContext !== 'function'
    || typeof runAudit !== 'function') fail('CONFIG_INVALID');

  function inspect() { return validateInspection(inspectAuditUsage()); }

  async function save(job, next, claimToken) {
    return store.compareAndSwap({ jobId: job.negative_disclosure_job_id,
      expectedVersion: job.version, nextState: next, claimToken });
  }

  async function finishRecovery(job, code) {
    const next = transitionOrdinaryNegativeDisclosureJob({ job, status: 'RECOVERY_REQUIRED',
      outcome: { code }, clock });
    try { return await save(job, next, job.claim.claim_token) !== null; }
    catch { return false; }
  }

  async function runOneIteration({ signal = null, maxTotalReservedCalls } = {}) {
    if ((!Number.isSafeInteger(maxTotalReservedCalls) || maxTotalReservedCalls < 0)
      && maxTotalReservedCalls !== Number.POSITIVE_INFINITY) fail('BUDGET_INVALID');
    if (signal?.aborted) return result('STOPPED', null);
    const initialUsage = inspect();
    const jobs = await store.listClaimable({ hostId, limit: 25 });
    if (!Array.isArray(jobs)) fail('STORE_RESULT_INVALID');
    jobs.forEach(job => assertOrdinaryNegativeDisclosureJob(job));
    const observedAt = Date.parse(clock());
    const job = jobs.find(row => row.status === 'RUNNING'
      && Date.parse(row.claim.lease_expires_at) <= observedAt)
      || jobs.find(row => ['QUEUED', 'PAUSED'].includes(row.status))
      || jobs.find(row => row.status === 'RUNNING');
    if (!job) return result('IDLE', null);
    const ordinaryId = job.request.ordinary_analysis_job_id;
    if (job.request.host_id !== hostId) fail('HOST_BINDING_MISMATCH');
    if (job.status === 'RUNNING') {
      if (Date.parse(job.claim.lease_expires_at) > Date.parse(clock())) {
        return result('WAITING', ordinaryId);
      }
      await finishRecovery(job, 'ORDINARY_NEGATIVE_DISCLOSURE_LEASE_EXPIRED');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    if (initialUsage.recovery_required) return result('RECOVERY_REQUIRED', ordinaryId);

    const now = clock();
    const claim = claimFor(job, workerId, providerTimeoutMs, randomUUID(), now);
    const running = transitionOrdinaryNegativeDisclosureJob({ job, status: 'RUNNING', claim,
      clock: () => now });
    const claimed = await save(job, running, null);
    if (claimed === null) return result('WAITING', ordinaryId);
    if (signal?.aborted) {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    let context;
    try { context = await loadJobContext(claimed); }
    catch (error) {
      const failed = transitionOrdinaryNegativeDisclosureJob({ job: claimed, status: 'FAILED',
        outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' }, clock });
      try {
        const saved = await save(claimed, failed, claim.claim_token);
        return result(saved === null ? 'WAITING' : 'FAILED', ordinaryId);
      } catch {
        await finishRecovery(claimed,
          'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN');
        return result('RECOVERY_REQUIRED', ordinaryId);
      }
    }
    const canCall = initialUsage.total_durable_reserved_calls < maxTotalReservedCalls;
    let auditResult;
    try {
      auditResult = await runAudit({ job: claimed, context, signal,
        idempotencyKey: claimed.negative_disclosure_job_id, maxModelCalls: canCall ? 1 : 0 });
    } catch (error) {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    let finalUsage;
    try { finalUsage = inspect(); }
    catch {
      await finishRecovery(claimed,
        'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    if (finalUsage.total_durable_reserved_calls < initialUsage.total_durable_reserved_calls
      || finalUsage.total_durable_reserved_calls - initialUsage.total_durable_reserved_calls > 1
      || finalUsage.total_durable_reserved_calls > maxTotalReservedCalls
      || finalUsage.recovery_required || uncertaintyPause(auditResult) || signal?.aborted) {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    if (!auditResult || typeof auditResult !== 'object'
      || !/^candidate-source-audit-run:[a-f0-9]{64}$/.test(auditResult.audit_run_id || '')) {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    if (auditResult.status === 'ready') {
      let receipt;
      try {
        receipt = createOrdinaryNegativeDisclosureReceipt({ job: claimed,
          analysis_snapshot: context.analysis_snapshot, candidate_source_audit: auditResult.audit,
          background_examination_source: context.background_examination_source });
        assertOrdinaryNegativeDisclosureReceipt(receipt, { job: claimed,
          analysis_snapshot: context.analysis_snapshot,
          background_examination_source: context.background_examination_source });
      } catch (error) {
        const failed = transitionOrdinaryNegativeDisclosureJob({ job: claimed, status: 'FAILED',
          outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' }, clock });
        let saved;
        try { saved = await save(claimed, failed, claim.claim_token); }
        catch {
          await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN');
          return result('RECOVERY_REQUIRED', ordinaryId);
        }
        if (saved === null) return result('WAITING', ordinaryId);
        return result('FAILED', ordinaryId);
      }
      const ready = transitionOrdinaryNegativeDisclosureJob({ job: claimed, status: 'READY',
        outcome: { receipt }, clock });
      let saved;
      try { saved = await save(claimed, ready, claim.claim_token); }
      catch {
        await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN');
        return result('RECOVERY_REQUIRED', ordinaryId);
      }
      if (saved === null) return result('WAITING', ordinaryId);
      assertOrdinaryNegativeDisclosureReceipt(saved.outcome.receipt, { job: saved,
        analysis_snapshot: context.analysis_snapshot,
        background_examination_source: context.background_examination_source });
      return result('PROGRESSED', ordinaryId);
    }
    if (auditResult.status === 'failed') {
      const failed = transitionOrdinaryNegativeDisclosureJob({ job: claimed, status: 'FAILED',
        outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_AUDIT_FAILED' }, clock });
      let saved;
      try { saved = await save(claimed, failed, claim.claim_token); }
      catch {
        await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN');
        return result('RECOVERY_REQUIRED', ordinaryId);
      }
      if (saved === null) return result('WAITING', ordinaryId);
      return result('FAILED', ordinaryId);
    }
    if (auditResult.status !== 'partial' && auditResult.status !== 'queued') {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    const paused = transitionOrdinaryNegativeDisclosureJob({ job: claimed, status: 'PAUSED',
      outcome: { audit_run_id: auditResult.audit_run_id }, clock });
    let saved;
    try { saved = await save(claimed, paused, claim.claim_token); }
    catch {
      await finishRecovery(claimed, 'ORDINARY_NEGATIVE_DISCLOSURE_STORE_STATE_UNCERTAIN');
      return result('RECOVERY_REQUIRED', ordinaryId);
    }
    if (saved === null) return result('WAITING', ordinaryId);
    return result(canCall ? 'PROGRESSED' : 'BUDGET_EXHAUSTED', ordinaryId);
  }

  return Object.freeze({ inspect, runOneIteration });
}

module.exports = { createOrdinaryNegativeDisclosureDriver };
