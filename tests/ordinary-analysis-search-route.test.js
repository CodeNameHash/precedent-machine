'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisSearchHandler, loadOrdinaryAnalysisSearchPage }
  = require('../lib/server/ordinary-analysis-search-route');

const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
    reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };
const auth = `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`;
function response() { return { headers: {}, statusCode: null, body: null,
  setHeader(key, value) { this.headers[key] = value; },
  status(value) { this.statusCode = value; return this; },
  json(value) { this.body = value; return this; } }; }
async function invoke(handler, req) { const res = response(); await handler(req, res); return res; }

test('authenticated GET lists readable saved scopes with exact result locators', async () => {
  const handler = createOrdinaryAnalysisSearchHandler({ env, runtimeProvider: () => ({
    listScopes: () => [{ scope_key: 'metsera-pfizer-draft',
      label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT', result_locator: {
        transaction_id: 'transaction-test',
        ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
        storyline_release_id: null } }], search: async () => null }) });
  const res = await invoke(handler, { method: 'GET', query: {}, body: '',
    headers: { authorization: auth } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
    scopes: [{ scope_key: 'metsera-pfizer-draft',
      label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT', result_locator: {
        transaction_id: 'transaction-test',
        ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
        storyline_release_id: null } }] });
});

test('same-origin JSON POST searches and rejects cross-origin, oversized, and unauthenticated requests', async () => {
  const query = { schema: 'storylines-ordinary-analysis-search-query/1.0.0',
    scope_keys: ['metsera-pfizer-draft'], bidder: null, event: null, date_from: null,
    date_to: null, cursor: null, limit: 20 };
  const handler = createOrdinaryAnalysisSearchHandler({ env, runtimeProvider: () => ({
    listScopes: () => [], search: async value => ({ echoed: value }) }) });
  const base = { method: 'POST', query: {}, body: query, headers: { authorization: auth,
    'content-type': 'application/json', origin: 'https://preview.example',
    host: 'preview.example', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' } };
  const good = await invoke(handler, base);
  assert.equal(good.statusCode, 200);
  assert.deepEqual(good.body, { echoed: query });
  const cross = await invoke(handler, { ...base, headers: { ...base.headers,
    origin: 'https://other.example' } });
  assert.equal(cross.statusCode, 403);
  const large = await invoke(handler, { ...base, headers: { ...base.headers,
    'content-length': String(33 * 1024) } });
  assert.equal(large.statusCode, 413);
  const missing = await invoke(handler, { ...base, headers: { ...base.headers,
    authorization: undefined } });
  assert.equal(missing.statusCode, 401);
});

test('authenticated search page is private and starts from the exact saved catalogue', async () => {
  const res = response();
  const scopes = [{ scope_key: 'saved-deal', label: 'Saved Deal', lane: 'DRAFT',
    result_locator: { transaction_id: 'transaction-test',
      ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
      storyline_release_id: null } }];
  const loaded = await loadOrdinaryAnalysisSearchPage({
    req: { headers: { authorization: auth } }, res, env,
    runtimeProvider: () => ({ listScopes: () => scopes })
  });
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(res.headers.Pragma, 'no-cache');
  assert.equal(res.headers.Vary, 'Authorization');
  assert.deepEqual(loaded, { props: { initialCatalogue: {
    schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes },
  authenticationRequired: false } });
});
