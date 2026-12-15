'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createOrdinaryAnalysisComparisonHandler, loadOrdinaryAnalysisComparisonPage }
  = require('../lib/server/ordinary-analysis-comparison-route');
const repository = path.resolve(__dirname, '..');
const packageDirectory = 'server-data/ordinary-analysis-comparison';
const packagePath = `${packageDirectory}/compiled-availability.json`;
const secret = 'offline-only-comparison-secret-32-bytes';
const authorization = `Basic ${Buffer.from(`reviewer:${secret}`).toString('base64')}`;
const baseEnv = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'reviewer', reviewer_id: 'test-reviewer', secret }
]) };
function response() { return { headers: {}, setHeader(key, value) { this.headers[key] = value; },
  status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } }; }
// The compiled comparison package is not committed: it is copied from the
// owner's saved local run, or from server-data/ where a build has placed it.
function skipWithoutComparisonPackage(t) {
  if (fs.existsSync(path.join(repository, 'server-data/ordinary-analysis-comparison'))) return false;
  return skipWithoutLocalRun(t, '.extract-runs/saved-comparison-private-package-20261018');
}
function fixture(t) {
  const original = path.join(repository, '.extract-runs/saved-comparison-private-package-20261018');
  const source = fs.existsSync(path.join(original, packagePath)) ? original : repository;
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compiled-comparison-route-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(source, 'server-data/ordinary-analysis-comparison'), path.join(root, packageDirectory), { recursive: true });
  const bytes = fs.readFileSync(path.join(root, packagePath));
  const value = JSON.parse(bytes);
  return { root, value, env: { ...baseEnv,
    STORYLINES_COMPARISON_COMPILED_SHA256: createHash('sha256').update(bytes).digest('hex') } };
}
async function inRoot(root, run) {
  const original = process.cwd(); process.chdir(root);
  try { return await run(); } finally { process.chdir(original); }
}
async function get(handler, headers = { authorization }) {
  const res = response(); await handler({ method: 'GET', query: {}, headers }, res); return res;
}

test('actual compiled collection serves through default page and GET, while POST stays disabled', async t => {
  if (skipWithoutComparisonPackage(t)) return;
  const f = fixture(t);
  await inRoot(f.root, async () => {
    const pageRes = response();
    const page = await loadOrdinaryAnalysisComparisonPage({ req: { headers: { authorization } }, res: pageRes, env: f.env });
    assert.deepEqual(page.props.initialAvailability, f.value.availability);
    assert.equal(page.props.authenticationRequired, false);
    assert.equal(pageRes.headers['Cache-Control'], 'private, no-store, max-age=0');
    const handler = createOrdinaryAnalysisComparisonHandler({ env: f.env });
    const result = await get(handler); assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, page.props.initialAvailability);
    assert.equal(result.body.comparison_enabled, false);
    assert.equal(result.body.eligible_releases[0].eligible_positive_fact_count, 3);
    assert.doesNotMatch(JSON.stringify(result.body), /workspace_file|reviewer_id|provider|model_run|actor_id/);
    const post = response();
    await handler({ method: 'POST', query: {}, body: {}, headers: { authorization,
      'content-type': 'application/json', origin: 'https://preview.test', host: 'preview.test',
      'x-forwarded-proto': 'https' } }, post);
    assert.equal(post.statusCode, 409); assert.deepEqual(post.body, { error: 'comparison_not_available' });
  });
});

test('authentication and production refusal precede compiled file access', async t => {
  if (skipWithoutComparisonPackage(t)) return;
  const f = fixture(t); fs.unlinkSync(path.join(f.root, packagePath));
  await inRoot(f.root, async () => {
    const handler = createOrdinaryAnalysisComparisonHandler({ env: f.env });
    const denied = await get(handler, {}); assert.equal(denied.statusCode, 401);
    const pageRes = response();
    const deniedPage = await loadOrdinaryAnalysisComparisonPage({ req: { headers: {} }, res: pageRes, env: f.env });
    assert.equal(pageRes.statusCode, 401); assert.equal(deniedPage.props.authenticationRequired, true);
    assert.equal(deniedPage.props.initialAvailability, null);
    const production = { ...f.env, VERCEL_ENV: 'production', NODE_ENV: 'development' };
    assert.equal((await get(createOrdinaryAnalysisComparisonHandler({ env: production }))).statusCode, 404);
    assert.deepEqual(await loadOrdinaryAnalysisComparisonPage({ req: { headers: { authorization } },
      res: response(), env: production }), { notFound: true });
    assert.equal((await get(handler)).statusCode, 503);
  });
});

test('unknown queries, invalid hashes and simultaneous selectors fail without dynamic fallback', async t => {
  if (skipWithoutComparisonPackage(t)) return;
  const f = fixture(t);
  await inRoot(f.root, async () => {
    const handler = createOrdinaryAnalysisComparisonHandler({ env: f.env });
    const invalid = response(); await handler({ method: 'GET', query: { directory: '/tmp' },
      headers: { authorization } }, invalid); assert.equal(invalid.statusCode, 400);
    for (const patch of [{ STORYLINES_COMPARISON_COMPILED_SHA256: 'bad' },
      { STORYLINES_COMPARISON_COMPILED_PATH: 'other.json' },
      { STORYLINES_COMPARISON_PACKAGE_SHA256: 'a'.repeat(64) }, { STORYLINES_COMPARISON_PACKAGE_PATH: 'other.json' },
      { STORYLINES_COMPARISON_COLLECTION_SHA256: 'a'.repeat(64) }, { STORYLINES_COMPARISON_COLLECTION_PATH: 'other.json' }]) {
      const result = await get(createOrdinaryAnalysisComparisonHandler({ env: { ...f.env, ...patch } }));
      assert.equal(result.statusCode, 503); assert.deepEqual(result.body, { error: 'analysis_comparison_unavailable' });
    }
  });
});

test('each retained input and compiled package tamper returns private 503 even after a successful GET', async t => {
  if (skipWithoutComparisonPackage(t)) return;
  const f = fixture(t);
  await inRoot(f.root, async () => {
    const handler = createOrdinaryAnalysisComparisonHandler({ env: f.env });
    assert.equal((await get(handler)).statusCode, 200);
    for (const file of [packagePath, ...f.value.inputs.map(row => row.path)]) {
      const target = path.join(f.root, file), original = fs.readFileSync(target);
      fs.appendFileSync(target, ' ');
      const failed = await get(handler); assert.equal(failed.statusCode, 503);
      assert.deepEqual(failed.body, { error: 'analysis_comparison_unavailable' });
      assert.equal(failed.headers['Cache-Control'], 'private, no-store, max-age=0');
      fs.writeFileSync(target, original); assert.equal((await get(handler)).statusCode, 200);
    }
  });
});

test('compiled route selection does not import offline comparison preparation', () => {
  assert.equal(execFileSync(process.execPath, ['-e', `
    require('./lib/server/ordinary-analysis-comparison-route');
    const forbidden = /(?:prepare-compiled-comparison-availability|ordinary-analysis-comparison-runtime|saved-release-comparison-member)\\.js$/;
    if (Object.keys(require.cache).some(name => forbidden.test(name))) process.exit(1);
  `], { cwd: repository, encoding: 'utf8' }), '');
});
