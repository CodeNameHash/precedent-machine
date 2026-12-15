const test = require('node:test');
const assert = require('node:assert/strict');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const idle = { status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null };
const ready = { status: 'READY', ordinary_analysis_job_id: jobId, version: 2,
  outcome: { analysis_run_id: `analysis-run:${'b'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'c'.repeat(64)}`,
    candidate_source_audit_id: `candidate-source-audit:${'d'.repeat(64)}`,
    completed_source_units: 3, total_source_units: 3 } };
const paused = { status: 'PAUSED', ordinary_analysis_job_id: jobId, version: 2,
  outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1, total_source_units: 3 } };

function fixture({ results = [idle], initial = null, usage = 0, onRun, onPublish, onWait,
  canRunWithoutReservation, reserveResults = true } = {}) {
  let active = initial && structuredClone(initial);
  let used = usage;
  let index = 0;
  let locked = false;
  const events = [];
  const session = {
    inspect() { assert.equal(locked, true); return {
      phase: active?.phase || null, terminal_result: structuredClone(active?.result || null),
      active_record_reserved_call: active?.reserved || false, total_durable_reserved_calls: used
    }; },
    async runOneIteration(options) {
      assert.equal(locked, true); events.push(['run', options]);
      if (onRun) await onRun();
      if (active) return structuredClone(active.result);
      const result = structuredClone(results[index++] || idle);
      if (reserveResults && result.status !== 'IDLE' && result.recovery_replayed !== true
        && result.pre_audit_checkpoint_applied !== true) used += 1;
      active = { phase: 'FINALISED', result,
        reserved: reserveResults && result.status !== 'IDLE' && result.recovery_replayed !== true
          && result.pre_audit_checkpoint_applied !== true };
      return result;
    },
    acknowledgeFinalised(result) {
      assert.equal(locked, true); assert.deepEqual(result, active.result);
      events.push(['ack', result.status]); active = null;
      return '/private/test/worker.completed';
    },
    beginSourceCapture() { assert.equal(locked, true); },
    completeSourceCapture() { assert.equal(locked, true); },
    quarantineSourceCapture() { assert.equal(locked, true); events.push(['quarantine']); }
  };
  if (canRunWithoutReservation !== undefined) {
    session.canRunWithoutReservation = async () => {
      assert.equal(locked, true); events.push(['preflight']);
      return canRunWithoutReservation;
    };
  }
  return { events, session,
    worker: { async withExclusiveSession(callback) {
      assert.equal(locked, false); locked = true;
      try { return await callback(session); } finally { locked = false; }
    } },
    publisher: { async publish(id) {
      assert.equal(locked, true); assert.equal(id, jobId); events.push(['publish', id]);
      if (onPublish) await onPublish();
      return { state: 'DELIVERED', ordinary_analysis_job_id: id, job_version: ready.version,
        receipt_id: `ordinary-analysis-result-package-receipt:${'e'.repeat(64)}`,
        analysis_run_id: ready.outcome.analysis_run_id,
        analysis_snapshot_id: ready.outcome.analysis_snapshot_id,
        candidate_source_audit_id: ready.outcome.candidate_source_audit_id };
    } },
    async wait(ms, signal) { assert.equal(locked, true); events.push(['wait', ms]);
      if (onWait) await onWait(signal); }
  };
}

function run(saved, options = {}) {
  return runOrdinaryAnalysisService({ ...saved, maxTotalReservedCalls: 10,
    maxIterations: 1, ...options });
}

function negativeFixture({ usage = 0, recovery = false, steps = [] } = {}) {
  let used = usage;
  let needsRecovery = recovery;
  const ceilings = [];
  return {
    ceilings,
    inspect: () => ({ total_durable_reserved_calls: used, recovery_required: needsRecovery }),
    async runOneIteration({ maxTotalReservedCalls }) {
      ceilings.push(maxTotalReservedCalls);
      const step = steps.shift() || { state: 'IDLE' };
      used += step.reserved || 0;
      if (step.recovery) needsRecovery = true;
      if (step.error) throw new Error('private negative examination detail');
      return { state: step.state,
        ordinary_analysis_job_id: step.state === 'IDLE' ? null : jobId };
    }
  };
}

test('supplementary examination and ordinary work share one durable call ceiling', async () => {
  const saved = fixture({ usage: 5, results: [paused] });
  const negative = negativeFixture({ usage: 3,
    steps: [{ state: 'PROGRESSED', reserved: 1 }] });
  const result = await run(saved, { negativeDisclosureDriver: negative,
    maxTotalReservedCalls: 10, maxIterations: 2 });
  assert.equal(result.total_durable_reserved_calls, 10);
  assert.deepEqual(negative.ceilings, [5, 5]);
  assert.deepEqual(saved.events.filter(row => row[0] === 'run'),
    [['run', { maxTotalReservedCalls: 6 }]]);
  assert.equal(result.reason, 'ITERATION_LIMIT');
});

test('ordinary, negative and narrative work share one unchanged durable call ceiling', async () => {
  const saved = fixture({ usage: 5, results: [paused] });
  const negative = negativeFixture({ usage: 2, steps: [{ state: 'IDLE' }] });
  const narrative = negativeFixture({ usage: 1,
    steps: [{ state: 'PROGRESSED', reserved: 1 }] });
  const result = await run(saved, { negativeDisclosureDriver: negative,
    narrativeGenerationDriver: narrative, maxTotalReservedCalls: 10, maxIterations: 2 });
  assert.equal(result.total_durable_reserved_calls, 10);
  assert.deepEqual(negative.ceilings, [4, 3]);
  assert.deepEqual(narrative.ceilings, [3, 3]);
  assert.deepEqual(saved.events.filter(row => row[0] === 'run'),
    [['run', { maxTotalReservedCalls: 6 }]]);
});

test('supplementary saved-response completion can progress at the exact spending ceiling', async () => {
  const saved = fixture({ usage: 5 });
  const negative = negativeFixture({ usage: 3, steps: [{ state: 'PROGRESSED' }] });
  const result = await run(saved, { negativeDisclosureDriver: negative,
    maxTotalReservedCalls: 8 });
  assert.equal(result.total_durable_reserved_calls, 8);
  assert.equal(result.reason, 'ITERATION_LIMIT');
  assert.deepEqual(negative.ceilings, [3]);
  assert.deepEqual(saved.events, []);
});

test('supplementary work cannot spend after the combined ceiling or reset old usage', async () => {
  for (const [usage, reserved] of [[3, 1], [4, -1], [1, 2]]) {
    const saved = fixture({ usage: 5 });
    const negative = negativeFixture({ usage, steps: [{ state: 'PROGRESSED', reserved }] });
    await assert.rejects(run(saved, { negativeDisclosureDriver: negative,
      maxTotalReservedCalls: 8 }), /SERVICE_STATE_INVALID/);
    assert.deepEqual(saved.events, []);
  }
});

test('supplementary recovery stops new calls across both queues', async () => {
  const saved = fixture({ usage: 5 });
  const negative = negativeFixture({ usage: 3, recovery: true });
  const result = await run(saved, { negativeDisclosureDriver: negative });
  assert.equal(result.reason, 'RECOVERY_REQUIRED');
  assert.equal(result.total_durable_reserved_calls, 8);
  assert.deepEqual(saved.events, []);
  assert.deepEqual(negative.ceilings, []);
});

test('pending ordinary delivery finishes before another supplementary examination', async () => {
  const saved = fixture({ usage: 5,
    initial: { phase: 'FINALISED', result: ready, reserved: true } });
  const negative = negativeFixture({ usage: 3 });
  const result = await run(saved, { negativeDisclosureDriver: negative,
    maxTotalReservedCalls: 8 });
  assert.equal(result.total_durable_reserved_calls, 8);
  assert.deepEqual(negative.ceilings, []);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish', 'ack']);
});

test('failed supplementary calls retain their reservation in health reporting', async () => {
  const saved = fixture({ usage: 5 });
  const negative = negativeFixture({ usage: 2,
    steps: [{ state: 'RECOVERY_REQUIRED', reserved: 1, recovery: true, error: true }] });
  let closed;
  await assert.rejects(run(saved, { negativeDisclosureDriver: negative,
    healthLifecycle: { async begin() { return { observe() {}, async close(result) { closed = result; } }; },
      async recordTerminal() {} } }), /^Error: ORDINARY_ANALYSIS_SERVICE_ITERATION_FAILED$/);
  assert.equal(closed.total_durable_reserved_calls, 8);
  assert.deepEqual(saved.events, []);
});

test('supplementary idle and waiting results cannot hide model reservations', async () => {
  for (const state of ['IDLE', 'WAITING', 'BUDGET_EXHAUSTED']) {
    const negative = negativeFixture({ steps: [{ state, reserved: 1 }] });
    await assert.rejects(run(fixture(), { negativeDisclosureDriver: negative }), /SERVICE_STATE_INVALID/);
  }
});

test('READY is published and checked before exact acknowledgement in the same exclusive session', async () => {
  const saved = fixture({ results: [ready] });
  const result = await run(saved);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish', 'ack']);
  assert.equal(result.reason, 'ITERATION_LIMIT');
  assert.equal(result.total_durable_reserved_calls, 1);
});

test('IDLE is acknowledged before bounded backoff and the next iteration', async () => {
  const saved = fixture();
  await run(saved, { maxIterations: 7 });
  assert.deepEqual(saved.events.filter(row => row[0] === 'wait').map(row => row[1]),
    [2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(saved.events.filter(row => row[0] === 'ack').length, 7);
});

test('clean PAUSED work continues serially without publishing a partial result', async () => {
  const saved = fixture({ results: [paused, ready] });
  await run(saved, { maxIterations: 2 });
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'ack', 'wait', 'run', 'publish', 'ack']);
  assert.equal(saved.events[2][1], 100);
});

test('saved-response recovery pauses and returns before an ordinary continuation', async () => {
  const recovered = { ...structuredClone(paused),
    retry_of_job_id: `ordinary-analysis-job:${'f'.repeat(64)}`, recovery_replayed: true };
  const successorPause = { ...structuredClone(paused),
    retry_of_job_id: recovered.retry_of_job_id };
  const saved = fixture({ results: [recovered, successorPause, ready] });
  const first = await run(saved, { maxIterations: 3 });
  assert.equal(first.reason, 'RECOVERY_REPLAYED');
  assert.equal(first.total_durable_reserved_calls, 0);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'ack']);
  const second = await run(saved, { maxIterations: 2 });
  assert.equal(second.reason, 'ITERATION_LIMIT');
  assert.equal(second.total_durable_reserved_calls, 2);
  assert.deepEqual(saved.events.map(row => row[0]),
    ['run', 'ack', 'run', 'ack', 'wait', 'run', 'publish', 'ack']);
});

test('pre-audit checkpoint pauses truthfully before a later ordinary continuation', async () => {
  const parentId = `ordinary-analysis-job:${'f'.repeat(64)}`;
  const checkpointed = { ...structuredClone(paused), retry_of_job_id: parentId,
    pre_audit_checkpoint_applied: true };
  const successorPause = { ...structuredClone(paused), retry_of_job_id: parentId };
  const saved = fixture({ results: [checkpointed, successorPause, ready] });
  const first = await run(saved, { maxIterations: 3 });
  assert.equal(first.reason, 'PRE_AUDIT_CHECKPOINT_APPLIED');
  assert.equal(first.total_durable_reserved_calls, 0);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'ack']);
  const second = await run(saved, { maxIterations: 2 });
  assert.equal(second.reason, 'ITERATION_LIMIT');
  assert.equal(second.total_durable_reserved_calls, 2);
  assert.deepEqual(saved.events.map(row => row[0]),
    ['run', 'ack', 'run', 'ack', 'wait', 'run', 'publish', 'ack']);
});

test('call ceiling permits only the verified reservation-free checkpoint path', async () => {
  const parentId = `ordinary-analysis-job:${'f'.repeat(64)}`;
  const checkpointed = { ...structuredClone(paused), retry_of_job_id: parentId,
    pre_audit_checkpoint_applied: true };
  const saved = fixture({ results: [checkpointed], usage: 1,
    canRunWithoutReservation: true });
  let sourceCalls = 0;
  const result = await run(saved, { maxTotalReservedCalls: 1,
    sourceIntakeDriver: { async runOneIteration() { sourceCalls += 1;
      return { state: 'IDLE', ordinary_source_intake_id: null }; } } });
  assert.equal(result.reason, 'PRE_AUDIT_CHECKPOINT_APPLIED');
  assert.equal(result.total_durable_reserved_calls, 1);
  assert.equal(sourceCalls, 0);
  assert.deepEqual(saved.events.map(row => row[0]), ['preflight', 'run', 'ack']);
});

test('call ceiling permits one preflighted saved READY delivery without source intake', async () => {
  const saved = fixture({ results: [ready], usage: 273,
    canRunWithoutReservation: true, reserveResults: false });
  let sourceCalls = 0;
  const result = await run(saved, { maxTotalReservedCalls: 273,
    sourceIntakeDriver: { async runOneIteration() { sourceCalls += 1;
      return { state: 'IDLE', ordinary_source_intake_id: null }; } } });
  assert.equal(result.reason, 'ITERATION_LIMIT');
  assert.equal(result.total_durable_reserved_calls, 273);
  assert.equal(sourceCalls, 0);
  assert.deepEqual(saved.events.map(row => row[0]),
    ['preflight', 'run', 'publish', 'ack']);
});

test('delivery failure retains READY and restart repeats delivery without another reservation', async () => {
  let failing = true;
  const saved = fixture({ results: [ready], onPublish() { if (failing) throw new Error('private payload'); } });
  await assert.rejects(run(saved), /^Error: ORDINARY_ANALYSIS_SERVICE_DELIVERY_FAILED$/);
  assert.equal(saved.events.some(row => row[0] === 'ack'), false);
  failing = false;
  const result = await run(saved, { maxTotalReservedCalls: 1 });
  assert.equal(result.total_durable_reserved_calls, 1);
  assert.equal(saved.events.filter(row => row[0] === 'publish').length, 2);
  assert.equal(saved.events.filter(row => row[0] === 'ack').length, 1);
});

test('wrong delivery identity is refused and READY remains unacknowledged', async () => {
  const saved = fixture({ results: [ready] });
  const publish = saved.publisher.publish;
  saved.publisher.publish = async id => ({ ...await publish(id), job_version: 9 });
  await assert.rejects(run(saved), /DELIVERY_INVALID/);
  assert.equal(saved.events.some(row => row[0] === 'ack'), false);
});

test('coercible receipt IDs and hidden extra result keys cannot acknowledge READY', async () => {
  for (const mutate of [value => ({ ...value, receipt_id: { toString: () => value.receipt_id } }),
    value => ({ ...value, [Symbol('extra')]: true })]) {
    const saved = fixture({ results: [ready] });
    const publish = saved.publisher.publish;
    saved.publisher.publish = async id => mutate(await publish(id));
    await assert.rejects(run(saved), /DELIVERY_INVALID/);
    assert.equal(saved.events.some(row => row[0] === 'ack'), false);
  }
});

test('startup reconciliation runs before the call ceiling and blocks orphaned work', async () => {
  const saved = fixture(); let reconciled = 0;
  const reconciler = { async reconcile({ session }) {
    assert.equal(session, saved.session); reconciled += 1;
    return { state: 'CLEAR', ordinary_analysis_job_id: null };
  } };
  assert.equal((await run(saved, { reconciler, maxTotalReservedCalls: 0 })).reason, 'RESERVATION_LIMIT');
  assert.equal(reconciled, 1);
  assert.deepEqual(saved.events, []);
  reconciler.reconcile = async () => ({ state: 'BLOCKED', ordinary_analysis_job_id: jobId });
  const result = await run(saved, { reconciler });
  assert.equal(result.reason, 'RECOVERY_REQUIRED');
  assert.equal(result.last_job_id, jobId);
  assert.deepEqual(saved.events, []);
});

test('bounded backlog ticks consume the iteration allowance without a new claim', async () => {
  const saved = fixture(); let ticks = 0;
  const result = await run(saved, { maxIterations: 2, reconciler: { async reconcile() {
    ticks += 1; return { state: 'MORE', ordinary_analysis_job_id: null };
  } } });
  assert.equal(ticks, 2);
  assert.equal(result.iterations, 2);
  assert.equal(result.reason, 'ITERATION_LIMIT');
  assert.deepEqual(saved.events, []);
});

test('source intake runs inside the session after reconciliation and budget check', async () => {
  const saved = fixture();
  const sourceIntakeDriver = { async runOneIteration() {
    saved.events.push(['source']);
    return { state: 'WAITING', ordinary_source_intake_id:
      `ordinary-source-intake:${'f'.repeat(64)}` };
  } };
  const reconciler = { async reconcile() { saved.events.push(['reconcile']);
    return { state: 'CLEAR', ordinary_analysis_job_id: null }; } };
  await run(saved, { sourceIntakeDriver, reconciler });
  assert.deepEqual(saved.events.map(row => row[0]), ['reconcile', 'source', 'run', 'ack']);

  const blocked = fixture();
  let sourceCalls = 0;
  const result = await run(blocked, { sourceIntakeDriver: { async runOneIteration() {
    sourceCalls += 1; return { state: 'IDLE', ordinary_source_intake_id: null };
  } }, maxTotalReservedCalls: 0 });
  assert.equal(result.reason, 'RESERVATION_LIMIT');
  assert.equal(sourceCalls, 0);
  assert.deepEqual(blocked.events, []);
});

test('source failure is redacted and stops without claiming analysis work', async () => {
  for (const sourceIntakeDriver of [
    { async runOneIteration() { throw new Error('/private/source/path'); } },
    { async runOneIteration() { return { state: 'BROKEN', ordinary_source_intake_id: null }; } },
    { async runOneIteration() { return { state: 'STOPPED', ordinary_source_intake_id: null }; } }
  ]) {
    const saved = fixture();
    const result = await run(saved, { sourceIntakeDriver });
    assert.equal(result.reason, 'SOURCE_RECOVERY_REQUIRED');
    assert.deepEqual(saved.events, []);
  }
});

test('an unreaped source child retains the host quarantine before service stop', async () => {
  const saved = fixture();
  const result = await run(saved, { sourceIntakeDriver: { async runOneIteration() {
    throw new Error('ORDINARY_SOURCE_INTAKE_DRIVER_CAPTURE_NOT_REAPED');
  } } });
  assert.equal(result.reason, 'SOURCE_RECOVERY_REQUIRED');
  assert.deepEqual(saved.events.map(row => row[0]), ['quarantine']);
});

test('a signal raised by source work stops before an analysis claim', async () => {
  const controller = new AbortController();
  const saved = fixture();
  const result = await run(saved, { signal: controller.signal,
    sourceIntakeDriver: { async runOneIteration() { controller.abort();
      return { state: 'IDLE', ordinary_source_intake_id: null }; } } });
  assert.equal(result.reason, 'SIGNAL');
  assert.deepEqual(saved.events, []);
});

test('active local READY drains before startup reconciliation and reconciliation failures never claim', async () => {
  const saved = fixture({ initial: { phase: 'FINALISED', result: ready, reserved: true }, usage: 1 });
  let reconciled = false;
  await run(saved, { reconciler: { async reconcile() { reconciled = true; throw new Error('Private'); } } });
  assert.equal(reconciled, false);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish', 'ack']);
  const fresh = fixture();
  await assert.rejects(run(fresh, { reconciler: { async reconcile() { throw new Error('Private'); } } }),
    /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
  assert.deepEqual(fresh.events, []);
});

test('reservation ceiling blocks fresh work but permits saved READY delivery', async () => {
  const fresh = fixture({ usage: 1 });
  const stopped = await run(fresh, { maxTotalReservedCalls: 1 });
  assert.equal(stopped.reason, 'RESERVATION_LIMIT');
  assert.deepEqual(fresh.events, []);
  const saved = fixture({ initial: { phase: 'FINALISED', result: ready, reserved: true }, usage: 1 });
  const delivered = await run(saved, { maxTotalReservedCalls: 1 });
  assert.equal(delivered.total_durable_reserved_calls, 1);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish', 'ack']);
});

test('local recovery and finalised failure retain their records without acknowledgement', async () => {
  const recovery = { status: 'RECOVERY_REQUIRED', ordinary_analysis_job_id: null, version: null,
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
  const saved = fixture({ initial: { phase: 'RECOVERY_REQUIRED', result: recovery }, usage: 1 });
  assert.equal((await run(saved)).reason, 'RECOVERY_REQUIRED');
  assert.deepEqual(saved.events, []);
  const failed = fixture({ results: [{ status: 'FAILED', ordinary_analysis_job_id: jobId,
    version: 2, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } }] });
  assert.equal((await run(failed)).reason, 'FAILED');
  assert.deepEqual(failed.events.map(row => row[0]), ['run']);
});

test('stop before work sends no claim; stop during work drains without another iteration', async () => {
  const stopped = new AbortController(); stopped.abort();
  const before = fixture();
  assert.equal((await run(before, { signal: stopped.signal })).reason, 'SIGNAL');
  assert.deepEqual(before.events, []);
  const controller = new AbortController();
  const during = fixture({ results: [ready], onRun() { controller.abort(); } });
  assert.equal((await run(during, { maxIterations: 10, signal: controller.signal })).reason, 'SIGNAL');
  assert.deepEqual(during.events.map(row => row[0]), ['run', 'publish', 'ack']);
});

test('invalid limits fail before acquiring a worker session', async () => {
  for (const value of [undefined, -1, 0.5, Infinity, '1']) {
    let entered = false;
    await assert.rejects(runOrdinaryAnalysisService({
      worker: { withExclusiveSession() { entered = true; } }, publisher: { publish() {} },
      maxTotalReservedCalls: value, maxIterations: 1
    }), /CONFIG_INVALID/);
    assert.equal(entered, false);
  }
});

test('a stop already requested on restart preserves READY for a later delivery-only run', async () => {
  const saved = fixture({ initial: { phase: 'FINALISED', result: ready, reserved: true }, usage: 1 });
  const controller = new AbortController(); controller.abort();
  assert.equal((await run(saved, { signal: controller.signal })).reason, 'SIGNAL');
  assert.deepEqual(saved.events, []);
  const resumed = await run(saved, { maxTotalReservedCalls: 1 });
  assert.equal(resumed.total_durable_reserved_calls, 1);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish', 'ack']);
});

test('acknowledgement failure stops without taking another job or exposing a private error', async () => {
  const saved = fixture({ results: [ready] });
  saved.session.acknowledgeFinalised = () => { throw new Error('secret source path'); };
  await assert.rejects(run(saved, { maxIterations: 10 }),
    /^Error: ORDINARY_ANALYSIS_SERVICE_ACKNOWLEDGEMENT_FAILED$/);
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'publish']);
});

test('a call-reserved replay at the ceiling must not increase durable usage', async () => {
  const saved = fixture({ initial: { phase: 'CALL_RESERVED', result: null, reserved: true }, usage: 1 });
  let finalised = false;
  const inspect = saved.session.inspect;
  saved.session.inspect = () => finalised ? { phase: 'FINALISED', terminal_result: ready,
    active_record_reserved_call: true, total_durable_reserved_calls: 2 } : inspect();
  saved.session.runOneIteration = async () => { finalised = true; return ready; };
  await assert.rejects(run(saved, { maxTotalReservedCalls: 1 }), /STATE_INVALID/);
  assert.deepEqual(saved.events, []);
});

test('a decreasing durable count or an inconsistent terminal state stops before acknowledgement', async () => {
  for (const variant of ['decreasing', 'wrong-phase']) {
    const saved = fixture({ usage: 1 });
    const inspect = saved.session.inspect;
    let reads = 0;
    saved.session.inspect = () => {
      const state = inspect(); reads += 1;
      if (reads > 1) {
        if (variant === 'decreasing') state.total_durable_reserved_calls = 0;
        else state.phase = 'RUNNER_RETURNED';
      }
      return state;
    };
    await assert.rejects(run(saved), /STATE_INVALID/);
    assert.equal(saved.events.some(row => row[0] === 'ack'), false);
  }
});

test('stop during idle backoff wakes without another iteration', async () => {
  const controller = new AbortController();
  const saved = fixture({ onWait() { controller.abort(); } });
  assert.equal((await run(saved, { signal: controller.signal, maxIterations: 10 })).reason, 'SIGNAL');
  assert.deepEqual(saved.events.map(row => row[0]), ['run', 'ack', 'wait']);
});

test('inconsistent phase, reservation and terminal identities fail before any operation', async () => {
  const recovery = { status: 'RECOVERY_REQUIRED', ordinary_analysis_job_id: null, version: null,
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
  for (const initial of [
    { phase: 'CALL_RESERVED', result: null, reserved: false },
    { phase: 'CLAIMED', result: null, reserved: true },
    { phase: 'CLAIM_INTENT', result: null, reserved: true },
    { phase: 'FINALISED', result: recovery, reserved: true },
    { phase: 'FINALISED', result: { ...recovery, ordinary_analysis_job_id: jobId, version: 1 }, reserved: true },
    { phase: 'RECOVERY_REQUIRED', result: ready, reserved: true },
    { phase: 'RUNNER_RETURNED', result: {}, reserved: true },
    { phase: 'RUNNER_RETURNED', result: ready, reserved: true }
  ]) {
    const saved = fixture({ initial, usage: initial.reserved ? 1 : 0 });
    await assert.rejects(run(saved, { maxTotalReservedCalls: 0 }), /STATE_INVALID/);
    assert.deepEqual(saved.events, []);
  }
});
