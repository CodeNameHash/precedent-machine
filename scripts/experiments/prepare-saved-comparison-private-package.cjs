'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { performance } = require('node:perf_hooks');
const narrativePackage = require('./prepare-saved-narrative-private-package.cjs');
const { prepareSavedReleaseComparisonMember, projectSavedReleaseComparisonMember }
  = require('../../lib/server/saved-release-comparison-member');
const { createOrdinaryAnalysisReleaseCollection, prepareOrdinaryAnalysisCollectionComparison }
  = require('../../lib/storylines/ordinary-analysis-comparison');
const { loadOrdinaryAnalysisComparisonCollection, createOrdinaryAnalysisComparisonRuntime,
  COMPARISON_COLLECTION_RELATIVE_PATH } = require('../../lib/server/ordinary-analysis-comparison-runtime');
const { decodeOrdinaryAnalysisComparisonAvailability } = require('../../lib/client/ordinary-analysis-comparison');
const root = path.resolve(__dirname, '../..');
const destination = path.join(root, '.extract-runs/saved-comparison-private-package-20261018');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function prepare() {
  if (fs.existsSync(destination)) throw Error('SAVED_COMPARISON_PACKAGE_EXISTS');
  const original = narrativePackage.configuration(narrativePackage.destination).release;
  const sources = [
    { file: path.join(original.directory, 'local-source-bundle.json'), target: 'source/local-source-bundle.json',
      sha256: original.binding.source_bundle_sha256 },
    { file: original.workspace_file, target: 'workspace.json', sha256: original.binding.workspace_sha256 }
  ].map(row => {
    const stat = fs.lstatSync(row.file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('SAVED_COMPARISON_SOURCE_UNSAFE');
    const bytes = fs.readFileSync(row.file);
    if (sha(bytes) !== row.sha256) throw Error('SAVED_COMPARISON_SOURCE_CHANGED');
    return { ...row, bytes };
  });
  fs.mkdirSync(destination, { mode: 0o700 });
  const base = path.join(destination, path.dirname(COMPARISON_COLLECTION_RELATIVE_PATH));
  fs.mkdirSync(path.join(base, 'source'), { recursive: true, mode: 0o700 });
  for (const row of sources) fs.writeFileSync(path.join(base, row.target), row.bytes, { flag: 'wx', mode: 0o600 });
  const configuration = { ...original, directory: path.join(base, 'source'),
    workspace_file: path.join(base, 'workspace.json') };
  const start = performance.now();
  const member = await prepareSavedReleaseComparisonMember(configuration);
  const release = projectSavedReleaseComparisonMember(member);
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Reviewed deal histories',
    version: '2026-10-18.1', search_index_version: '2026-10-18.1', releases: [release] });
  const readiness = prepareOrdinaryAnalysisCollectionComparison({ collection, collection_id: collection.collection_id });
  if (readiness.state !== 'INSUFFICIENT_ELIGIBLE_DEALS' || readiness.comparison_enabled
    || readiness.comparison_package !== null || readiness.eligible_deal_count !== 1) throw Error('SAVED_COMPARISON_READINESS_INVALID');
  const config = { schema: 'storylines-ordinary-analysis-comparison-collection-config/1.0.0',
    collection_id: collection.collection_id, release_collection: collection,
    saved_release_members: [{ member_id: member.member_id, configuration: {
      ...configuration, directory: 'source', workspace_file: 'workspace.json'
    } }] };
  const bytes = Buffer.from(JSON.stringify(config) + '\n');
  fs.writeFileSync(path.join(destination, COMPARISON_COLLECTION_RELATIVE_PATH), bytes, { flag: 'wx', mode: 0o600 });
  const config_sha256 = sha(bytes);
  const loaded = loadOrdinaryAnalysisComparisonCollection({ STORYLINES_COMPARISON_COLLECTION_SHA256: config_sha256 },
    { rootDirectory: destination });
  if (!isDeepStrictEqual(loaded.releaseCollection, collection)) throw Error('SAVED_COMPARISON_COLLECTION_MISMATCH');
  const runtime = createOrdinaryAnalysisComparisonRuntime(loaded);
  const availability = decodeOrdinaryAnalysisComparisonAvailability(await runtime.getAvailability());
  if (availability.comparison_enabled || availability.corpus_read_scope !== null
    || availability.eligible_releases.length !== 1
    || availability.eligible_releases[0].eligible_positive_fact_count !== 3
    || availability.collection_id !== collection.collection_id) throw Error('SAVED_COMPARISON_AVAILABILITY_INVALID');
  let refused = false;
  try { await runtime.compare({}); } catch (error) { refused = /NOT_AVAILABLE$/.test(error.message); }
  if (!refused) throw Error('SAVED_COMPARISON_ENABLED');
  for (const row of sources) if (sha(fs.readFileSync(row.file)) !== row.sha256) throw Error('SAVED_COMPARISON_ORIGINAL_CHANGED');
  const files = [...sources.map(row => ({ path: `${path.dirname(COMPARISON_COLLECTION_RELATIVE_PATH)}/${row.target}`,
    bytes: row.bytes.length, sha256: row.sha256 })),
  { path: COMPARISON_COLLECTION_RELATIVE_PATH, bytes: bytes.length, sha256: config_sha256 }];
  const receipt = { schema: 'saved-comparison-private-package/1', config_sha256,
    collection_id: collection.collection_id, search_index_id: collection.search_index.search_index_id,
    availability, compare_refused: true, originals_unchanged: true, provider_calls: 0,
    publication: false, files, total_bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    preparation_and_verification_ms: performance.now() - start };
  fs.writeFileSync(path.join(destination, 'preparation.json'), JSON.stringify(receipt, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  return receipt;
}
module.exports = { prepare, destination };
if (require.main === module) prepare().then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
