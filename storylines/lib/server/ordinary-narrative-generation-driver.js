'use strict';

const { transitionOrdinaryNarrativeGenerationJob,
  assertOrdinaryNarrativeGenerationJob }
  = require('../storylines/ordinary-narrative-generation-job');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function fail(code, cause) {
  const error = new Error(`ORDINARY_NARRATIVE_GENERATION_DRIVER_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function output(state, jobId = null) { return Object.freeze({ state,
  ordinary_analysis_job_id: jobId }); }
function createOrdinaryNarrativeGenerationDriver({ store, workerId, hostId,
  providerTimeoutMs, randomUUID, inspectUsage, loadContext, runGeneration,
  canRunWithoutReservation, clock = () => new Date().toISOString() } = {}) {
  if (!store || !['listClaimable', 'compareAndSwap'].every(name => typeof store[name] === 'function')
    || typeof workerId !== 'string' || !workerId || typeof hostId !== 'string' || !hostId
    || !Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs < 1000
    || providerTimeoutMs > 600000 || typeof randomUUID !== 'function'
    || typeof inspectUsage !== 'function' || typeof loadContext !== 'function'
    || typeof runGeneration !== 'function' || typeof canRunWithoutReservation !== 'function') {
    fail('CONFIG_INVALID');
  }
  function inspect() {
    const value = inspectUsage();
    if (!value || Reflect.ownKeys(value).length !== 2
      || !Number.isSafeInteger(value.total_durable_reserved_calls)
      || value.total_durable_reserved_calls < 0 || typeof value.recovery_required !== 'boolean') {
      fail('INSPECTION_INVALID');
    }
    return Object.freeze({ ...value });
  }
  async function save(job, next, token) {
    return store.compareAndSwap({ jobId: job.narrative_generation_job_id,
      expectedVersion: job.version, nextState: next, claimToken: token });
  }
  async function recover(job, code) {
    const next = transitionOrdinaryNarrativeGenerationJob({ job, status: 'RECOVERY_REQUIRED',
      outcome: { code }, clock });
    try { await save(job, next, job.claim.claim_token); } catch {}
    return output('RECOVERY_REQUIRED', job.request.ordinary_analysis_job_id);
  }
  async function runOneIteration({ signal = null, maxTotalReservedCalls } = {}) {
    if ((!Number.isSafeInteger(maxTotalReservedCalls) || maxTotalReservedCalls < 0)
      && maxTotalReservedCalls !== Number.POSITIVE_INFINITY) fail('BUDGET_INVALID');
    if (signal?.aborted) return output('STOPPED');
    const before = inspect();
    const jobs = await store.listClaimable({ hostId, limit: 25 });
    if (!Array.isArray(jobs)) fail('STORE_RESULT_INVALID');
    jobs.forEach(assertOrdinaryNarrativeGenerationJob);
    const now = clock();
    const job = jobs.find(row => row.status === 'RUNNING'
      && Date.parse(row.claim.lease_expires_at) <= Date.parse(now))
      || jobs.find(row => row.status === 'QUEUED') || jobs.find(row => row.status === 'RUNNING');
    if (!job) return output('IDLE');
    const ordinaryId = job.request.ordinary_analysis_job_id;
    if (job.request.host_id !== hostId) fail('HOST_BINDING_MISMATCH');
    if (before.recovery_required) return output('RECOVERY_REQUIRED', ordinaryId);
    const replayOnly = job.status === 'RUNNING';
    if (replayOnly && Date.parse(job.claim.lease_expires_at) > Date.parse(now)) {
      return output('WAITING', ordinaryId);
    }
    const replayAvailable = canRunWithoutReservation(job);
    if (replayOnly && !replayAvailable) {
      return recover(job, 'ORDINARY_NARRATIVE_GENERATION_LEASE_EXPIRED');
    }
    if (!replayOnly && before.total_durable_reserved_calls >= maxTotalReservedCalls
      && !replayAvailable) return output('BUDGET_EXHAUSTED', ordinaryId);
    const token = randomUUID();
    if (!UUID.test(token || '')) fail('CLAIM_TOKEN_INVALID');
    const claim = { claim_token: token, worker_id: workerId, host_id: hostId,
      provider_timeout_ms: providerTimeoutMs, claimed_at: now,
      lease_expires_at: new Date(Date.parse(now) + providerTimeoutMs + 60000).toISOString() };
    const running = transitionOrdinaryNarrativeGenerationJob({ job, status: 'RUNNING', claim,
      clock: () => now });
    const claimed = await save(job, running, replayOnly ? job.claim.claim_token : null);
    if (!claimed) return output('WAITING', ordinaryId);
    if (signal?.aborted) return recover(claimed,
      'ORDINARY_NARRATIVE_GENERATION_PROVIDER_STATE_UNCERTAIN');
    let context;
    try { context = await loadContext(claimed); }
    catch {
      const failed = transitionOrdinaryNarrativeGenerationJob({ job: claimed, status: 'FAILED',
        outcome: { code: 'ORDINARY_NARRATIVE_GENERATION_BINDING_DRIFT' }, clock });
      try { return output(await save(claimed, failed, token) ? 'FAILED' : 'WAITING', ordinaryId); }
      catch { return recover(claimed, 'ORDINARY_NARRATIVE_GENERATION_STORE_STATE_UNCERTAIN'); }
    }
    let generated;
    try {
      generated = await runGeneration({ job: claimed, context, signal,
        maxModelCalls: replayOnly || before.total_durable_reserved_calls >= maxTotalReservedCalls
          ? 0 : 1 });
    } catch { return recover(claimed,
      'ORDINARY_NARRATIVE_GENERATION_PROVIDER_STATE_UNCERTAIN'); }
    let after;
    try { after = inspect(); } catch { return recover(claimed,
      'ORDINARY_NARRATIVE_GENERATION_STORE_STATE_UNCERTAIN'); }
    const delta = after.total_durable_reserved_calls - before.total_durable_reserved_calls;
    if (delta < 0 || delta > 1 || (replayOnly && delta !== 0)
      || after.total_durable_reserved_calls > maxTotalReservedCalls
      || after.recovery_required || signal?.aborted) return recover(claimed,
      'ORDINARY_NARRATIVE_GENERATION_PROVIDER_STATE_UNCERTAIN');
    if (!generated || generated.status !== 'READY'
      || !/^narrative-revision:[a-f0-9]{64}$/.test(generated.narrative_revision_id || '')
      || !/^narrative-model-run:[a-f0-9]{64}$/.test(generated.narrative_model_run_id || '')
      || generated.narrative_input_id !== claimed.request.narrative_input_id) {
      return recover(claimed, 'ORDINARY_NARRATIVE_GENERATION_PROVIDER_STATE_UNCERTAIN');
    }
    const ready = transitionOrdinaryNarrativeGenerationJob({ job: claimed, status: 'READY',
      outcome: { narrative_revision_id: generated.narrative_revision_id,
        narrative_model_run_id: generated.narrative_model_run_id,
        narrative_input_id: generated.narrative_input_id }, clock });
    try { return output(await save(claimed, ready, token) ? 'PROGRESSED' : 'WAITING', ordinaryId); }
    catch { return recover(claimed, 'ORDINARY_NARRATIVE_GENERATION_STORE_STATE_UNCERTAIN'); }
  }
  return Object.freeze({ inspect, runOneIteration });
}

module.exports = { createOrdinaryNarrativeGenerationDriver };
