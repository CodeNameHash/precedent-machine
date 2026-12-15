'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, createOrdinaryNegativeDisclosureJob,
  transitionOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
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

function queued() {
  return createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
}
function running() {
  return transitionOrdinaryNegativeDisclosureJob({ job: queued(), status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: 'host-one', provider_timeout_ms: 1000, claimed_at: '2026-09-09T14:00:01.000Z',
    lease_expires_at: '2026-09-09T14:01:02.000Z'
  }, clock: () => '2026-09-09T14:00:01.000Z' });
}

function queryResult(data) {
  const calls = [];
  const query = {
    calls,
    select(value) { calls.push(['select', value]); return this; },
    eq(...args) { calls.push(['eq', ...args]); return this; },
    in(...args) { calls.push(['in', ...args]); return this; },
    order(...args) { calls.push(['order', ...args]); return this; },
    limit(...args) { calls.push(['limit', ...args]); return this; },
    async maybeSingle() { return { data, error: null }; },
    then(resolve) { return Promise.resolve({ data, error: null }).then(resolve); }
  };
  return query;
}

test('create and compare-and-swap use the one frozen RPC contract', async () => {
  const initial = queued();
  const claimed = running();
  const calls = [];
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from() { return queryResult(null); },
    async rpc(name, args) {
      calls.push([name, args]);
      return { data: args.p_next_state, error: null };
    }
  } });
  assert.deepEqual(await store.create(initial), initial);
  assert.deepEqual(await store.compareAndSwap({ jobId: initial.negative_disclosure_job_id,
    expectedVersion: 0, nextState: claimed, claimToken: null }), claimed);
  assert.deepEqual(calls.map(call => call[0]), [
    'storyline_save_negative_disclosure_job', 'storyline_save_negative_disclosure_job']);
  assert.equal(calls[0][1].p_expected_version, null);
  assert.equal(calls[1][1].p_expected_version, 0);
});

test('a lost save response retries the same idempotent state and ownership', async () => {
  const initial = queued();
  const calls = [];
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from() { return queryResult(null); },
    async rpc(name, args) {
      calls.push(structuredClone(args));
      if (calls.length === 1) throw new Error('lost reply secret');
      return { data: args.p_next_state, error: null };
    }
  } });
  assert.deepEqual(await store.create(initial), initial);
  assert.deepEqual(calls[0], calls[1]);
});

test('get and claimable listing validate complete returned jobs', async () => {
  const initial = queued();
  const getQuery = queryResult({ state: initial });
  const listQuery = queryResult([{ state: initial }]);
  let count = 0;
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from(table) {
      assert.equal(table, 'storyline_negative_disclosure_jobs');
      return count++ === 0 ? getQuery : listQuery;
    }
  } });
  assert.deepEqual(await store.get(initial.negative_disclosure_job_id), initial);
  assert.deepEqual(await store.listClaimable({ hostId: 'host-one', limit: 3 }), [initial]);
  assert.deepEqual(listQuery.calls.slice(-3), [
    ['in', 'state->>status', ['QUEUED', 'PAUSED', 'RUNNING']],
    ['order', 'negative_disclosure_job_id', { ascending: true }], ['limit', 3]]);
});

test('ordinary-job listing returns bounded summaries and does not select receipt state', async () => {
  const initial = queued();
  const summary = { schema: initial.schema,
    negative_disclosure_job_id: initial.negative_disclosure_job_id,
    ordinary_analysis_job_id: initial.request.ordinary_analysis_job_id,
    analysis_snapshot_id: initial.request.analysis_snapshot_id,
    host_id: initial.request.host_id, status: initial.status, version: initial.version,
    created_at: initial.created_at, updated_at: initial.updated_at };
  const query = queryResult([summary]);
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    rpc: async () => ({ data: null, error: null }), from: () => query } });
  assert.deepEqual(await store.listForOrdinaryJob({
    ordinaryAnalysisJobId: request.ordinary_analysis_job_id, limit: 5 }), [summary]);
  const select = query.calls.find(call => call[0] === 'select')[1];
  assert.match(select, /analysis_snapshot_id:state->request->>analysis_snapshot_id/);
  assert.match(select, /status:state->status/);
  assert.equal(select.split(',').includes('state'), false);
  assert.deepEqual(query.calls.find(call => call[0] === 'order'),
    ['order', 'state->>updated_at', { ascending: false }]);
});

test('ordinary-job summary order serialises as a JSON text path', async () => {
  let requestedUrl;
  const client = createClient('https://example.supabase.co', 'offline-key', { global: {
    fetch: async input => {
      requestedUrl = String(input);
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
  } });
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client });
  assert.deepEqual(await store.listForOrdinaryJob({
    ordinaryAnalysisJobId: request.ordinary_analysis_job_id, limit: 10 }), []);
  const parsed = new URL(requestedUrl);
  assert.equal(parsed.searchParams.get('order'), 'state->>updated_at.desc');
  assert.match(parsed.searchParams.get('select'),
    /analysis_snapshot_id:state->request->>analysis_snapshot_id/);
  assert.match(parsed.searchParams.get('select'), /status:state->status/);
  assert.equal(parsed.searchParams.get('select').split(',').includes('state'), false);
});

test('malformed inputs and database results fail closed', async () => {
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from: () => queryResult({ state: { status: 'QUEUED' } })
  } });
  await assert.rejects(store.get('bad'), /_GET_INPUT_INVALID/);
  await assert.rejects(store.get(queued().negative_disclosure_job_id), /_GET_RESULT_INVALID/);
  await assert.rejects(store.listClaimable({ hostId: '../bad', limit: 0 }),
    /_LIST_CLAIMABLE_INPUT_INVALID/);
  await assert.rejects(store.compareAndSwap({ jobId: queued().negative_disclosure_job_id,
    expectedVersion: 0, nextState: queued(), claimToken: null }),
  /_COMPARE_AND_SWAP_INPUT_INVALID/);

  const initial = queued();
  const invalidSummary = { schema: initial.schema,
    negative_disclosure_job_id: initial.negative_disclosure_job_id,
    ordinary_analysis_job_id: initial.request.ordinary_analysis_job_id,
    analysis_snapshot_id: 'not-a-snapshot', host_id: initial.request.host_id,
    status: initial.status, version: initial.version,
    created_at: initial.created_at, updated_at: initial.updated_at };
  const invalidList = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from: () => queryResult([invalidSummary])
  } });
  await assert.rejects(invalidList.listForOrdinaryJob({
    ordinaryAnalysisJobId: request.ordinary_analysis_job_id
  }), /_LIST_ORDINARY_RESULT_INVALID/);
});
