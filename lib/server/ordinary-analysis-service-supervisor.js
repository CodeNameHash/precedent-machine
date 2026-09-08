'use strict';

const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SERVICE_REASONS = new Set(['SIGNAL', 'RECOVERY_REQUIRED', 'FAILED', 'ITERATION_LIMIT',
  'RESERVATION_LIMIT', 'RECOVERY_REPLAYED', 'SOURCE_RECOVERY_REQUIRED',
  'PRE_AUDIT_CHECKPOINT_APPLIED']);
const SUPERVISOR_REASONS = new Set([...SERVICE_REASONS, 'SETTINGS_CHANGED',
  'SETTINGS_UNAVAILABLE', 'CRASH_RESTART_EXHAUSTED', 'MALFORMED_SERVICE_RESULT']);
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_${code}`); }
function plain(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function settingsIdentity(env) {
  if (!plain(env)) throw fail('SETTINGS_INVALID');
  const keys = Reflect.ownKeys(env);
  if (keys.length < 1 || keys.length > 128 || keys.some(key => typeof key !== 'string')) {
    throw fail('SETTINGS_INVALID');
  }
  const values = {};
  for (const key of keys.sort()) {
    const descriptor = Object.getOwnPropertyDescriptor(env, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
      || typeof descriptor.value !== 'string' || descriptor.value.length > 1_048_576) {
      throw fail('SETTINGS_INVALID');
    }
    values[key] = descriptor.value;
  }
  const bytes = JSON.stringify(values);
  if (Buffer.byteLength(bytes) > 4_194_304) throw fail('SETTINGS_INVALID');
  return `ordinary-analysis-service-settings:${createHash('sha256').update(bytes).digest('hex')}`;
}
function ceiling(env) {
  const value = env.STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS;
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)
    || !Number.isSafeInteger(Number(value))) throw fail('SETTINGS_INVALID');
  return Number(value);
}
function serviceResult(value, absoluteCallCeiling) {
  const keys = ['status', 'reason', 'iterations', 'total_durable_reserved_calls', 'last_job_id'];
  if (!plain(value) || Reflect.ownKeys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key)) || value.status !== 'STOPPED'
    || !SERVICE_REASONS.has(value.reason) || !Number.isSafeInteger(value.iterations)
    || value.iterations < 0 || !Number.isSafeInteger(value.total_durable_reserved_calls)
    || value.total_durable_reserved_calls < 0
    || value.total_durable_reserved_calls > absoluteCallCeiling
    || (value.last_job_id !== null && !JOB_ID.test(value.last_job_id || ''))) {
    throw fail('SERVICE_RESULT_INVALID');
  }
  return structuredClone(value);
}
function createMemorySupervisorStore(initial = null) {
  let value = initial === null ? null : structuredClone(initial);
  let owned = false;
  return { read: () => value === null ? null : structuredClone(value),
    write: next => { value = structuredClone(next); }, acquire() {
      if (owned) throw fail('SUPERVISOR_ALREADY_RUNNING');
      owned = true; let released = false;
      return () => { if (!released) { released = true; owned = false; } };
    } };
}
function privateRegularFile(filename, maxBytes) {
  const stat = fs.lstatSync(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes
    || (stat.mode & 0o077) !== 0 || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw fail('PRIVATE_FILE_INVALID');
  }
  const descriptor = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const checked = fs.fstatSync(descriptor);
    if (checked.dev !== stat.dev || checked.ino !== stat.ino || checked.size !== stat.size) {
      throw fail('PRIVATE_FILE_INVALID');
    }
    const bytes = Buffer.alloc(checked.size);
    if (fs.readSync(descriptor, bytes, 0, bytes.length, 0) !== bytes.length) throw fail('PRIVATE_FILE_INVALID');
    return bytes;
  } finally { fs.closeSync(descriptor); }
}
function loadPrivateSupervisorSettings(filename) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) throw fail('CONFIG_FILE_INVALID');
  const parent = fs.statSync(path.dirname(filename));
  if (!parent.isDirectory() || (parent.mode & 0o077) !== 0
    || (typeof process.getuid === 'function' && parent.uid !== process.getuid())) {
    throw fail('CONFIG_FILE_INVALID');
  }
  let parsed;
  try { parsed = JSON.parse(privateRegularFile(filename, 4_194_304).toString('utf8')); }
  catch (error) { if (error?.message?.startsWith('ORDINARY_')) throw error; throw fail('CONFIG_FILE_INVALID'); }
  settingsIdentity(parsed);
  return parsed;
}
function assertStoredRecord(value) {
  const keys = ['schema', 'settings_identity', 'state', 'stop_reason', 'service_result'];
  if (!plain(value) || Reflect.ownKeys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))
    || value.schema !== 'storylines-ordinary-analysis-service-supervisor/1.0.0'
    || !/^ordinary-analysis-service-settings:[a-f0-9]{64}$/.test(value.settings_identity || '')
    || !['RUNNING', 'STOPPED'].includes(value.state)
    || (value.state === 'RUNNING' && (value.stop_reason !== null || value.service_result !== null))
    || (value.state === 'STOPPED' && (typeof value.stop_reason !== 'string'
      || !SUPERVISOR_REASONS.has(value.stop_reason) || !plain(value.service_result)
      || Reflect.ownKeys(value.service_result).length !== 5
      || value.service_result.status !== 'STOPPED'
      || value.service_result.reason !== value.stop_reason
      || !Object.hasOwn(value.service_result, 'iterations')
      || !Object.hasOwn(value.service_result, 'total_durable_reserved_calls')
      || !Object.hasOwn(value.service_result, 'last_job_id')
      || ((value.service_result.iterations === null
        || value.service_result.total_durable_reserved_calls === null)
        ? value.service_result.iterations !== null
          || value.service_result.total_durable_reserved_calls !== null
        : !Number.isSafeInteger(value.service_result.iterations)
          || value.service_result.iterations < 0
          || !Number.isSafeInteger(value.service_result.total_durable_reserved_calls)
          || value.service_result.total_durable_reserved_calls < 0)
      || (value.service_result.last_job_id !== null
        && !JOB_ID.test(value.service_result.last_job_id || ''))))) {
    throw fail('STATE_INVALID');
  }
  return structuredClone(value);
}
function createFileSupervisorStore({ directory, lockCommand = '/usr/bin/lockf',
  spawnLock = spawnSync } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || typeof lockCommand !== 'string' || !path.isAbsolute(lockCommand)
    || typeof spawnLock !== 'function') {
    throw fail('STORE_INVALID');
  }
  const canonical = fs.realpathSync(directory);
  const stat = fs.statSync(canonical);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0
    || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) throw fail('STORE_INVALID');
  const filename = path.join(canonical, 'ordinary-analysis-service-supervisor.json');
  const legacyLockfile = path.join(canonical, 'ordinary-analysis-service-supervisor.lock');
  const lockfile = path.join(canonical, 'ordinary-analysis-service-supervisor.kernel-lock-v1');
  return Object.freeze({
    read() {
      if (!fs.existsSync(filename)) return null;
      let parsed;
      try { parsed = JSON.parse(privateRegularFile(filename, 1_048_576).toString('utf8')); }
      catch (error) { if (error?.message?.startsWith('ORDINARY_')) throw error; throw fail('STATE_INVALID'); }
      return assertStoredRecord(parsed);
    },
    write(value) {
      const checked = assertStoredRecord(value);
      const bytes = Buffer.from(`${JSON.stringify(checked)}\n`);
      const temporary = `${filename}.${process.pid}.${Date.now()}.tmp`;
      const descriptor = fs.openSync(temporary,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
      try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); }
      finally { fs.closeSync(descriptor); }
      fs.renameSync(temporary, filename);
      const parent = fs.openSync(canonical, fs.constants.O_RDONLY);
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    }, acquire() {
      let descriptor;
      let lockStat;
      try {
        if (fs.existsSync(legacyLockfile)) throw fail('STORE_INVALID');
        descriptor = fs.openSync(lockfile, fs.constants.O_CREAT | fs.constants.O_RDWR
          | fs.constants.O_NOFOLLOW, 0o600);
        lockStat = fs.fstatSync(descriptor);
        if (!lockStat.isFile() || lockStat.nlink !== 1 || lockStat.size !== 0
          || (lockStat.mode & 0o077) !== 0
          || (typeof process.getuid === 'function' && lockStat.uid !== process.getuid())) {
          throw fail('STORE_INVALID');
        }
        const locked = spawnLock(lockCommand, ['-s', '-t', '0', '3'], {
          stdio: ['ignore', 'ignore', 'ignore', descriptor], timeout: 5000
        });
        if (!locked || locked.error || locked.signal || locked.status === null) {
          throw fail('STORE_INVALID');
        }
        if (locked.status !== 0) throw fail('SUPERVISOR_ALREADY_RUNNING');
        if (fs.existsSync(legacyLockfile)) throw fail('STORE_INVALID');
        const current = fs.lstatSync(lockfile);
        if (!current.isFile() || current.dev !== lockStat.dev || current.ino !== lockStat.ino) {
          throw fail('STORE_INVALID');
        }
      } catch (error) {
        if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
        if (error?.message?.startsWith('ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_')) throw error;
        throw fail('STORE_INVALID');
      }
      let released = false;
      return () => {
        if (released) return;
        let valid = false;
        try {
          const selected = fs.lstatSync(lockfile);
          valid = selected.isFile() && selected.dev === lockStat.dev && selected.ino === lockStat.ino;
        } catch {} finally { fs.closeSync(descriptor); released = true; }
        if (!valid) throw fail('STORE_INVALID');
      };
    }, filename
  });
}
function supervisorRecord(settingsIdentityValue, state, reason = null, result = null) {
  return { schema: 'storylines-ordinary-analysis-service-supervisor/1.0.0',
    settings_identity: settingsIdentityValue, state, stop_reason: reason,
    service_result: result === null ? null : structuredClone(result) };
}
function waitForRestart(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
}
async function runServiceThroughMain({ env, signal, mainImpl, health_lifecycle: healthLifecycle } = {}) {
  const selectedMain = mainImpl || require('../../scripts/run-ordinary-analysis-service').main;
  const signals = new EventEmitter();
  let output = '';
  const abort = () => signals.emit('SIGTERM');
  if (signal?.aborted) throw fail('SIGNALLED');
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) {
    signal.removeEventListener('abort', abort);
    throw fail('SIGNALLED');
  }
  try {
    const result = await selectedMain(['--serve'], { env, signals, healthLifecycle,
      stdout: { write(value) { output += value; } } });
    if (output !== `${JSON.stringify(result)}\n`) throw fail('SERVICE_RESULT_INVALID');
    return result;
  } finally { signal.removeEventListener('abort', abort); }
}
async function runOrdinaryAnalysisServiceSupervisor({ loadSettings, runService = runServiceThroughMain,
  store = createMemorySupervisorStore(), signal = new AbortController().signal,
  wait = waitForRestart, maxCrashRestarts = 1, healthLifecycleFactory = null } = {}) {
  if (typeof loadSettings !== 'function' || typeof runService !== 'function'
    || !store || typeof store.read !== 'function' || typeof store.write !== 'function'
    || typeof store.acquire !== 'function'
    || (healthLifecycleFactory !== null && typeof healthLifecycleFactory !== 'function')
    || typeof wait !== 'function' || !Number.isSafeInteger(maxCrashRestarts)
    || maxCrashRestarts < 0 || typeof signal?.aborted !== 'boolean') throw fail('CONFIG_INVALID');
  const release = store.acquire();
  try {
  const firstEnv = loadSettings();
  const identity = settingsIdentity(firstEnv);
  const absoluteCallCeiling = ceiling(firstEnv);
  const priorValue = store.read();
  const prior = priorValue === null ? null : assertStoredRecord(priorValue);
  if (prior?.state === 'STOPPED') return structuredClone(prior.service_result);
  if (prior?.state === 'RUNNING' && prior.settings_identity !== identity) {
    const result = { status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: null,
      total_durable_reserved_calls: null, last_job_id: null };
    store.write(supervisorRecord(prior.settings_identity, 'STOPPED', result.reason, result));
    return result;
  }
  store.write(supervisorRecord(identity, 'RUNNING'));
  function finalise(result) {
    store.write(supervisorRecord(identity, 'STOPPED', result.reason, result));
    return result;
  }
  let crashes = 0;
  let observedUsage = null;
  while (true) {
    if (signal.aborted) {
      const result = { status: 'STOPPED', reason: 'SIGNAL', iterations: null,
        total_durable_reserved_calls: null, last_job_id: null };
      return finalise(result);
    }
    let currentIdentity;
    try { currentIdentity = settingsIdentity(loadSettings()); }
    catch {
      const result = { status: 'STOPPED', reason: 'SETTINGS_UNAVAILABLE', iterations: null,
        total_durable_reserved_calls: null, last_job_id: null };
      return finalise(result);
    }
    if (currentIdentity !== identity) {
      const result = { status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: null,
        total_durable_reserved_calls: null, last_job_id: null };
      return finalise(result);
    }
    let raw;
    try {
      let healthLifecycle = null;
      try { healthLifecycle = healthLifecycleFactory?.() || null; } catch {}
      raw = await runService({ env: firstEnv, signal, settings_identity: identity,
        absolute_call_ceiling: absoluteCallCeiling, health_lifecycle: healthLifecycle });
    } catch (error) {
      if (String(error?.message || '').includes('SERVICE_RESULT_INVALID')) {
        const result = { status: 'STOPPED', reason: 'MALFORMED_SERVICE_RESULT', iterations: null,
          total_durable_reserved_calls: null, last_job_id: null };
        return finalise(result);
      }
      if (signal.aborted) {
        const result = { status: 'STOPPED', reason: 'SIGNAL', iterations: null,
          total_durable_reserved_calls: null, last_job_id: null };
        return finalise(result);
      }
      let crashIdentity;
      try { crashIdentity = settingsIdentity(loadSettings()); }
      catch {
        const result = { status: 'STOPPED', reason: 'SETTINGS_UNAVAILABLE', iterations: null,
          total_durable_reserved_calls: null, last_job_id: null };
        return finalise(result);
      }
      if (crashIdentity !== identity) {
        const result = { status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: null,
          total_durable_reserved_calls: null, last_job_id: null };
        return finalise(result);
      }
      if (crashes >= maxCrashRestarts) {
        const result = { status: 'STOPPED', reason: 'CRASH_RESTART_EXHAUSTED', iterations: null,
          total_durable_reserved_calls: null, last_job_id: null };
        return finalise(result);
      }
      crashes += 1;
      await wait(1000 * crashes, signal);
      continue;
    }
    let result;
    try { result = serviceResult(raw, absoluteCallCeiling); }
    catch {
      result = { status: 'STOPPED', reason: 'MALFORMED_SERVICE_RESULT', iterations: null,
        total_durable_reserved_calls: null, last_job_id: null };
      return finalise(result);
    }
    const previousUsage = observedUsage;
    if (previousUsage !== null && result.total_durable_reserved_calls < previousUsage) {
      const malformed = { status: 'STOPPED', reason: 'MALFORMED_SERVICE_RESULT', iterations: null,
        total_durable_reserved_calls: null, last_job_id: null };
      return finalise(malformed);
    }
    observedUsage = result.total_durable_reserved_calls;
    let afterIdentity;
    try { afterIdentity = settingsIdentity(loadSettings()); }
    catch {
      return finalise(result);
    }
    if (afterIdentity !== identity) {
      const changed = { status: 'STOPPED', reason: 'SETTINGS_CHANGED', iterations: result.iterations,
        total_durable_reserved_calls: result.total_durable_reserved_calls,
        last_job_id: result.last_job_id };
      return finalise(changed);
    }
    if (signal.aborted) {
      const stopped = { ...result, reason: 'SIGNAL' };
      return finalise(stopped);
    }
    if (result.reason === 'ITERATION_LIMIT'
      && result.total_durable_reserved_calls < absoluteCallCeiling && !signal.aborted) {
      if (result.total_durable_reserved_calls === (previousUsage ?? 0)) await wait(1000, signal);
      continue;
    }
    return finalise(result);
  }
  } finally { release(); }
}

module.exports = { settingsIdentity, loadPrivateSupervisorSettings, createMemorySupervisorStore,
  createFileSupervisorStore, runServiceThroughMain, runOrdinaryAnalysisServiceSupervisor };
