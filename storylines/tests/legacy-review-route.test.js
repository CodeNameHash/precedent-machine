'use strict';

// The older Sale Process APIs keep the standalone access boundary
// (843a70b, 2026-10-29) under the host session gate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const bare = require('../lib/server/legacy-review-route');
const { sessionReviewer } = require('../../lib/auth/session-reviewer');
const withLegacyReviewer = (handler, options = {}) =>
  bare.withLegacyReviewer(handler, { authenticate: sessionReviewer, ...options });
const { createSessionToken } = require('../../lib/auth/session');

const HOST = path.join(__dirname, '../..');
const SECRET = 'a-synthetic-session-secret-0123456789abcdef';
const env = { VERCEL_ENV: 'preview', SESSION_SECRET: SECRET };
let cookie;
test.before(async () => {
  cookie = 'pm_session=' + await createSessionToken({ sub: 'owner-1', secret: SECRET });
});
function request(method = 'GET') {
  return { method, headers: { cookie, host: 'review.example', origin: 'https://review.example',
    'x-forwarded-proto': 'https' } };
}
function response() {
  return { headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; } };
}

test('legacy APIs refuse a missing or forged session before privileged work', async () => {
  let calls = 0;
  const handler = withLegacyReviewer(() => { calls++; }, { env });
  for (const headers of [{}, { cookie: 'pm_session=forged.token' }]) {
    const res = response();
    await handler({ method: 'POST', headers }, res);
    assert.equal(res.statusCode, 401);
    assert.match(res.headers['Cache-Control'], /private, no-store/);
  }
  const wrongSecret = await createSessionToken({ sub: 'owner-1', secret: 'another-secret-0123456789abcdef' });
  await handler({ method: 'GET', headers: { cookie: 'pm_session=' + wrongSecret } }, response());
  assert.equal(calls, 0);
});

test('session reads work and writes require the exact origin', async () => {
  const calls = [];
  const handler = withLegacyReviewer((req, res, reviewer) => calls.push(reviewer), { env });
  await handler(request(), response());
  await handler(request('POST'), response());
  for (const origin of [undefined, 'https://foreign.example']) {
    const req = request('POST'); req.headers.origin = origin;
    const res = response(); await handler(req, res);
    assert.equal(res.statusCode, 403);
  }
  assert.deepEqual(calls, [{ reviewer_id: 'owner-1' }, { reviewer_id: 'owner-1' }]);
});

test('legacy routes stay unavailable in production and outside preview or development', async () => {
  for (const scope of [{ VERCEL_ENV: 'production', NODE_ENV: 'development' }, { NODE_ENV: 'production' }]) {
    const handler = withLegacyReviewer(() => assert.fail('privileged work ran'), { env: { ...env, ...scope,
      ...(scope.VERCEL_ENV ? {} : { VERCEL_ENV: undefined }) } });
    const res = response(); await handler(request('POST'), res);
    assert.equal(res.statusCode, 404);
  }
});

test('legacy model tools remain disabled until public-research configuration is explicit', async () => {
  const handler = withLegacyReviewer(() => assert.fail('model dispatch ran'), { env, publicResearchOnly: true });
  const res = response(); await handler(request('POST'), res);
  assert.equal(res.statusCode, 503);
  let ran = false;
  await withLegacyReviewer(() => { ran = true; }, { env: { ...env, STORYLINES_LEGACY_PUBLIC_RESEARCH_ENABLED: '1' },
    publicResearchOnly: true })(request('POST'), response());
  assert.equal(ran, true);
});

// Exercise the real route files with recording clients; no database or model.
function loadRoute(name, imports) {
  const file = path.join(HOST, 'pages/api/storylines/legacy', name + '.js');
  const source = fs.readFileSync(file, 'utf8')
    .replace(/^import \{ ([^}]+) \} from ('[^']+');$/gm, 'const { $1 } = require($2);')
    .replace(/^export default (withLegacyReviewer\(handler, \{[^}]*\}\));$/m, 'module.exports = $1;');
  const module = { exports: {} };
  vm.runInNewContext(source, { module, require: specifier => {
    if (specifier.endsWith('/legacy-review-route')) return {
      withLegacyReviewer: (handler, options) => bare.withLegacyReviewer(handler, { ...options, env }) };
    if (specifier.endsWith('/lib/auth/session-reviewer')) return { sessionReviewer };
    if (imports[specifier]) return imports[specifier];
    throw Error('Unexpected import: ' + specifier);
  } }, { filename: file });
  return module.exports;
}

test('corrections ignore a forged corrected_by and use the session identity', async () => {
  let recorded, ended = false;
  const handler = loadRoute('corrections', {
    '../../../../storylines/lib/pg': { connectPg: async () => ({ end: async () => { ended = true; } }) },
    '../../../../storylines/lib/feedback/corrections': { CorrectionError: class extends Error {},
      captureAndApplyCorrection: async (_client, input) => { recorded = input; return {}; } }
  });
  const req = request('POST'); req.body = { corrected_by: 'forged', event_id: 'test' };
  const res = response(); await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(recorded.corrected_by, 'owner-1');
  assert.equal(ended, true);
});

test('feedback ignores a forged submitted_by and authenticates before constructing a client', async () => {
  let clients = 0, recorded;
  const handler = loadRoute('storyline-feedback', {
    '../../../../storylines/lib/db': { getLocalClient: () => { clients++; return { from: () => ({
      insert: input => { recorded = input; return { select: () => ({ single: async () => ({ data: { id: 'test' } }) }) }; }
    }) }; } }
  });
  await handler({ method: 'POST', headers: {} }, response());
  assert.equal(clients, 0);
  const req = request('POST'); req.body = { storyline_id: 'test', verdict: 'correct', submitted_by: 'forged' };
  const res = response(); await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(recorded.submitted_by, 'owner-1');
});

test('every privileged legacy API export uses the shared boundary', () => {
  const research = ', publicResearchOnly: true';
  const expected = { corrections: '', 'storyline-feedback': '', 'event-history': '',
    'draft-background-export': '', 'review-docx': '', 'draft-background': research, 'review-chronology': research };
  for (const [name, options] of Object.entries(expected)) {
    const source = fs.readFileSync(path.join(HOST, 'pages/api/storylines/legacy', name + '.js'), 'utf8');
    assert.ok(source.includes(`export default withLegacyReviewer(handler, { authenticate: sessionReviewer${options} });`), name);
  }
});

test('retry cron checks the secret first, then the method, before creating clients', async () => {
  const source = fs.readFileSync(path.join(HOST, 'pages/api/cron/storylines-retry-pm-misses.js'), 'utf8')
    .replace(/^import .*;$/gm, '')
    .replace('export default async function handler', 'module.exports = async function handler');
  const load = (authorised) => {
    const module = { exports: {} };
    vm.runInNewContext(source, { module, authorised: () => authorised,
      getPmClient: () => assert.fail('privileged client constructed'),
      getLocalClient: () => assert.fail('privileged client constructed'),
      createResolver: () => assert.fail('resolver constructed') });
    return module.exports;
  };
  // An unauthenticated caller learns nothing, not even which method is allowed.
  const refused = load(false);
  for (const method of ['POST', 'GET']) {
    const res = response(); await refused({ method, headers: {} }, res);
    assert.equal(res.statusCode, 401);
  }
  const other = response(); await load(true)({ method: 'POST', headers: {} }, other);
  assert.equal(other.statusCode, 405);
});

test('sessionReviewer needs the configured secret', async () => {
  assert.equal(await sessionReviewer(request(), {}), null);
});

test('the module boundary refuses when no authenticate function is supplied', async () => {
  const handler = bare.withLegacyReviewer(() => assert.fail('privileged work ran'), { env });
  const res = response(); await handler(request(), res);
  assert.equal(res.statusCode, 401);
});
