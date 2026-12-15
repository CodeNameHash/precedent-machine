'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { prepareSavedReleaseComparisonMember }
  = require('../lib/server/saved-release-comparison-member');

const directory = path.resolve(__dirname,
  '../.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
const workspaceFile = path.resolve(__dirname, '../.extract-runs/phase1c-preview-parent-v9.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function config() {
  return { directory, workspace_file: workspaceFile,
    scope_key: 'metsera-original-reviewed', label: 'Metsera / Pfizer, original reviewed facts',
    binding: {
      workspace_sha256: 'fe5170fca373c140db3a758bcaa99db3c942ae37bcfc070eddbef981316942b3',
      source_bundle_sha256: '9395f41fac88e2abc6e6960eeec2a696b9e4e7e09024eeed585bd0f1827d9868',
      source_bundle_id: 'local-source-bundle:e4c501cc4256b56c47bdd87f9adad901f905dd9df097b6c8393ad91f04a7aebb',
      analysis_run_id: 'analysis-run:60b2f2b91548019c4e11ce1ae55dfdd1cf1118396650eb676f300878027de49a',
      analysis_snapshot_id: 'analysis-snapshot:a2aa67e075946bd863844d8f3756cd6bc1c6c87dc820ec99f0616e25955f60e6',
      transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
      storyline_release_id: 'storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa',
      background_section_id: 'background-section:13a112080c84c9ee0d7ea5e18a8c2e4baffc286fff7b03c7b16640b279ea16a2'
    } };
}

test('original reviewed release supplies three exact facts and canonical evidence, without a job', async (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const options = config(), before = structuredClone(options);
  const workspaceBefore = fs.readFileSync(workspaceFile);
  const sourceBefore = fs.readFileSync(path.join(directory, 'local-source-bundle.json'));
  const member = await prepareSavedReleaseComparisonMember(options);
  const original = JSON.parse(fs.readFileSync(path.join(directory, 'narrative-input.json')));
  assert.equal(member.member_kind, 'SAVED_RELEASE');
  assert.equal(member.state, 'PREPARED_MEMBER_ONLY');
  assert.equal(member.facts.length, 3);
  assert.deepEqual(member.facts, original.facts);
  assert.deepEqual(member.evidence, original.evidence);
  assert.deepEqual(member.limitations, original.limitations);
  assert.deepEqual(member.eligible_positive_fact_ids, original.facts.map(row => row.revision_id));
  assert.deepEqual(member.background_scope.excluded_positive_fact_ids, []);
  assert.equal(member.background_scope.whole_filing_complete, false);
  assert.equal(member.acceptance_changed, false);
  assert.equal(member.publication, false);
  assert.doesNotMatch(JSON.stringify(member), /ordinary_analysis_job_id|event_href|source_links|comparison_enabled|MACHINE_QUALIFIED/);
  const { member_id, ...body } = member;
  assert.equal(member_id, contentId('saved-release-comparison-member', body));
  assert(Object.isFrozen(member.facts[0].value));
  assert.throws(() => { member.binding.analysis_run_id = 'changed'; }, TypeError);
  assert.deepEqual(options, before);
  assert.deepEqual(fs.readFileSync(workspaceFile), workspaceBefore);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'local-source-bundle.json')), sourceBefore);
});

test('every trusted source/release binding is checked, not replaced with the current job', async () => {
  for (const key of Object.keys(config().binding)) {
    const options = config();
    options.binding[key] = options.binding[key].replace(/[a-f0-9]{64}$/, 'f'.repeat(64));
    await assert.rejects(prepareSavedReleaseComparisonMember(options));
  }
});

test('configuration rejects extra job identity, accessors and relative paths', async () => {
  const withJob = config(); withJob.binding.ordinary_analysis_job_id = 'invented';
  const getter = config();
  Object.defineProperty(getter.binding, 'workspace_sha256', { enumerable: true,
    get() { throw Error('MUST_NOT_EXECUTE'); } });
  for (const options of [withJob, getter, { ...config(), scope_key: 123 },
    { ...config(), label: 'Control\u007f' }, { ...config(), directory: '.' },
    { ...config(), workspace_file: 'workspace.json' }]) {
    await assert.rejects(prepareSavedReleaseComparisonMember(options), /CONFIG_INVALID/);
  }
});

test('changed workspace bytes and resealed unsupported accepted values refuse', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-release-member-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const file = path.join(temporary, 'workspace.json');
  const workspace = JSON.parse(fs.readFileSync(workspaceFile));
  const snapshot = Object.values(workspace.state.reviewed_snapshots)
    .find(row => row.accepted_revisions?.length);
  snapshot.accepted_revisions[0].value = { fabricated: 'not accepted in this immutable release' };
  const bytes = Buffer.from(JSON.stringify(workspace));
  fs.writeFileSync(file, bytes);
  const options = { ...config(), workspace_file: file };
  await assert.rejects(prepareSavedReleaseComparisonMember(options), /FILE_CHANGED/);
  options.binding.workspace_sha256 = hash(bytes);
  await assert.rejects(prepareSavedReleaseComparisonMember(options), /READ_SCOPE_/);
});

test('changed source bytes refuse even if a caller supplies their new file hash', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-release-member-source-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const source = JSON.parse(fs.readFileSync(path.join(directory, 'local-source-bundle.json')));
  const canonical = Buffer.from(source.package_document.canonical_utf8_base64, 'base64');
  canonical[150000] ^= 1;
  source.package_document.canonical_utf8_base64 = canonical.toString('base64');
  const bytes = Buffer.from(JSON.stringify(source));
  fs.writeFileSync(path.join(temporary, 'local-source-bundle.json'), bytes);
  const options = { ...config(), directory: temporary };
  options.binding.source_bundle_sha256 = hash(bytes);
  await assert.rejects(prepareSavedReleaseComparisonMember(options), /SOURCE|BUNDLE|CANONICAL/);
});

test('a prepared saved member is not silently accepted as an ordinary job-backed comparison', async (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { createOrdinaryAnalysisReleaseCollection }
    = require('../lib/storylines/ordinary-analysis-comparison');
  const member = await prepareSavedReleaseComparisonMember(config());
  assert.throws(() => createOrdinaryAnalysisReleaseCollection({
    name: 'Not an enabled comparison', version: '1', search_index_version: '1',
    releases: [member] }), /ORDINARY_ANALYSIS_COMPARISON_/);
});

test('the actual Metsera member can be indexed but one eligible deal still cannot enable comparison', async (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { projectSavedReleaseComparisonMember } = require('../lib/server/saved-release-comparison-member');
  const { createOrdinaryAnalysisReleaseCollection, prepareOrdinaryAnalysisCollectionComparison }
    = require('../lib/storylines/ordinary-analysis-comparison');
  const member = await prepareSavedReleaseComparisonMember(config());
  const release = projectSavedReleaseComparisonMember(member);
  assert.equal(release.facts.length, 3);
  assert.deepEqual(new Set(release.facts.map(row => row.record_id)), new Set(member.eligible_positive_fact_ids));
  assert(release.facts.every(row => row.source_links.every(link => member.evidence.some(evidence =>
    JSON.stringify(evidence) === JSON.stringify(link.evidence)))));
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Original reviewed facts',
    version: '1', search_index_version: '1', releases: [release] });
  const result = prepareOrdinaryAnalysisCollectionComparison({ collection, collection_id: collection.collection_id });
  assert.equal(result.state, 'INSUFFICIENT_ELIGIBLE_DEALS');
  assert.equal(result.eligible_deal_count, 1);
  assert.equal(result.comparison_enabled, false);
  assert.equal(result.comparison_package, null);
});

test('real one-member availability retains coverage and refuses comparison and changed saved bytes', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { projectSavedReleaseComparisonMember } = require('../lib/server/saved-release-comparison-member');
  const { createOrdinaryAnalysisReleaseCollection } = require('../lib/storylines/ordinary-analysis-comparison');
  const { createOrdinaryAnalysisComparisonRuntime } = require('../lib/server/ordinary-analysis-comparison-runtime');
  const { decodeOrdinaryAnalysisComparisonAvailability, compareOrdinaryAnalyses }
    = require('../lib/client/ordinary-analysis-comparison');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  require.extensions['.css'] = module => { module.exports = {}; };
  const { OrdinaryAnalysisComparison } = require('../components/storylines/OrdinaryAnalysisComparison');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'one-release-availability-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const file = path.join(temporary, 'workspace.json');
  fs.copyFileSync(workspaceFile, file);
  const configuration = { ...config(), workspace_file: file };
  const member = await prepareSavedReleaseComparisonMember(configuration);
  const release = projectSavedReleaseComparisonMember(member);
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Original reviewed facts',
    version: '1', search_index_version: '1', releases: [release] });
  const options = { releaseCollection: collection, collectionId: collection.collection_id,
    savedReleaseMembers: [{ member_id: member.member_id, configuration }] };
  const runtime = createOrdinaryAnalysisComparisonRuntime(options);
  const availability = decodeOrdinaryAnalysisComparisonAvailability(await runtime.getAvailability());
  assert.equal(availability.state, 'INSUFFICIENT_ELIGIBLE_DEALS');
  assert.equal(availability.corpus_read_scope, null);
  assert.equal(availability.eligible_releases[0].eligible_positive_fact_count, 3);
  assert.deepEqual(availability.eligible_releases[0].release_coverage, release.release_coverage);
  assert.equal(availability.collection_id, collection.collection_id);
  await assert.rejects(runtime.compare({}), /NOT_AVAILABLE/);
  await assert.rejects(compareOrdinaryAnalyses({ query: {}, availability,
    fetcher: () => { throw Error('NO_REQUEST'); } }), /INVALID/);
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisComparison,
    { initialAvailability: availability }));
  assert.match(html, /One deal is eligible/);
  assert.match(html, /3 eligible reviewed facts/);
  assert.match(html, /Selected source processing: complete/);
  assert.match(html, /does not mean the reviewed facts cover the complete deal history/);
  assert.doesNotMatch(html, /Source coverage: complete/);
  assert.doesNotMatch(html, /<form|<button|workspace_file|\/tmp\//);
  for (const patch of [{ comparison_enabled: true }, { corpus_read_scope: { corpus_scope_id: 'fake' } },
    { eligible_releases: [] }, { missing_inputs: [] }]) {
    assert.throws(() => decodeOrdinaryAnalysisComparisonAvailability({ ...availability, ...patch }));
  }
  const changed = structuredClone(collection); changed.search_index.version = 'changed';
  assert.throws(() => createOrdinaryAnalysisComparisonRuntime({ ...options, releaseCollection: changed }));
  assert.throws(() => createOrdinaryAnalysisComparisonRuntime({ ...options, collectionId: 'changed' }));
  fs.appendFileSync(file, '\n');
  await assert.rejects(runtime.getAvailability(), /FILE_CHANGED/);
});
