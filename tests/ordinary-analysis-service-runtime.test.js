'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOrdinaryAnalysisServiceRuntime }
  = require('../lib/server/ordinary-analysis-service-runtime');

const privateRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'service-runtime-')));
const cacheDirectory = path.join(privateRoot, 'cache');
fs.mkdirSync(cacheDirectory, { mode: 0o700 });
test.after(() => fs.rmSync(privateRoot, { recursive: true, force: true }));

function environment() {
  return {
    VERCEL_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'private-key',
    STORYLINES_ANALYSIS_SELECTIONS_JSON: '[]',
    STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: '[]',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host',
    STORYLINES_ANALYSIS_WORKER_ID: 'worker',
    STORYLINES_ANALYSIS_WORKER_STATE_DIR: '/private/state',
    STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
    STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000',
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cacheDirectory,
    STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '7',
    STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS: '12'
  };
}

function supabaseClient(value = {}) {
  value.rpc = () => {};
  value.from = () => {};
  value.storage = {
    getBucket() {},
    from() { return { download() {}, upload() {} }; }
  };
  return value;
}

test('supplementary worker uses the same frozen preview configuration only when enabled', async () => {
  for (const enabled of [undefined, 'false', 'true']) {
    const env = environment();
    if (enabled !== undefined) env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED = enabled;
    let negativeOptions;
    let workerOptions;
    let serviceOptions;
    let checks = 0;
    const driver = { inspect() {}, runOneIteration() {} };
    const runtime = createOrdinaryAnalysisServiceRuntime({ env,
      clientFactory: () => supabaseClient({}),
      workerRuntimeFactory(options) { workerOptions = options; return { withExclusiveSession() {} }; },
      publisherFactory: () => ({ publish() {} }),
      negativeWorkerRuntimeFactory(options) { negativeOptions = options;
        return { negativeDisclosureDriver: driver,
          checkConfig() { checks++; return { status: 'CONFIG_OK' }; } }; },
      serviceRunner: async options => { serviceOptions = options; return { status: 'STOPPED' }; } });
    assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
    await runtime.run();
    if (enabled === 'true') {
      assert.equal(negativeOptions.env, workerOptions.env);
      assert.equal(typeof negativeOptions.queueClientFactory, 'function');
      assert.equal(typeof negativeOptions.storageClientFactory, 'function');
      assert.notEqual(negativeOptions.queueClientFactory, negativeOptions.storageClientFactory);
      assert.equal(serviceOptions.negativeDisclosureDriver, driver);
      assert.equal(checks, 1);
    } else {
      assert.equal(negativeOptions, undefined);
      assert.equal(Object.hasOwn(serviceOptions, 'negativeDisclosureDriver'), false);
      assert.equal(checks, 0);
    }
  }
});

test('narrative worker is opt-in and receives the same frozen worker resources', async () => {
  const env = { ...environment(), STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true' };
  const driver = { inspect() {}, runOneIteration() {} };
  let narrativeOptions;
  let serviceOptions;
  let checks = 0;
  const runtime = createOrdinaryAnalysisServiceRuntime({ env,
    clientFactory: () => supabaseClient({}),
    workerRuntimeFactory: () => ({ withExclusiveSession() {} }),
    publisherFactory: () => ({ publish() {} }),
    narrativeWorkerRuntimeFactory(options) { narrativeOptions = options;
      return { narrativeGenerationDriver: driver,
        checkConfig() { checks++; return { status: 'CONFIG_OK' }; } }; },
    serviceRunner: async options => { serviceOptions = options; return { status: 'STOPPED' }; } });
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  await runtime.run();
  assert.equal(narrativeOptions.env.STORYLINES_NARRATIVE_GENERATION_ENABLED, 'true');
  assert.equal(typeof narrativeOptions.queueClientFactory, 'function');
  assert.equal(typeof narrativeOptions.storageClientFactory, 'function');
  assert.equal(serviceOptions.narrativeGenerationDriver, driver);
  assert.equal(checks, 1);
});

test('supplementary activation rejects ambiguous flags and incomplete driver contracts', () => {
  for (const value of ['TRUE', '', '1', true]) {
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({
      env: { ...environment(), STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: value }
    }), /CONFIG_INVALID/);
  }
  for (const negative of [null, {}, { negativeDisclosureDriver: { runOneIteration() {} },
    checkConfig() {} }, { negativeDisclosureDriver: { inspect() {}, runOneIteration() {} } }]) {
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({
      env: { ...environment(), STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' },
      clientFactory: () => supabaseClient({}),
      workerRuntimeFactory: () => ({ withExclusiveSession() {} }),
      publisherFactory: () => ({ publish() {} }),
      negativeWorkerRuntimeFactory: () => negative
    }), /CONFIG_INVALID/);
  }
  for (const narrative of [null, {}, { narrativeGenerationDriver: { runOneIteration() {} },
    checkConfig() {} }, { narrativeGenerationDriver: { inspect() {}, runOneIteration() {} } }]) {
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({
      env: { ...environment(), STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true' },
      clientFactory: () => supabaseClient({}),
      workerRuntimeFactory: () => ({ withExclusiveSession() {} }),
      publisherFactory: () => ({ publish() {} }),
      narrativeWorkerRuntimeFactory: () => narrative
    }), /CONFIG_INVALID/);
  }
});

test('supplementary configuration failures are not reported as ready', () => {
  const runtime = createOrdinaryAnalysisServiceRuntime({
    env: { ...environment(), STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' },
    clientFactory: () => supabaseClient({}),
    workerRuntimeFactory: () => ({ withExclusiveSession() {} }),
    publisherFactory: () => ({ publish() {} }),
    negativeWorkerRuntimeFactory: () => ({
      negativeDisclosureDriver: { inspect() {}, runOneIteration() {} },
      checkConfig: () => ({ status: 'CONFIG_OK', extra: true }) }) });
  assert.throws(() => runtime.checkConfig(), /CONFIG_INVALID/);
});

test('service runtime freezes one private configuration for worker and publisher', async () => {
  const env = environment();
  env.UNRELATED_PRIVATE_VALUE = 'must-not-copy';
  let workerOptions;
  let publisherOptions;
  let serviceOptions;
  const worker = { withExclusiveSession() {} };
  const publisher = { publish() {} };
  const runtime = createOrdinaryAnalysisServiceRuntime({ env,
    fetchImpl: async () => { throw new Error('NETWORK_MUST_NOT_RUN'); },
    clientFactory: () => supabaseClient({}),
    workerRuntimeFactory(options) { workerOptions = options; return worker; },
    publisherFactory(options) { publisherOptions = options; return publisher; },
    serviceRunner: async options => { serviceOptions = options; return { status: 'STOPPED',
      reason: 'ITERATION_LIMIT', iterations: 12, total_durable_reserved_calls: 7,
      last_job_id: null }; } });
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.equal(workerOptions.env, publisherOptions.env);
  assert.equal(Object.isFrozen(workerOptions.env), true);
  assert.notEqual(publisherOptions.clientFactory, publisherOptions.storageClientFactory);
  assert.equal(Object.hasOwn(workerOptions.env, 'UNRELATED_PRIVATE_VALUE'), false);
  env.STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS = '999';
  env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY = 'changed';
  const signal = new AbortController().signal;
  const result = await runtime.run({ signal });
  assert.equal(serviceOptions.worker, worker);
  assert.equal(serviceOptions.publisher, publisher);
  assert.equal(serviceOptions.maxTotalReservedCalls, 7);
  assert.equal(serviceOptions.maxIterations, 12);
  assert.equal(serviceOptions.signal, signal);
  assert.equal(workerOptions.env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY, 'private-key');
  assert.deepEqual(result, { status: 'STOPPED', reason: 'ITERATION_LIMIT', iterations: 12,
    total_durable_reserved_calls: 7, last_job_id: null });
});

test('service runtime wires startup reconciliation from the frozen preview resources', async () => {
  let reconcilerOptions;
  let serviceOptions;
  const reconciler = { reconcile() {} };
  const publisher = { publish() {} };
  const clients = [];
  function clientFactory(url, key, options) {
    const client = {
      url, key, options,
      rpc() {},
      from() {},
      storage: {
        getBucket() {},
        from() { return { download() {}, upload() {} }; }
      }
    };
    clients.push(client);
    return client;
  }
  const runtime = createOrdinaryAnalysisServiceRuntime({ env: environment(), clientFactory,
    fetchImpl: async () => { throw new Error('NETWORK_MUST_NOT_RUN'); },
    workerRuntimeFactory: () => ({ withExclusiveSession() {} }),
    publisherFactory: () => publisher,
    reconcilerFactory(options) { reconcilerOptions = options; return reconciler; },
    serviceRunner: async options => { serviceOptions = options; return { status: 'STOPPED' }; } });

  await runtime.run();
  assert.equal(serviceOptions.reconciler, reconciler);
  assert.equal(reconcilerOptions.hostId, 'host');
  assert.equal(reconcilerOptions.publisher, publisher);
  assert.equal(typeof reconcilerOptions.store.listHostJobs, 'function');
  assert.equal(typeof reconcilerOptions.store.readJob, 'function');
  assert.equal(typeof reconcilerOptions.delivery.open, 'function');
  assert.equal(typeof reconcilerOptions.delivery.publish, 'function');
  assert.equal(clients.length, 2);
  assert.notEqual(clients[0].options.global.fetch, clients[1].options.global.fetch);
});

test('source settings are all-or-none and wire the dynamic runtime', async () => {
  const keys = ['STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON',
    'STORYLINES_SOURCE_INTAKE_WORKER_ID', 'STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR',
    'STORYLINES_SOURCE_EXECUTION_POLICY_JSON'];
  for (const missing of keys) {
    const env = environment();
    keys.forEach(key => { if (key !== missing) env[key] = 'value'; });
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({ env }), /CONFIG_INVALID/);
  }
  const env = { ...environment(), STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]',
    STORYLINES_SOURCE_INTAKE_WORKER_ID: 'source-worker',
    STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: '/private/registry',
    STORYLINES_SOURCE_EXECUTION_POLICY_JSON: '{}' };
  const source = { sourceIntakeDriver: { runOneIteration() {} },
    selectionCatalogue: { resolve() {}, listSelections() { return []; } },
    executionCatalogue: { resolve() {}, bindingFor() {}, assertSelectionCatalogue() {} },
    checkConfig: () => ({ status: 'CONFIG_OK' }) };
  let sourceOptions;
  let workerOptions;
  let publisherOptions;
  let serviceOptions;
  const runtime = createOrdinaryAnalysisServiceRuntime({ env,
    clientFactory: () => supabaseClient({}),
    sourceWorkerRuntimeFactory(options) { sourceOptions = options; return source; },
    workerRuntimeFactory(options) { workerOptions = options; return { withExclusiveSession() {} }; },
    publisherFactory(options) { publisherOptions = options; return { publish() {} }; },
    serviceRunner: async options => { serviceOptions = options; return { status: 'STOPPED' }; } });
  runtime.checkConfig();
  await runtime.run();
  assert.equal(typeof sourceOptions.queueClientFactory, 'function');
  assert.equal(typeof sourceOptions.storageClientFactory, 'function');
  assert.equal(workerOptions.additionalSelectionCatalogue, source.selectionCatalogue);
  assert.equal(workerOptions.additionalExecutionCatalogue, source.executionCatalogue);
  assert.equal(publisherOptions.additionalSelectionCatalogue, source.selectionCatalogue);
  assert.equal(publisherOptions.additionalExecutionCatalogue, source.executionCatalogue);
  assert.equal(serviceOptions.sourceIntakeDriver, source.sourceIntakeDriver);
});

test('service limits and private environment fail before runtime construction', () => {
  for (const [key, value] of [
    ['STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS', '-1'],
    ['STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS', '01'],
    ['STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS', 'Infinity'],
    ['STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS', '0'],
    ['STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS', '1.5'],
    ['STORYLINES_ANALYSIS_RESULT_CACHE_DIR', '']
  ]) {
    const env = environment(); env[key] = value;
    let constructed = 0;
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({ env,
      workerRuntimeFactory() { constructed += 1; },
      publisherFactory() { constructed += 1; } }), /CONFIG_INVALID/);
    assert.equal(constructed, 0);
  }
  for (const key of ['VERCEL_ENV', 'STORYLINES_ANALYSIS_JOB_SUPABASE_URL',
    'STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY', 'STORYLINES_ANALYSIS_SELECTIONS_JSON',
    'STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON', 'STORYLINES_ANALYSIS_WORKER_STATE_DIR']) {
    const env = environment(); delete env[key];
    let constructed = 0;
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({ env,
      workerRuntimeFactory() { constructed += 1; },
      publisherFactory() { constructed += 1; } }), /CONFIG_INVALID/);
    assert.equal(constructed, 0);
  }
  for (const changed of [
    { VERCEL_ENV: 'production' },
    { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'production' }
  ]) {
    let constructed = 0;
    assert.throws(() => createOrdinaryAnalysisServiceRuntime({
      env: { ...environment(), ...changed },
      workerRuntimeFactory() { constructed += 1; },
      publisherFactory() { constructed += 1; }
    }), /CONFIG_INVALID/);
    assert.equal(constructed, 0);
  }
});

test('service runtime gives queue and storage clients separate aborting deadlines', async () => {
  const timers = [];
  const cleared = [];
  let queueFetch;
  let storageFetch;
  const clientFactory = (url, key, options) => {
    assert.equal(['https://example.test',
      'https://ioszocoyphyxbgsugumg.supabase.co'].includes(url), true);
    assert.equal(key, url === 'https://example.test' ? 'key' : 'private-key');
    assert.equal(options.auth.persistSession, false);
    assert.equal(Reflect.ownKeys(options.auth).every(key => [
      'persistSession', 'autoRefreshToken', 'detectSessionInUrl'
    ].includes(key)), true);
    return supabaseClient(options.global.fetch);
  };
  const fetchImpl = async (input, options) => new Promise((resolve, reject) => {
    assert.equal(input, 'https://example.test/request');
    options.signal.addEventListener('abort', () => reject(new Error('FETCH_ABORTED')), { once: true });
  });
  createOrdinaryAnalysisServiceRuntime({ env: environment(), fetchImpl, clientFactory,
    setTimeoutImpl(callback, ms) {
      const timer = { callback, ms, unrefCalled: false,
        unref() { this.unrefCalled = true; } };
      timers.push(timer); return timer;
    },
    clearTimeoutImpl(timer) { cleared.push(timer); },
    workerRuntimeFactory({ clientFactory: factory }) {
      queueFetch = factory('https://example.test', 'key',
        { auth: { persistSession: false } });
      return { withExclusiveSession() {} };
    },
    publisherFactory({ storageClientFactory }) {
      storageFetch = storageClientFactory('https://example.test', 'key',
        { auth: { persistSession: false } });
      return { publish() {} };
    } });

  const queueRequest = queueFetch('https://example.test/request', {});
  assert.equal(timers[0].ms, 15_000);
  assert.equal(timers[0].unrefCalled, true);
  timers[0].callback();
  await assert.rejects(queueRequest, /FETCH_ABORTED/);
  assert.equal(cleared.includes(timers[0]), true);

  const storageRequest = storageFetch('https://example.test/request', {});
  assert.equal(timers[1].ms, 60_000);
  timers[1].callback();
  await assert.rejects(storageRequest, /FETCH_ABORTED/);
  assert.equal(cleared.includes(timers[1]), true);

  const caller = new AbortController();
  const callerRequest = queueFetch('https://example.test/request', { signal: caller.signal });
  caller.abort();
  await assert.rejects(callerRequest, /FETCH_ABORTED/);
  assert.equal(cleared.includes(timers[2]), true);
});

test('service client deadline remains active until the response body is consumed', async () => {
  const timers = [];
  const cleared = [];
  let queueFetch;
  const fetchImpl = async (input, options) => {
    const body = input.endsWith('/complete') ? JSON.stringify({ complete: true })
      : new ReadableStream({
        start(controller) {
          options.signal.addEventListener('abort', () => {
            controller.error(new Error('BODY_ABORTED'));
          }, { once: true });
        }
      });
    const response = new Response(body,
      { status: 206, headers: { 'content-type': 'application/json' } });
    Object.defineProperty(response, 'url', { value: input });
    return response;
  };
  createOrdinaryAnalysisServiceRuntime({ env: environment(), fetchImpl,
    clientFactory(url, key, options) { return supabaseClient(options.global.fetch); },
    setTimeoutImpl(callback, ms) {
      const timer = { callback, ms, unref() {} };
      timers.push(timer); return timer;
    },
    clearTimeoutImpl(timer) { cleared.push(timer); },
    workerRuntimeFactory({ clientFactory }) {
      queueFetch = clientFactory('https://example.test', 'key');
      return { withExclusiveSession() {} };
    },
    publisherFactory: () => ({ publish() {} }) });

  const response = await queueFetch('https://example.test/body', {});
  assert.equal(response.url, 'https://example.test/body');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(cleared.includes(timers[0]), false);
  const body = response.text();
  timers[0].callback();
  await assert.rejects(body, /BODY_ABORTED/);
  assert.equal(cleared.includes(timers[0]), true);

  const complete = await queueFetch('https://example.test/complete', {});
  assert.deepEqual(await complete.json(), { complete: true });
  assert.equal(cleared.includes(timers[1]), true);
});
