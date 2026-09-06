#!/usr/bin/env node
'use strict';

const { createOrdinaryAnalysisServiceRuntime }
  = require('../lib/server/ordinary-analysis-service-runtime');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const REASONS = new Set(['SIGNAL', 'RECOVERY_REQUIRED', 'FAILED', 'ITERATION_LIMIT',
  'RESERVATION_LIMIT']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVICE_CLI_${code}`); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function argumentsFrom(argv) {
  if (!Array.isArray(argv) || argv.length !== 1) fail('ARGUMENT_INVALID');
  if (argv[0] === '--check-config') return { mode: 'CHECK_CONFIG' };
  if (argv[0] === '--serve') return { mode: 'SERVE' };
  fail('ARGUMENT_INVALID');
}

function validConfigResult(value) {
  if (!exactKeys(value, ['status']) || value.status !== 'CONFIG_OK') fail('RESULT_INVALID');
  return value;
}

function validServiceResult(value) {
  if (!exactKeys(value, ['status', 'reason', 'iterations', 'total_durable_reserved_calls',
    'last_job_id']) || value.status !== 'STOPPED' || !REASONS.has(value.reason)
    || !Number.isSafeInteger(value.iterations) || value.iterations < 0
    || !Number.isSafeInteger(value.total_durable_reserved_calls)
    || value.total_durable_reserved_calls < 0
    || (value.last_job_id !== null && (typeof value.last_job_id !== 'string'
      || !JOB_ID.test(value.last_job_id)))) {
    fail('RESULT_INVALID');
  }
  return value;
}

async function main(argv = process.argv.slice(2), { env = process.env, stdout = process.stdout,
  signals = process, runtimeFactory = createOrdinaryAnalysisServiceRuntime } = {}) {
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
    const result = validServiceResult(await runtime.run({ signal: controller.signal }));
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

if (require.main === module) runCli();

module.exports = { argumentsFrom, main, runCli };
