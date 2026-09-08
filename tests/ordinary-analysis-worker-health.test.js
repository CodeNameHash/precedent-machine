'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupabaseOrdinaryAnalysisWorkerHealthStore,
  createOrdinaryAnalysisWorkerHealthRuntime, createOrdinaryAnalysisWorkerHealthWriterRuntime,
  READ_TIMEOUT_MS }
  = require('../lib/server/ordinary-analysis-worker-health-store');

const publicHealth = { schema: 'storylines-ordinary-analysis-worker-health-public/1.0.0',
  status: 'AVAILABLE', checked_at: '2026-09-08T12:00:00.000Z',
  expires_at: '2026-09-08T12:00:30.000Z', total_durable_reserved_calls: 1,
  absolute_call_ceiling: 4, stop_reason: null };
const write = { host_id: 'ben-mac-studio', generation: '11111111-1111-4111-8111-111111111111',
  expected_version: null, reported_state: 'AVAILABLE', total_durable_reserved_calls: 1,
  absolute_call_ceiling: 4, stop_reason: null, ttl_seconds: 30 };

test('store validates exact write receipt and exposes only public read fields', async () => {
  const calls = [];
  const receipt = { host_id: write.host_id, generation: write.generation, version: 1,
    reported_state: write.reported_state, total_durable_reserved_calls: 1,
    absolute_call_ceiling: 4, stop_reason: null,
    checked_at: publicHealth.checked_at, expires_at: publicHealth.expires_at };
  const store = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: { async rpc(name, input) {
    calls.push({ name, input });
    return { data: name.includes('write') ? receipt
      : name.includes('private') ? receipt : publicHealth, error: null };
  } } });
  assert.deepEqual(await store.read(write.host_id), receipt);
  assert.deepEqual(await store.write(write), receipt);
  assert.deepEqual(await store.readPublic(write.host_id), publicHealth);
  assert.deepEqual(calls.map(call => call.name),
    ['storyline_read_analysis_worker_health_private', 'storyline_write_analysis_worker_health',
      'storyline_read_analysis_worker_health']);
  assert.equal(JSON.stringify(await store.readPublic(write.host_id)).includes(write.generation), false);
});

test('store refuses malformed input, database envelopes and public data', async () => {
  const store = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: {
    async rpc() { return { data: { ...publicHealth, generation: write.generation }, error: null }; }
  } });
  await assert.rejects(store.write({ ...write, unexpected: true }), /INPUT_INVALID/);
  await assert.rejects(store.write({ ...write, reported_state: 'BUDGET_EXHAUSTED',
    stop_reason: 'RESERVATION_LIMIT', total_durable_reserved_calls: 3 }), /INPUT_INVALID/);
  await assert.rejects(store.readPublic(write.host_id), /RESULT_INVALID/);
  const failed = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: {
    async rpc() { return { data: null, error: { message: 'private database detail' } }; }
  } });
  await assert.rejects(failed.readPublic(write.host_id), /READ_FAILED/);
  for (const malformed of [
    { ...publicHealth, status: 'BUDGET_EXHAUSTED', stop_reason: 'RESERVATION_LIMIT',
      total_durable_reserved_calls: null, absolute_call_ceiling: null },
    { ...publicHealth, status: 'BUDGET_EXHAUSTED', stop_reason: 'RESERVATION_LIMIT' },
    { ...publicHealth, status: 'SAFE_STOPPED', stop_reason: null }
  ]) {
    const hostile = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: {
      async rpc() { return { data: malformed, error: null }; }
    } });
    await assert.rejects(hostile.readPublic(write.host_id), /RESULT_INVALID/);
  }
  const wrongVersion = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: {
    async rpc() { return { success: true, data: { host_id: write.host_id,
      generation: write.generation, version: 2, reported_state: 'AVAILABLE',
      total_durable_reserved_calls: 1, absolute_call_ceiling: 4, stop_reason: null,
      checked_at: publicHealth.checked_at, expires_at: publicHealth.expires_at }, error: null,
    count: null, status: 200, statusText: 'OK' }; }
  } });
  await assert.rejects(wrongVersion.write(write), /RESULT_INVALID/);
  await assert.rejects(wrongVersion.write({ ...write,
    expected_version: Number.MAX_SAFE_INTEGER }), /INPUT_INVALID/);
});

test('runtime binds reads to the server configured host', async () => {
  let args;
  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'server-secret',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-mac-studio' };
  const runtime = createOrdinaryAnalysisWorkerHealthRuntime({ env, client: {
    async rpc(name, input) { args = { name, input }; return { data: publicHealth, error: null }; }
  } });
  assert.deepEqual(await runtime.read(), publicHealth);
  assert.deepEqual(args, { name: 'storyline_read_analysis_worker_health',
    input: { p_host_id: 'ben-mac-studio' } });
  assert.deepEqual(Object.keys(runtime), ['read']);
});

test('writer runtime exposes only the server-bound host and guarded store', async () => {
  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'server-secret',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-mac-studio' };
  const runtime = createOrdinaryAnalysisWorkerHealthWriterRuntime({ env,
    client: { async rpc() { return { data: null, error: null }; } } });
  assert.deepEqual(Object.keys(runtime), ['host_id', 'store']);
  assert.equal(runtime.host_id, 'ben-mac-studio');
  assert.deepEqual(Object.keys(runtime.store), ['read', 'write', 'readPublic']);
  assert.equal(await runtime.store.read(runtime.host_id), null);
});

test('runtime gives a client transport one bounded response-body lifetime', async () => {
  let configuredFetch;
  let timeout;
  let transportSignal;
  const runtime = createOrdinaryAnalysisWorkerHealthRuntime({ env: {
    VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'server-secret',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-mac-studio'
  }, fetchImpl: async (input, options) => {
    assert.equal(input, 'https://example.test'); transportSignal = options.signal;
    return { body: {}, json: () => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }) };
  }, clientFactory: (url, key, options) => {
    assert.equal(key, 'server-secret'); configuredFetch = options.global.fetch;
    return { async rpc() { return { success: true, data: publicHealth, error: null,
      count: null, status: 200, statusText: 'OK' }; } };
  }, setTimeoutImpl: (callback, ms) => { assert.equal(ms, READ_TIMEOUT_MS); timeout = callback;
    return { unref() {} }; }, clearTimeoutImpl() {} });
  assert.deepEqual(await runtime.read(), publicHealth);
  const response = await configuredFetch('https://example.test');
  const body = response.json(); timeout();
  await assert.rejects(body, /aborted/);
  assert.equal(transportSignal.aborted, true);
});

test('installed Supabase client reads an offline response and fails a stalled body on deadline', async () => {
  const runtimeEnv = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'server-secret',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-mac-studio' };
  const successful = createOrdinaryAnalysisWorkerHealthRuntime({ env: runtimeEnv,
    fetchImpl: async () => new Response(JSON.stringify(publicHealth), { status: 200,
      headers: { 'content-type': 'application/json' } }) });
  assert.deepEqual(await successful.read(), publicHealth);

  const stalled = createOrdinaryAnalysisWorkerHealthRuntime({ env: runtimeEnv,
    fetchImpl: async (input, options) => new Response(new ReadableStream({ start(controller) {
      options.signal.addEventListener('abort', () => controller.error(new Error('deadline')), { once: true });
    } }), { status: 200, headers: { 'content-type': 'application/json' } }),
    setTimeoutImpl: callback => { queueMicrotask(callback); return { unref() {} }; },
    clearTimeoutImpl() {} });
  await assert.rejects(stalled.read(), /READ_FAILED/);
});
