'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryAnalysisServiceHealthLifecycle }
  = require('../lib/server/ordinary-analysis-service-health');
const { createMemorySupervisorStore, runOrdinaryAnalysisServiceSupervisor }
  = require('../lib/server/ordinary-analysis-service-supervisor');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');

const generation = '11111111-1111-4111-8111-111111111111';
function serviceResult(reason, used = 2) {
  return { status: 'STOPPED', reason, iterations: 1,
    total_durable_reserved_calls: used, last_job_id: null };
}
const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
function serviceFixture({ result, usage = 0, lockError = null } = {}) {
  let locked = false;
  let active = null;
  let used = usage;
  const session = { inspect() { return { phase: active ? 'FINALISED' : null,
    terminal_result: active, active_record_reserved_call: active !== null,
    total_durable_reserved_calls: used }; }, async runOneIteration() {
    used += 1; active = structuredClone(result); return structuredClone(result);
  }, acknowledgeFinalised() { active = null; }, isLocked: () => locked };
  return { session, worker: { async withExclusiveSession(callback) {
    if (lockError) throw lockError;
    locked = true; try { return await callback(session); } finally { locked = false; }
  } }, publisher: { async publish() { throw new Error('PUBLISH_FORBIDDEN'); } } };
}

test('lifecycle starts only after ownership, reports observations, drains heartbeat and terminates', async () => {
  const writes = [];
  let timerCallback;
  let releaseHeartbeat;
  const heartbeatHeld = new Promise(resolve => { releaseHeartbeat = resolve; });
  const store = { async read(hostId) { assert.equal(hostId, 'ben-mac-studio'); return null; },
    async write(input) {
      writes.push(structuredClone(input));
      if (writes.length === 2) await heartbeatHeld;
      return { ...input, version: input.expected_version === null ? 1 : input.expected_version + 1,
        checked_at: '2026-09-08T12:00:00.000Z', expires_at: '2026-09-08T12:00:30.000Z' };
    } };
  let cleared = 0;
  const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ store,
    hostId: 'ben-mac-studio', generation,
    setTimeoutImpl(callback, ms) { assert.equal(ms, 10_000); timerCallback = callback;
      return { unref() {} }; }, clearTimeoutImpl() { cleared += 1; } });
  const session = await lifecycle.begin({ absolute_call_ceiling: 4 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].reported_state, 'AVAILABLE');
  assert.equal(writes[0].total_durable_reserved_calls, null);
  timerCallback();
  session.observe(serviceResult('ITERATION_LIMIT', 2));
  const closing = session.close(serviceResult('RESERVATION_LIMIT', 4));
  await Promise.resolve();
  assert.equal(writes.length, 2, 'terminal write must wait for the owned heartbeat');
  releaseHeartbeat();
  await closing;
  assert.equal(writes.length, 3);
  assert.deepEqual(writes.map(row => [row.expected_version, row.reported_state,
    row.total_durable_reserved_calls, row.absolute_call_ceiling]), [
    [null, 'AVAILABLE', null, null], [1, 'AVAILABLE', null, null],
    [2, 'BUDGET_EXHAUSTED', 4, 4]
  ]);
  assert.equal(writes[2].stop_reason, 'RESERVATION_LIMIT');
  assert.equal(cleared, 0, 'fired timer is drained rather than cleared');
});

for (const [reason, expected] of [
  ['RECOVERY_REQUIRED', 'RECOVERY_REQUIRED'],
  ['SOURCE_RECOVERY_REQUIRED', 'RECOVERY_REQUIRED'],
  ['FAILED', 'SAFE_STOPPED'],
  ['SIGNAL', 'SAFE_STOPPED']
]) {
  test(`${reason} maps to truthful terminal health ${expected}`, async () => {
    const writes = [];
    const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ generation,
      hostId: 'ben-mac-studio', store: { async read() { return null; }, async write(input) {
        writes.push(structuredClone(input));
        return { ...input, version: input.expected_version === null ? 1 : input.expected_version + 1,
          checked_at: '2026-09-08T12:00:00.000Z', expires_at: '2026-09-08T12:00:30.000Z' };
      } }, setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {} });
    await lifecycle.recordTerminal({ absolute_call_ceiling: 4, result: serviceResult(reason) });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].reported_state, expected);
    assert.equal(writes[0].stop_reason, reason);
    assert.equal(writes[0].total_durable_reserved_calls, 2);
  });
}

test('health start failure cannot block or replay the service or replace its durable stop', async () => {
  let begins = 0; let services = 0;
  const supervisorStore = createMemorySupervisorStore();
  const expected = serviceResult('FAILED', 1);
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => ({ STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '4' }),
    store: supervisorStore, healthLifecycleFactory: () => ({ async begin() {
      begins += 1; throw new Error('STALE_HEALTH_GENERATION');
    }, async recordTerminal() {} }), runService: async input => { services += 1;
      await assert.rejects(input.health_lifecycle.begin(), /STALE_HEALTH_GENERATION/);
      return expected; }, wait: async () => {} });
  assert.deepEqual(result, expected);
  assert.equal(begins, 1); assert.equal(services, 1);
  assert.equal(supervisorStore.read().stop_reason, 'FAILED');
});

test('supervisor passes one fresh observational lifecycle into each service session', async () => {
  const supervisorStore = createMemorySupervisorStore();
  const healthWrites = [];
  let generations = 0;
  const lifecycleFactory = () => createOrdinaryAnalysisServiceHealthLifecycle({
    generation: `00000000-0000-4000-8000-${String(++generations).padStart(12, '0')}`,
    hostId: 'ben-mac-studio', store: { async read() {
      assert.equal(supervisorStore.read().state, 'RUNNING'); return null;
    }, async write(input) { healthWrites.push(structuredClone(input));
      return { ...input, version: input.expected_version === null ? 1 : input.expected_version + 1 }; } },
    setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {} });
  const results = [serviceResult('ITERATION_LIMIT', 2), serviceResult('RESERVATION_LIMIT', 4)];
  const final = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => ({ STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '4' }),
    store: supervisorStore, healthLifecycleFactory: lifecycleFactory,
    runService: async input => { const service = results.shift();
      await input.health_lifecycle.recordTerminal({ absolute_call_ceiling: 4, result: service });
      return service; }, wait: async () => {} });
  assert.equal(final.reason, 'RESERVATION_LIMIT');
  assert.deepEqual(healthWrites.map(row => [row.reported_state,
    row.total_durable_reserved_calls, row.absolute_call_ceiling]), [
    ['SAFE_STOPPED', 2, 4], ['BUDGET_EXHAUSTED', 4, 4]
  ]);
  assert.deepEqual(supervisorStore.read().service_result, final);
});

test('terminal health failure cannot change the actual service result or durable supervisor stop', async () => {
  let services = 0; let closes = 0; let begins = 0;
  const supervisorStore = createMemorySupervisorStore();
  const fixture = serviceFixture({ result: { status: 'FAILED', ordinary_analysis_job_id: jobId,
    version: 2, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } } });
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => ({ STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '4' }),
    store: supervisorStore, healthLifecycleFactory: () => ({ async begin() {
      begins += 1; assert.equal(fixture.session.isLocked(), true); return {
      observe() {}, async close() { closes += 1; throw new Error('HEALTH_WRITE_FAILED'); }
    }; }, async recordTerminal() {} }),
    runService: async input => { services += 1;
      return runOrdinaryAnalysisService({ worker: fixture.worker, publisher: fixture.publisher,
        maxTotalReservedCalls: 4, maxIterations: 1, signal: input.signal,
        healthLifecycle: input.health_lifecycle }); }, wait: async () => {} });
  assert.equal(result.reason, 'FAILED');
  assert.equal(services, 1); assert.equal(begins, 1); assert.equal(closes, 1);
  assert.deepEqual(supervisorStore.read().service_result, result);
});

test('inner worker lock failure occurs before any AVAILABLE lifecycle call', async () => {
  let begins = 0; let terminals = 0;
  const healthLifecycle = { async begin() { begins += 1; }, async recordTerminal() { terminals += 1; } };
  const worker = serviceFixture({ lockError:
    new Error('ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE') }).worker;
  await assert.rejects(runOrdinaryAnalysisService({ worker,
    publisher: { publish() {} }, maxTotalReservedCalls: 4, maxIterations: 1,
    healthLifecycle }), /ORDINARY_ANALYSIS_SERVICE_SESSION_FAILED/);
  assert.equal(begins, 0); assert.equal(terminals, 0);
});

test('an exceptional service exit terminalises health before releasing the worker lock', async () => {
  let locked = false;
  const closes = [];
  const healthLifecycle = { async begin() { assert.equal(locked, true); return {
    observe() {}, async close(result) { assert.equal(locked, true); closes.push(result); }
  }; }, async recordTerminal() {} };
  const worker = { async withExclusiveSession(callback) {
    locked = true;
    try { return await callback({
      inspect() { return { phase: null, terminal_result: null,
        active_record_reserved_call: false, total_durable_reserved_calls: 3 }; },
      async runOneIteration() { throw new Error('PRIVATE_TRANSPORT_DETAIL'); },
      acknowledgeFinalised() {}, quarantineSourceCapture() {}
    }); } finally { locked = false; }
  } };
  await assert.rejects(runOrdinaryAnalysisService({ worker, publisher: { publish() {} },
    maxTotalReservedCalls: 4, maxIterations: 1, healthLifecycle }),
  /ORDINARY_ANALYSIS_SERVICE_ITERATION_FAILED/);
  assert.deepEqual(closes, [{ status: 'STOPPED', reason: 'SESSION_FAILED', iterations: 0,
    total_durable_reserved_calls: 3, last_job_id: null }]);
  assert.equal(JSON.stringify(closes).includes('PRIVATE_TRANSPORT_DETAIL'), false);
});

test('cold recovery, exhausted budget and pre-aborted service never flash AVAILABLE', async () => {
  for (const mode of ['RECOVERY', 'BUDGET', 'SIGNAL']) {
    let begins = 0; const terminal = [];
    const healthLifecycle = { async begin() { begins += 1; },
      async recordTerminal(input) { terminal.push(input.result); } };
    let fixture;
    let signal;
    if (mode === 'RECOVERY') {
      const recovery = { status: 'RECOVERY_REQUIRED', ordinary_analysis_job_id: jobId,
        version: 2, outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
      fixture = serviceFixture({ result: recovery, usage: 1 });
      fixture.session.inspect = () => ({ phase: 'RECOVERY_REQUIRED', terminal_result: recovery,
        active_record_reserved_call: true, total_durable_reserved_calls: 1 });
    } else {
      fixture = serviceFixture({ usage: mode === 'BUDGET' ? 4 : 0 });
      if (mode === 'SIGNAL') { const controller = new AbortController(); controller.abort();
        signal = controller.signal; }
    }
    const result = await runOrdinaryAnalysisService({ worker: fixture.worker,
      publisher: fixture.publisher, maxTotalReservedCalls: 4, maxIterations: 1,
      signal, healthLifecycle });
    assert.equal(begins, 0, mode);
    assert.equal(terminal.length, 1, mode);
    assert.equal(terminal[0].reason, mode === 'RECOVERY' ? 'RECOVERY_REQUIRED'
      : mode === 'BUDGET' ? 'RESERVATION_LIMIT' : 'SIGNAL');
    assert.equal(result.reason, terminal[0].reason);
  }
});

test('unexpected supervisor exit never invokes a lifecycle that the service did not open', async () => {
  let lifecycles = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => ({ STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '4' }),
    healthLifecycleFactory: () => { lifecycles += 1; return { begin() {}, recordTerminal() {} }; },
    runService: async () => { throw new Error('crash'); }, maxCrashRestarts: 0,
    wait: async () => { throw new Error('unexpected'); } });
  assert.equal(result.reason, 'CRASH_RESTART_EXHAUSTED');
  assert.equal(lifecycles, 1);
});

test('unknown terminal metrics retain the last exact observation without inventing zero', async () => {
  const writes = [];
  const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ generation,
    hostId: 'ben-mac-studio', store: { async read() { return null; }, async write(input) {
      writes.push(structuredClone(input));
      return { ...input, version: input.expected_version === null ? 1 : input.expected_version + 1,
        checked_at: '2026-09-08T12:00:00.000Z', expires_at: '2026-09-08T12:00:30.000Z' };
    } }, setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {} });
  const session = await lifecycle.begin({ absolute_call_ceiling: 4 });
  session.observe(serviceResult('ITERATION_LIMIT', 2));
  await session.close({ status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: null,
    total_durable_reserved_calls: null, last_job_id: null });
  assert.deepEqual([writes[1].total_durable_reserved_calls, writes[1].absolute_call_ceiling], [2, 4]);
  const unknownWrites = [];
  const unknown = createOrdinaryAnalysisServiceHealthLifecycle({
    generation: '22222222-2222-4222-8222-222222222222', hostId: 'ben-mac-studio',
    store: { async read() { return null; }, async write(input) { unknownWrites.push(input);
      return { ...input, version: input.expected_version === null ? 1 : input.expected_version + 1 }; } },
    setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {} });
  const unknownSession = await unknown.begin({ absolute_call_ceiling: 4 });
  await unknownSession.close({ status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: null,
    total_durable_reserved_calls: null, last_job_id: null });
  assert.equal(unknownWrites[1].total_durable_reserved_calls, null);
  assert.equal(unknownWrites[1].absolute_call_ceiling, null);
});

test('a new generation never copies an older generation count before current observation', async () => {
  const writes = [];
  const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ generation,
    hostId: 'ben-mac-studio', store: { async read() { return {
      generation: '22222222-2222-4222-8222-222222222222', version: 8,
      total_durable_reserved_calls: 10, absolute_call_ceiling: 20 };
    }, async write(input) { writes.push(structuredClone(input));
      return { ...input, version: input.expected_version + 1 }; } },
    setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {} });
  const session = await lifecycle.begin({ absolute_call_ceiling: 50 });
  assert.deepEqual([writes[0].total_durable_reserved_calls,
    writes[0].absolute_call_ceiling], [null, null]);
  await session.close({ status: 'STOPPED', reason: 'SIGNAL', iterations: null,
    total_durable_reserved_calls: null, last_job_id: null });
  assert.deepEqual([writes[1].total_durable_reserved_calls,
    writes[1].absolute_call_ceiling], [null, null]);
});
