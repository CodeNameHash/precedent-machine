// Retry with exponential backoff + full jitter for transient LLM/DB failures.
// Policy (WP3 hardening): transient errors retry a bounded number of times;
// permanent errors (schema violations, auth, bad requests) surface immediately.
// Batch-level quarantine on exhaustion is the caller's job (see extractor.js).

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const TRANSIENT_RE = new RegExp(
  [
    'fetch failed', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND',
    'EAI_AGAIN', 'EPIPE', 'socket hang up', 'network', 'timed? ?out',
    'overloaded', 'rate.?limit', 'too many requests',
    '\\b429\\b', '\\b500\\b', '\\b502\\b', '\\b503\\b', '\\b504\\b', '\\b529\\b',
    'connection terminated', 'Connection closed',
  ].join('|'),
  'i'
);

/** Heuristic: is this error worth retrying? Conservative — unknown errors are permanent. */
function isTransientError(err) {
  return TRANSIENT_RE.test(String((err && err.message) || err || ''));
}

/**
 * Run `fn`, retrying transient failures with exponential backoff + full jitter.
 * @param {() => Promise<any>} fn
 * @param {object} [opts]
 * @param {number} [opts.retries=3] max retries AFTER the first attempt
 * @param {number} [opts.baseMs=1000] backoff base (attempt n waits up to baseMs*2^n)
 * @param {number} [opts.maxMs=30000] backoff ceiling
 * @param {(err: Error) => boolean} [opts.isRetryable=isTransientError]
 * @param {(err: Error, attempt: number, waitMs: number) => void} [opts.onRetry]
 * @param {(ms: number) => Promise<void>} [opts.wait] injectable for tests
 */
async function withRetry(fn, opts = {}) {
  const {
    retries = 3,
    baseMs = 1000,
    maxMs = 30000,
    isRetryable = isTransientError,
    onRetry = () => {},
    wait = sleep,
  } = opts;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !isRetryable(err)) throw err;
      const cap = Math.min(maxMs, baseMs * 2 ** attempt);
      const waitMs = Math.round(cap / 2 + Math.random() * (cap / 2)); // full-ish jitter
      onRetry(err, attempt + 1, waitMs);
      await wait(waitMs);
    }
  }
  throw lastErr; // unreachable, defensive
}

module.exports = { withRetry, isTransientError, sleep };
