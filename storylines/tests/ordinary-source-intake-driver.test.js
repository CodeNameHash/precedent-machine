'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySourceIntakeDriver }
  = require('../lib/server/ordinary-source-intake-driver');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourceIntakeJob, assertOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');
const { assertOrdinarySourceCaptureChildInput }
  = require('../lib/server/ordinary-source-capture-runtime');

const START = Date.parse('2026-09-06T12:00:00.000Z');
const HOST = 'offline-host';
const WORKER = 'offline-worker';
const clone = value => structuredClone(value);
function uuid(index) { return `${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`; }
function queued(index = 1) {
  const intake = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'synthetic',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: uuid(index)
  }, catalogue: { resolve: () => ({ transaction_input: { target_identity: '1000000000',
    transaction_anchor: { issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
      document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
    execution_policy: { policy_id: 'execution', version: '1.0.0', digest: 'b'.repeat(64) }
  }) } });
  return clone(createOrdinarySourceIntakeJob({ intake_request: intake, host_id: HOST,
    clock: () => new Date(START).toISOString() }));
}
function reserved(index = 1) {
  return { ...queued(index), status: 'FETCH_RESERVED', version: 1,
    claim: { host_id: HOST, worker_id: WORKER, claim_token: uuid(index + 100),
      claimed_at: new Date(START).toISOString(), lease_expires_at: new Date(START + 600000).toISOString() } };
}
function recovery(index = 1) {
  return { ...reserved(index), status: 'RECOVERY_REQUIRED', version: 2,
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN' } };
}
function setup(initial = [queued()]) {
  let time = START;
  let nextToken = 500;
  const jobs = new Map(initial.map(job => [job.ordinary_source_intake_id, clone(job)]));
  const calls = [];
  const intakeStore = {
    async listHostIntakes({ host_id, status, after_intake_id, limit }) {
      calls.push(['list', status, after_intake_id]);
      assert.equal(host_id, HOST);
      assert.equal(limit, 1);
      const selected = [...jobs.values()].filter(job => job.status === status
        && (!after_intake_id || job.ordinary_source_intake_id > after_intake_id))
        .sort((a, b) => a.ordinary_source_intake_id.localeCompare(b.ordinary_source_intake_id));
      return { intakes: clone(selected.slice(0, 1)), next_after_intake_id: selected.length > 1
        ? selected[0].ordinary_source_intake_id : null };
    },
    async readJob(id) { calls.push(['read', id]); return clone(jobs.get(id) || null); },
    async reserveNext(claim) {
      calls.push(['reserve', clone(claim)]);
      const job = [...jobs.values()].find(row => row.status === 'QUEUED');
      if (!job) return null;
      Object.assign(job, { status: 'FETCH_RESERVED', version: 1,
        claim: clone(claim), updated_at: claim.claimed_at });
      return clone(assertOrdinarySourceIntakeJob(job));
    }
  };
  const completion = { async completeSaved(job) {
    calls.push(['complete', job.ordinary_source_intake_id]);
    const saved = jobs.get(job.ordinary_source_intake_id);
    if (saved.status === 'FETCH_RESERVED') Object.assign(saved, {
      status: 'RECOVERY_REQUIRED', version: 2, updated_at: new Date(time).toISOString(),
      outcome: { code: time >= Date.parse(saved.claim.lease_expires_at)
        ? 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' : 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN' }
    });
    assertOrdinarySourceIntakeJob(saved);
  } };
  const captureProcess = { async run(input) {
    calls.push(['capture', clone(input)]);
    assertOrdinarySourceCaptureChildInput(input);
    calls.push(['reaped']);
  } };
  const options = { intakeStore, completion, captureProcess, host_id: HOST, worker_id: WORKER,
    clock: () => time, uuid: () => uuid(nextToken++) };
  return { jobs, calls, intakeStore, completion, captureProcess, options,
    setTime: value => { time = value; }, create: () => createOrdinarySourceIntakeDriver(options) };
}

test('only a fresh bound reservation reaches the child, then completion re-proves saved state', async () => {
  const context = setup();
  const result = await context.create().runOneIteration();
  assert.deepEqual(result, { state: 'PROGRESSED', ordinary_source_intake_id: queued().ordinary_source_intake_id });
  const capture = context.calls.find(row => row[0] === 'capture')[1];
  assert.equal(capture.capture_deadline_at, new Date(START + 180000).toISOString());
  assert.equal(capture.request_digest, queued().intake_request.request_digest);
  assert.deepEqual(context.calls.map(row => row[0]), ['list', 'list', 'reserve', 'capture', 'reaped', 'complete', 'read']);
  assert.equal(context.calls.filter(row => row[0] === 'capture').length, 1);
});

test('a restarted driver never captures a saved claim, before or after its lease expires', async () => {
  const context = setup([reserved(), queued(2)]);
  const driver = context.create();
  assert.equal((await driver.runOneIteration()).state, 'WAITING');
  assert.deepEqual(context.calls.map(row => row[0]), ['list']);
  context.setTime(START + 600000);
  assert.equal((await driver.runOneIteration()).state, 'PROGRESSED');
  assert.equal(context.calls.some(row => row[0] === 'capture' || row[0] === 'reserve'), false);
  const next = await driver.runOneIteration();
  assert.equal(next.ordinary_source_intake_id, queued(2).ordinary_source_intake_id);
  assert.equal(context.calls.filter(row => row[0] === 'capture').length, 1);
});

test('lost reserve response poisons the instance, and read-back cannot authorise capture', async () => {
  const context = setup();
  const reserve = context.intakeStore.reserveNext;
  context.intakeStore.reserveNext = async claim => { await reserve(claim); throw new Error('secret'); };
  const driver = context.create();
  const failure = await driver.runOneIteration().then(() => null, error => error);
  assert.equal(failure.message, 'ORDINARY_SOURCE_INTAKE_DRIVER_RESERVE_UNCERTAIN');
  assert.equal(driver.proveNoLiveCapture(failure), true);
  assert.equal(driver.proveNoLiveCapture(
    new Error('ORDINARY_SOURCE_INTAKE_DRIVER_CAPTURE_NOT_REAPED')), false);
  assert.equal(driver.proveNoLiveCapture(new Error('ORDINARY_SOURCE_INTAKE_DRIVER_ACTIVE')), false);
  assert.equal(driver.proveNoLiveCapture(new Error('ORDINARY_SOURCE_INTAKE_DRIVER_STOPPED')), false);
  assert.equal(driver.proveNoLiveCapture(new Error('UNEXPECTED')), false);
  await assert.rejects(driver.runOneIteration(), { message: 'ORDINARY_SOURCE_INTAKE_DRIVER_STOPPED' });
  assert.equal(context.calls.some(row => ['read', 'capture', 'complete'].includes(row[0])), false);
  assert.equal((await context.create().runOneIteration()).state, 'WAITING');
});

test('wrong reserve binding is uncertain and cannot invoke the child', async () => {
  const context = setup();
  context.intakeStore.reserveNext = async () => reserved();
  await assert.rejects(context.create().runOneIteration(), /RESERVE_UNCERTAIN$/);
  assert.equal(context.calls.some(row => row[0] === 'capture'), false);
});

test('saved recovery rotates one record per tick and does not starve new work', async () => {
  const context = setup([recovery(1), recovery(2), recovery(3), queued(4)]);
  const driver = context.create();
  const completed = [];
  for (let index = 0; index < 3; index += 1) {
    const before = context.calls.length;
    await driver.runOneIteration();
    completed.push(context.calls.slice(before).find(row => row[0] === 'complete')[1]);
  }
  assert.equal(new Set(completed).size, 3);
  assert.equal(context.calls.filter(row => row[0] === 'capture').length, 1);
});

test('reaped uncertain capture is completed from saved data, without a second capture', async () => {
  const context = setup();
  context.captureProcess.run = async () => {
    context.calls.push(['capture'], ['reaped']);
    throw new Error('ORDINARY_SOURCE_CAPTURE_PROCESS_UNCERTAIN');
  };
  const driver = context.create();
  await driver.runOneIteration();
  await driver.runOneIteration();
  assert.equal(context.calls.filter(row => row[0] === 'capture').length, 1);
  const order = context.calls.map(row => row[0]);
  assert.ok(order.indexOf('complete') > order.indexOf('reaped'));
});

test('unreaped or unrecognised process failure stops without completion or another reservation', async () => {
  for (const message of ['ORDINARY_SOURCE_CAPTURE_PROCESS_UNREAPED',
    'ORDINARY_SOURCE_CAPTURE_PROCESS_INPUT_INVALID', 'unexpected secret']) {
    const context = setup();
    context.captureProcess.run = async () => { throw new Error(message); };
    const driver = context.create();
    await assert.rejects(driver.runOneIteration(), /CAPTURE_NOT_REAPED$/);
    await assert.rejects(driver.runOneIteration(), /STOPPED$/);
    assert.equal(context.calls.some(row => row[0] === 'complete'), false);
  }
});

test('abort before work makes no calls; abort after reserve never spawns', async () => {
  const context = setup();
  const controller = new AbortController();
  controller.abort();
  assert.equal((await context.create().runOneIteration({ signal: controller.signal })).state, 'STOPPED');
  assert.equal(context.calls.length, 0);
  const next = new AbortController();
  const reserve = context.intakeStore.reserveNext;
  context.intakeStore.reserveNext = async claim => { const value = await reserve(claim); next.abort(); return value; };
  assert.equal((await context.create().runOneIteration({ signal: next.signal })).state, 'STOPPED');
  assert.equal(context.calls.some(row => row[0] === 'capture'), false);
  assert.equal(context.calls.some(row => row[0] === 'complete'), true);
});

test('expired response cannot spawn and completion sees the same original claim', async () => {
  const context = setup();
  const reserve = context.intakeStore.reserveNext;
  context.intakeStore.reserveNext = async claim => {
    const job = await reserve(claim); context.setTime(START + 600000); return job;
  };
  await context.create().runOneIteration();
  assert.equal(context.calls.some(row => row[0] === 'capture'), false);
  assert.equal([...context.jobs.values()][0].outcome.code, 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED');
});

test('concurrent calls are refused while the owned child is pending', async () => {
  const context = setup();
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  context.captureProcess.run = () => { entered(); return new Promise(resolve => { release = resolve; }); };
  const driver = context.create();
  const pending = driver.runOneIteration();
  await started;
  await assert.rejects(driver.runOneIteration(), /ACTIVE$/);
  release();
  await pending;
});

test('invalid page and false completion fail closed with fixed errors', async () => {
  const context = setup([recovery()]);
  context.intakeStore.listHostIntakes = async () => ({ intakes: [reserved()], next_after_intake_id: 'bad' });
  await assert.rejects(context.create().runOneIteration(), /STATE_INVALID$/);
  const second = setup();
  second.completion.completeSaved = async () => {};
  await assert.rejects(second.create().runOneIteration(), /COMPLETION_INVALID$/);
});
