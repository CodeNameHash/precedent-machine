// Pluggable LLM backend for the WP3 extractor.
//
// Backend selection (project decision — no OpenAI):
//   1. `anthropic-api`  — used automatically iff ANTHROPIC_API_KEY is set.
//   2. `claude-cli`     — default: shells out to the `claude` CLI
//      non-interactively on the user's subscription. Prompt goes to stdin
//      (prompts are long); response is the CLI's --output-format json wrapper.
// Override with DS_LLM_BACKEND=cli|api. Model override: DS_LLM_MODEL.
//
// Contract: backend.complete({system, prompt}) -> Promise<string> (raw model
// text). Concurrency + batch sizing are enforced per backend and exposed as
// backend.concurrency / backend.batching so the orchestrator can pack batches
// appropriately (the API tolerates more parallelism than the CLI).
// Transient failures (timeouts, 429/5xx/529, network) retry inside the
// backend with exponential backoff + jitter; permanent errors surface.

const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { withRetry, isTransientError, sleep } = require('./retry');

const CLI_CONCURRENCY = Number(process.env.DS_CLI_CONCURRENCY || 4);
const API_CONCURRENCY = Number(process.env.DS_API_CONCURRENCY || 8);
const CLI_TIMEOUT_MS = 8 * 60 * 1000;
const LLM_RETRIES = Number(process.env.DS_LLM_RETRIES || 2);
const START_JITTER_MS = Number(process.env.DS_LLM_JITTER_MS || 400);

/** Per-backend batch packing limits (overridable via env). */
function batchingConfig(defaults) {
  return {
    maxParas: Number(process.env.DS_MAX_BATCH_PARAS || defaults.maxParas),
    maxChars: Number(process.env.DS_MAX_BATCH_CHARS || defaults.maxChars),
  };
}

function makeLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || queue.length === 0) return;
    active += 1;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => {
      active -= 1;
      next();
    });
  };
  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

function claudeBinary() {
  return process.env.DS_CLAUDE_BIN || path.join(os.homedir(), '.local', 'bin', 'claude');
}

function runCli({ system, prompt, model }) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--model', model,
      '--system-prompt', system,
      '--tools', '',
      '--no-session-persistence',
      '--setting-sources', '',
      '--output-format', 'json',
    ];
    const child = spawn(claudeBinary(), args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('claude CLI timed out'));
    }, CLI_TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`claude CLI exited ${code}: ${err.slice(0, 500)}`));
      try {
        const wrapper = JSON.parse(out);
        if (wrapper.is_error) return reject(new Error(`claude CLI error result: ${String(wrapper.result).slice(0, 500)}`));
        resolve(String(wrapper.result ?? ''));
      } catch (e) {
        reject(new Error(`claude CLI produced non-JSON wrapper: ${out.slice(0, 300)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

/** Stagger + retry wrapper shared by both backends. */
function completeWithRetry(limit, fn, isRetryable) {
  return limit(async () => {
    // Jitter the start so N concurrent slots don't slam the endpoint at once.
    if (START_JITTER_MS > 0) await sleep(Math.random() * START_JITTER_MS);
    return withRetry(fn, {
      retries: LLM_RETRIES,
      baseMs: 2000,
      ...(isRetryable ? { isRetryable } : {}),
      onRetry: (err, attempt, waitMs) => {
        console.error(`  llm retry ${attempt} in ${waitMs}ms: ${String(err.message).slice(0, 120)}`);
      },
    });
  });
}

// A crashed/killed CLI process is worth retrying (transient env problems,
// OOM, subscription hiccups); a non-JSON *model reply* is handled upstream by
// the prompt-level retry, and CLI "error result" payloads follow the normal
// transient classification.
function cliRetryable(err) {
  const msg = String((err && err.message) || '');
  if (/claude CLI (exited|timed out)/.test(msg)) return true;
  return isTransientError(err);
}

function createCliBackend() {
  const limit = makeLimiter(CLI_CONCURRENCY);
  const model = process.env.DS_LLM_MODEL || 'sonnet';
  return {
    name: 'claude-cli',
    model,
    concurrency: CLI_CONCURRENCY,
    batching: batchingConfig({ maxParas: 6, maxChars: 7000 }),
    complete: ({ system, prompt }) => completeWithRetry(limit, () => runCli({ system, prompt, model }), cliRetryable),
  };
}

function createApiBackend() {
  const limit = makeLimiter(API_CONCURRENCY);
  const model = process.env.DS_LLM_MODEL || 'claude-sonnet-4-5';
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return {
    name: 'anthropic-api',
    model,
    concurrency: API_CONCURRENCY,
    batching: batchingConfig({ maxParas: 8, maxChars: 10000 }),
    complete: ({ system, prompt }) => completeWithRetry(limit, async () => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 8192,
          system,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Anthropic API ${res.status}: ${body.slice(0, 500)}`);
      }
      const data = await res.json();
      return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    }),
  };
}

/** Select backend: ANTHROPIC_API_KEY -> API, else CLI. DS_LLM_BACKEND overrides. */
function createLlmBackend() {
  const forced = process.env.DS_LLM_BACKEND;
  if (forced === 'api') return createApiBackend();
  if (forced === 'cli') return createCliBackend();
  return process.env.ANTHROPIC_API_KEY ? createApiBackend() : createCliBackend();
}

module.exports = { createLlmBackend, createCliBackend, createApiBackend, makeLimiter };
