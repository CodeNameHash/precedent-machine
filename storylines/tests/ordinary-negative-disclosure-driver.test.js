'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, createOrdinaryNegativeDisclosureJob,
  transitionOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { createOrdinaryNegativeDisclosureDriver }
  = require('../lib/server/ordinary-negative-disclosure-driver');

const hex = character => character.repeat(64);
const request = { ordinary_analysis_job_id: `ordinary-analysis-job:${hex('1')}`,
  analysis_snapshot_id: `analysis-snapshot:${hex('2')}`,
  source_bundle_id: `local-source-bundle:${hex('3')}`,
  background_examination_scope_id: `background-examination-scope:${hex('4')}`,
  audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
  ordinary_result_receipt_id: `ordinary-analysis-result-package-receipt:${hex('5')}`,
  host_id: 'host-one', provider_settings_digest: hex('6') };

function queued() {
  return createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
}

function harness({ job = queued(), usage = 0, auditResult = null, runAudit,
  loadJobContext, inspectAuditUsage, saveFailureStatus, nullSaveStatus } = {}) {
  const saves = [];
  let durable = usage;
  let saveFailed = false;
  const store = {
    async listClaimable() { return job ? [job] : []; },
    async compareAndSwap(input) {
      saves.push(input);
      if (!saveFailed && input.nextState.status === saveFailureStatus) {
        saveFailed = true;
        throw new Error('lost store response');
      }
      if (input.nextState.status === nullSaveStatus) return null;
      job = input.nextState;
      return job;
    }
  };
  const driver = createOrdinaryNegativeDisclosureDriver({ store, workerId: 'worker-one',
    hostId: 'host-one', providerTimeoutMs: 1000,
    clock: (() => { let tick = 0; return () =>
      new Date(Date.parse('2026-09-09T14:00:01.000Z') + tick++).toISOString(); })(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    inspectAuditUsage: inspectAuditUsage || (() => ({ total_durable_reserved_calls: durable,
      recovery_required: false })),
    loadJobContext: loadJobContext
      || (async () => ({ analysis_snapshot: {}, background_examination_source: {} })),
    runAudit: runAudit || (async input => {
      if (input.maxModelCalls === 1) durable += 1;
      return auditResult || { status: 'partial',
        audit_run_id: `candidate-source-audit-run:${hex('7')}`, audit: null };
    }) });
  return { driver, saves, current: () => job, setUsage: value => { durable = value; } };
}

test('one iteration claims and pauses after at most one new durable call', async () => {
  const h = harness();
  assert.deepEqual(h.driver.inspect(), { total_durable_reserved_calls: 0,
    recovery_required: false });
  assert.deepEqual(await h.driver.runOneIteration({ maxTotalReservedCalls: 1 }), {
    state: 'PROGRESSED', ordinary_analysis_job_id: request.ordinary_analysis_job_id });
  assert.deepEqual(h.saves.map(row => row.nextState.status), ['RUNNING', 'PAUSED']);
  assert.equal(h.driver.inspect().total_durable_reserved_calls, 1);
});

test('at the ceiling it permits replay but reports an unchanged partial audit as exhausted', async () => {
  let max;
  const h = harness({ usage: 3, runAudit: async input => {
    max = input.maxModelCalls;
    return { status: 'partial', audit_run_id: `candidate-source-audit-run:${hex('7')}` };
  } });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 3 })).state,
    'BUDGET_EXHAUSTED');
  assert.equal(max, 0);
});

test('failed and uncertain audit states are finalised without a retry', async () => {
  for (const [auditResult, expectedState, expectedJobStatus] of [
    [{ status: 'failed', audit_run_id: `candidate-source-audit-run:${hex('7')}` },
      'FAILED', 'FAILED'],
    [{ status: 'partial', audit_run_id: `candidate-source-audit-run:${hex('7')}`,
      pause_reason: 'BATCH_OWNERSHIP_UNRESOLVED' }, 'RECOVERY_REQUIRED', 'RECOVERY_REQUIRED']
  ]) {
    const h = harness({ auditResult });
    assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
      expectedState);
    assert.equal(h.current().status, expectedJobStatus);
  }
});

test('expired ownership becomes recovery and live ownership waits', async () => {
  const earlier = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T12:59:59.000Z' });
  const run = transitionOrdinaryNegativeDisclosureJob({ job: earlier, status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: 'host-one', provider_timeout_ms: 1000,
    claimed_at: '2026-09-09T13:00:00.000Z', lease_expires_at: '2026-09-09T13:01:01.000Z'
  }, clock: () => '2026-09-09T13:00:00.000Z' });
  const expired = harness({ job: run });
  assert.equal((await expired.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.equal(expired.current().status, 'RECOVERY_REQUIRED');
  const live = structuredClone(run);
  live.claim.lease_expires_at = '2026-09-09T15:00:00.000Z';
  live.claim.provider_timeout_ms = 600000;
  live.claim.claimed_at = '2026-09-09T14:49:00.000Z';
  const waiting = harness({ job: live });
  assert.equal((await waiting.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'WAITING');
});

test('usage drift and transport exceptions require recovery', async () => {
  let calls = 0;
  const h = harness({ runAudit: async () => { calls += 1; throw new Error('lost response'); } });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.equal(calls, 1);
  assert.equal(h.current().status, 'RECOVERY_REQUIRED');
});

test('a claimed job with invalid context is failed before any audit call', async () => {
  let calls = 0;
  const h = harness({ loadJobContext: async () => { throw new Error('binding drift'); },
    runAudit: async () => { calls += 1; } });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state, 'FAILED');
  assert.equal(h.current().status, 'FAILED');
  assert.equal(h.current().outcome.code, 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT');
  assert.equal(calls, 0);
});

test('an inspection failure after a possible call requires recovery', async () => {
  let inspections = 0;
  const h = harness({ inspectAuditUsage: () => {
    inspections += 1;
    if (inspections > 1) throw new Error('journal unreadable');
    return { total_durable_reserved_calls: 0, recovery_required: false };
  } });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.equal(h.current().status, 'RECOVERY_REQUIRED');
});

test('a post-provider store failure is contained as recovery', async () => {
  const h = harness({ saveFailureStatus: 'PAUSED' });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.deepEqual(h.saves.map(row => row.nextState.status),
    ['RUNNING', 'PAUSED', 'RECOVERY_REQUIRED']);
  assert.equal(h.current().status, 'RECOVERY_REQUIRED');
});

test('failed audit terminal saves contain thrown and null results', async () => {
  const auditResult = { status: 'failed',
    audit_run_id: `candidate-source-audit-run:${hex('7')}` };
  const thrown = harness({ auditResult, saveFailureStatus: 'FAILED' });
  assert.equal((await thrown.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'RECOVERY_REQUIRED');
  assert.deepEqual(thrown.saves.map(row => row.nextState.status),
    ['RUNNING', 'FAILED', 'RECOVERY_REQUIRED']);
  const denied = harness({ auditResult, nullSaveStatus: 'FAILED' });
  assert.equal((await denied.driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'WAITING');
  assert.deepEqual(denied.saves.map(row => row.nextState.status), ['RUNNING', 'FAILED']);
});

test('empty queue and a pre-aborted signal do no work', async () => {
  assert.deepEqual(await harness({ job: null }).driver.runOneIteration({
    maxTotalReservedCalls: 1 }), { state: 'IDLE', ordinary_analysis_job_id: null });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await harness().driver.runOneIteration({ signal: controller.signal,
    maxTotalReservedCalls: 1 }), { state: 'STOPPED', ordinary_analysis_job_id: null });
});
