'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { argumentsFrom, main, runCli }
  = require('../lib/server/ordinary-analysis-service-cli');

const stopped = { status: 'STOPPED', reason: 'ITERATION_LIMIT', iterations: 2,
  total_durable_reserved_calls: 1, last_job_id: null };

test('service command accepts only explicit foreground modes', async () => {
  assert.deepEqual(argumentsFrom(['--check-config']), { mode: 'CHECK_CONFIG' });
  assert.deepEqual(argumentsFrom(['--serve']), { mode: 'SERVE' });
  for (const argv of [[], ['--serve', '--check-config'], ['--path', '/private'],
    ['--model', 'gpt'], ['--serve', '--retry']]) {
    assert.throws(() => argumentsFrom(argv), /ARGUMENT_INVALID/);
    let constructed = 0;
    await assert.rejects(main(argv, { runtimeFactory() { constructed += 1; } }), /ARGUMENT_INVALID/);
    assert.equal(constructed, 0);
  }
});

test('check-config is read-only and prints one closed result', async () => {
  let checked = 0;
  let runs = 0;
  let output = '';
  const signals = new EventEmitter();
  await main(['--check-config'], { env: {}, signals, stdout: { write(value) { output += value; } },
    runtimeFactory: () => ({ checkConfig() { checked += 1; return { status: 'CONFIG_OK' }; },
      async run() { runs += 1; throw new Error('MUST_NOT_RUN'); } }) });
  assert.equal(checked, 1);
  assert.equal(runs, 0);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
  assert.equal(output, '{"status":"CONFIG_OK"}\n');
});

test('check-config refuses inherited serialization and accessor fields', async () => {
  let accessed = 0;
  const inherited = Object.assign(Object.create({ toJSON() {
    return { leaked: '/private/source' };
  } }), { status: 'CONFIG_OK' });
  const accessor = {};
  Object.defineProperty(accessor, 'status', { enumerable: true, get() {
    accessed += 1; return 'CONFIG_OK';
  } });
  for (const result of [inherited, accessor]) {
    await assert.rejects(main(['--check-config'], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ checkConfig: () => result, async run() {} }) }), /RESULT_INVALID/);
  }
  assert.equal(accessed, 0);
});

test('serve installs graceful signals before construction and removes them after draining', async () => {
  const signals = new EventEmitter();
  let output = '';
  let receivedSignal;
  await main(['--serve'], { env: {}, signals, stdout: { write(value) { output += value; } },
    runtimeFactory: () => {
      assert.equal(signals.listenerCount('SIGINT'), 1);
      assert.equal(signals.listenerCount('SIGTERM'), 1);
      signals.emit('SIGTERM');
      return { checkConfig: () => ({ status: 'CONFIG_OK' }), async run({ signal }) {
        assert.equal(signals.listenerCount('SIGINT'), 1);
        assert.equal(signals.listenerCount('SIGTERM'), 1);
        receivedSignal = signal;
        return { ...stopped, reason: 'SIGNAL' };
      } };
    } });
  assert.equal(receivedSignal.aborted, true);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
  assert.equal(output, `${JSON.stringify({ ...stopped, reason: 'SIGNAL' })}\n`);
});

test('service command exposes the fixed source recovery reason', async () => {
  const signals = new EventEmitter();
  let output = '';
  const result = { ...stopped, reason: 'SOURCE_RECOVERY_REQUIRED' };
  await main(['--serve'], { env: {}, signals, stdout: { write(value) { output += value; } },
    runtimeFactory: () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return result; } }) });
  assert.equal(output, `${JSON.stringify(result)}\n`);
});

test('service command exposes the truthful pre-audit checkpoint reason', async () => {
  const signals = new EventEmitter();
  let output = '';
  const result = { ...stopped, reason: 'PRE_AUDIT_CHECKPOINT_APPLIED' };
  await main(['--serve'], { env: {}, signals, stdout: { write(value) { output += value; } },
    runtimeFactory: () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return result; } }) });
  assert.equal(output, `${JSON.stringify(result)}\n`);
});

test('service command refuses malformed output and redacts every private failure', async () => {
  const symbolResult = { ...stopped };
  symbolResult[Symbol('private')] = '/private/source';
  const inheritedResult = Object.assign(Object.create({ toJSON() {
    return { leaked: '/private/source' };
  } }), stopped);
  let accessed = 0;
  const accessorResult = { ...stopped };
  Object.defineProperty(accessorResult, 'last_job_id', { enumerable: true, get() {
    accessed += 1; return null;
  } });
  for (const runtimeFactory of [
    () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return { ...stopped, private_path: '/private/source' }; } }),
    () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return symbolResult; } }),
    () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return inheritedResult; } }),
    () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return accessorResult; } }),
    () => ({ checkConfig: () => ({ status: 'CONFIG_OK' }),
      async run() { return { ...stopped,
        last_job_id: { toString: () => `ordinary-analysis-job:${'a'.repeat(64)}` } }; } }),
    () => { throw new Error('/private/source secret'); }
  ]) {
    let output = '';
    let errorOutput = '';
    let exitCode = null;
    const signals = new EventEmitter();
    const result = await runCli(['--serve'], { env: {}, runtimeFactory,
      signals, stdout: { write(value) { output += value; } },
      stderr: { write(value) { errorOutput += value; } },
      setExitCode(value) { exitCode = value; } });
    assert.equal(result, 1);
    assert.equal(exitCode, 1);
    assert.equal(output, '');
    assert.equal(errorOutput, 'ORDINARY_ANALYSIS_SERVICE_FAILED\n');
    assert.equal(signals.listenerCount('SIGINT'), 0);
    assert.equal(signals.listenerCount('SIGTERM'), 0);
  }
  assert.equal(accessed, 0);
});
