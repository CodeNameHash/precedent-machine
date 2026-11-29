'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryNarrativeGenerationJob }
  = require('../lib/storylines/ordinary-narrative-generation-job');
const { createOrdinaryNarrativeGenerationDriver }
  = require('../lib/server/ordinary-narrative-generation-driver');

const id = (prefix, digit) => `${prefix}:${digit.repeat(64)}`;
const now = '2026-09-13T12:00:00.000Z';
function queued() {
  return createOrdinaryNarrativeGenerationJob({ clock: () => now, request: {
    ordinary_analysis_job_id: id('ordinary-analysis-job', '1'),
    analysis_snapshot_id: id('analysis-snapshot', '2'),
    source_bundle_id: id('local-source-bundle', '3'),
    ordinary_result_receipt_id: id('ordinary-analysis-result-package-receipt', '4'),
    storyline_release_id: id('storyline-release', '5'),
    reviewed_snapshot_id: id('reviewed-snapshot', '6'), narrative_input_id: id('narrative-input', '7'),
    expected_narrative_head_id: null, operation_id: '11111111-1111-4111-8111-111111111111',
    host_id: 'local', provider_settings_digest: '8'.repeat(64) } });
}
function fixture({ job = queued(), used = 0, generation } = {}) {
  let current = job;
  let usage = used;
  const calls = [];
  const store = { async listClaimable() { return current ? [structuredClone(current)] : []; },
    async compareAndSwap({ expectedVersion, nextState, claimToken }) {
      calls.push(['save', nextState.status, claimToken]);
      if (!current || current.version !== expectedVersion) return null;
      current = structuredClone(nextState); return structuredClone(current);
    } };
  const driver = createOrdinaryNarrativeGenerationDriver({ store, workerId: 'worker',
    hostId: 'local', providerTimeoutMs: 600000,
    randomUUID: () => '22222222-2222-4222-8222-222222222222', clock: () => now,
    inspectUsage: () => ({ total_durable_reserved_calls: usage,
      recovery_required: current?.status === 'RECOVERY_REQUIRED' }),
    canRunWithoutReservation: () => Boolean(generation),
    async loadContext() { calls.push(['load']); return {}; },
    async runGeneration(input) { calls.push(['run', input.maxModelCalls]);
      if (generation) return generation({ add: value => { usage += value; }, input });
      usage += 1; return { status: 'READY', narrative_revision_id: id('narrative-revision', '9'),
        narrative_model_run_id: id('narrative-model-run', 'a'),
        narrative_input_id: job.request.narrative_input_id }; } });
  return { driver, calls, read: () => current };
}

function expiredJob() {
  return { ...queued(), status: 'RUNNING', version: 1,
    claim: { claim_token: '22222222-2222-4222-8222-222222222222', worker_id: 'worker',
      host_id: 'local', provider_timeout_ms: 1000, claimed_at: '2026-09-13T11:58:00.000Z',
      lease_expires_at: '2026-09-13T11:59:01.000Z' } };
}

test('narrative driver claims, reserves at most one call and closes READY', async () => {
  const f = fixture();
  assert.deepEqual(await f.driver.runOneIteration({ maxTotalReservedCalls: 1 }), {
    state: 'PROGRESSED', ordinary_analysis_job_id: queued().request.ordinary_analysis_job_id });
  assert.equal(f.read().status, 'READY');
  assert.deepEqual(f.calls.map(row => row[0]), ['save', 'load', 'run', 'save']);
  assert.deepEqual(f.driver.inspect(), { total_durable_reserved_calls: 1,
    recovery_required: false });
});

test('narrative driver permits received replay at ceiling but refuses a new reservation', async () => {
  const blocked = fixture({ used: 4 });
  assert.equal((await blocked.driver.runOneIteration({ maxTotalReservedCalls: 4 })).state,
    'BUDGET_EXHAUSTED');
  assert.deepEqual(blocked.calls, []);
  const replay = fixture({ used: 4, generation: ({ input }) => {
    assert.equal(input.maxModelCalls, 0);
    return { status: 'READY', narrative_revision_id: id('narrative-revision', '9'),
      narrative_model_run_id: id('narrative-model-run', 'a'),
      narrative_input_id: queued().request.narrative_input_id };
  } });
  assert.equal((await replay.driver.runOneIteration({ maxTotalReservedCalls: 4 })).state,
    'PROGRESSED');
  const bad = fixture({ used: 4, generation: ({ add }) => { add(1); return {
    status: 'READY', narrative_revision_id: id('narrative-revision', '9'),
    narrative_model_run_id: id('narrative-model-run', 'a'),
    narrative_input_id: queued().request.narrative_input_id }; } });
  assert.equal((await bad.driver.runOneIteration({ maxTotalReservedCalls: 4 })).state,
    'RECOVERY_REQUIRED');
});

test('provider uncertainty and an expired claim stop without an implicit retry', async () => {
  const failed = fixture({ generation: ({ add }) => { add(1); throw new Error('timeout'); } });
  assert.equal((await failed.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.equal(failed.read().status, 'RECOVERY_REQUIRED');
  const running = fixture({ job: expiredJob() });
  assert.equal((await running.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.deepEqual(running.calls.map(row => row[1]), ['RECOVERY_REQUIRED']);
});

test('an expired owned call reclaims only for zero-call received or saved-operation replay',
  async () => {
    for (const saved of [false, true]) {
      const replay = fixture({ job: expiredJob(), used: 1, generation: ({ input }) => {
        assert.equal(input.maxModelCalls, 0);
        return { status: 'READY', narrative_revision_id: id('narrative-revision', saved ? 'b' : '9'),
          narrative_model_run_id: id('narrative-model-run', saved ? 'c' : 'a'),
          narrative_input_id: queued().request.narrative_input_id };
      } });
      assert.equal((await replay.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
        'PROGRESSED');
      assert.equal(replay.read().status, 'READY');
      assert.deepEqual(replay.calls.map(row => row[0]), ['save', 'load', 'run', 'save']);
      assert.deepEqual(replay.driver.inspect(), { total_durable_reserved_calls: 1,
        recovery_required: false });
    }
    const wrong = fixture({ job: expiredJob(), used: 1,
      generation: () => { throw new Error('wrong received record'); } });
    assert.equal((await wrong.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
      'RECOVERY_REQUIRED');
    assert.equal(wrong.read().status, 'RECOVERY_REQUIRED');
  });
