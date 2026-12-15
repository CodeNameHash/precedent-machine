'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisWorkerHealthHandler }
  = require('../lib/server/ordinary-analysis-worker-health-route');

const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'ben', reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };
function request(changes = {}) {
  return { method: 'GET', query: {}, headers: { authorization: `Basic ${Buffer.from(
    'ben:a-long-test-only-secret-for-review').toString('base64')}` }, ...changes };
}
function response() { return { headers: {}, statusCode: null, body: null,
  setHeader(key, value) { this.headers[key] = value; }, status(value) { this.statusCode = value; return this; },
  json(value) { this.body = value; return this; } }; }
async function invoke(handler, req) { const res = response(); await handler(req, res); return res; }

test('authenticated Preview GET returns redacted health and no-store headers', async () => {
  let reads = 0;
  const value = { schema: 'storylines-ordinary-analysis-worker-health-public/1.0.0',
    status: 'BUDGET_EXHAUSTED', checked_at: '2026-09-08T12:00:00.000Z',
    expires_at: '2026-09-08T12:00:30.000Z', total_durable_reserved_calls: 4,
    absolute_call_ceiling: 4, stop_reason: 'RESERVATION_LIMIT' };
  const handler = createOrdinaryAnalysisWorkerHealthHandler({ env,
    runtimeProvider: () => ({ read: async () => { reads += 1; return value; } }) });
  const res = await invoke(handler, request());
  assert.equal(res.statusCode, 200); assert.deepEqual(res.body, value); assert.equal(reads, 1);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(JSON.stringify(res.body).includes('generation'), false);
});

test('absent row is explicit OFFLINE with unknown observations', async () => {
  const handler = createOrdinaryAnalysisWorkerHealthHandler({ env,
    runtimeProvider: () => ({ read: async () => null }) });
  const res = await invoke(handler, request());
  assert.deepEqual(res.body, { schema: 'storylines-ordinary-analysis-worker-health-public/1.0.0',
    status: 'OFFLINE', checked_at: null, expires_at: null,
    total_durable_reserved_calls: null, absolute_call_ceiling: null, stop_reason: null });
});

test('authentication and request shape fail before runtime construction', async () => {
  let runtimes = 0;
  const handler = createOrdinaryAnalysisWorkerHealthHandler({ env,
    runtimeProvider: () => { runtimes += 1; throw new Error('private path and secret'); } });
  assert.equal((await invoke(handler, request({ headers: {} }))).statusCode, 401);
  assert.equal((await invoke(handler, request({ query: { host_id: 'other-host' } }))).statusCode, 400);
  assert.equal((await invoke(handler, request({ body: {} }))).statusCode, 400);
  assert.equal((await invoke(handler, request({ headers: {
    ...request().headers, 'content-length': '2' } }))).statusCode, 400);
  assert.equal((await invoke(handler, request({ method: 'POST' }))).statusCode, 405);
  assert.equal(runtimes, 0);
  const unavailable = await invoke(handler, request());
  assert.equal(unavailable.statusCode, 503);
  assert.deepEqual(unavailable.body, { error: 'worker_health_unavailable' });
  const malformed = createOrdinaryAnalysisWorkerHealthHandler({ env,
    runtimeProvider: () => ({ read: async () => ({ secret_path: '/private/source' }) }) });
  const redacted = await invoke(malformed, request());
  assert.equal(redacted.statusCode, 503);
  assert.equal(JSON.stringify(redacted.body).includes('private/source'), false);
});

test('production is hidden and framework route accepts no body', async () => {
  let runtimes = 0;
  const handler = createOrdinaryAnalysisWorkerHealthHandler({ env: { ...env, VERCEL_ENV: 'production' },
    runtimeProvider: () => { runtimes += 1; } });
  assert.equal((await invoke(handler, request())).statusCode, 404); assert.equal(runtimes, 0);
  const page = fs.readFileSync(path.join(__dirname,
    '../../pages/api/storylines/analysis-worker-health.js'), 'utf8');
  assert.match(page, /bodyParser: false/);
});
