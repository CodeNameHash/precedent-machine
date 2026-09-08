'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const cli = require('../scripts/run-ordinary-analysis-service-supervisor');
const { createFileSupervisorStore, loadPrivateSupervisorSettings }
  = require('../lib/server/ordinary-analysis-service-supervisor');
const { runServiceThroughMain } = require('../lib/server/ordinary-analysis-service-supervisor');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-supervisor-'));
  fs.chmodSync(directory, 0o700); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const config = path.join(directory, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ STORYLINES_ANALYSIS_WORKER_STATE_DIR: directory,
    STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '4' }), { mode: 0o600 });
  return { directory, config };
}

test('CLI loads private settings and writes one direct supervisor result', async t => {
  const f = fixture(t); let output = ''; let received; const healthLifecycle = { begin() {} };
  const result = await cli.main(['--config', f.config], { signals: new EventEmitter(),
    healthLifecycleFactory: ({ env }) => { assert.equal(env.STORYLINES_ANALYSIS_WORKER_STATE_DIR,
      f.directory); return healthLifecycle; },
    stdout: { write(value) { output += value; } }, supervisor: async input => {
      received = input; return { status: 'STOPPED', reason: 'RESERVATION_LIMIT', iterations: 1,
        total_durable_reserved_calls: 4, last_job_id: null };
    } });
  assert.equal(JSON.parse(output).reason, 'RESERVATION_LIMIT');
  assert.deepEqual(result, JSON.parse(output));
  assert.equal(received.loadSettings().STORYLINES_ANALYSIS_WORKER_STATE_DIR, f.directory);
  assert.match(received.store.filename, /ordinary-analysis-service-supervisor\.json$/);
  assert.equal(received.healthLifecycleFactory(), healthLifecycle);
});

test('health construction failure is observational and does not suppress supervisor execution', async t => {
  const f = fixture(t); let calls = 0;
  const expected = { status: 'STOPPED', reason: 'FAILED', iterations: 0,
    total_durable_reserved_calls: 0, last_job_id: null };
  const result = await cli.main(['--config', f.config], { signals: new EventEmitter(),
    stdout: { write() {} }, healthLifecycleFactory() { throw new Error('HEALTH_UNAVAILABLE'); },
    supervisor: async input => { calls += 1; assert.equal(input.healthLifecycleFactory(), null);
      assert.equal(input.healthLifecycleFactory(), null); return expected; } });
  assert.deepEqual(result, expected); assert.equal(calls, 1);
});

test('private file validation and arguments fail closed', t => {
  const f = fixture(t);
  fs.chmodSync(f.config, 0o644);
  assert.throws(() => loadPrivateSupervisorSettings(f.config), /PRIVATE_FILE_INVALID/);
  assert.throws(() => cli.argumentsFrom(['--config', 'relative']), /ARGUMENT_INVALID/);
  assert.throws(() => cli.argumentsFrom(['--config', f.config, '--resume-stopped']), /ARGUMENT_INVALID/);
});

test('file store preserves terminal intent across cold reopen', t => {
  const f = fixture(t);
  const store = createFileSupervisorStore({ directory: f.directory });
  const record = { schema: 'storylines-ordinary-analysis-service-supervisor/1.0.0',
    settings_identity: `ordinary-analysis-service-settings:${'a'.repeat(64)}`,
    state: 'STOPPED', stop_reason: 'FAILED', service_result: { status: 'STOPPED', reason: 'FAILED',
      iterations: 1, total_durable_reserved_calls: 1, last_job_id: null } };
  store.write(record);
  assert.deepEqual(createFileSupervisorStore({ directory: f.directory }).read(), record);
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  const tampered = structuredClone(record);
  tampered.stop_reason = 'RESTART_ALLOWED'; tampered.service_result.reason = 'RESTART_ALLOWED';
  fs.writeFileSync(store.filename, JSON.stringify(tampered), { mode: 0o600 });
  assert.throws(() => store.read(), /STATE_INVALID/);
});

test('main adapter returns the validated service record, never an exit-code inference', async () => {
  const expected = { status: 'STOPPED', reason: 'ITERATION_LIMIT', iterations: 1,
    total_durable_reserved_calls: 0, last_job_id: null };
  const result = await runServiceThroughMain({ env: {}, signal: new AbortController().signal,
    mainImpl: async (_argv, options) => { options.stdout.write(`${JSON.stringify(expected)}\n`); return expected; } });
  assert.deepEqual(result, expected);
  const controller = new AbortController(); controller.abort(); let called = false;
  await assert.rejects(runServiceThroughMain({ env: {}, signal: controller.signal,
    mainImpl: async () => { called = true; } }), /SUPERVISOR_SIGNALLED/);
  assert.equal(called, false);
});

test('file store gives one supervisor exclusive ownership', t => {
  const f = fixture(t);
  const first = createFileSupervisorStore({ directory: f.directory });
  const second = createFileSupervisorStore({ directory: f.directory });
  const release = first.acquire();
  assert.throws(() => second.acquire(), /SUPERVISOR_ALREADY_RUNNING/);
  release();
  const releaseSecond = second.acquire(); releaseSecond();
});
