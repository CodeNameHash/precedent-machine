'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisComparisonHandler, loadOrdinaryAnalysisComparisonPage }
  = require('../lib/server/ordinary-analysis-comparison-route');

const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
    reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };
const auth = `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`;
const availability = { schema: 'storylines-ordinary-analysis-comparison-availability/1.0.0',
  state: 'CORPUS_READ_SCOPE_REQUIRED', comparison_enabled: false,
  corpus_read_scope: null, comparison_universe: null, search_index: null,
  eligible_releases: [], missing_inputs: ['CORPUS_READ_SCOPE'] };
function response() { return { headers: {}, statusCode: null, body: null,
  setHeader(key, value) { this.headers[key] = value; },
  status(value) { this.statusCode = value; return this; },
  json(value) { this.body = value; return this; } }; }
async function invoke(handler, req) { const res = response(); await handler(req, res); return res; }

test('serves private availability and a same-origin deterministic comparison request', async () => {
  const runtime = { getAvailability: () => availability,
    compare: async value => ({ schema: 'comparison-result', query: value }) };
  const handler = createOrdinaryAnalysisComparisonHandler({ env,
    runtimeProvider: () => runtime });
  const get = await invoke(handler, { method: 'GET', query: {}, body: '',
    headers: { authorization: auth } });
  assert.equal(get.statusCode, 200);
  assert.deepEqual(get.body, availability);
  const query = { schema: 'storylines-ordinary-analysis-comparison-query/1.0.0' };
  const post = await invoke(handler, { method: 'POST', query: {}, body: query,
    headers: { authorization: auth, 'content-type': 'application/json',
      origin: 'https://preview.example', host: 'preview.example',
      'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' } });
  assert.equal(post.statusCode, 200);
  assert.deepEqual(post.body, { schema: 'comparison-result', query });
  const cross = await invoke(handler, { method: 'POST', query: {}, body: query,
    headers: { authorization: auth, 'content-type': 'application/json',
      origin: 'https://other.example', host: 'preview.example',
      'x-forwarded-proto': 'https' } });
  assert.equal(cross.statusCode, 403);
});

test('page and GET await checked collection availability and POST remains refused', async () => {
  const checked = { ...availability, state: 'INSUFFICIENT_ELIGIBLE_DEALS' };
  const runtime = { getAvailability: async () => checked,
    compare: async () => { throw Error('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_NOT_AVAILABLE'); } };
  const runtimeProvider = () => runtime;
  const handler = createOrdinaryAnalysisComparisonHandler({ env, runtimeProvider });
  const get = await invoke(handler, { method: 'GET', query: {}, body: '', headers: { authorization: auth } });
  assert.deepEqual(get.body, checked);
  assert.equal(get.headers['Cache-Control'], 'private, no-store, max-age=0');
  const page = await loadOrdinaryAnalysisComparisonPage({ req: { headers: { authorization: auth } },
    res: response(), env, runtimeProvider });
  assert.deepEqual(page.props.initialAvailability, checked);
  const post = await invoke(handler, { method: 'POST', query: {}, body: {}, headers: {
    authorization: auth, 'content-type': 'application/json', origin: 'https://preview.example',
    host: 'preview.example', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' } });
  assert.equal(post.statusCode, 409);
});

test('returns a private page state and does not expose the tool in production', async () => {
  const res = response();
  const loaded = await loadOrdinaryAnalysisComparisonPage({
    req: { headers: { authorization: auth } }, res, env,
    runtimeProvider: () => ({ getAvailability: () => availability }) });
  assert.deepEqual(loaded, { props: { initialAvailability: availability,
    authenticationRequired: false } });
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  const production = await loadOrdinaryAnalysisComparisonPage({ req: { headers: {} },
    res: response(), env: { ...env, VERCEL_ENV: 'production' } });
  assert.deepEqual(production, { notFound: true });
});

test('default server path is honestly unavailable when no package is configured', async () => {
  const handler = createOrdinaryAnalysisComparisonHandler({ env });
  const res = await invoke(handler, { method: 'GET', query: {}, body: '',
    headers: { authorization: auth } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.state, 'CORPUS_READ_SCOPE_REQUIRED');
  assert.equal(res.body.comparison_enabled, false);
});

test('maps invalid, unavailable and failed comparisons without leaking details', async () => {
  async function statusFor(message) {
    const handler = createOrdinaryAnalysisComparisonHandler({ env, runtimeProvider: () => ({
      getAvailability: () => availability,
      compare: async () => { throw new Error(message); } }) });
    return invoke(handler, { method: 'POST', query: {}, body: {}, headers: {
      authorization: auth, 'content-type': 'application/json',
      origin: 'https://preview.example', host: 'preview.example',
      'x-forwarded-proto': 'https' } });
  }
  assert.equal((await statusFor('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_QUERY_INVALID')).statusCode, 400);
  assert.equal((await statusFor('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_NOT_AVAILABLE')).statusCode, 409);
  assert.equal((await statusFor('CORRUPT_RELEASE')).statusCode, 503);
});
