'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { assertOrdinarySourceCaptureChildInput, assertOrdinarySourceCaptureChildOutput,
  MAX_SOURCE_CAPTURE_MESSAGE_BYTES }
  = require('./ordinary-source-capture-runtime');

const MESSAGE_LIMIT = MAX_SOURCE_CAPTURE_MESSAGE_BYTES;
const ENTRY = path.resolve(__dirname, '../../scripts/run-ordinary-source-capture-child.js');
const CWD = path.resolve(__dirname, '../..');
const ENV_KEYS = ['VERCEL_ENV', 'STORYLINES_ANALYSIS_JOB_STORE_ENV',
  'STORYLINES_ANALYSIS_JOB_SUPABASE_URL', 'STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY'];

function failure(code) { return new Error(`ORDINARY_SOURCE_CAPTURE_PROCESS_${code}`); }

function createOrdinarySourceCaptureProcess({ env = process.env, spawnImpl = spawn,
  clock = Date.now, max_duration_ms: maxDurationMs = 180000,
  termination_grace_ms: graceMs = 1000 } = {}) {
  let environment;
  try {
    loadOrdinaryAnalysisJobStoreConfig(env);
    environment = Object.fromEntries(ENV_KEYS.filter(key => env[key] !== undefined)
      .map(key => [key, env[key]]));
    if (Object.values(environment).some(value => typeof value !== 'string' || value.includes('\0'))) {
      throw new Error();
    }
    loadOrdinaryAnalysisJobStoreConfig(environment);
  } catch { throw failure('CONFIG_INVALID'); }
  if (typeof spawnImpl !== 'function' || typeof clock !== 'function'
    || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1 || maxDurationMs > 240000
    || !Number.isSafeInteger(graceMs) || graceMs < 1 || graceMs > 10000) {
    throw failure('CONFIG_INVALID');
  }
  Object.freeze(environment);
  let active = false;
  const consumedClaims = new Set();

  async function run(value, { signal } = {}) {
    if (active) throw failure('ACTIVE');
    let input;
    let bytes;
    let remaining;
    try {
      assertOrdinarySourceCaptureChildInput(value);
      input = structuredClone(value);
      assertOrdinarySourceCaptureChildInput(input);
      bytes = Buffer.from(`${JSON.stringify(input)}\n`, 'utf8');
      const now = clock();
      if (!Number.isSafeInteger(now)) throw new Error();
      remaining = Date.parse(input.capture_deadline_at) - now;
      if (bytes.length > MESSAGE_LIMIT || remaining < 1 || remaining > maxDurationMs
        || (signal !== undefined && (!(signal instanceof AbortSignal) || signal.aborted))) {
        throw new Error();
      }
      const entry = fs.lstatSync(ENTRY);
      if (!entry.isFile() || entry.isSymbolicLink() || fs.realpathSync(ENTRY) !== ENTRY) throw new Error();
    } catch { throw failure('INPUT_INVALID'); }
    if (consumedClaims.has(input.claim_token)) throw failure('CLAIM_ALREADY_USED');
    consumedClaims.add(input.claim_token);
    active = true;

    return new Promise((resolve, reject) => {
      let child;
      let completed = false;
      let exited = false;
      let failureCode = null;
      let deadlineTimer;
      let killTimer;
      let reapTimer;
      let stdoutLength = 0;
      let stderrLength = 0;
      const stdout = [];

      function finish(error, result) {
        if (completed) return;
        completed = true;
        clearTimeout(deadlineTimer);
        clearTimeout(killTimer);
        clearTimeout(reapTimer);
        signal?.removeEventListener('abort', abort);
        if (error?.message !== 'ORDINARY_SOURCE_CAPTURE_PROCESS_UNREAPED') active = false;
        if (error) reject(error);
        else resolve(result);
      }
      function terminate() {
        if (completed || killTimer || reapTimer) return;
        if (!exited) {
          try { child.kill('SIGTERM'); } catch {}
        }
        if (completed) return;
        killTimer = setTimeout(() => {
          if (completed) return;
          if (!exited) {
            try { child.kill('SIGKILL'); } catch {}
          }
          if (!completed) reapTimer = setTimeout(() => finish(failure('UNREAPED')), graceMs);
        }, graceMs);
      }
      function stop() {
        if (completed) return;
        failureCode = 'UNCERTAIN';
        terminate();
      }
      function abort() { stop(); }
      function withinDeadline() {
        try {
          const now = clock();
          return Number.isSafeInteger(now) && now < Date.parse(input.capture_deadline_at);
        } catch { return false; }
      }

      try {
        const now = clock();
        if (!Number.isSafeInteger(now)) throw new Error();
        remaining = Math.min(remaining, Date.parse(input.capture_deadline_at) - now);
        if (remaining < 1) throw new Error();
      } catch { finish(failure('UNCERTAIN')); return; }
      deadlineTimer = setTimeout(stop, remaining);
      try {
        child = spawnImpl(process.execPath, [ENTRY], {
          cwd: CWD, env: { ...environment }, shell: false, stdio: ['pipe', 'pipe', 'pipe']
        });
      } catch { finish(failure('UNCERTAIN')); return; }
      if (!child || typeof child.on !== 'function' || typeof child.kill !== 'function'
        || !child.stdin || !child.stdout || !child.stderr) {
        finish(failure('UNREAPED'));
        return;
      }
      child.on('error', () => {
        if (!child.pid) finish(failure('UNCERTAIN'));
        else stop();
      });
      child.on('exit', () => { exited = true; });
      child.on('close', (code, exitSignal) => {
        exited = true;
        if (completed) return;
        if (failureCode || code !== 0 || exitSignal !== null || stderrLength !== 0) {
          finish(failure('UNCERTAIN'));
          return;
        }
        try {
          if (!withinDeadline()) throw new Error();
          const received = Buffer.concat(stdout, stdoutLength);
          const decoded = new TextDecoder('utf-8', { fatal: true }).decode(received);
          const output = assertOrdinarySourceCaptureChildOutput(JSON.parse(decoded), input);
          const canonical = Buffer.from(`${JSON.stringify(output)}\n`, 'utf8');
          if (!received.equals(canonical)) throw new Error();
          finish(null, output);
        } catch { finish(failure('UNCERTAIN')); }
      });
      child.stdout.on('data', chunk => {
        if (completed) return;
        const data = Buffer.from(chunk);
        stdoutLength += data.length;
        if (stdoutLength > MESSAGE_LIMIT) stop();
        else stdout.push(data);
      });
      child.stderr.on('data', chunk => {
        if (completed) return;
        stderrLength += Buffer.byteLength(chunk);
        if (stderrLength > MESSAGE_LIMIT) stop();
      });
      child.stdin.on('error', stop);
      child.stdout.on('error', stop);
      child.stderr.on('error', stop);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted || !withinDeadline()) stop();
      if (!failureCode) {
        try { child.stdin.end(bytes); } catch { stop(); }
      }
    });
  }

  return Object.freeze({ run });
}

module.exports = { createOrdinarySourceCaptureProcess };
