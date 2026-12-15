'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryAnalysisSemanticHandler }
  = require('../lib/server/ordinary-analysis-semantic-route');

const env = { NODE_ENV: 'development', STORYLINES_REVIEWER_CREDENTIALS_JSON:
  JSON.stringify([{ login: 'lawyer', reviewer_id: 'reviewer-lawyer', secret: 'a-long-test-only-secret-for-review' }]) };
const authorization = `Basic ${Buffer.from('lawyer:a-long-test-only-secret-for-review').toString('base64')}`;
function response() {
  return { headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; } };
}
function request(method, body, extra = {}) {
  return { method, body, query: {}, headers: { authorization,
    host: 'localhost:3000', origin: 'http://localhost:3000',
    ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...extra } };
}
function runtime() {
  return { getAvailability: () => ({ schema: 'availability', state: 'UNAVAILABLE' }),
    search: async body => ({ schema: 'result', state: 'READY', query: body }) };
}

test('GET returns private authenticated availability and production stays hidden', async () => {
  const handler = createOrdinaryAnalysisSemanticHandler({ env,
    runtimeProvider: async () => runtime() });
  const res = response();
  await handler(request('GET', undefined), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.state, 'UNAVAILABLE');
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  const hidden = response();
  await createOrdinaryAnalysisSemanticHandler({ env: { ...env, VERCEL_ENV: 'production' },
    runtimeProvider: async () => runtime() })(request('GET'), hidden);
  assert.equal(hidden.statusCode, 404);
});

test('POST requires same origin and forwards exact JSON to semantic runtime', async () => {
  const body = { schema: 'query', scope_keys: ['draft-a'], text: 'same idea',
    cursor: null, limit: 10 };
  const handler = createOrdinaryAnalysisSemanticHandler({ env,
    runtimeProvider: async () => runtime() });
  const forbidden = response();
  await handler(request('POST', body, { origin: 'https://attacker.example' }), forbidden);
  assert.equal(forbidden.statusCode, 403);
  const res = response();
  await handler(request('POST', body), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.query, body);
});

test('route rejects unauthenticated, malformed and oversized requests', async () => {
  const handler = createOrdinaryAnalysisSemanticHandler({ env,
    runtimeProvider: async () => runtime() });
  const unauthenticated = response();
  const req = request('GET'); delete req.headers.authorization;
  await handler(req, unauthenticated);
  assert.equal(unauthenticated.statusCode, 401);
  const malformed = response();
  await handler(request('POST', {}, { 'content-type': 'text/plain' }), malformed);
  assert.equal(malformed.statusCode, 400);
  const oversized = response();
  await handler(request('POST', {}, { 'content-length': String(33 * 1024) }), oversized);
  assert.equal(oversized.statusCode, 413);
});
