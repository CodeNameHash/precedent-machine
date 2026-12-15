'use strict';

const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { assertOrdinarySourceIntakeJob } = require('../storylines/ordinary-source-intake-job');
const { ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA }
  = require('./ordinary-source-capture-runtime');

const NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const LEASE_MS = 600000;
const CAPTURE_MS = 180000;
const NO_LIVE_CAPTURE_FAILURES = new Set(['STATE_INVALID', 'CLOCK_INVALID', 'CLAIM_INVALID',
  'RESERVE_UNCERTAIN', 'COMPLETION_INVALID', 'ITERATION_FAILED']
  .map(code => `ORDINARY_SOURCE_INTAKE_DRIVER_${code}`));

function failure(code) { return new Error(`ORDINARY_SOURCE_INTAKE_DRIVER_${code}`); }
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    });
}
function jobCopy(value, hostId) {
  try {
    assertOrdinarySourceIntakeJob(value);
    if (value.host_id !== hostId) throw new Error();
    return structuredClone(value);
  } catch { throw failure('STATE_INVALID'); }
}
function sameIdentity(left, right) {
  return left.ordinary_source_intake_id === right.ordinary_source_intake_id
    && left.created_at === right.created_at && left.host_id === right.host_id
    && isDeepStrictEqual(left.intake_request, right.intake_request)
    && isDeepStrictEqual(left.claim, right.claim);
}
function result(state, job = null) {
  return Object.freeze({ state, ordinary_source_intake_id: job?.ordinary_source_intake_id || null });
}

// The service must call this driver inside its existing exclusive host session.
function createOrdinarySourceIntakeDriver({ intakeStore, completion, captureProcess,
  host_id: hostId, worker_id: workerId, clock = Date.now, uuid = randomUUID } = {}) {
  if (!intakeStore || ['listHostIntakes', 'readJob', 'reserveNext']
    .some(name => typeof intakeStore[name] !== 'function')
    || typeof completion?.completeSaved !== 'function' || typeof captureProcess?.run !== 'function'
    || typeof hostId !== 'string' || !NAME.test(hostId)
    || typeof workerId !== 'string' || !NAME.test(workerId)
    || typeof clock !== 'function' || typeof uuid !== 'function') throw failure('CONFIG_INVALID');
  let active = false;
  let poisoned = false;
  let recoveryCursor = null;

  function now() {
    let value;
    try { value = clock(); } catch { throw failure('CLOCK_INVALID'); }
    if (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime())) {
      throw failure('CLOCK_INVALID');
    }
    return value;
  }
  async function first(status, after = null) {
    const page = await intakeStore.listHostIntakes({ host_id: hostId, status,
      after_intake_id: after, limit: 1 });
    if (!exact(page, ['intakes', 'next_after_intake_id']) || !Array.isArray(page.intakes)
      || Object.getPrototypeOf(page.intakes) !== Array.prototype
      || Reflect.ownKeys(page.intakes).length !== page.intakes.length + 1
      || page.intakes.length > 1
      || (page.intakes.length && !Object.hasOwn(Object.getOwnPropertyDescriptor(page.intakes, '0'), 'value'))) {
      throw failure('STATE_INVALID');
    }
    const job = page.intakes.length ? jobCopy(page.intakes[0], hostId) : null;
    if (job && (job.status !== status || (after && job.ordinary_source_intake_id <= after))) {
      throw failure('STATE_INVALID');
    }
    if (page.next_after_intake_id !== null
      && (!job || page.next_after_intake_id !== job.ordinary_source_intake_id)) throw failure('STATE_INVALID');
    return { job, next: page.next_after_intake_id };
  }
  async function complete(job) {
    await completion.completeSaved(job);
    const saved = jobCopy(await intakeStore.readJob(job.ordinary_source_intake_id), hostId);
    if (!sameIdentity(job, saved) || saved.version < job.version
      || !['ANALYSIS_ENQUEUED', 'SOURCE_UNSUPPORTED', 'FAILED', 'RECOVERY_REQUIRED'].includes(saved.status)) {
      throw failure('COMPLETION_INVALID');
    }
    return saved;
  }
  async function iteration(signal) {
    if (signal?.aborted) return result('STOPPED');
    const reserved = (await first('FETCH_RESERVED')).job;
    if (reserved) {
      if (now() < Date.parse(reserved.claim.lease_expires_at)) return result('WAITING', reserved);
      return result('PROGRESSED', await complete(reserved));
    }
    const recovery = await first('RECOVERY_REQUIRED', recoveryCursor);
    recoveryCursor = recovery.next;
    let recovered = null;
    if (recovery.job) recovered = await complete(recovery.job);
    if (signal?.aborted) return result('STOPPED', recovered);

    const claimedAt = now();
    let token;
    try { token = uuid(); } catch { throw failure('CLAIM_INVALID'); }
    if (typeof token !== 'string' || !UUID.test(token)) throw failure('CLAIM_INVALID');
    const claim = { host_id: hostId, worker_id: workerId, claim_token: token,
      claimed_at: new Date(claimedAt).toISOString(),
      lease_expires_at: new Date(claimedAt + LEASE_MS).toISOString() };
    let fresh;
    try {
      const selected = await intakeStore.reserveNext(claim);
      if (selected === null) return result(recovered ? 'PROGRESSED' : 'IDLE', recovered);
      fresh = jobCopy(selected, hostId);
      if (fresh.status !== 'FETCH_RESERVED' || !isDeepStrictEqual(fresh.claim, claim)) throw new Error();
    } catch {
      // A read-back cannot restore permission to download after an uncertain reservation.
      poisoned = true;
      throw failure('RESERVE_UNCERTAIN');
    }
    if (signal?.aborted) return result('STOPPED', await complete(fresh));
    const startedAt = now();
    const deadline = Math.min(startedAt + CAPTURE_MS, Date.parse(claim.lease_expires_at) - 30000);
    if (deadline <= startedAt) return result('PROGRESSED', await complete(fresh));
    try {
      await captureProcess.run({ schema: ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
        ordinary_source_intake_id: fresh.ordinary_source_intake_id,
        request_digest: fresh.intake_request.request_digest,
        host_id: hostId, worker_id: workerId, claim_token: token,
        expected_version: 1, capture_deadline_at: new Date(deadline).toISOString() }, { signal });
    } catch (error) {
      if (error?.message !== 'ORDINARY_SOURCE_CAPTURE_PROCESS_UNCERTAIN') {
        poisoned = true;
        throw failure('CAPTURE_NOT_REAPED');
      }
    }
    const completed = await complete(fresh);
    return result(signal?.aborted ? 'STOPPED' : 'PROGRESSED', completed);
  }
  return Object.freeze({
    proveNoLiveCapture(error) {
      return NO_LIVE_CAPTURE_FAILURES.has(error?.message);
    },
    async runOneIteration({ signal } = {}) {
    if (poisoned) throw failure('STOPPED');
    if (active) throw failure('ACTIVE');
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw failure('INPUT_INVALID');
    active = true;
    try { return await iteration(signal); }
    catch (error) {
      if (error?.message?.startsWith('ORDINARY_SOURCE_INTAKE_DRIVER_')) throw error;
      throw failure('ITERATION_FAILED');
    } finally { active = false; }
    }
  });
}

module.exports = { createOrdinarySourceIntakeDriver };
