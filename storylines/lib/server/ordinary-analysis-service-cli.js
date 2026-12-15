'use strict';
// Ordinary analysis service command: argument parsing, the foreground serve
// loop with signal draining, and the failure-only exit path. The executable
// entry point is scripts/run-ordinary-analysis-service.js; the supervisor
// (lib/server/ordinary-analysis-service-supervisor.js) calls main() in-process.

const { createOrdinaryAnalysisServiceRuntime }
  = require('./ordinary-analysis-service-runtime');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const REASONS = new Set(['SIGNAL', 'RECOVERY_REQUIRED', 'FAILED', 'ITERATION_LIMIT',
  'RESERVATION_LIMIT', 'RECOVERY_REPLAYED', 'SOURCE_RECOVERY_REQUIRED',
  'PRE_AUDIT_CHECKPOINT_APPLIED']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVICE_CLI_${code}`); }
function plainData(value, keys) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Reflect.ownKeys(value).length !== keys.length) return null;
    const output = {};
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) return null;
      output[key] = descriptor.value;
    }
    return output;
  } catch { return null; }
}

function argumentsFrom(argv) {
  if (!Array.isArray(argv) || argv.length !== 1) fail('ARGUMENT_INVALID');
  if (argv[0] === '--check-config') return { mode: 'CHECK_CONFIG' };
  if (argv[0] === '--serve') return { mode: 'SERVE' };
  fail('ARGUMENT_INVALID');
}

function validConfigResult(value) {
  const output = plainData(value, ['status']);
  if (!output || output.status !== 'CONFIG_OK') fail('RESULT_INVALID');
  return output;
}

function validServiceResult(value) {
  const output = plainData(value, ['status', 'reason', 'iterations',
    'total_durable_reserved_calls', 'last_job_id']);
  if (!output || output.status !== 'STOPPED' || !REASONS.has(output.reason)
    || !Number.isSafeInteger(output.iterations) || output.iterations < 0
    || !Number.isSafeInteger(output.total_durable_reserved_calls)
    || output.total_durable_reserved_calls < 0
    || (output.last_job_id !== null && (typeof output.last_job_id !== 'string'
      || !JOB_ID.test(output.last_job_id)))) {
    fail('RESULT_INVALID');
  }
  return output;
}

async function main(argv = process.argv.slice(2), { env = process.env, stdout = process.stdout,
  signals = process, runtimeFactory = createOrdinaryAnalysisServiceRuntime, healthLifecycle } = {}) {
  const options = argumentsFrom(argv);
  if (typeof runtimeFactory !== 'function' || !stdout || typeof stdout.write !== 'function') {
    fail('CONFIG_INVALID');
  }
  if (options.mode === 'CHECK_CONFIG') {
    const runtime = runtimeFactory({ env });
    if (!runtime || typeof runtime.checkConfig !== 'function' || typeof runtime.run !== 'function') {
      fail('CONFIG_INVALID');
    }
    const result = validConfigResult(runtime.checkConfig());
    stdout.write(`${JSON.stringify(result)}\n`);
    return result;
  }
  if (!signals || typeof signals.on !== 'function' || typeof signals.off !== 'function') {
    fail('CONFIG_INVALID');
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  try {
    const runtime = runtimeFactory({ env });
    if (!runtime || typeof runtime.checkConfig !== 'function' || typeof runtime.run !== 'function') {
      fail('CONFIG_INVALID');
    }
    const result = validServiceResult(await runtime.run({ signal: controller.signal, healthLifecycle }));
    stdout.write(`${JSON.stringify(result)}\n`);
    return result;
  } finally {
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
  }
}

async function runCli(argv = process.argv.slice(2), options = {}) {
  const stderr = options.stderr || process.stderr;
  const setExitCode = options.setExitCode || (value => { process.exitCode = value; });
  try {
    await main(argv, options);
    return 0;
  } catch {
    stderr.write('ORDINARY_ANALYSIS_SERVICE_FAILED\n');
    setExitCode(1);
    return 1;
  }
}

module.exports = { argumentsFrom, main, runCli };
