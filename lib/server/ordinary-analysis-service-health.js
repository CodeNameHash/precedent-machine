'use strict';

const { randomUUID } = require('node:crypto');
const { createOrdinaryAnalysisWorkerHealthWriterRuntime }
  = require('./ordinary-analysis-worker-health-store');

const HOST_ID = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const RECOVERY_REASONS = new Set(['RECOVERY_REQUIRED', 'SOURCE_RECOVERY_REQUIRED']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVICE_HEALTH_${code}`); }
function terminalState(reason) {
  if (reason === 'RESERVATION_LIMIT') return 'BUDGET_EXHAUSTED';
  if (RECOVERY_REASONS.has(reason)) return 'RECOVERY_REQUIRED';
  return 'SAFE_STOPPED';
}
function observation(result, ceiling) {
  if (!result || result.total_durable_reserved_calls === null) {
    return { total_durable_reserved_calls: null, absolute_call_ceiling: null };
  }
  if (!Number.isSafeInteger(result.total_durable_reserved_calls)
    || result.total_durable_reserved_calls < 0
    || result.total_durable_reserved_calls > ceiling) fail('RESULT_INVALID');
  return { total_durable_reserved_calls: result.total_durable_reserved_calls,
    absolute_call_ceiling: ceiling };
}

function createOrdinaryAnalysisServiceHealthLifecycle({ store, hostId,
  generation = randomUUID(), ttlSeconds = 30, heartbeatIntervalMs = 10_000,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout } = {}) {
  if (!store || typeof store.read !== 'function' || typeof store.write !== 'function'
    || typeof hostId !== 'string' || !HOST_ID.test(hostId) || !UUID.test(generation || '')
    || !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 15 || ttlSeconds > 300
    || !Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1000
    || heartbeatIntervalMs >= ttlSeconds * 1000
    || typeof setTimeoutImpl !== 'function' || typeof clearTimeoutImpl !== 'function') fail('CONFIG_INVALID');
  let begun = false;
  async function authority(ceiling) {
    if (begun || !Number.isSafeInteger(ceiling) || ceiling < 0) fail('BEGIN_INVALID');
    begun = true;
    const current = await store.read(hostId);
    return { ceiling, expectedVersion: current?.version ?? null };
  }
  return Object.freeze({
    async recordTerminal({ absolute_call_ceiling: selectedCeiling, result } = {}) {
      const { ceiling, expectedVersion } = await authority(selectedCeiling);
      await store.write({ host_id: hostId, generation, expected_version: expectedVersion,
        reported_state: terminalState(result?.reason), ...observation(result, ceiling),
        stop_reason: result?.reason, ttl_seconds: ttlSeconds });
    },
    async begin({ absolute_call_ceiling: selectedCeiling } = {}) {
      const { ceiling, expectedVersion } = await authority(selectedCeiling);
      let latest = { total_durable_reserved_calls: null, absolute_call_ceiling: null };
      let receipt = await store.write({ host_id: hostId, generation,
        expected_version: expectedVersion, reported_state: 'AVAILABLE',
        ...latest, stop_reason: null, ttl_seconds: ttlSeconds });
      let timer = null;
      let closed = false;
      let failed = false;
      let pending = Promise.resolve();
      function schedule() {
        if (closed || failed) return;
        timer = setTimeoutImpl(() => {
          timer = null;
          pending = (async () => {
            try {
              receipt = await store.write({ host_id: hostId, generation,
                expected_version: receipt.version, reported_state: 'AVAILABLE', ...latest,
                stop_reason: null, ttl_seconds: ttlSeconds });
            } catch { failed = true; }
            schedule();
          })();
        }, heartbeatIntervalMs);
        timer?.unref?.();
      }
      schedule();
      return Object.freeze({
        observe(result) { if (!closed) latest = observation(result, ceiling); },
        async close(result) {
          if (closed) return;
          closed = true;
          if (timer !== null) clearTimeoutImpl(timer);
          await pending;
          if (failed || result === null) return;
          const observed = observation(result, ceiling);
          const measured = observed.total_durable_reserved_calls === null ? latest : observed;
          try {
            receipt = await store.write({ host_id: hostId, generation,
              expected_version: receipt.version, reported_state: terminalState(result.reason),
              ...measured, stop_reason: result.reason, ttl_seconds: ttlSeconds });
          } catch { failed = true; }
        }
      });
    }
  });
}

function createConfiguredOrdinaryAnalysisServiceHealthLifecycle({ env = process.env } = {}) {
  const runtime = createOrdinaryAnalysisWorkerHealthWriterRuntime({ env });
  return createOrdinaryAnalysisServiceHealthLifecycle({ store: runtime.store, hostId: runtime.host_id });
}

module.exports = { createOrdinaryAnalysisServiceHealthLifecycle,
  createConfiguredOrdinaryAnalysisServiceHealthLifecycle };
