'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinarySourceCaptureProcess }
  = require('../lib/server/ordinary-source-capture-process');
const { ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA, ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA }
  = require('../lib/server/ordinary-source-capture-runtime');

const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-key',
  NODE_OPTIONS: '--require=/must-not-load', PRIVATE_UNUSED: 'must-not-pass' };

function input(duration = 2000) {
  return { schema: ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
    ordinary_source_intake_id: `ordinary-source-intake:${'a'.repeat(64)}`,
    request_digest: 'b'.repeat(64), host_id: 'local-test', worker_id: 'source-test',
    claim_token: randomUUID(), expected_version: 1,
    capture_deadline_at: new Date(Date.now() + duration).toISOString() };
}
function output(selected) {
  return { schema: ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA,
    state: 'ADMISSION_CONFIRMED', ordinary_source_intake_id: selected.ordinary_source_intake_id,
    request_digest: selected.request_digest,
    ordinary_source_package_journal_id: contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: selected.ordinary_source_intake_id }),
    transaction_id: 'c'.repeat(64), admission_set_id: 'd'.repeat(64),
    document_ids: ['e'.repeat(64)], package_digest: 'f'.repeat(64),
    confirmation: { basis: 'CORE_RETURN_AND_REGISTRY', admission_set_id: 'd'.repeat(64) } };
}
function fakeChild(onInput, onKill) {
  const child = new EventEmitter();
  child.pid = 123;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = signal => {
    if (onKill) return onKill(signal, child);
    queueMicrotask(() => { child.emit('exit', null, signal); child.emit('close', null, signal); });
    return true;
  };
  const chunks = [];
  child.stdin.on('data', bytes => chunks.push(bytes));
  child.stdin.on('finish', () => onInput?.(Buffer.concat(chunks), child));
  return child;
}

test('a real offline child receives only fixed arguments, bounded input and whitelisted environment', async () => {
  const selected = input();
  const expected = output(selected);
  let calls = 0;
  const runner = createOrdinarySourceCaptureProcess({ env,
    spawnImpl(binary, args, options) {
      calls += 1;
      assert.equal(binary, process.execPath);
      assert.equal(args.length, 1);
      assert.match(args[0], /\/scripts\/run-ordinary-source-capture-child\.js$/);
      assert.equal(options.shell, false);
      assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe']);
      assert.equal(Object.hasOwn(options.env, 'NODE_OPTIONS'), false);
      assert.equal(Object.hasOwn(options.env, 'PRIVATE_UNUSED'), false);
      assert.equal(JSON.stringify(args).includes(selected.claim_token), false);
      const program = `let bytes='';process.stdin.on('data',v=>bytes+=v);process.stdin.on('end',()=>{
        if(JSON.parse(bytes).claim_token!==${JSON.stringify(selected.claim_token)})process.exit(2);
        process.stdout.write(${JSON.stringify(JSON.stringify(expected) + '\n')});});`;
      return spawn(binary, ['-e', program], options);
    } });
  assert.deepEqual(await runner.run(selected), expected);
  await assert.rejects(runner.run(selected), /CLAIM_ALREADY_USED/);
  assert.equal(calls, 1);
});

test('invalid configuration, input and elapsed deadlines never spawn a child', async () => {
  let calls = 0;
  const spawnImpl = () => { calls += 1; };
  assert.throws(() => createOrdinarySourceCaptureProcess({ env: { ...env, VERCEL_ENV: 'production' },
    spawnImpl }), /CONFIG_INVALID/);
  const runner = createOrdinarySourceCaptureProcess({ env, spawnImpl });
  for (const selected of [null, {}, { ...input(), extra: true }, input(-1),
    { ...input(), expected_version: 2 }, input(300000)]) {
    await assert.rejects(runner.run(selected), /INPUT_INVALID/);
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runner.run(input(), { signal: controller.signal }), /INPUT_INVALID/);
  assert.equal(calls, 0);
});

test('malformed output, private fields, wrong binding and stderr are redacted', async () => {
  const selected = input();
  for (const value of ['not json', JSON.stringify({ ...output(selected), private_key: 'private-error' }),
    JSON.stringify({ ...output(selected), ordinary_source_intake_id: `ordinary-source-intake:${'f'.repeat(64)}` }),
    JSON.stringify({ ...output(selected), request_digest: 'f'.repeat(64) }),
    ` ${JSON.stringify(output(selected))}\n`,
    `${JSON.stringify(Object.fromEntries(Object.entries(output(selected)).reverse()))}\n`,
    `${JSON.stringify(output(selected))}\n `]) {
    const runner = createOrdinarySourceCaptureProcess({ env, spawnImpl: () => fakeChild((bytes, child) => {
      child.stdout.write(value); child.emit('exit', 0, null); child.emit('close', 0, null);
    }) });
    await assert.rejects(runner.run(selected), { message: 'ORDINARY_SOURCE_CAPTURE_PROCESS_UNCERTAIN' });
  }
  const runner = createOrdinarySourceCaptureProcess({ env, spawnImpl: () => fakeChild((bytes, child) => {
    child.stdout.write(JSON.stringify(output(selected))); child.stderr.write('private-error');
    child.emit('exit', 0, null); child.emit('close', 0, null);
  }) });
  await assert.rejects(runner.run(selected), { message: 'ORDINARY_SOURCE_CAPTURE_PROCESS_UNCERTAIN' });
});

test('oversized output kills the owned child and waits for close before returning uncertainty', async () => {
  let closed = false;
  const signals = [];
  const runner = createOrdinarySourceCaptureProcess({ env, termination_grace_ms: 30,
    spawnImpl: () => fakeChild((bytes, child) => child.stdout.write(Buffer.alloc(8193)), (signal, child) => {
      signals.push(signal);
      setTimeout(() => { closed = true; child.emit('exit', null, signal); child.emit('close', null, signal); }, 5);
      return true;
    }) });
  await assert.rejects(runner.run(input()), /UNCERTAIN/);
  assert.equal(closed, true);
  assert.deepEqual(signals, ['SIGTERM']);
});

test('deadline kills and reaps a ready real child that ignores the first termination signal', async t => {
  let closed = false;
  let exitSignal;
  const child = spawn(process.execPath, ['-e', `
    const startupEnds = Date.now() + 300;
    while (Date.now() < startupEnds) {}
    process.on('SIGTERM', () => {});
    process.stdin.resume();
    setInterval(() => {}, 1000);
    process.stdout.write('READY');
  `], { env: {}, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('close', (code, signal) => { closed = true; exitSignal = signal; });
  t.after(() => { if (!closed) child.kill('SIGKILL'); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TEST_CHILD_STARTUP_TIMEOUT')), 10000);
    child.stdout.once('data', message => {
      clearTimeout(timer);
      if (message.toString() !== 'READY') reject(new Error('TEST_CHILD_NOT_READY'));
      else resolve();
    });
    child.once('error', error => { clearTimeout(timer); reject(error); });
  });
  // Use the real termination grace for OS scheduling under the full parallel suite.
  const runner = createOrdinarySourceCaptureProcess({ env, spawnImpl: () => child });
  await assert.rejects(runner.run(input(200)), /UNCERTAIN/);
  assert.equal(closed, true);
  assert.equal(exitSignal, 'SIGKILL');
});

test('abort drains the owned child and concurrent or repeated claims cannot spawn again', async () => {
  let closed = false;
  let calls = 0;
  const controller = new AbortController();
  const selected = input();
  const runner = createOrdinarySourceCaptureProcess({ env, termination_grace_ms: 30,
    spawnImpl: () => {
      calls += 1;
      return fakeChild(null, (signal, child) => {
        queueMicrotask(() => { closed = true; child.emit('exit', null, signal); child.emit('close', null, signal); });
        return true;
      });
    } });
  const pending = runner.run(selected, { signal: controller.signal });
  const rejected = assert.rejects(pending, /UNCERTAIN/);
  await assert.rejects(runner.run(input()), /ACTIVE/);
  controller.abort();
  await rejected;
  assert.equal(closed, true);
  await assert.rejects(runner.run(selected), /CLAIM_ALREADY_USED/);
  assert.equal(calls, 1);
});

test('an unconfirmed child exit permanently blocks the instance from starting more work', async () => {
  let calls = 0;
  const runner = createOrdinarySourceCaptureProcess({ env, termination_grace_ms: 5,
    spawnImpl: () => { calls += 1; return fakeChild(null, () => false); } });
  await assert.rejects(runner.run(input(15)), /UNREAPED/);
  await assert.rejects(runner.run(input()), /ACTIVE/);
  assert.equal(calls, 1);
});

test('a late close cannot beat the deadline timer and report success', async () => {
  const selected = input(2000);
  let observed = Date.now();
  const runner = createOrdinarySourceCaptureProcess({ env, clock: () => observed,
    spawnImpl: () => fakeChild((bytes, child) => {
      observed = Date.parse(selected.capture_deadline_at) + 20;
      child.stdout.write(JSON.stringify(output(selected)));
      child.emit('exit', 0, null);
      child.emit('close', 0, null);
    }) });
  await assert.rejects(runner.run(selected), /UNCERTAIN/);
});

test('setup that consumes the deadline cannot send the fetch capability to stdin', async () => {
  const selected = input(2000);
  let observed = Date.now();
  let inputs = 0;
  let closed = false;
  const runner = createOrdinarySourceCaptureProcess({ env, clock: () => observed,
    spawnImpl: () => {
      observed = Date.parse(selected.capture_deadline_at) + 1;
      return fakeChild(() => { inputs += 1; }, (signal, child) => {
        queueMicrotask(() => { closed = true; child.emit('exit', null, signal); child.emit('close', null, signal); });
        return true;
      });
    } });
  await assert.rejects(runner.run(selected), /UNCERTAIN/);
  assert.equal(inputs, 0);
  assert.equal(closed, true);
});
