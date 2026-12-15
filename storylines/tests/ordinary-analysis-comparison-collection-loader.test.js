'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { savedReleaseFixture } = require('./helpers/saved-release-comparison-fixture');
const { createOrdinaryAnalysisReleaseCollection } = require('../lib/storylines/ordinary-analysis-comparison');
const { loadOrdinaryAnalysisComparisonCollection, createOrdinaryAnalysisComparisonRuntime,
  COMPARISON_COLLECTION_RELATIVE_PATH } = require('../lib/server/ordinary-analysis-comparison-runtime');
const { createOrdinaryAnalysisComparisonHandler, loadOrdinaryAnalysisComparisonPage }
  = require('../lib/server/ordinary-analysis-comparison-route');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const authEnv = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test', reviewer_id: 'test-reviewer', secret: 'offline-test-secret-at-least-32-bytes' }
]) };
const authorization = `Basic ${Buffer.from('test:offline-test-secret-at-least-32-bytes').toString('base64')}`;
function response() { return { headers: {}, setHeader(key, value) { this.headers[key] = value; },
  status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } }; }
async function fixture(t) {
  const source = await savedReleaseFixture(t);
  const rootDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'comparison-collection-loader-')));
  t.after(() => fs.rmSync(rootDirectory, { recursive: true, force: true }));
  const file = path.join(rootDirectory, COMPARISON_COLLECTION_RELATIVE_PATH);
  const base = path.dirname(file);
  fs.mkdirSync(base, { recursive: true });
  fs.cpSync(source.configuration.directory, path.join(base, 'member'), { recursive: true });
  fs.copyFileSync(source.configuration.workspace_file, path.join(base, 'workspace.json'));
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'One checked synthetic deal',
    version: '1', search_index_version: '1', releases: [source.release] });
  const config = { schema: 'storylines-ordinary-analysis-comparison-collection-config/1.0.0',
    collection_id: collection.collection_id, release_collection: collection,
    saved_release_members: [{ member_id: source.member.member_id,
      configuration: { ...source.configuration, directory: 'member', workspace_file: 'workspace.json' } }] };
  function save(value = config) { const bytes = JSON.stringify(value); fs.writeFileSync(file, bytes);
    return { ...authEnv, STORYLINES_COMPARISON_COLLECTION_SHA256: hash(bytes) }; }
  return { rootDirectory, file, base, config, save, source };
}

test('portable pinned collection reaches the actual default private page and GET, but cannot compare', async t => {
  const f = await fixture(t), env = f.save();
  const options = loadOrdinaryAnalysisComparisonCollection(env, f);
  assert.equal(options.savedReleaseMembers[0].configuration.directory, path.join(f.base, 'member'));
  const availability = await createOrdinaryAnalysisComparisonRuntime(options).getAvailability();
  assert.equal(availability.state, 'INSUFFICIENT_ELIGIBLE_DEALS');
  assert.equal(availability.eligible_releases[0].eligible_positive_fact_count, 1);
  assert.equal(availability.eligible_releases[0].release_coverage.status, 'PARTIAL');
  const before = process.cwd(); process.chdir(f.rootDirectory);
  try {
    const page = await loadOrdinaryAnalysisComparisonPage({ req: { headers: { authorization } }, res: response(), env });
    assert.deepEqual(page.props.initialAvailability, availability);
    const handler = createOrdinaryAnalysisComparisonHandler({ env });
    const res = response(); await handler({ method: 'GET', query: {}, headers: { authorization } }, res);
    assert.equal(res.statusCode, 200); assert.deepEqual(res.body, availability);
    assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
    const post = response();
    await handler({ method: 'POST', query: {}, body: {}, headers: { authorization,
      'content-type': 'application/json', origin: 'https://preview.test', host: 'preview.test',
      'x-forwarded-proto': 'https' } }, post);
    assert.equal(post.statusCode, 409);
    const denied = response(); await handler({ method: 'GET', query: {}, headers: {} }, denied);
    assert.equal(denied.statusCode, 401);
  } finally { process.chdir(before); }
});

test('absent selection leaves legacy defaults unchanged; ambiguous or malformed settings refuse', async t => {
  assert.equal(loadOrdinaryAnalysisComparisonCollection({}), null);
  assert.equal(loadOrdinaryAnalysisComparisonCollection({ STORYLINES_COMPARISON_PACKAGE_SHA256: 'a'.repeat(64) }), null);
  const f = await fixture(t), env = f.save();
  for (const patch of [{ STORYLINES_COMPARISON_COLLECTION_SHA256: 'bad' },
    { STORYLINES_COMPARISON_COLLECTION_PATH: f.file },
    { STORYLINES_COMPARISON_PACKAGE_SHA256: 'a'.repeat(64) },
    { STORYLINES_COMPARISON_PACKAGE_PATH: f.file }]) {
    assert.throws(() => loadOrdinaryAnalysisComparisonCollection({ ...env, ...patch }, f), /CONFIG_INVALID/);
  }
  fs.appendFileSync(f.file, ' ');
  assert.throws(() => loadOrdinaryAnalysisComparisonCollection(env, f), /CONFIG_INVALID/);
  fs.unlinkSync(f.file);
  assert.throws(() => loadOrdinaryAnalysisComparisonCollection(env, f), /CONFIG_INVALID/);
});

test('configuration identities, member count and all portable path escapes refuse', async t => {
  const f = await fixture(t);
  for (const change of [value => { value.collection_id = 'changed'; },
    value => { value.release_collection.search_index.version = 'changed'; },
    value => { value.saved_release_members[0].member_id = 'changed'; },
    value => { value.saved_release_members.push(value.saved_release_members[0]); },
    value => { value.extra = true; }]) {
    const value = structuredClone(f.config); change(value);
    assert.throws(() => loadOrdinaryAnalysisComparisonCollection(f.save(value), f), /CONFIG_INVALID/);
  }
  for (const field of ['directory', 'workspace_file']) {
    for (const unsafe of ['../outside', '/tmp/outside', 'member/../workspace.json', 'member\\..\\workspace.json', './member', 'member//nested']) {
      const value = structuredClone(f.config); value.saved_release_members[0].configuration[field] = unsafe;
      assert.throws(() => loadOrdinaryAnalysisComparisonCollection(f.save(value), f), /CONFIG_INVALID/);
    }
  }
});

test('linked configuration, member directories, workspace and source bundle are refused', async t => {
  const f = await fixture(t);
  fs.symlinkSync('member', path.join(f.base, 'linked-member'));
  fs.symlinkSync('workspace.json', path.join(f.base, 'linked-workspace.json'));
  for (const [field, value] of [['directory', 'linked-member'], ['workspace_file', 'linked-workspace.json']]) {
    const changed = structuredClone(f.config); changed.saved_release_members[0].configuration[field] = value;
    assert.throws(() => loadOrdinaryAnalysisComparisonCollection(f.save(changed), f), /CONFIG_INVALID/);
  }
  const env = f.save();
  const real = path.join(f.base, 'actual-config.json'); fs.renameSync(f.file, real); fs.symlinkSync(real, f.file);
  assert.throws(() => loadOrdinaryAnalysisComparisonCollection(env, f), /CONFIG_INVALID/);
  fs.unlinkSync(f.file); fs.renameSync(real, f.file);
  const source = path.join(f.base, 'member/local-source-bundle.json');
  fs.renameSync(source, `${source}.saved`); fs.symlinkSync(`${source}.saved`, source);
  assert.throws(() => loadOrdinaryAnalysisComparisonCollection(env, f), /CONFIG_INVALID/);
  fs.unlinkSync(source); fs.renameSync(`${source}.saved`, source);
  fs.renameSync(f.base, `${f.base}-saved`); fs.symlinkSync(`${f.base}-saved`, f.base);
  assert.throws(() => loadOrdinaryAnalysisComparisonCollection(env, f), /CONFIG_INVALID/);
});

test('configured availability rechecks original bytes and does not treat a resealed index as evidence', async t => {
  const f = await fixture(t), env = f.save();
  const runtime = createOrdinaryAnalysisComparisonRuntime(loadOrdinaryAnalysisComparisonCollection(env, f));
  const alteredRelease = structuredClone(f.source.release);
  alteredRelease.facts[0].lead = 'Changed indexed wording';
  const alteredCollection = createOrdinaryAnalysisReleaseCollection({ name: 'One checked synthetic deal',
    version: '1', search_index_version: '1', releases: [alteredRelease] });
  const alteredEnv = f.save({ ...f.config, release_collection: alteredCollection,
    collection_id: alteredCollection.collection_id });
  const alteredRuntime = createOrdinaryAnalysisComparisonRuntime(loadOrdinaryAnalysisComparisonCollection(alteredEnv, f));
  await assert.rejects(alteredRuntime.getAvailability(), /BINDING_INVALID/);
  f.save();
  fs.appendFileSync(path.join(f.base, 'workspace.json'), ' ');
  await assert.rejects(runtime.getAvailability(), /FILE_CHANGED/);
  const before = process.cwd(); process.chdir(f.rootDirectory);
  try {
    const handler = createOrdinaryAnalysisComparisonHandler({ env });
    const res = response(); await handler({ method: 'GET', query: {}, headers: { authorization } }, res);
    assert.equal(res.statusCode, 503); assert.deepEqual(res.body, { error: 'analysis_comparison_unavailable' });
  } finally { process.chdir(before); }
});
