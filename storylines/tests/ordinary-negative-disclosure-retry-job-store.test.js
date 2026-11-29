'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EXPECTED_AUDIT_PROFILE_IDENTITY,
  createOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureRetryJob,
  transitionOrdinaryNegativeDisclosureJob
} = require('../lib/storylines/ordinary-negative-disclosure-job');
const { createSupabaseOrdinaryNegativeDisclosureJobStore }
  = require('../lib/server/ordinary-negative-disclosure-job-store');

const hex = character => character.repeat(64);
const request = { ordinary_analysis_job_id: `ordinary-analysis-job:${hex('1')}`,
  analysis_snapshot_id: `analysis-snapshot:${hex('2')}`,
  source_bundle_id: `local-source-bundle:${hex('3')}`,
  background_examination_scope_id: `background-examination-scope:${hex('4')}`,
  audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
  ordinary_result_receipt_id: `ordinary-analysis-result-package-receipt:${hex('5')}`,
  host_id: 'host-one', provider_settings_digest: hex('6') };

function failed(requestChange = {}) {
  const queued = createOrdinaryNegativeDisclosureJob({ request: { ...request, ...requestChange },
    clock: () => '2026-09-09T14:00:00.000Z' });
  const running = transitionOrdinaryNegativeDisclosureJob({ job: queued, status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: queued.request.host_id, provider_timeout_ms: 1000,
    claimed_at: '2026-09-09T14:00:01.000Z', lease_expires_at: '2026-09-09T14:01:02.000Z'
  }, clock: () => '2026-09-09T14:00:01.000Z' });
  return transitionOrdinaryNegativeDisclosureJob({ job: running, status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' },
    clock: () => '2026-09-09T14:00:02.000Z' });
}

function getQuery(state) {
  return { select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: state === null ? null : { state }, error: null }; } };
}

test('retry creation preserves the failed row and is idempotent for one predecessor', async () => {
  const predecessor = failed();
  const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const rows = new Map([[predecessor.negative_disclosure_job_id, predecessor]]);
  const calls = [];
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from() { return { select() { return this; }, eq(_column, id) { this.id = id; return this; },
      async maybeSingle() { const state = rows.get(this.id); return {
        data: state ? { state } : null, error: null }; } }; },
    async rpc(name, args) {
      calls.push([name, structuredClone(args)]);
      const existing = rows.get(args.p_job_id);
      if (!existing) rows.set(args.p_job_id, args.p_next_state);
      return { data: structuredClone(existing || args.p_next_state), error: null };
    }
  } });

  assert.deepEqual(await store.createRetry({
    predecessorJobId: predecessor.negative_disclosure_job_id, job: retry }), retry);
  assert.deepEqual(await store.createRetry({
    predecessorJobId: predecessor.negative_disclosure_job_id, job: retry }), retry);
  assert.deepEqual(rows.get(predecessor.negative_disclosure_job_id), predecessor);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].p_expected_version, null);
  assert.deepEqual(calls[0][1], calls[1][1]);
});

test('retry creation refuses missing, non-failed, foreign, and altered predecessors', async () => {
  const predecessor = failed();
  const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T15:00:00.000Z' });
  let returned = predecessor;
  let rpcCalls = 0;
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from: () => getQuery(returned),
    async rpc() { rpcCalls += 1; return { data: retry, error: null }; }
  } });

  returned = null;
  await assert.rejects(store.createRetry({ predecessorJobId:
    predecessor.negative_disclosure_job_id, job: retry }), /_RETRY_PREDECESSOR_INVALID/);
  returned = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
  await assert.rejects(store.createRetry({ predecessorJobId:
    returned.negative_disclosure_job_id, job: retry }), /_RETRY_PREDECESSOR_INVALID/);
  returned = predecessor;
  await assert.rejects(store.createRetry({ predecessorJobId:
    `ordinary-negative-disclosure-job:${hex('f')}`, job: retry }), /_RETRY_INPUT_INVALID/);
  returned = failed({ source_bundle_id: `local-source-bundle:${hex('7')}` });
  const altered = createOrdinaryNegativeDisclosureRetryJob({ predecessor: returned,
    clock: () => '2026-09-09T15:00:00.000Z' });
  await assert.rejects(store.createRetry({ predecessorJobId:
    predecessor.negative_disclosure_job_id, job: altered }), /_RETRY_INPUT_INVALID/);
  assert.equal(rpcCalls, 0);
});

test('store accepts a child linked to an immediately failed retry predecessor', async () => {
  const original = failed();
  const firstRetry = createOrdinaryNegativeDisclosureRetryJob({ predecessor: original,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const active = transitionOrdinaryNegativeDisclosureJob({ job: firstRetry, status: 'RUNNING',
    claim: { claim_token: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', worker_id: 'worker-two',
      host_id: firstRetry.request.host_id, provider_timeout_ms: 1000,
      claimed_at: '2026-09-09T15:00:01.000Z', lease_expires_at: '2026-09-09T15:01:02.000Z' },
    clock: () => '2026-09-09T15:00:01.000Z' });
  const failedRetry = transitionOrdinaryNegativeDisclosureJob({ job: active, status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_AUDIT_FAILED' },
    clock: () => '2026-09-09T15:00:02.000Z' });
  const child = createOrdinaryNegativeDisclosureRetryJob({ predecessor: failedRetry,
    clock: () => '2026-09-09T16:00:00.000Z' });
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from: () => getQuery(failedRetry),
    async rpc(_name, args) { return { data: args.p_next_state, error: null }; }
  } });
  assert.deepEqual(await store.createRetry({
    predecessorJobId: failedRetry.negative_disclosure_job_id, job: child }), child);
});
