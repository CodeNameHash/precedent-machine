// Retry/backoff policy tests (no live LLM, no live DB, no real sleeping).

const test = require('node:test');
const assert = require('node:assert');

const { withRetry, isTransientError } = require('../lib/extract/retry');

const noWait = async () => {};

test('isTransientError: network/rate-limit/5xx transient, schema errors permanent', () => {
  for (const msg of [
    'TypeError: fetch failed',
    'read ECONNRESET',
    'Anthropic API 429: rate limited',
    'Anthropic API 529: overloaded',
    'Anthropic API 503: upstream',
    'claude CLI timed out',
    'Connection terminated unexpectedly',
  ]) {
    assert.ok(isTransientError(new Error(msg)), `expected transient: ${msg}`);
  }
  for (const msg of [
    'invalid input value for enum event_type: "imaginary"',
    'events insert failed: null value in column "verbatim_span"',
    'Anthropic API 401: authentication_error',
    'Anthropic API 400: max_tokens',
  ]) {
    assert.ok(!isTransientError(new Error(msg)), `expected permanent: ${msg}`);
  }
});

test('withRetry: transient failure retries then succeeds', async () => {
  let attempts = 0;
  const result = await withRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw new Error('fetch failed');
    return 'ok';
  }, { retries: 3, wait: noWait });
  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
});

test('withRetry: permanent failure throws immediately, no retry', async () => {
  let attempts = 0;
  await assert.rejects(
    withRetry(async () => {
      attempts += 1;
      throw new Error('violates unique constraint');
    }, { retries: 3, wait: noWait }),
    /unique constraint/
  );
  assert.equal(attempts, 1);
});

test('withRetry: exhausts retries then throws the last transient error', async () => {
  let attempts = 0;
  const waits = [];
  await assert.rejects(
    withRetry(async () => {
      attempts += 1;
      throw new Error('ETIMEDOUT');
    }, { retries: 2, baseMs: 100, wait: async (ms) => { waits.push(ms); } }),
    /ETIMEDOUT/
  );
  assert.equal(attempts, 3); // 1 attempt + 2 retries
  assert.equal(waits.length, 2);
  // Exponential envelope with jitter: attempt n waits in (cap/2, cap], cap = base*2^n.
  assert.ok(waits[0] >= 50 && waits[0] <= 100, `wait0=${waits[0]}`);
  assert.ok(waits[1] >= 100 && waits[1] <= 200, `wait1=${waits[1]}`);
});

test('withRetry: custom isRetryable wins over the default classifier', async () => {
  let attempts = 0;
  await withRetry(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('claude CLI exited 1: boom');
    return 'ok';
  }, { retries: 1, wait: noWait, isRetryable: (e) => /claude CLI exited/.test(e.message) });
  assert.equal(attempts, 2);
});
