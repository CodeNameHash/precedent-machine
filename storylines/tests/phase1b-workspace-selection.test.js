const test = require('node:test');
const assert = require('node:assert/strict');

const { createPhase1BReviewHandler } = require('../lib/server/phase1b-review-route');
const { decodePhase1CReviewTransport } = require('../lib/storylines/phase1c-review-transport');

const credentials = { STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben', reviewer_id: 'lawyer-ben', secret: 'a-strong-review-secret-123456' }]) };
const auth = `Basic ${Buffer.from('ben:a-strong-review-secret-123456').toString('base64')}`;
const keys = ['metsera-phase1b', 'metsera-phase1b-bid-refinement', 'metsera-phase1c-process'];

function response() {
  return { headers: {}, statusCode: null, body: null, setHeader(k, v) { this.headers[k] = v; }, status(s) { this.statusCode = s; return this; }, json(b) { this.body = b; return this; } };
}

function request(overrides = {}) {
  return { method: 'GET', headers: { authorization: auth }, query: {}, socket: { encrypted: false }, ...overrides };
}

function handlerFor(calls, stats = {}) {
  return createPhase1BReviewHandler({ env: credentials, runtimeProvider: async (key) => {
    calls.push(key);
    const process = key === keys[2];
    return { workspace_key: key, analysis_snapshot_id: key === keys[0] ? 'parent-snapshot' : 'child-snapshot', readSourceContext: async () => ({ workspace_key: key }), review: { getReviewWorkspace: async () => process
      ? { workspace_mode: 'process_draft', review_queue: [{ candidate_id: 'candidate:one', value: 1 }],
        draft_items: [{ candidate_id: 'candidate:one', value: 1 }] }
      : { workspace_key: key }, appendReviewComment: async (input) => { stats.appends = (stats.appends || 0) + 1; return { ...input, workspace_key: key }; } } };
  } });
}

test('GET and context GET select default, explicit parent, and explicit child workspaces', async () => {
  const calls = []; const handler = handlerFor(calls);
  for (const query of [{}, { workspace: keys[0] }, { workspace: keys[1] }]) {
    const out = response(); await handler(request({ query }), out); assert.equal(out.statusCode, 200);
    const expected = query.workspace || keys[0]; assert.equal(out.body.workspace_key, expected);
  }
  for (const query of [{ workspace: keys[0], context: '1' }, { workspace: keys[1], context: '1' }]) {
    const out = response(); await handler(request({ query }), out); assert.equal(out.statusCode, 200); assert.equal(out.body.workspace_key, query.workspace);
  }
  const defaultContext = response(); await handler(request({ query: { context: '1' } }), defaultContext); assert.equal(defaultContext.body.workspace_key, keys[0]);
  assert.deepEqual(calls, [keys[0], keys[0], keys[1], keys[0], keys[1], keys[0]]);
});

test('process GET uses compact transport and decodes to the ordinary full workspace', async () => {
  const calls = []; const handler = handlerFor(calls); const out = response();
  await handler(request({ query: { workspace: keys[2] } }), out);
  assert.equal(out.statusCode, 200);
  assert.equal(out.body.schema, 'storylines-phase1c-review-transport/1.0.0');
  assert.deepEqual(decodePhase1CReviewTransport(out.body).review_queue,
    [{ candidate_id: 'candidate:one', value: 1 }]);
  assert.deepEqual(calls, [keys[2]]);
});

test('POST selects parent or child runtime and rejects a cross-workspace snapshot before append', async () => {
  const calls = []; const stats = {}; const handler = handlerFor(calls, stats);
  const parent = response(); await handler(request({ method: 'POST', headers: { authorization: auth, origin: 'http://review.example.com', host: 'review.example.com', 'sec-fetch-site': 'same-origin' }, body: { action: 'comment', analysis_snapshot_id: 'parent-snapshot', text: 'Parent.' } }), parent);
  assert.equal(parent.statusCode, 200);
  const out = response(); await handler(request({ method: 'POST', query: { workspace: keys[1] }, headers: { authorization: auth, origin: 'http://review.example.com', host: 'review.example.com', 'sec-fetch-site': 'same-origin' }, body: { action: 'comment', analysis_snapshot_id: 'child-snapshot', text: 'Note.' } }), out);
  assert.equal(out.statusCode, 200); assert.equal(out.body.workspace_key, keys[1]);
  const wrong = response(); await handler(request({ method: 'POST', query: { workspace: keys[1] }, headers: { authorization: auth, origin: 'http://review.example.com', host: 'review.example.com', 'sec-fetch-site': 'same-origin' }, body: { action: 'comment', analysis_snapshot_id: 'parent-snapshot', text: 'Wrong.' } }), wrong);
  assert.equal(wrong.statusCode, 404); assert.equal(wrong.body.error, 'workspace_not_found');
  const wrongParent = response(); await handler(request({ method: 'POST', query: { workspace: keys[0] }, headers: { authorization: auth, origin: 'http://review.example.com', host: 'review.example.com', 'sec-fetch-site': 'same-origin' }, body: { action: 'comment', analysis_snapshot_id: 'child-snapshot', text: 'Wrong.' } }), wrongParent);
  assert.equal(wrongParent.statusCode, 404); assert.equal(stats.appends, 2);
  assert.deepEqual(calls, [keys[0], keys[1], keys[1], keys[0]]);
});

test('missing authentication and invalid or array workspace keys fail before runtime selection', async () => {
  for (const query of [{ workspace: 'invalid' }, { workspace: ['metsera-phase1b'] }]) {
    const calls = []; const out = response(); await handlerFor(calls)(request({ query }), out); assert.equal(out.statusCode, 422); assert.equal(out.body.error, 'PHASE1B_WORKSPACE_KEY_INVALID'); assert.equal(calls.length, 0);
  }
  const calls = []; const out = response(); await handlerFor(calls)(request({ headers: {}, query: { workspace: keys[1] } }), out); assert.equal(out.statusCode, 401); assert.equal(calls.length, 0);
  const context = response(); await handlerFor(calls)(request({ headers: {}, query: { workspace: keys[1], context: '1' } }), context); assert.equal(context.statusCode, 401);
  const post = response(); await handlerFor(calls)(request({ method: 'POST', headers: {}, query: { workspace: keys[1] }, body: { action: 'comment', analysis_snapshot_id: 'child-snapshot' } }), post); assert.equal(post.statusCode, 401);
});
