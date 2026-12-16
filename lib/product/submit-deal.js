'use strict';

// Submit a deal for intake without the browser (Ben, 2026-12-16: "you
// should make a route for you to input that through the backend"). The same
// calls the /review intake panel makes (components/product/ProductIntakePanel.jsx),
// over the product's own HTTP routes with the internal bearer token
// (lib/product/request-auth.js, lib/auth/gate.js): POST /api/product/intake,
// then POST /api/product/analysis/<run>/run to wake the worker. With `wait`
// it polls the run until it is READY, FAILED or stopped at document identity
// review; with `confirmIdentity` it confirms the identity (the panel's
// "Confirm this agreement") and wakes the run again.
//
// The server chooses the schema and prompt bundle (lib/product/intake-handler.js),
// so nothing here sends a schema version.

const { randomUUID } = require('node:crypto');

const SEC_URL = /^https:\/\/www\.sec\.gov\/\S+$/;
const IDENTITY_STAGE = 'DOCUMENT_IDENTITY_REVIEW';

class SubmitDealError extends Error {
  constructor(message, { status = null, body = null } = {}) {
    super(message);
    this.name = 'SubmitDealError';
    this.status = status;
    this.body = body;
  }
}

function createBearerCaller({ baseUrl, token, fetchImpl = globalThis.fetch } = {}) {
  if (typeof baseUrl !== 'string' || !/^https?:\/\//.test(baseUrl)) throw new TypeError('baseUrl must be an http(s) URL');
  if (typeof token !== 'string' || token.length === 0) throw new TypeError('PRODUCT_INTERNAL_TOKEN is required');
  const base = baseUrl.replace(/\/$/, '');
  return async function call(method, path, body) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const text = await response.text();
    let value;
    try { value = JSON.parse(text); } catch { value = { raw: text }; }
    if (!response.ok) {
      throw new SubmitDealError(`${method} ${path} -> ${response.status}: ${describeError(value)}`, { status: response.status, body: value });
    }
    return value;
  };
}

// The pool of worker sandboxes held by other live runs (plan finding (140))
// is not a failure of the submission: the run is saved and can be woken later.
function describeError(value) {
  if (value?.error === 'PRODUCT_SANDBOX_POOL_BUSY') {
    const holders = (Array.isArray(value.sandboxes) ? value.sandboxes : [])
      .map((entry) => `${entry.sandbox_name}: ${entry.run_id ? `run ${entry.run_id} ${entry.run_status || ''}`.trim() : 'free'}`);
    return `PRODUCT_SANDBOX_POOL_BUSY${holders.length ? ` (${holders.join('; ')})` : ''}; the run is saved, wake it again when a sandbox is free`;
  }
  if (value && typeof value === 'object' && 'error' in value) return String(value.error);
  return JSON.stringify(value);
}

function isFinished(run) {
  if (!run) return false;
  if (run.stage === IDENTITY_STAGE) return true;
  if (run.status === 'READY') return true;
  return run.status === 'FAILED' && !(run.progress?.running > 0);
}

async function submitDeal({
  call, url, generation = 0, provider, wait = false, confirmIdentity = false,
  pollMs = 5000, timeoutMs = 45 * 60 * 1000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(), log = () => {},
} = {}) {
  if (typeof call !== 'function') throw new TypeError('call is required');
  if (typeof url !== 'string' || !SEC_URL.test(url.trim())) throw new TypeError('url must be an https://www.sec.gov/ exhibit URL');
  if (!Number.isInteger(generation) || generation < 0) throw new TypeError('generation must be a non-negative integer');

  const submitted = await call('POST', '/api/product/intake', {
    url: url.trim(), idempotencyKey: randomUUID(), explicitGeneration: generation, maxAttempts: 3,
    ...(provider ? { provider } : {}),
  });
  const runId = submitted.run_id;
  log(`submitted run ${runId} (generation ${submitted.generation}, ${submitted.status}${submitted.stage ? `, ${submitted.stage}` : ''})`);

  const wake = async () => {
    const value = await call('POST', `/api/product/analysis/${runId}/run`, {});
    log(`woke worker: ${value.execution_mode || 'LOCAL'}${value.sandbox?.sandbox_name ? `, sandbox ${value.sandbox.sandbox_name}` : ''} (${value.status || 'status unknown'})`);
    return value;
  };

  let run = { ...submitted, ...(await wake()) };
  let identityConfirmed = false;
  if (wait) {
    const deadline = now() + timeoutMs;
    for (;;) {
      run = await call('GET', `/api/product/analysis/${runId}`);
      if (run.stage === IDENTITY_STAGE && confirmIdentity && !identityConfirmed) {
        await call('POST', `/api/product/analysis/${runId}/identity`, {});
        identityConfirmed = true;
        log('confirmed document identity');
        await wake();
        continue;
      }
      if (isFinished(run)) break;
      if (now() >= deadline) { log('stopped waiting: timeout'); break; }
      const progress = run.progress;
      log(`${run.status} ${run.stage || ''}${progress ? ` ${progress.completed}/${progress.total} sections, ${progress.failed} failed` : ''}`.trim());
      await sleep(pollMs);
    }
  }
  return { run_id: runId, status: run.status, stage: run.stage || null, progress: run.progress || null, identity_confirmed: identityConfirmed, run };
}

function runLinks(baseUrl, runId) {
  const base = String(baseUrl).replace(/\/$/, '');
  return {
    status: `${base}/review?productRun=${runId}`,
    review: `${base}/review/product/${runId}`,
    provisions: `${base}/review/product/${runId}/provisions`,
  };
}

module.exports = { IDENTITY_STAGE, SubmitDealError, createBearerCaller, describeError, isFinished, runLinks, submitDeal };
