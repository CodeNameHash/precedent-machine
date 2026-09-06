#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { assertOrdinaryAnalysisOutcome } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisWorkerRuntime }
  = require('../lib/server/ordinary-analysis-worker-runtime');

function argumentsFrom(argv) {
  if (!Array.isArray(argv)) throw new Error('ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID');
  if (argv.length === 0) return { acknowledge: false };
  if (argv.length !== 2 || argv[0] !== '--acknowledge-result'
    || typeof argv[1] !== 'string' || !path.isAbsolute(argv[1])
    || path.resolve(argv[1]) !== argv[1]) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID');
  }
  return { acknowledge: true, resultFile: argv[1] };
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertTerminal(result, { allowLocalRecovery = false } = {}) {
  if (!exactKeys(result, ['status', 'outcome', 'ordinary_analysis_job_id', 'version'])) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_INVALID');
  }
  if (result.status === 'IDLE') {
    if (result.outcome !== null || result.ordinary_analysis_job_id !== null || result.version !== null) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_INVALID');
    }
    return result;
  }
  if (!['READY', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED'].includes(result.status)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_INVALID');
  }
  try { assertOrdinaryAnalysisOutcome(result.status, result.outcome); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_INVALID');
  }
  if (allowLocalRecovery && result.status === 'RECOVERY_REQUIRED'
    && ((result.ordinary_analysis_job_id === null && result.version === null)
      || (/^ordinary-analysis-job:[a-f0-9]{64}$/.test(result.ordinary_analysis_job_id || '')
        && Number.isSafeInteger(result.version) && result.version >= 1))) {
    return result;
  }
  if (!/^ordinary-analysis-job:[a-f0-9]{64}$/.test(result.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(result.version) || result.version < 2) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_INVALID');
  }
  return result;
}

function readTerminal(file) {
  let descriptor;
  try {
    if (fs.realpathSync(path.dirname(file)) !== path.dirname(file)) throw new Error('UNSAFE_PARENT');
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
      | fs.constants.O_NONBLOCK);
  } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_FILE_INVALID');
  }
  try {
    const before = fs.fstatSync(descriptor);
    if (!before.isFile() || (before.mode & 0o077) !== 0
      || before.size < 2 || before.size > 32 * 1024) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_FILE_INVALID');
    }
    const text = fs.readFileSync(descriptor, 'utf8');
    const after = fs.fstatSync(descriptor);
    if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size
      || after.mode !== before.mode || Buffer.byteLength(text, 'utf8') !== before.size) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_FILE_INVALID');
    }
    try { return assertTerminal(JSON.parse(text)); } catch (error) {
      if (error.message === 'ORDINARY_ANALYSIS_WORKER_RESULT_INVALID') throw error;
      throw new Error('ORDINARY_ANALYSIS_WORKER_RESULT_FILE_INVALID');
    }
  } finally {
    fs.closeSync(descriptor);
  }
}

async function main(argv = process.argv.slice(2), {
  env = process.env,
  stdout = process.stdout,
  runtimeFactory = createOrdinaryAnalysisWorkerRuntime
} = {}) {
  const options = argumentsFrom(argv);
  const savedTerminal = options.acknowledge ? readTerminal(options.resultFile) : null;
  const runtime = runtimeFactory({ env });
  if (!options.acknowledge) {
    const terminal = assertTerminal(await runtime.runOneIteration(), { allowLocalRecovery: true });
    stdout.write(`${JSON.stringify(terminal)}\n`);
    return terminal;
  }
  const archive = runtime.acknowledgeFinalised(savedTerminal);
  if (typeof archive !== 'string' || !archive.endsWith('.completed')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_ACKNOWLEDGEMENT_INVALID');
  }
  const acknowledged = { status: 'ACKNOWLEDGED', archived_record: path.basename(archive),
    terminal: savedTerminal };
  stdout.write(`${JSON.stringify(acknowledged)}\n`);
  return acknowledged;
}

function safeError(error) {
  const message = error?.message || '';
  return /^ORDINARY_ANALYSIS_[A-Z0-9_:.-]+$/.test(message)
    ? message : 'ORDINARY_ANALYSIS_WORKER_FAILED';
}

if (require.main === module) main().catch(error => {
  process.stderr.write(`${safeError(error)}\n`);
  process.exitCode = 1;
});

module.exports = { argumentsFrom, main, safeError };
