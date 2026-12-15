'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { savedReleaseFixture } = require('./helpers/saved-release-comparison-fixture');
const { createOrdinaryAnalysisReleaseCollection } = require('../lib/storylines/ordinary-analysis-comparison');
const { prepareCompiledComparisonAvailability } = require('../lib/server/prepare-compiled-comparison-availability');
const { loadCompiledComparisonAvailability, createCompiledComparisonAvailabilityRuntime }
  = require('../lib/server/compiled-comparison-availability');
const { createOrdinaryAnalysisComparisonRuntime, loadOrdinaryAnalysisComparisonCollection }
  = require('../lib/server/ordinary-analysis-comparison-runtime');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const repository = path.resolve(__dirname, '..');
const configPath = 'server-data/ordinary-analysis-comparison/release-collection.json';
function temporary(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compiled-comparison-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root;
}
function savePackage(rootDirectory, value) {
  const relative = 'compiled.json', bytes = JSON.stringify(value);
  fs.writeFileSync(path.join(rootDirectory, relative), bytes);
  return { rootDirectory, compiled: { path: relative, sha256: hash(bytes) } };
}
function reseal(value) {
  const { package_id: omitted, ...body } = value;
  return { ...body, package_id: contentId('compiled-comparison-availability', body) };
}
async function fixture(t) {
  const original = await savedReleaseFixture(t), rootDirectory = temporary(t);
  const base = path.dirname(path.join(rootDirectory, configPath)); fs.mkdirSync(base, { recursive: true });
  fs.cpSync(original.configuration.directory, path.join(base, 'source'), { recursive: true });
  fs.copyFileSync(original.configuration.workspace_file, path.join(base, 'workspace.json'));
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'One checked test deal', version: '1',
    search_index_version: '1', releases: [original.release] });
  const config = { schema: 'storylines-ordinary-analysis-comparison-collection-config/1.0.0',
    collection_id: collection.collection_id, release_collection: collection,
    saved_release_members: [{ member_id: original.member.member_id, configuration: { ...original.configuration,
      directory: 'source', workspace_file: 'workspace.json' } }] };
  const bytes = JSON.stringify(config); fs.writeFileSync(path.join(rootDirectory, configPath), bytes);
  const configSha256 = hash(bytes);
  const value = await prepareCompiledComparisonAvailability({ rootDirectory, configSha256 });
  return { rootDirectory, configSha256, value, config, options: savePackage(rootDirectory, value) };
}

test('compiled one-member availability equals full verification, remains disabled and labels limited scope', async t => {
  const f = await fixture(t);
  const dynamic = createOrdinaryAnalysisComparisonRuntime(loadOrdinaryAnalysisComparisonCollection({
    STORYLINES_COMPARISON_COLLECTION_SHA256: f.configSha256 }, { rootDirectory: f.rootDirectory }));
  const runtime = createCompiledComparisonAvailabilityRuntime(f.options);
  assert.deepEqual(runtime.getAvailability(), await dynamic.getAvailability());
  assert(Object.isFrozen(runtime.getAvailability().eligible_releases[0]));
  assert.equal(runtime.getAvailability().comparison_enabled, false);
  await assert.rejects(runtime.compare({}), /NOT_AVAILABLE/);
  await assert.rejects(runtime.readSaved({}), /QUERY_INVALID/);
  const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
  const previousCss = require.extensions['.css'];
  require.extensions['.css'] = loaded => { loaded.exports = {}; };
  let OrdinaryAnalysisComparison;
  try { ({ OrdinaryAnalysisComparison } = require('../components/storylines/OrdinaryAnalysisComparison')); }
  finally { if (previousCss) require.extensions['.css'] = previousCss; else delete require.extensions['.css']; }
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisComparison,
    { initialAvailability: runtime.getAvailability() }));
  assert.match(html, /Selected source processing: partial/);
  assert.match(html, /does not mean the reviewed facts cover the complete deal history/);
  assert.doesNotMatch(html, /<form|<button|Source coverage: complete|workspace_file|provider|reviewer_id/);
  const selectedComplete = structuredClone(runtime.getAvailability());
  selectedComplete.eligible_releases[0].release_coverage.status = 'COMPLETE';
  const completeHtml = renderToStaticMarkup(React.createElement(OrdinaryAnalysisComparison,
    { initialAvailability: selectedComplete }));
  assert.match(completeHtml, /Selected source processing: complete/);
  assert.match(completeHtml, /does not mean the reviewed facts cover the complete deal history/);
});

test('each retained file is rechecked after a warm read, including configuration and membership', async t => {
  const f = await fixture(t), runtime = createCompiledComparisonAvailabilityRuntime(f.options);
  runtime.getAvailability();
  for (const row of f.value.inputs) {
    const file = path.join(f.rootDirectory, row.path), original = fs.readFileSync(file);
    fs.appendFileSync(file, ' '); assert.throws(() => runtime.getAvailability(), /INPUT_CHANGED/);
    fs.writeFileSync(file, original); assert.deepEqual(runtime.getAvailability(), f.value.availability);
  }
  for (const mutate of [config => { config.collection_id = 'changed'; },
    config => { config.saved_release_members[0].member_id = 'changed'; }]) {
    const config = structuredClone(f.config); mutate(config);
    fs.writeFileSync(path.join(f.rootDirectory, configPath), JSON.stringify(config));
    assert.throws(() => runtime.getAvailability(), /INPUT_CHANGED/);
    await assert.rejects(prepareCompiledComparisonAvailability({ rootDirectory: f.rootDirectory,
      configSha256: hash(JSON.stringify(config)) }), /CONFIG_INVALID/);
  }
});

test('added analysis or combined source, source symlinks and escaped package paths refuse', async t => {
  const f = await fixture(t);
  for (const absent of f.value.absent_paths) {
    const target = path.join(f.rootDirectory, absent);
    if (absent.endsWith('/analysis')) fs.mkdirSync(target); else fs.writeFileSync(target, '{}');
    assert.throws(() => loadCompiledComparisonAvailability(f.options), /INPUT_CHANGED/);
    await assert.rejects(prepareCompiledComparisonAvailability({ rootDirectory: f.rootDirectory,
      configSha256: f.configSha256 }), /INPUT_CHANGED/);
    if (absent.endsWith('/analysis')) fs.rmdirSync(target); else fs.unlinkSync(target);
  }
  const source = path.join(f.rootDirectory, f.value.inputs.find(row => row.path.endsWith('local-source-bundle.json')).path);
  fs.renameSync(source, `${source}.original`); fs.symlinkSync(`${source}.original`, source);
  assert.throws(() => loadCompiledComparisonAvailability(f.options), /SYMLINK_REFUSED/);
  fs.unlinkSync(source); fs.renameSync(`${source}.original`, source);
  assert.throws(() => loadCompiledComparisonAvailability({ ...f.options,
    compiled: { ...f.options.compiled, path: '../compiled.json' } }), /PATH_INVALID/);
});

test('package, compiler version, promoted status and rebound public identities refuse', async t => {
  const f = await fixture(t);
  fs.appendFileSync(path.join(f.rootDirectory, 'compiled.json'), ' ');
  assert.throws(() => loadCompiledComparisonAvailability(f.options), /PACKAGE_CHANGED/);
  for (const change of [value => { value.compiler_version = 'next'; },
    value => { value.availability.state = 'READY'; value.availability.comparison_enabled = true; },
    value => { value.availability.collection_id = `ordinary-analysis-release-collection:${'a'.repeat(64)}`; },
    value => { value.availability.eligible_releases[0].saved_release_member_id = `saved-release-comparison-member:${'a'.repeat(64)}`; },
    value => { value.inputs.pop(); }, value => { value.absent_paths = []; }]) {
    const value = structuredClone(f.value); change(value);
    assert.throws(() => loadCompiledComparisonAvailability(savePackage(f.rootDirectory, reseal(value))),
      /VERSION_INVALID|AVAILABILITY_INVALID|BINDING_INVALID|INPUTS_INVALID/);
  }
});

test('lightweight serving module does not import extraction or full comparison preparation', () => {
  assert.equal(execFileSync(process.execPath, ['-e', `
    require('./lib/server/compiled-comparison-availability');
    const forbidden = /(?:prepare-compiled-comparison-availability|ordinary-analysis-comparison-runtime|saved-release-comparison-member|phase1a-analysis|codex-cli-model-provider)\\.js$/;
    if (Object.keys(require.cache).some(name => forbidden.test(name))) process.exit(1);
  `], { cwd: repository, encoding: 'utf8' }), '');
});

test('real Metsera package preserves the independently checked one-member result', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/saved-comparison-private-package-20261018')) return;
  const original = path.join(repository, '.extract-runs/saved-comparison-private-package-20261018');
  const receipt = JSON.parse(fs.readFileSync(path.join(original, 'preparation.json')));
  const rootDirectory = temporary(t);
  fs.cpSync(path.join(original, 'server-data'), path.join(rootDirectory, 'server-data'), { recursive: true });
  const start = performance.now();
  const value = await prepareCompiledComparisonAvailability({ rootDirectory, configSha256: receipt.config_sha256 });
  const prepared = performance.now();
  assert.deepEqual(value.availability, receipt.availability);
  const options = savePackage(rootDirectory, value);
  const loadStart = performance.now(), result = loadCompiledComparisonAvailability(options);
  const firstReadMs = performance.now() - loadStart;
  assert.deepEqual(result, receipt.availability);
  const warmStart = performance.now(); assert.deepEqual(loadCompiledComparisonAvailability(options), result);
  t.diagnostic(JSON.stringify({ fullPreparationMs: prepared - start, firstCompiledReadMs: firstReadMs,
    warmCompiledReadMs: performance.now() - warmStart, facts: result.eligible_releases[0].eligible_positive_fact_count }));
});
