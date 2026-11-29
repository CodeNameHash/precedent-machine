'use strict';

const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryAnalysisOutcome } = require('../storylines/ordinary-analysis-job');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const PHASES = new Set([null, 'CLAIM_INTENT', 'CLAIMED', 'CALL_RESERVED',
  'RECOVERY_REPLAY_RESERVED', 'PRE_AUDIT_CHECKPOINT_RESERVED',
  'RUNNER_RETURNED', 'FINALISED', 'RECOVERY_REQUIRED']);
const ZERO_RESERVATION_PHASES = new Set(['CALL_RESERVED', 'RECOVERY_REPLAY_RESERVED',
  'PRE_AUDIT_CHECKPOINT_RESERVED', 'RUNNER_RETURNED', 'FINALISED']);
const CODES = new Set(['CONFIG_INVALID', 'STATE_INVALID', 'RESULT_INVALID', 'DELIVERY_INVALID',
  'DELIVERY_FAILED', 'ITERATION_FAILED', 'ACKNOWLEDGEMENT_FAILED', 'SESSION_FAILED',
  'RECONCILIATION_FAILED']);

function fail(code) { return new Error(`ORDINARY_ANALYSIS_SERVICE_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function inspect(session) {
  const state = session.inspect();
  if (!exactKeys(state, ['phase', 'terminal_result', 'active_record_reserved_call',
    'total_durable_reserved_calls']) || !PHASES.has(state.phase)
    || typeof state.active_record_reserved_call !== 'boolean'
    || !Number.isSafeInteger(state.total_durable_reserved_calls)
    || state.total_durable_reserved_calls < 0
    || (state.active_record_reserved_call && state.total_durable_reserved_calls === 0)
    || (state.phase === null && (state.terminal_result !== null || state.active_record_reserved_call))
    || (['FINALISED', 'RECOVERY_REQUIRED', 'RUNNER_RETURNED'].includes(state.phase)
      ? !state.terminal_result || typeof state.terminal_result !== 'object'
      : state.terminal_result !== null)) throw fail('STATE_INVALID');
  if (([null, 'CLAIM_INTENT', 'CLAIMED'].includes(state.phase) && state.active_record_reserved_call)
    || (state.phase === 'CALL_RESERVED' && !state.active_record_reserved_call)) throw fail('STATE_INVALID');
  try {
    if (state.phase === 'FINALISED') terminal(state.terminal_result);
    if (state.phase === 'RECOVERY_REQUIRED') {
      if (terminal(state.terminal_result, { allowLocalRecovery: true }).status !== 'RECOVERY_REQUIRED') {
        throw fail('STATE_INVALID');
      }
    }
    if (state.phase === 'RUNNER_RETURNED') {
      const recoveryReplayed = Object.hasOwn(state.terminal_result, 'recovery_replayed');
      const preAuditApplied = Object.hasOwn(state.terminal_result,
        'pre_audit_checkpoint_applied');
      if (!exactKeys(state.terminal_result, ['status', 'outcome',
        ...(recoveryReplayed ? ['recovery_replayed'] : []),
        ...(preAuditApplied ? ['pre_audit_checkpoint_applied'] : [])])
        || !['READY', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED'].includes(state.terminal_result.status)) {
        throw fail('STATE_INVALID');
      }
      if (recoveryReplayed && (state.terminal_result.recovery_replayed !== true
        || state.terminal_result.status !== 'PAUSED')) throw fail('STATE_INVALID');
      if (preAuditApplied && (state.terminal_result.pre_audit_checkpoint_applied !== true
        || state.terminal_result.status !== 'PAUSED' || recoveryReplayed)) throw fail('STATE_INVALID');
      assertOrdinaryAnalysisOutcome(state.terminal_result.status, state.terminal_result.outcome);
    }
  } catch { throw fail('STATE_INVALID'); }
  return clone(state);
}

function terminal(value, { allowLocalRecovery = false } = {}) {
  const retry = Object.hasOwn(value || {}, 'retry_of_job_id');
  const recoveryReplayed = Object.hasOwn(value || {}, 'recovery_replayed');
  const preAuditApplied = Object.hasOwn(value || {}, 'pre_audit_checkpoint_applied');
  if (!exactKeys(value, ['status', 'outcome', 'ordinary_analysis_job_id', 'version',
    ...(retry ? ['retry_of_job_id'] : []), ...(recoveryReplayed ? ['recovery_replayed'] : []),
    ...(preAuditApplied ? ['pre_audit_checkpoint_applied'] : [])])
    || (retry && !JOB_ID.test(value.retry_of_job_id || ''))
    || (recoveryReplayed && (value.recovery_replayed !== true || !retry
      || value.status !== 'PAUSED'))) {
    throw fail('RESULT_INVALID');
  }
  if (preAuditApplied && (value.pre_audit_checkpoint_applied !== true || !retry
    || value.status !== 'PAUSED' || recoveryReplayed)) throw fail('RESULT_INVALID');
  if (value.status === 'IDLE') {
    if (value.outcome !== null || value.ordinary_analysis_job_id !== null || value.version !== null) {
      throw fail('RESULT_INVALID');
    }
  } else {
    if (!['READY', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED'].includes(value.status)) throw fail('RESULT_INVALID');
    try { assertOrdinaryAnalysisOutcome(value.status, value.outcome); } catch { throw fail('RESULT_INVALID'); }
    const localRecovery = allowLocalRecovery && value.status === 'RECOVERY_REQUIRED';
    const missingIdentity = localRecovery && value.ordinary_analysis_job_id === null && value.version === null;
    if (!missingIdentity && (typeof value.ordinary_analysis_job_id !== 'string'
      || !JOB_ID.test(value.ordinary_analysis_job_id)
      || !Number.isSafeInteger(value.version) || value.version < (localRecovery ? 1 : 2))) {
      throw fail('RESULT_INVALID');
    }
  }
  return clone(value);
}

function delivered(value, result) {
  if (!exactKeys(value, ['state', 'ordinary_analysis_job_id', 'job_version', 'receipt_id',
    'analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id'])
    || value.state !== 'DELIVERED' || value.ordinary_analysis_job_id !== result.ordinary_analysis_job_id
    || value.job_version !== result.version
    || typeof value.receipt_id !== 'string'
    || !/^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/.test(value.receipt_id)
    || ['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id']
      .some(key => value[key] !== result.outcome[key])) throw fail('DELIVERY_INVALID');
}

function waitForNext(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    function finish() { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); }
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
}

async function runOrdinaryAnalysisService({ worker, publisher, reconciler, maxTotalReservedCalls,
  maxIterations, signal, wait = waitForNext, sourceIntakeDriver, healthLifecycle,
  negativeDisclosureDriver, narrativeGenerationDriver } = {}) {
  if (typeof window !== 'undefined' || !worker || typeof worker.withExclusiveSession !== 'function'
    || !publisher || typeof publisher.publish !== 'function' || typeof wait !== 'function'
    || (reconciler !== undefined && typeof reconciler?.reconcile !== 'function')
    || (sourceIntakeDriver !== undefined
      && typeof sourceIntakeDriver?.runOneIteration !== 'function')
    || (negativeDisclosureDriver !== undefined && (!negativeDisclosureDriver
      || typeof negativeDisclosureDriver.runOneIteration !== 'function'
      || typeof negativeDisclosureDriver.inspect !== 'function'))
    || (narrativeGenerationDriver !== undefined && (!narrativeGenerationDriver
      || typeof narrativeGenerationDriver.runOneIteration !== 'function'
      || typeof narrativeGenerationDriver.inspect !== 'function'))
    || (healthLifecycle !== undefined && (!healthLifecycle
      || typeof healthLifecycle.begin !== 'function'
      || typeof healthLifecycle.recordTerminal !== 'function'))
    || !Number.isSafeInteger(maxTotalReservedCalls) || maxTotalReservedCalls < 0
    || !Number.isSafeInteger(maxIterations) || maxIterations < 1
    || (signal !== undefined && (typeof signal.aborted !== 'boolean'
      || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function'))) {
    throw fail('CONFIG_INVALID');
  }
  let iterations = 0;
  let lastJobId = null;
  let previousUsage = 0;
  let previousOrdinaryUsage = 0;
  let previousNegativeUsage = 0;
  let previousNarrativeUsage = 0;
  let negativeRecoveryRequired = false;
  let narrativeRecoveryRequired = false;
  let idleCount = 0;
  try {
    return await worker.withExclusiveSession(async session => {
      if (!session || ['inspect', 'runOneIteration', 'acknowledgeFinalised']
        .some(method => typeof session[method] !== 'function')
        || (sourceIntakeDriver && ['beginSourceCapture', 'completeSourceCapture',
          'quarantineSourceCapture'].some(method => typeof session[method] !== 'function'))) {
        throw fail('CONFIG_INVALID');
      }
      let healthSession = null;
      let healthAttempted = false;
      let terminalForHealth = null;
      let hasExactUsage = false;
      async function beginHealth() {
        if (!healthLifecycle || healthAttempted) return;
        healthAttempted = true;
        try {
          const selected = await healthLifecycle.begin({
            absolute_call_ceiling: maxTotalReservedCalls });
          if (selected && typeof selected.observe === 'function'
            && typeof selected.close === 'function') healthSession = selected;
        } catch {}
      }
      function read() {
        const state = inspect(session);
        if (state.total_durable_reserved_calls < previousOrdinaryUsage) throw fail('STATE_INVALID');
        previousOrdinaryUsage = state.total_durable_reserved_calls;
        if (negativeDisclosureDriver) {
          const negative = negativeDisclosureDriver.inspect();
          if (!exactKeys(negative, ['total_durable_reserved_calls', 'recovery_required'])
            || !Number.isSafeInteger(negative.total_durable_reserved_calls)
            || negative.total_durable_reserved_calls < previousNegativeUsage
            || typeof negative.recovery_required !== 'boolean') throw fail('STATE_INVALID');
          previousNegativeUsage = negative.total_durable_reserved_calls;
          negativeRecoveryRequired = negative.recovery_required;
        }
        if (narrativeGenerationDriver) {
          const narrative = narrativeGenerationDriver.inspect();
          if (!exactKeys(narrative, ['total_durable_reserved_calls', 'recovery_required'])
            || !Number.isSafeInteger(narrative.total_durable_reserved_calls)
            || narrative.total_durable_reserved_calls < previousNarrativeUsage
            || typeof narrative.recovery_required !== 'boolean') throw fail('STATE_INVALID');
          previousNarrativeUsage = narrative.total_durable_reserved_calls;
          narrativeRecoveryRequired = narrative.recovery_required;
        }
        const total = previousOrdinaryUsage + previousNegativeUsage + previousNarrativeUsage;
        if (!Number.isSafeInteger(total) || total < previousUsage) throw fail('STATE_INVALID');
        previousUsage = total;
        hasExactUsage = true;
        return { ...state, total_durable_reserved_calls: total };
      }
      function stopped(reason, state) {
        const result = { status: 'STOPPED', reason, iterations,
          total_durable_reserved_calls: state.total_durable_reserved_calls,
          last_job_id: lastJobId };
        terminalForHealth = result;
        try { healthSession?.observe(result); } catch {}
        return result;
      }
      try {
      while (true) {
        const before = read();
        let reservationFreeOnly = false;
        if (signal?.aborted) return stopped('SIGNAL', before);
        if (negativeRecoveryRequired || narrativeRecoveryRequired) {
          return stopped('RECOVERY_REQUIRED', before);
        }
        if (before.phase === 'RECOVERY_REQUIRED') {
          const recovery = terminal(before.terminal_result, { allowLocalRecovery: true });
          if (recovery.status !== 'RECOVERY_REQUIRED') throw fail('STATE_INVALID');
          lastJobId = recovery.ordinary_analysis_job_id;
          return stopped('RECOVERY_REQUIRED', before);
        }
        if (iterations >= maxIterations) return stopped('ITERATION_LIMIT', before);
        if (before.phase === null && reconciler) {
          let reconciled;
          try { reconciled = await reconciler.reconcile({ session, signal }); }
          catch { throw fail('RECONCILIATION_FAILED'); }
          if (!exactKeys(reconciled, ['state', 'ordinary_analysis_job_id'])
            || !['CLEAR', 'MORE', 'BLOCKED', 'STOPPED'].includes(reconciled.state)
            || (reconciled.state === 'BLOCKED'
              ? typeof reconciled.ordinary_analysis_job_id !== 'string'
                || !JOB_ID.test(reconciled.ordinary_analysis_job_id)
              : reconciled.ordinary_analysis_job_id !== null)) throw fail('RECONCILIATION_FAILED');
          const reconciledState = read();
          if (!isDeepStrictEqual(before, reconciledState)) throw fail('RECONCILIATION_FAILED');
          if (signal?.aborted || reconciled.state === 'STOPPED') return stopped('SIGNAL', reconciledState);
          if (reconciled.state === 'BLOCKED') {
            lastJobId = reconciled.ordinary_analysis_job_id;
            return stopped('RECOVERY_REQUIRED', reconciledState);
          }
          if (reconciled.state === 'MORE') { iterations += 1; continue; }
        }
        if (before.phase === null && negativeDisclosureDriver) {
          await beginHealth();
          const ordinaryUsage = previousOrdinaryUsage;
          let examination;
          try {
            examination = await negativeDisclosureDriver.runOneIteration({ signal,
              maxTotalReservedCalls: Math.max(previousNegativeUsage,
                maxTotalReservedCalls - ordinaryUsage - previousNarrativeUsage) });
          } catch {
            try { read(); } catch { hasExactUsage = false; }
            throw fail('ITERATION_FAILED');
          }
          const afterExamination = read();
          const delta = afterExamination.total_durable_reserved_calls
            - before.total_durable_reserved_calls;
          if (previousOrdinaryUsage !== ordinaryUsage
            || !isDeepStrictEqual({ ...afterExamination,
              total_durable_reserved_calls: before.total_durable_reserved_calls }, before)
            || delta > 1 || (delta > 0
              && afterExamination.total_durable_reserved_calls > maxTotalReservedCalls)
            || !exactKeys(examination, ['state', 'ordinary_analysis_job_id'])
            || !['IDLE', 'WAITING', 'PROGRESSED', 'STOPPED', 'RECOVERY_REQUIRED',
              'FAILED', 'BUDGET_EXHAUSTED'].includes(examination.state)
            || (examination.state === 'IDLE'
              ? examination.ordinary_analysis_job_id !== null || delta !== 0
              : examination.ordinary_analysis_job_id === null
                ? examination.state !== 'STOPPED'
                : !JOB_ID.test(examination.ordinary_analysis_job_id))
            || (['WAITING', 'BUDGET_EXHAUSTED'].includes(examination.state) && delta !== 0)) {
            throw fail('STATE_INVALID');
          }
          try { healthSession?.observe({
            total_durable_reserved_calls: afterExamination.total_durable_reserved_calls }); } catch {}
          if (examination.ordinary_analysis_job_id) lastJobId = examination.ordinary_analysis_job_id;
          if (signal?.aborted) return stopped('SIGNAL', afterExamination);
          if (negativeRecoveryRequired || ['STOPPED', 'RECOVERY_REQUIRED'].includes(examination.state)) {
            return stopped('RECOVERY_REQUIRED', afterExamination);
          }
          if (examination.state === 'FAILED') return stopped('FAILED', afterExamination);
          if (examination.state === 'PROGRESSED') { iterations += 1; idleCount = 0; continue; }
        }
        if (before.phase === null && narrativeGenerationDriver) {
          await beginHealth();
          const ordinaryUsage = previousOrdinaryUsage;
          const negativeUsage = previousNegativeUsage;
          let generation;
          try {
            generation = await narrativeGenerationDriver.runOneIteration({ signal,
              maxTotalReservedCalls: Math.max(previousNarrativeUsage,
                maxTotalReservedCalls - ordinaryUsage - negativeUsage) });
          } catch {
            try { read(); } catch { hasExactUsage = false; }
            throw fail('ITERATION_FAILED');
          }
          const afterGeneration = read();
          const delta = afterGeneration.total_durable_reserved_calls
            - before.total_durable_reserved_calls;
          if (previousOrdinaryUsage !== ordinaryUsage || previousNegativeUsage !== negativeUsage
            || !isDeepStrictEqual({ ...afterGeneration,
              total_durable_reserved_calls: before.total_durable_reserved_calls }, before)
            || delta > 1 || (delta > 0
              && afterGeneration.total_durable_reserved_calls > maxTotalReservedCalls)
            || !exactKeys(generation, ['state', 'ordinary_analysis_job_id'])
            || !['IDLE', 'WAITING', 'PROGRESSED', 'STOPPED', 'RECOVERY_REQUIRED',
              'FAILED', 'BUDGET_EXHAUSTED'].includes(generation.state)
            || (generation.state === 'IDLE'
              ? generation.ordinary_analysis_job_id !== null || delta !== 0
              : generation.ordinary_analysis_job_id === null
                ? generation.state !== 'STOPPED'
                : !JOB_ID.test(generation.ordinary_analysis_job_id))
            || (['WAITING', 'BUDGET_EXHAUSTED'].includes(generation.state) && delta !== 0)) {
            throw fail('STATE_INVALID');
          }
          if (generation.ordinary_analysis_job_id) lastJobId = generation.ordinary_analysis_job_id;
          if (signal?.aborted) return stopped('SIGNAL', afterGeneration);
          if (narrativeRecoveryRequired
            || ['STOPPED', 'RECOVERY_REQUIRED'].includes(generation.state)) {
            return stopped('RECOVERY_REQUIRED', afterGeneration);
          }
          if (generation.state === 'FAILED') return stopped('FAILED', afterGeneration);
          if (generation.state === 'PROGRESSED') { iterations += 1; idleCount = 0; continue; }
        }
        if (before.total_durable_reserved_calls >= maxTotalReservedCalls
          && !ZERO_RESERVATION_PHASES.has(before.phase)) {
          if (typeof session.canRunWithoutReservation !== 'function') {
            return stopped('RESERVATION_LIMIT', before);
          }
          let allowed;
          try { allowed = await session.canRunWithoutReservation(); }
          catch { throw fail('STATE_INVALID'); }
          const checked = read();
          if (!isDeepStrictEqual(checked, before) || typeof allowed !== 'boolean') {
            throw fail('STATE_INVALID');
          }
          if (!allowed) return stopped('RESERVATION_LIMIT', checked);
          reservationFreeOnly = true;
        }
        await beginHealth();
        if (before.phase === null && sourceIntakeDriver && !reservationFreeOnly) {
          let sourceResult;
          try {
            session.beginSourceCapture();
            sourceResult = await sourceIntakeDriver.runOneIteration({ signal });
            session.completeSourceCapture();
          }
          catch (error) {
            if (error?.message === 'ORDINARY_SOURCE_INTAKE_DRIVER_CAPTURE_NOT_REAPED') {
              session.quarantineSourceCapture();
            } else if (typeof sourceIntakeDriver.proveNoLiveCapture === 'function'
              && sourceIntakeDriver.proveNoLiveCapture(error) === true) {
              session.completeSourceCapture();
            }
            return stopped('SOURCE_RECOVERY_REQUIRED', before);
          }
          if (!exactKeys(sourceResult, ['state', 'ordinary_source_intake_id'])
            || !['IDLE', 'WAITING', 'PROGRESSED', 'STOPPED'].includes(sourceResult.state)
            || (sourceResult.state === 'IDLE' && sourceResult.ordinary_source_intake_id !== null)
            || (['WAITING', 'PROGRESSED'].includes(sourceResult.state)
              && sourceResult.ordinary_source_intake_id === null)
            || (sourceResult.ordinary_source_intake_id !== null
              && (typeof sourceResult.ordinary_source_intake_id !== 'string'
                || !/^ordinary-source-intake:[a-f0-9]{64}$/.test(
                  sourceResult.ordinary_source_intake_id)))) {
            return stopped('SOURCE_RECOVERY_REQUIRED', before);
          }
          const sourceState = read();
          if (!isDeepStrictEqual(before, sourceState)) throw fail('STATE_INVALID');
          if (sourceResult.state === 'STOPPED') return stopped(signal?.aborted
            ? 'SIGNAL' : 'SOURCE_RECOVERY_REQUIRED', sourceState);
          if (signal?.aborted) return stopped('SIGNAL', sourceState);
        }
        let result;
        try { result = await session.runOneIteration({ maxTotalReservedCalls:
          Math.max(0, maxTotalReservedCalls - previousNegativeUsage
            - previousNarrativeUsage) }); }
        catch { throw fail('ITERATION_FAILED'); }
        result = terminal(result, { allowLocalRecovery: true });
        iterations += 1;
        lastJobId = result.ordinary_analysis_job_id;
        const after = read();
        if (!['FINALISED', 'RECOVERY_REQUIRED'].includes(after.phase)
          || !isDeepStrictEqual(after.terminal_result, result)
          || after.total_durable_reserved_calls > before.total_durable_reserved_calls + 1
          || (after.total_durable_reserved_calls > before.total_durable_reserved_calls
            && (ZERO_RESERVATION_PHASES.has(before.phase)
              || after.total_durable_reserved_calls > maxTotalReservedCalls))) throw fail('STATE_INVALID');
        try { healthSession?.observe({
          total_durable_reserved_calls: after.total_durable_reserved_calls }); } catch {}
        if (result.status === 'RECOVERY_REQUIRED' || result.status === 'FAILED') {
          return stopped(result.status, after);
        }
        if (after.phase !== 'FINALISED') throw fail('STATE_INVALID');
        if (result.status === 'READY') {
          let receipt;
          try { receipt = await publisher.publish(result.ordinary_analysis_job_id); }
          catch { throw fail('DELIVERY_FAILED'); }
          delivered(receipt, result);
        }
        try { session.acknowledgeFinalised(result); }
        catch { throw fail('ACKNOWLEDGEMENT_FAILED'); }
        const acknowledged = read();
        if (acknowledged.phase !== null
          || acknowledged.total_durable_reserved_calls !== after.total_durable_reserved_calls) {
          throw fail('STATE_INVALID');
        }
        if (signal?.aborted) return stopped('SIGNAL', acknowledged);
        if (result.recovery_replayed === true) {
          return stopped('RECOVERY_REPLAYED', acknowledged);
        }
        if (result.pre_audit_checkpoint_applied === true) {
          return stopped('PRE_AUDIT_CHECKPOINT_APPLIED', acknowledged);
        }
        if (iterations >= maxIterations) return stopped('ITERATION_LIMIT', acknowledged);
        idleCount = result.status === 'IDLE' ? idleCount + 1 : 0;
        const delay = result.status === 'IDLE' ? Math.min(2000 * 2 ** Math.min(idleCount - 1, 4), 30000)
          : result.status === 'PAUSED' ? 100 : 0;
        if (delay) await wait(delay, signal);
      }
      } finally {
        const healthResult = terminalForHealth || { status: 'STOPPED', reason: 'SESSION_FAILED',
          iterations, total_durable_reserved_calls: hasExactUsage ? previousUsage : null,
          last_job_id: lastJobId };
        if (healthSession) {
          try { await healthSession.close(healthResult); } catch {}
        } else if (healthLifecycle && !healthAttempted) {
          healthAttempted = true;
          try {
            await healthLifecycle.recordTerminal({
              absolute_call_ceiling: maxTotalReservedCalls, result: healthResult });
          } catch {}
        }
      }
    });
  } catch (error) {
    const prefix = 'ORDINARY_ANALYSIS_SERVICE_';
    const code = typeof error?.message === 'string' && error.message.startsWith(prefix)
      ? error.message.slice(prefix.length) : null;
    throw fail(CODES.has(code) ? code : 'SESSION_FAILED');
  }
}

module.exports = { runOrdinaryAnalysisService };
