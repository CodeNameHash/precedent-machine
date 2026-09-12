'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryReadingHandler } = require('../lib/server/ordinary-reading-route');
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'ben', reviewer_id: 'reviewer-ben', secret: 'test-only-private-review-secret' }
]) };
const auth = `Basic ${Buffer.from('ben:test-only-private-review-secret').toString('base64')}`;
const jobId = `ordinary-analysis-job:${'1'.repeat(64)}`;
function res() { return { headers: {}, setHeader(k, v) { this.headers[k] = v; },
  status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } }; }

test('reading requires authentication and is private Preview only', async () => {
  let calls = 0;
  const servingProvider = () => { calls += 1; throw new Error('must not construct'); };
  for (const [localEnv, headers, status] of [[{ ...env, VERCEL_ENV: 'production' }, {}, 404],
    [env, {}, 401]]) {
    const response = res();
    await createOrdinaryReadingHandler({ env: localEnv, servingProvider })(
      { method: 'GET', headers, query: { job_id: jobId } }, response);
    assert.equal(response.statusCode, status);
    assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0');
  }
  assert.equal(calls, 0);
});

test('reading rejects writes, repeated fields, oversized filters and unknown arguments', async () => {
  let calls = 0;
  const handler = createOrdinaryReadingHandler({ env,
    servingProvider: () => { calls += 1; throw new Error('must not construct'); } });
  for (const [method, query, status] of [['POST', { job_id: jobId }, 405],
    ['GET', { job_id: [jobId] }, 400], ['GET', { job_id: jobId, bidder: 'x'.repeat(1001) }, 400],
    ['GET', { job_id: jobId, reviewer_id: 'forged' }, 400]]) {
    const response = res();
    await handler({ method, query, headers: { authorization: auth } }, response);
    assert.equal(response.statusCode, status);
  }
  assert.equal(calls, 0);
});

test('reading refuses rebound saved results before presenting content', async () => {
  const response = res();
  const handler = createOrdinaryReadingHandler({ env, servingProvider: () => ({ readDraft: async () => ({
    state: 'READY', ordinary_analysis_job_id: `ordinary-analysis-job:${'2'.repeat(64)}`,
    result: { secret: 'must not be returned' }
  }) }) });
  await handler({ method: 'GET', query: { job_id: jobId }, headers: { authorization: auth } }, response);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, { error: 'reading_unavailable' });
});
