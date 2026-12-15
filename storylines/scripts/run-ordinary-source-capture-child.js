#!/usr/bin/env node
'use strict';

const { MAX_SOURCE_CAPTURE_MESSAGE_BYTES, assertOrdinarySourceCaptureChildInput,
  assertOrdinarySourceCaptureChildOutput, runOrdinarySourceCapture }
  = require('../lib/server/ordinary-source-capture-runtime');

const CHILD_ENV_KEYS = ['STORYLINES_ANALYSIS_JOB_STORE_ENV',
  'STORYLINES_ANALYSIS_JOB_SUPABASE_URL',
  'STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY', 'VERCEL_ENV'];

function childEnvironment(source) {
  const selected = {};
  for (const key of CHILD_ENV_KEYS) {
    if (Object.hasOwn(source, key) && typeof source[key] === 'string') selected[key] = source[key];
  }
  return selected;
}

async function readInput(stream) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of stream) {
    const value = Buffer.from(chunk);
    bytes += value.length;
    if (bytes > MAX_SOURCE_CAPTURE_MESSAGE_BYTES) throw new Error('INPUT_TOO_LARGE');
    chunks.push(value);
  }
  if (bytes === 0) throw new Error('INPUT_MISSING');
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function main({ argv = process.argv, stdin = process.stdin, stdout = process.stdout,
  stderr = process.stderr, env = process.env, runtime = runOrdinarySourceCapture } = {}) {
  try {
    if (!Array.isArray(argv) || argv.length !== 2 || typeof runtime !== 'function') throw new Error();
    const input = assertOrdinarySourceCaptureChildInput(await readInput(stdin));
    const output = assertOrdinarySourceCaptureChildOutput(
      await runtime({ input, env: childEnvironment(env) }), input);
    const line = `${JSON.stringify(output)}\n`;
    if (Buffer.byteLength(line, 'utf8') > MAX_SOURCE_CAPTURE_MESSAGE_BYTES) throw new Error();
    stdout.write(line);
    return 0;
  } catch {
    stderr.write('ORDINARY_SOURCE_CAPTURE_CHILD_FAILED\n');
    return 1;
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; });
}

module.exports = { CHILD_ENV_KEYS, childEnvironment, main };
