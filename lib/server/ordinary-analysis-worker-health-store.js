'use strict';

const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HOST_ID = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const REPORTED_STATES = new Set(['AVAILABLE', 'BUDGET_EXHAUSTED', 'RECOVERY_REQUIRED', 'SAFE_STOPPED']);
const PUBLIC_STATES = new Set([...REPORTED_STATES, 'OFFLINE']);
const READ_TIMEOUT_MS = 15_000;

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_WORKER_HEALTH_${code}`); }
function plain(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function exact(value, keys) {
  if (!plain(value) || Reflect.ownKeys(value).length !== keys.length) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return keys.every(key => descriptors[key]?.enumerable && Object.hasOwn(descriptors[key], 'value'));
}
function timestamp(value) {
  if (typeof value !== 'string' || !TIMESTAMP.test(value)) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function counts(value) {
  const bothNull = value.total_durable_reserved_calls === null
    && value.absolute_call_ceiling === null;
  return bothNull || (Number.isSafeInteger(value.total_durable_reserved_calls)
    && value.total_durable_reserved_calls >= 0
    && Number.isSafeInteger(value.absolute_call_ceiling)
    && value.absolute_call_ceiling >= value.total_durable_reserved_calls);
}
function stateFields(value, key, allowOffline = false) {
  const state = value[key];
  if (state === 'AVAILABLE') return value.stop_reason === null;
  if (state === 'BUDGET_EXHAUSTED') return typeof value.stop_reason === 'string'
    && /^[A-Z][A-Z0-9_]{0,63}$/.test(value.stop_reason)
    && value.total_durable_reserved_calls !== null
    && value.total_durable_reserved_calls === value.absolute_call_ceiling;
  if (allowOffline && state === 'OFFLINE') return value.stop_reason === null
    || (typeof value.stop_reason === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value.stop_reason));
  return typeof value.stop_reason === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value.stop_reason);
}
function validatePublic(value) {
  const keys = ['schema', 'status', 'checked_at', 'expires_at',
    'total_durable_reserved_calls', 'absolute_call_ceiling', 'stop_reason'];
  if (!exact(value, keys)
    || value.schema !== 'storylines-ordinary-analysis-worker-health-public/1.0.0'
    || !PUBLIC_STATES.has(value.status) || !timestamp(value.checked_at)
    || !timestamp(value.expires_at) || Date.parse(value.expires_at) <= Date.parse(value.checked_at)
    || !counts(value) || !stateFields(value, 'status', true)) fail('RESULT_INVALID');
  return structuredClone(value);
}
function validateReceipt(value, input) {
  const keys = ['host_id', 'generation', 'version', 'reported_state',
    'total_durable_reserved_calls', 'absolute_call_ceiling', 'stop_reason', 'checked_at', 'expires_at'];
  if (!exact(value, keys) || value.host_id !== input.host_id || value.generation !== input.generation
    || value.version !== (input.expected_version === null ? 1 : input.expected_version + 1)
    || value.reported_state !== input.reported_state
    || value.total_durable_reserved_calls !== input.total_durable_reserved_calls
    || value.absolute_call_ceiling !== input.absolute_call_ceiling
    || value.stop_reason !== input.stop_reason || !timestamp(value.checked_at)
    || !timestamp(value.expires_at) || Date.parse(value.expires_at) <= Date.parse(value.checked_at)) {
    fail('RESULT_INVALID');
  }
  return structuredClone(value);
}
function validateStoredReceipt(value, hostId) {
  const keys = ['host_id', 'generation', 'version', 'reported_state',
    'total_durable_reserved_calls', 'absolute_call_ceiling', 'stop_reason', 'checked_at', 'expires_at'];
  if (!exact(value, keys) || value.host_id !== hostId || !UUID.test(value.generation || '')
    || !Number.isSafeInteger(value.version) || value.version < 1
    || !REPORTED_STATES.has(value.reported_state) || !counts(value)
    || !stateFields(value, 'reported_state')
    || !timestamp(value.checked_at) || !timestamp(value.expires_at)
    || Date.parse(value.expires_at) <= Date.parse(value.checked_at)) fail('RESULT_INVALID');
  return structuredClone(value);
}
function validateWrite(input) {
  const keys = ['host_id', 'generation', 'expected_version', 'reported_state',
    'total_durable_reserved_calls', 'absolute_call_ceiling', 'stop_reason', 'ttl_seconds'];
  if (!exact(input, keys) || !HOST_ID.test(input.host_id || '') || !UUID.test(input.generation || '')
    || (input.expected_version !== null && (!Number.isSafeInteger(input.expected_version)
      || input.expected_version < 1 || input.expected_version >= Number.MAX_SAFE_INTEGER))
    || !REPORTED_STATES.has(input.reported_state)
    || !counts(input) || !Number.isSafeInteger(input.ttl_seconds)
    || input.ttl_seconds < 15 || input.ttl_seconds > 300
    || !stateFields(input, 'reported_state')
    || (input.reported_state === 'BUDGET_EXHAUSTED'
      && (input.total_durable_reserved_calls === null
        || input.total_durable_reserved_calls !== input.absolute_call_ceiling))) fail('INPUT_INVALID');
  return structuredClone(input);
}
function response(value, operation) {
  const legacy = exact(value, ['data', 'error']);
  const installed = exact(value, ['success', 'data', 'error', 'count', 'status', 'statusText']);
  if ((!legacy && !installed) || value.error !== null
    || (installed && (value.success !== true || value.count !== null
      || !Number.isSafeInteger(value.status) || value.status < 200 || value.status >= 300
      || typeof value.statusText !== 'string'))) fail(`${operation}_FAILED`);
  return value.data;
}
function createSupabaseOrdinaryAnalysisWorkerHealthStore({ client } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (!client || typeof client.rpc !== 'function') fail('CLIENT_REQUIRED');
  return Object.freeze({
    async read(hostId) {
      if (typeof hostId !== 'string' || !HOST_ID.test(hostId)) fail('INPUT_INVALID');
      let result;
      try { result = await client.rpc('storyline_read_analysis_worker_health_private', {
        p_host_id: hostId }); } catch { fail('READ_FAILED'); }
      const value = response(result, 'READ');
      return value === null ? null : validateStoredReceipt(value, hostId);
    },
    async write(input) {
      const selected = validateWrite(input);
      let result;
      try { result = await client.rpc('storyline_write_analysis_worker_health', {
        p_host_id: selected.host_id, p_generation: selected.generation,
        p_expected_version: selected.expected_version, p_reported_state: selected.reported_state,
        p_total_durable_reserved_calls: selected.total_durable_reserved_calls,
        p_absolute_call_ceiling: selected.absolute_call_ceiling,
        p_stop_reason: selected.stop_reason, p_ttl_seconds: selected.ttl_seconds
      }); } catch { fail('WRITE_FAILED'); }
      return validateReceipt(response(result, 'WRITE'), selected);
    },
    async readPublic(hostId) {
      if (typeof hostId !== 'string' || !HOST_ID.test(hostId)) fail('INPUT_INVALID');
      let result;
      try { result = await client.rpc('storyline_read_analysis_worker_health', { p_host_id: hostId }); }
      catch { fail('READ_FAILED'); }
      const value = response(result, 'READ');
      return value === null ? null : validatePublic(value);
    }
  });
}
function boundedFetch(fetchImpl, setTimeoutImpl, clearTimeoutImpl) {
  return async function healthFetch(input, options = {}) {
    const controller = new AbortController();
    const callerSignal = options.signal;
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
    timer = setTimeoutImpl(abort, READ_TIMEOUT_MS);
    timer?.unref?.();
    if (callerSignal?.aborted) abort();
    try {
      const result = await fetchImpl(input, { ...options, signal: controller.signal });
      if (!result?.body) { finish(); return result; }
      return new Proxy(result, { get(target, property) {
        const selected = Reflect.get(target, property, target);
        if (['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text'].includes(property)
          && typeof selected === 'function') return async (...args) => {
          try { return await Reflect.apply(selected, target, args); } finally { finish(); }
        };
        return typeof selected === 'function' ? selected.bind(target) : selected;
      } });
    } catch (error) { finish(); throw error; }
  };
}
function createOrdinaryAnalysisWorkerHealthRuntime({ env = process.env, client,
  fetchImpl = globalThis.fetch, clientFactory = createClient,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout } = {}) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
  if (typeof hostId !== 'string' || !HOST_ID.test(hostId)) fail('HOST_CONFIG_INVALID');
  if (!client && (typeof fetchImpl !== 'function' || typeof clientFactory !== 'function'
    || typeof setTimeoutImpl !== 'function' || typeof clearTimeoutImpl !== 'function')) fail('CONFIG_INVALID');
  const database = client || clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: boundedFetch(fetchImpl, setTimeoutImpl, clearTimeoutImpl) } });
  const store = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: database });
  return Object.freeze({ read: () => store.readPublic(hostId) });
}

function createOrdinaryAnalysisWorkerHealthWriterRuntime(options = {}) {
  const env = options.env || process.env;
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
  if (typeof hostId !== 'string' || !HOST_ID.test(hostId)) fail('HOST_CONFIG_INVALID');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const clientFactory = options.clientFactory || createClient;
  const setTimeoutImpl = options.setTimeoutImpl || setTimeout;
  const clearTimeoutImpl = options.clearTimeoutImpl || clearTimeout;
  if (!options.client && (typeof fetchImpl !== 'function' || typeof clientFactory !== 'function'
    || typeof setTimeoutImpl !== 'function' || typeof clearTimeoutImpl !== 'function')) fail('CONFIG_INVALID');
  const database = options.client || clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: boundedFetch(fetchImpl, setTimeoutImpl, clearTimeoutImpl) } });
  return Object.freeze({ host_id: hostId,
    store: createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: database }) });
}

module.exports = { createSupabaseOrdinaryAnalysisWorkerHealthStore,
  createOrdinaryAnalysisWorkerHealthRuntime, createOrdinaryAnalysisWorkerHealthWriterRuntime,
  validatePublicWorkerHealth: validatePublic, READ_TIMEOUT_MS };
