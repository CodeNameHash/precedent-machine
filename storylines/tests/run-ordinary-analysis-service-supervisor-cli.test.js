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

test('file store gives one supervisor exclusive kernel ownership', t => {
  const f = fixture(t);
  const first = createFileSupervisorStore({ directory: f.directory });
  const second = createFileSupervisorStore({ directory: f.directory });
  const release = first.acquire();
  assert.throws(() => second.acquire(), /SUPERVISOR_ALREADY_RUNNING/);
  release();
  const releaseSecond = second.acquire(); releaseSecond();
  assert.equal(fs.readFileSync(path.join(f.directory,
    'ordinary-analysis-service-supervisor.kernel-lock-v1')).length, 0);
});

test('an unproved old PID sentinel fails closed without inode replacement', t => {
  const f = fixture(t);
  const lockfile = path.join(f.directory, 'ordinary-analysis-service-supervisor.lock');
  fs.writeFileSync(lockfile, '999999\n', { mode: 0o600 });
  const before = fs.statSync(lockfile);
  assert.throws(() => createFileSupervisorStore({ directory: f.directory }).acquire(),
    /SUPERVISOR_STORE_INVALID/);
  assert.equal(fs.readFileSync(lockfile, 'utf8'), '999999\n');
  const after = fs.statSync(lockfile);
  assert.deepEqual([after.dev, after.ino], [before.dev, before.ino]);
});

test('versioned kernel lock file refuses non-empty content', t => {
  const f = fixture(t);
  const lockfile = path.join(f.directory, 'ordinary-analysis-service-supervisor.kernel-lock-v1');
  fs.writeFileSync(lockfile, 'not ownership authority\n', { mode: 0o600 });
  assert.throws(() => createFileSupervisorStore({ directory: f.directory }).acquire(),
    /SUPERVISOR_STORE_INVALID/);
});

test('lock helper failure closes the exact opened descriptor', t => {
  const f = fixture(t);
  let descriptor;
  const store = createFileSupervisorStore({ directory: f.directory,
    spawnLock(_command, _arguments, options) {
      descriptor = options.stdio[3];
      return { error: new Error('LOCK_HELPER_MISSING'), status: null, signal: null };
    } });
  assert.throws(() => store.acquire(),
    /^Error: ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_STORE_INVALID$/);
  assert.throws(() => fs.fstatSync(descriptor), /bad file descriptor/i);
});

test('release refuses a replaced lock path without deleting the replacement', t => {
  const f = fixture(t);
  const lockfile = path.join(f.directory, 'ordinary-analysis-service-supervisor.kernel-lock-v1');
  const displaced = path.join(f.directory, 'displaced.lock');
  const release = createFileSupervisorStore({ directory: f.directory }).acquire();
  fs.renameSync(lockfile, displaced);
  fs.writeFileSync(lockfile, 'replacement\n', { mode: 0o600 });
  assert.throws(release, /SUPERVISOR_STORE_INVALID/);
  assert.equal(fs.readFileSync(lockfile, 'utf8'), 'replacement\n');
  const command = process.platform === 'darwin' ? '/usr/bin/lockf' : '/usr/bin/flock';
  const args = process.platform === 'darwin'
    ? ['-s', '-t', '0', '-k', displaced, '/usr/bin/true']
    : ['-n', displaced, '/usr/bin/true'];
  const unlocked = require('node:child_process').spawnSync(command, args);
  assert.ifError(unlocked.error);
  assert.equal(unlocked.status, 0);
});

test('release closes ownership and gives one closed error when its path disappears', t => {
  const f = fixture(t);
  const lockfile = path.join(f.directory, 'ordinary-analysis-service-supervisor.kernel-lock-v1');
  const release = createFileSupervisorStore({ directory: f.directory }).acquire();
  fs.unlinkSync(lockfile);
  assert.throws(release, /^Error: ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_STORE_INVALID$/);
  const replacement = createFileSupervisorStore({ directory: f.directory }).acquire();
  replacement();
});

test('versioned kernel lock refuses symlinks, hardlinks and public modes', t => {
  for (const kind of ['symlink', 'hardlink', 'public-mode']) {
    const f = fixture(t);
    const lockfile = path.join(f.directory,
      'ordinary-analysis-service-supervisor.kernel-lock-v1');
    const target = path.join(f.directory, 'lock-target');
    fs.writeFileSync(target, '', { mode: kind === 'public-mode' ? 0o644 : 0o600 });
    if (kind === 'symlink') fs.symlinkSync(target, lockfile);
    else if (kind === 'hardlink') fs.linkSync(target, lockfile);
    else fs.renameSync(target, lockfile);
    assert.throws(() => createFileSupervisorStore({ directory: f.directory }).acquire(),
      /SUPERVISOR_STORE_INVALID/);
    const selected = fs.lstatSync(lockfile);
    assert.equal(kind === 'symlink' ? selected.isSymbolicLink() : selected.isFile(), true);
  }
});

test('a legacy sentinel appearing during kernel acquisition fails closed and is preserved', t => {
  const f = fixture(t);
  const legacy = path.join(f.directory, 'ordinary-analysis-service-supervisor.lock');
  let descriptor;
  const store = createFileSupervisorStore({ directory: f.directory,
    spawnLock(_command, _arguments, options) {
      descriptor = options.stdio[3];
      fs.writeFileSync(legacy, 'racing prior owner\n', { mode: 0o600 });
      return { error: null, status: 0, signal: null };
    } });
  assert.throws(() => store.acquire(), /SUPERVISOR_STORE_INVALID/);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'racing prior owner\n');
  assert.throws(() => fs.fstatSync(descriptor), /bad file descriptor/i);
});
