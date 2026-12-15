'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryItemCommentsHandler }
  = require('../lib/server/ordinary-item-comments-route');
const fs = require('node:fs');
const path = require('node:path');

const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'ben', reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }
]) };
const auth = `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`;
function res() { return { headers: {}, setHeader(k, v) { this.headers[k] = v; },
  status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } }; }

test('POST authenticates, requires same origin, and passes only the server reviewer', async () => {
  let received;
  const handler = createOrdinaryItemCommentsHandler({ env, runtimeProvider: () => ({
    append: async value => { received = value; return { comment: { text: value.text } }; }
  }) });
  const response = res();
  await handler({ method: 'POST', query: {}, headers: { authorization: auth,
    origin: 'https://preview.test', host: 'preview.test', 'x-forwarded-proto': 'https',
    'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: {
      job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
      ordinary_chronological_account_id: `ordinary-chronological-account:${'c'.repeat(64)}`,
      occurrence_id: `occurrence:${'d'.repeat(64)}`, storyline_release_id: null,
      comment_request_id: '11111111-1111-4111-8111-111111111111', text: 'Note.'
    } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(received.reviewer_id, 'reviewer-ben');
  assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0');
});

test('route rejects repeated query values and caller-supplied reviewer identity', async () => {
  let calls = 0;
  const handler = createOrdinaryItemCommentsHandler({ env, runtimeProvider: () => ({
    list: async () => { calls += 1; }, append: async () => { calls += 1; }
  }) });
  const repeated = res();
  await handler({ method: 'GET', headers: { authorization: auth }, query: {
    job_id: [`ordinary-analysis-job:${'a'.repeat(64)}`],
    analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
    ordinary_chronological_account_id: `ordinary-chronological-account:${'c'.repeat(64)}`,
    occurrence_id: `occurrence:${'d'.repeat(64)}` } }, repeated);
  assert.equal(repeated.statusCode, 422);
  const forged = res();
  await handler({ method: 'POST', query: {}, headers: { authorization: auth,
    origin: 'https://preview.test', host: 'preview.test', 'x-forwarded-proto': 'https',
    'content-type': 'application/json' }, body: { reviewer_id: 'attacker' } }, forged);
  assert.equal(forged.statusCode, 422);
  assert.equal(calls, 0);
});

test('route is preview-only and rejects unauthenticated reads', async () => {
  const production = createOrdinaryItemCommentsHandler({ env: { ...env, VERCEL_ENV: 'production' },
    runtimeProvider: () => { throw new Error('must not construct'); } });
  const hidden = res();
  await production({ method: 'GET', query: {}, headers: {} }, hidden);
  assert.equal(hidden.statusCode, 404);
  const denied = res();
  await createOrdinaryItemCommentsHandler({ env, runtimeProvider: () => null })(
    { method: 'GET', query: {}, headers: {} }, denied);
  assert.equal(denied.statusCode, 401);
});

test('Pages wrapper caps parsed comment requests at 32kb', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'storylines',
    'item-comments.js'), 'utf8');
  assert.match(source, /sizeLimit: '32kb'/);
  assert.match(source, /export default route\.createOrdinaryItemCommentsHandler\(\)/);
});
