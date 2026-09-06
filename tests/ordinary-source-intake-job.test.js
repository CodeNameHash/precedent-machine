'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySourceIntakeRequest } = require('../lib/storylines/ordinary-source-intake-request');
const { ORDINARY_SOURCE_INTAKE_JOB_SCHEMA, OUTCOME_CODES,
  assertOrdinarySourceIntakeJob, createOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');

const createdAt = '2026-09-06T12:00:00.000Z';
const claimedAt = '2026-09-06T12:01:00.000Z';
const completedAt = '2026-09-06T12:02:00.000Z';
const expiresAt = '2026-09-06T12:03:00.000Z';
const hostId = 'ben-local';
const clone = value => structuredClone(value);

function request() {
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'metsera-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/proxy.htm',
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => ({ transaction_input: {
    target_identity: '0002040807', transaction_anchor: {
      issuer_cik: '0002040807', accession_number: '0001193125-25-210030',
      document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
    execution_policy: { policy_id: 'execution', version: '1.0.0', digest: 'b'.repeat(64) }
  }) } });
}

function queued() {
  return clone(createOrdinarySourceIntakeJob({ intake_request: request(), host_id: hostId,
    clock: () => createdAt }));
}
function reserved() {
  return { ...queued(), status: 'FETCH_RESERVED', version: 1, updated_at: claimedAt,
    claim: { claim_token: '22222222-2222-4222-8222-222222222222', worker_id: 'source-worker',
      host_id: hostId, claimed_at: claimedAt, lease_expires_at: expiresAt } };
}
function terminal(status) {
  return { ...reserved(), status, version: 2, updated_at: completedAt,
    outcome: status === 'ANALYSIS_ENQUEUED' ? null : { code: OUTCOME_CODES[status][0] },
    ...(status === 'ANALYSIS_ENQUEUED' ? { analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}` } : {}) };
}

test('constructor keeps the validated request identity and freezes an isolated queued record', () => {
  const intake = clone(request());
  const job = createOrdinarySourceIntakeJob({ intake_request: intake, host_id: hostId,
    clock: () => createdAt });
  assert.equal(job.schema, ORDINARY_SOURCE_INTAKE_JOB_SCHEMA);
  assert.equal(job.ordinary_source_intake_id, intake.ordinary_source_intake_id);
  assert.deepEqual(job.intake_request, intake);
  assert.equal(job.host_id, hostId);
  assert.equal(job.status, 'QUEUED');
  assert.equal(job.version, 0);
  assert.equal(job.claim, null);
  assert.equal(job.outcome, null);
  assert.equal(job.created_at, createdAt);
  assert.equal(job.updated_at, createdAt);
  assert.equal(Object.hasOwn(job, 'analysis_job_id'), false);
  assert.equal(Object.isFrozen(job), true);
  assert.equal(Object.isFrozen(job.intake_request.binding.transaction_input.transaction_anchor), true);
  assert.equal(Object.isFrozen(job.intake_request.binding.expected_source_roles), true);
  intake.binding.transaction_input.target_identity = '0000000001';
  assert.equal(job.intake_request.binding.transaction_input.target_identity, '0002040807');
  assert.equal(assertOrdinarySourceIntakeJob(job), job);
});

test('constructor rejects invalid inputs before its clock and redacts clock failures', () => {
  let clockCalls = 0;
  const input = { intake_request: request(), host_id: hostId,
    clock: () => { clockCalls += 1; return createdAt; } };
  for (const value of [null, [], {}, { ...input, extra: true },
    { ...input, host_id: 123 }, { ...input, host_id: 'has spaces' },
    { ...input, intake_request: { ...request(), request_digest: 'd'.repeat(64) } }]) {
    assert.throws(() => createOrdinarySourceIntakeJob(value), /ORDINARY_SOURCE_INTAKE_JOB_/);
  }
  assert.equal(clockCalls, 0);
  for (const clock of [null, 1, () => new Date(createdAt), () => '2026-09-06T12:00:00Z',
    () => { throw new Error('secret provider message'); }]) {
    assert.throws(() => createOrdinarySourceIntakeJob({ ...input, clock }),
      { message: 'ORDINARY_SOURCE_INTAKE_JOB_CLOCK_INVALID' });
  }
});

test('injected clock cannot change the already validated request or host', () => {
  let reads = 0;
  const original = request();
  const input = { intake_request: clone(original), host_id: hostId,
    clock: () => {
      input.intake_request.public.source_url = 'changed after validation';
      Object.defineProperty(input, 'host_id', { enumerable: true,
        get() { reads += 1; throw new Error('must not run'); } });
      return createdAt;
    } };
  const job = createOrdinarySourceIntakeJob(input);
  assert.deepEqual(job.intake_request, original);
  assert.equal(job.host_id, hostId);
  assert.equal(reads, 0);
});

test('reopened records require the complete unchanged request and its original intake ID', () => {
  for (const mutate of [
    value => { value.ordinary_source_intake_id = `ordinary-source-intake:${'e'.repeat(64)}`; },
    value => { value.intake_request.public.source_url = value.intake_request.public.source_url.replace('proxy', 'other'); },
    value => { value.intake_request.binding.source_role = 'MERGER_AGREEMENT'; },
    value => { value.intake_request.binding.execution_policy.digest = 'f'.repeat(64); },
    value => { value.intake_request.binding.transaction_input.announced_transaction_ordinal = 1; }
  ]) {
    const job = queued(); mutate(job);
    assert.throws(() => assertOrdinarySourceIntakeJob(job), /ORDINARY_SOURCE_INTAKE_JOB_/);
  }
});

test('a reserved fetch has an exact host-bound claim and no analysis or package state', () => {
  const job = reserved();
  assert.equal(assertOrdinarySourceIntakeJob(job), job);
  for (const patch of [{ claim: null }, { claim: { ...job.claim, host_id: 'other-host' } },
    { claim: { ...job.claim, claim_token: 'not-a-uuid' } },
    { claim: { ...job.claim, worker_id: 123 } },
    { claim: { ...job.claim, provider_timeout_ms: 1000 } },
    { version: 0 }, { outcome: { code: 'complete' } },
    { analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}` },
    { package_state: 'PACKAGE_SAVED' }]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...clone(job), ...patch }), /ORDINARY_SOURCE_INTAKE_JOB_/);
  }
});

test('terminal states preserve the fetch claim and permit only their fixed redacted outcomes', () => {
  for (const [status, codes] of Object.entries(OUTCOME_CODES)) {
    for (const code of codes) {
      const job = { ...terminal(status), outcome: { code },
        ...(code === 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' ? { updated_at: expiresAt } : {}) };
      assert.equal(assertOrdinarySourceIntakeJob(job), job);
      assert.deepEqual(job.claim, reserved().claim);
    }
    for (const patch of [{ claim: null }, { version: 1 }, { outcome: null },
      { outcome: { code: 'arbitrary failure text' } },
      { outcome: { code: codes[0], message: 'secret source data' } },
      { outcome: { code: codes[0], retry: true } }]) {
      assert.throws(() => assertOrdinarySourceIntakeJob({ ...terminal(status), ...patch }),
        /ORDINARY_SOURCE_INTAKE_JOB_/);
    }
    const otherCode = status === 'FAILED' ? OUTCOME_CODES.RECOVERY_REQUIRED[0] : OUTCOME_CODES.FAILED[0];
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...terminal(status), outcome: { code: otherCode } }),
      /OUTCOME_INVALID/);
  }
});

test('only the enqueued state carries the exact existing analysis-job ID', () => {
  const job = terminal('ANALYSIS_ENQUEUED');
  assert.equal(assertOrdinarySourceIntakeJob(job), job);
  for (const invalid of [undefined, null, 123, 'a'.repeat(64),
    `analysis-run:${'a'.repeat(64)}`, { toString: () => job.analysis_job_id }]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...clone(job), analysis_job_id: invalid }),
      /ORDINARY_SOURCE_INTAKE_JOB_/);
  }
  const missing = clone(job); delete missing.analysis_job_id;
  assert.throws(() => assertOrdinarySourceIntakeJob(missing), /RECORD_INVALID/);
  assert.throws(() => assertOrdinarySourceIntakeJob({ ...job, outcome: { code: 'READY' } }), /STATE_INVALID/);
  for (const status of ['QUEUED', 'FETCH_RESERVED', ...Object.keys(OUTCOME_CODES)]) {
    const value = status === 'QUEUED' ? queued() : status === 'FETCH_RESERVED' ? reserved() : terminal(status);
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...value, analysis_job_id: job.analysis_job_id }), /RECORD_INVALID/);
  }
});

test('canonical timestamps reject impossible dates, offsets and invalid claim ordering', () => {
  for (const timestamp of ['2026-02-30T12:00:00.000Z', '2026-09-06T08:00:00.000-04:00',
    '2026-09-06T12:00:00Z', '2026-09-06', null, 1788696000000]) {
    for (const field of ['created_at', 'updated_at']) {
      assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), [field]: timestamp }), /RECORD_INVALID/);
    }
    for (const field of ['claimed_at', 'lease_expires_at']) {
      const job = reserved(); job.claim[field] = timestamp;
      assert.throws(() => assertOrdinarySourceIntakeJob(job), /STATE_INVALID/);
    }
  }
  for (const patch of [{ claimed_at: '2026-09-06T11:59:00.000Z' },
    { claimed_at: completedAt }, { lease_expires_at: claimedAt }, { lease_expires_at: createdAt }]) {
    const job = reserved(); Object.assign(job.claim, patch);
    assert.throws(() => assertOrdinarySourceIntakeJob(job), /STATE_INVALID/);
  }
  assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), updated_at: '2026-09-06T11:59:00.000Z' }),
    /RECORD_INVALID/);
});

test('queued and terminal version rules refuse implicit retries and unsafe counters', () => {
  for (const invalid of [-1, 0.5, '1', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), version: invalid }), /RECORD_INVALID/);
  }
  for (const version of [0, 2, 3, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), version }), /STATE_INVALID/);
  }
  for (const version of [0, 1, 3, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...terminal('RECOVERY_REQUIRED'), version }), /STATE_INVALID/);
  }
  for (const status of ['SOURCE_UNSUPPORTED', 'FAILED', 'ANALYSIS_ENQUEUED']) {
    for (const version of [0, 1, 4, Number.MAX_SAFE_INTEGER]) {
      assert.throws(() => assertOrdinarySourceIntakeJob({ ...terminal(status), version }), /STATE_INVALID/);
    }
    assert.doesNotThrow(() => assertOrdinarySourceIntakeJob({ ...terminal(status), version: 3 }));
  }
  for (const patch of [{ version: 1 }, { claim: reserved().claim },
    { updated_at: claimedAt }, { outcome: { code: OUTCOME_CODES.FAILED[0] } }]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...queued(), ...patch }), /STATE_INVALID/);
  }
  for (const status of ['READY', 'PACKAGE_SAVED', 'ADMISSION_CONFIRMED', 'PAUSED', 'RETRY', null]) {
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), status }), /RECORD_INVALID/);
  }
});

test('the one fetch reservation cannot appear renewed or complete directly after expiry', () => {
  assert.throws(() => assertOrdinarySourceIntakeJob({ ...reserved(), updated_at: completedAt }), /STATE_INVALID/);
  const late = '2026-09-06T12:03:00.001Z';
  for (const status of ['SOURCE_UNSUPPORTED', 'FAILED', 'ANALYSIS_ENQUEUED']) {
    const job = terminal(status);
    assert.doesNotThrow(() => assertOrdinarySourceIntakeJob({ ...job, updated_at: expiresAt }));
    assert.throws(() => assertOrdinarySourceIntakeJob({ ...job, updated_at: late }), /STATE_INVALID/);
    const recovered = { ...job, version: 3, updated_at: late };
    assert.doesNotThrow(() => assertOrdinarySourceIntakeJob(recovered));
    assert.deepEqual(recovered.claim, reserved().claim);
  }
});

test('expired recovery requires the deadline while other uncertain recovery can be earlier', () => {
  const job = { ...terminal('RECOVERY_REQUIRED'),
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' } };
  assert.throws(() => assertOrdinarySourceIntakeJob(job), /STATE_INVALID/);
  for (const updated_at of [expiresAt, '2026-09-06T12:04:00.000Z']) {
    assert.doesNotThrow(() => assertOrdinarySourceIntakeJob({ ...job, updated_at }));
  }
  for (const code of ['ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN', 'ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN']) {
    for (const updated_at of [completedAt, '2026-09-06T12:04:00.000Z']) {
      assert.doesNotThrow(() => assertOrdinarySourceIntakeJob({ ...job, outcome: { code }, updated_at }));
    }
  }
});

test('closed records and claims reject hidden fields, accessors and exotic objects without executing them', () => {
  let reads = 0;
  const getter = () => { reads += 1; throw new Error('must not run'); };
  for (const target of ['record', 'claim', 'outcome', 'request', 'constructor']) {
    for (const kind of ['hidden', 'symbol', 'accessor']) {
      const job = terminal('FAILED');
      const input = { intake_request: request(), host_id: hostId };
      const object = target === 'record' ? job : target === 'claim' ? job.claim
        : target === 'outcome' ? job.outcome : target === 'request' ? job.intake_request : input;
      if (kind === 'hidden') Object.defineProperty(object, 'hidden', { value: true });
      if (kind === 'symbol') object[Symbol('hidden')] = true;
      if (kind === 'accessor') {
        const key = target === 'record' ? 'status' : target === 'claim' ? 'worker_id'
          : target === 'outcome' ? 'code' : target === 'request' ? 'binding' : 'intake_request';
        Object.defineProperty(object, key, { enumerable: true, get: getter });
      }
      assert.throws(() => target === 'constructor' ? createOrdinarySourceIntakeJob(input)
        : assertOrdinarySourceIntakeJob(job), /ORDINARY_SOURCE_INTAKE_JOB_/);
    }
  }
  const exotic = Object.assign(Object.create({ inherited: true }), queued());
  assert.throws(() => assertOrdinarySourceIntakeJob(exotic), /RECORD_INVALID/);
  assert.equal(reads, 0);
});

test('request role arrays are validated before cloning or reading accessor elements', () => {
  let reads = 0;
  for (const kind of ['sparse', 'hidden', 'symbol', 'accessor']) {
    const job = queued();
    const roles = job.intake_request.binding.expected_source_roles;
    if (kind === 'sparse') roles.length = 2;
    if (kind === 'hidden') Object.defineProperty(roles, 'extra', { value: true });
    if (kind === 'symbol') roles[Symbol('extra')] = true;
    if (kind === 'accessor') Object.defineProperty(roles, '0', { enumerable: true,
      get() { reads += 1; throw new Error('must not run'); } });
    assert.throws(() => assertOrdinarySourceIntakeJob(job), /REQUEST_INVALID/);
    assert.throws(() => createOrdinarySourceIntakeJob({ intake_request: job.intake_request,
      host_id: hostId, clock: () => createdAt }), /REQUEST_INVALID/);
  }
  assert.equal(reads, 0);
});
