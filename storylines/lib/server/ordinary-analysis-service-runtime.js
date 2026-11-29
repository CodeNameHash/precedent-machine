'use strict';

const { createClient } = require('@supabase/supabase-js');
const { runOrdinaryAnalysisService } = require('./ordinary-analysis-service');
const { createOrdinaryAnalysisServiceReconciler }
  = require('./ordinary-analysis-service-reconciler');
const { createOrdinaryAnalysisWorkerRuntime } = require('./ordinary-analysis-worker-runtime');
const { createOrdinarySourceWorkerRuntime } = require('./ordinary-source-worker-runtime');
const { createOrdinaryAnalysisResultPublisher } = require('./ordinary-analysis-result-publisher');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createSupabaseOrdinaryAnalysisResultStorage }
  = require('./ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultDelivery }
  = require('./ordinary-analysis-result-delivery');
const { resolveOrdinaryAnalysisResultCacheDirectory }
  = require('./ordinary-analysis-result-runtime');

const QUEUE_TIMEOUT_MS = 15_000;
const STORAGE_TIMEOUT_MS = 60_000;
const ENV_KEYS = Object.freeze([
  'VERCEL_ENV',
  'STORYLINES_ANALYSIS_JOB_STORE_ENV',
  'STORYLINES_ANALYSIS_JOB_SUPABASE_URL',
  'STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY',
  'STORYLINES_ANALYSIS_SELECTIONS_JSON',
  'STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON',
  'STORYLINES_ANALYSIS_WORKER_HOST_ID',
  'STORYLINES_ANALYSIS_WORKER_ID',
  'STORYLINES_ANALYSIS_WORKER_STATE_DIR',
  'STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS',
  'STORYLINES_ANALYSIS_WORKER_LEASE_MS',
  'STORYLINES_ANALYSIS_RESULT_CACHE_DIR',
  'STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS',
  'STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS'
]);
const SOURCE_ENV_KEYS = Object.freeze([
  'STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON',
  'STORYLINES_SOURCE_INTAKE_WORKER_ID',
  'STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR',
  'STORYLINES_SOURCE_EXECUTION_POLICY_JSON'
]);

function fail() { throw new Error('ORDINARY_ANALYSIS_SERVICE_RUNTIME_CONFIG_INVALID'); }

function createNegativeRuntime(options) {
  const { createOrdinaryNegativeDisclosureWorkerRuntime }
    = require('./ordinary-negative-disclosure-worker-runtime');
  return createOrdinaryNegativeDisclosureWorkerRuntime(options);
}
function createNarrativeRuntime(options) {
  const { createOrdinaryNarrativeGenerationWorkerRuntime }
    = require('./ordinary-narrative-generation-worker-runtime');
  return createOrdinaryNarrativeGenerationWorkerRuntime(options);
}

function decimal(value, allowZero) {
  const pattern = allowZero ? /^(0|[1-9][0-9]*)$/ : /^[1-9][0-9]*$/;
  if (typeof value !== 'string' || !pattern.test(value)) fail();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) fail();
  return parsed;
}

function snapshotEnvironment(env) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) fail();
  const snapshot = {};
  for (const key of ENV_KEYS) {
    if (typeof env[key] !== 'string' || env[key].length === 0) fail();
    snapshot[key] = env[key];
  }
  const sourceCount = SOURCE_ENV_KEYS.filter(key => env[key] !== undefined).length;
  if (sourceCount !== 0 && sourceCount !== SOURCE_ENV_KEYS.length) fail();
  if (sourceCount) {
    for (const key of SOURCE_ENV_KEYS) {
      if (typeof env[key] !== 'string' || env[key].length === 0) fail();
      snapshot[key] = env[key];
    }
  }
  if (env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED !== undefined) {
    if (!['true', 'false'].includes(env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED)) fail();
    snapshot.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED = env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED;
  }
  if (env.STORYLINES_NARRATIVE_GENERATION_ENABLED !== undefined) {
    if (!['true', 'false'].includes(env.STORYLINES_NARRATIVE_GENERATION_ENABLED)) fail();
    snapshot.STORYLINES_NARRATIVE_GENERATION_ENABLED
      = env.STORYLINES_NARRATIVE_GENERATION_ENABLED;
  }
  return Object.freeze(snapshot);
}

function boundedFetch(fetchImpl, timeoutMs, setTimeoutImpl, clearTimeoutImpl) {
  return async function fetchWithDeadline(input, options = {}) {
    const controller = new AbortController();
    const callerSignal = options?.signal;
    let timer;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeoutImpl(timer);
      callerSignal?.removeEventListener?.('abort', abort);
    };
    const abort = () => { controller.abort(); finish(); };
    callerSignal?.addEventListener?.('abort', abort, { once: true });
    timer = setTimeoutImpl(abort, timeoutMs);
    timer?.unref?.();
    if (callerSignal?.aborted) abort();
    try {
      const response = await fetchImpl(input, { ...options, signal: controller.signal });
      if (!response?.body) { finish(); return response; }
      const bodyMethods = new Set(['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']);
      return new Proxy(response, {
        get(target, property) {
          const value = Reflect.get(target, property, target);
          if (bodyMethods.has(property) && typeof value === 'function') {
            return async (...args) => {
              try { return await Reflect.apply(value, target, args); }
              finally { finish(); }
            };
          }
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    } catch (error) { finish(); throw error; }
  };
}

function createOrdinaryAnalysisServiceRuntime({ env = process.env,
  fetchImpl = globalThis.fetch, clientFactory = createClient,
  workerRuntimeFactory = createOrdinaryAnalysisWorkerRuntime,
  sourceWorkerRuntimeFactory = createOrdinarySourceWorkerRuntime,
  negativeWorkerRuntimeFactory = createNegativeRuntime,
  narrativeWorkerRuntimeFactory = createNarrativeRuntime,
  publisherFactory = createOrdinaryAnalysisResultPublisher,
  reconcilerFactory = createOrdinaryAnalysisServiceReconciler,
  serviceRunner = runOrdinaryAnalysisService,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout } = {}) {
  if (typeof window !== 'undefined' || typeof fetchImpl !== 'function'
    || typeof clientFactory !== 'function' || typeof workerRuntimeFactory !== 'function'
    || typeof publisherFactory !== 'function' || typeof reconcilerFactory !== 'function'
    || typeof sourceWorkerRuntimeFactory !== 'function'
    || typeof negativeWorkerRuntimeFactory !== 'function'
    || typeof narrativeWorkerRuntimeFactory !== 'function'
    || typeof serviceRunner !== 'function'
    || typeof setTimeoutImpl !== 'function' || typeof clearTimeoutImpl !== 'function') fail();
  const frozenEnv = snapshotEnvironment(env);
  if (frozenEnv.VERCEL_ENV !== 'preview'
    || frozenEnv.STORYLINES_ANALYSIS_JOB_STORE_ENV !== 'preview') fail();
  const maxTotalReservedCalls = decimal(
    frozenEnv.STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS, true);
  const maxIterations = decimal(frozenEnv.STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS, false);
  function clientWithDeadline(timeoutMs) {
    const fetch = boundedFetch(fetchImpl, timeoutMs, setTimeoutImpl, clearTimeoutImpl);
    return (url, key, options = {}) => clientFactory(url, key, { ...options,
      global: { ...(options.global || {}), fetch } });
  }
  const queueClientFactory = clientWithDeadline(QUEUE_TIMEOUT_MS);
  const storageClientFactory = clientWithDeadline(STORAGE_TIMEOUT_MS);
  const sourceEnabled = Object.hasOwn(frozenEnv, SOURCE_ENV_KEYS[0]);
  const sourceRuntime = sourceEnabled ? sourceWorkerRuntimeFactory({ env: frozenEnv,
    queueClientFactory, storageClientFactory }) : null;
  if (sourceRuntime && (!sourceRuntime.sourceIntakeDriver
    || typeof sourceRuntime.sourceIntakeDriver.runOneIteration !== 'function'
    || !sourceRuntime.selectionCatalogue || !sourceRuntime.executionCatalogue
    || typeof sourceRuntime.checkConfig !== 'function')) fail();
  const worker = workerRuntimeFactory({ env: frozenEnv, clientFactory: queueClientFactory,
    ...(sourceRuntime ? { additionalSelectionCatalogue: sourceRuntime.selectionCatalogue,
      additionalExecutionCatalogue: sourceRuntime.executionCatalogue } : {}) });
  const negativeRuntime = frozenEnv.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED === 'true'
    ? negativeWorkerRuntimeFactory({ env: frozenEnv, queueClientFactory, storageClientFactory,
      ...(sourceRuntime ? { additionalSelectionCatalogue: sourceRuntime.selectionCatalogue,
        additionalExecutionCatalogue: sourceRuntime.executionCatalogue } : {}) }) : null;
  if (negativeRuntime && (!negativeRuntime.negativeDisclosureDriver
    || typeof negativeRuntime.negativeDisclosureDriver.runOneIteration !== 'function'
    || typeof negativeRuntime.negativeDisclosureDriver.inspect !== 'function'
    || typeof negativeRuntime.checkConfig !== 'function')) fail();
  if (frozenEnv.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED === 'true' && !negativeRuntime) fail();
  const narrativeRuntime = frozenEnv.STORYLINES_NARRATIVE_GENERATION_ENABLED === 'true'
    ? narrativeWorkerRuntimeFactory({ env: frozenEnv, queueClientFactory, storageClientFactory,
      ...(sourceRuntime ? { additionalSelectionCatalogue: sourceRuntime.selectionCatalogue,
        additionalExecutionCatalogue: sourceRuntime.executionCatalogue } : {}) }) : null;
  if (narrativeRuntime && (!narrativeRuntime.narrativeGenerationDriver
    || typeof narrativeRuntime.narrativeGenerationDriver.runOneIteration !== 'function'
    || typeof narrativeRuntime.narrativeGenerationDriver.inspect !== 'function'
    || typeof narrativeRuntime.checkConfig !== 'function')) fail();
  if (frozenEnv.STORYLINES_NARRATIVE_GENERATION_ENABLED === 'true' && !narrativeRuntime) fail();
  const publisher = publisherFactory({ env: frozenEnv, clientFactory: queueClientFactory,
    storageClientFactory,
    ...(sourceRuntime ? { additionalSelectionCatalogue: sourceRuntime.selectionCatalogue,
      additionalExecutionCatalogue: sourceRuntime.executionCatalogue } : {}) });
  const config = loadOrdinaryAnalysisJobStoreConfig(frozenEnv);
  const queueClient = queueClientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: queueClient });
  const storage = createSupabaseOrdinaryAnalysisResultStorage({ env: frozenEnv,
    clientFactory: storageClientFactory });
  const delivery = createOrdinaryAnalysisResultDelivery({ storage,
    cacheDirectory: resolveOrdinaryAnalysisResultCacheDirectory(frozenEnv) });
  const reconciler = reconcilerFactory({ store,
    hostId: frozenEnv.STORYLINES_ANALYSIS_WORKER_HOST_ID, delivery, publisher });
  if (!worker || typeof worker.withExclusiveSession !== 'function'
    || !publisher || typeof publisher.publish !== 'function'
    || !reconciler || typeof reconciler.reconcile !== 'function') fail();
  return Object.freeze({
    checkConfig() {
      if (sourceRuntime) {
        const result = sourceRuntime.checkConfig();
        if (!result || typeof result !== 'object' || Array.isArray(result)
          || Reflect.ownKeys(result).length !== 1 || result.status !== 'CONFIG_OK') fail();
      }
      if (negativeRuntime) {
        const result = negativeRuntime.checkConfig();
        if (!result || typeof result !== 'object' || Array.isArray(result)
          || Reflect.ownKeys(result).length !== 1 || result.status !== 'CONFIG_OK') fail();
      }
      if (narrativeRuntime) {
        const result = narrativeRuntime.checkConfig();
        if (!result || typeof result !== 'object' || Array.isArray(result)
          || Reflect.ownKeys(result).length !== 1 || result.status !== 'CONFIG_OK') fail();
      }
      return { status: 'CONFIG_OK' };
    },
    run({ signal, healthLifecycle } = {}) {
      return serviceRunner({ worker, publisher, reconciler,
        maxTotalReservedCalls, maxIterations, signal,
        ...(healthLifecycle ? { healthLifecycle } : {}),
        ...(negativeRuntime ? { negativeDisclosureDriver: negativeRuntime.negativeDisclosureDriver } : {}),
        ...(narrativeRuntime ? { narrativeGenerationDriver:
          narrativeRuntime.narrativeGenerationDriver } : {}),
        ...(sourceRuntime ? { sourceIntakeDriver: sourceRuntime.sourceIntakeDriver } : {}) });
    }
  });
}

module.exports = { QUEUE_TIMEOUT_MS, STORAGE_TIMEOUT_MS, createOrdinaryAnalysisServiceRuntime };
