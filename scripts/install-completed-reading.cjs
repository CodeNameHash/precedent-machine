'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { gzipSync } = require('node:zlib');
const { loadCompiledRegisteredReadingResolver } = require('../lib/server/compiled-registered-reading');
const { contentId } = require('../lib/storylines/phase0-analysis');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const json = value => Buffer.from(JSON.stringify(value) + '\n');
const selectionOf = value => Object.fromEntries(['selection_kind', 'registration_key', 'transaction_id', 'reading_revision'].map(key => [key, value[key]]));
const REVIEW_FIELDS = ['proposalHistoryReview', 'proposalRecipientReview', 'boardTopicReview', 'boardTimingReview',
  'supplementaryBoardTopicsReview', 'considerationBadgeReview', 'topicHistoryReview', 'contingentScheduleReview',
  'adviceListReview', 'proposalTermCollapseReview', 'meetingDisplayJoinReview'];

function safeFile(root, relative) {
  assert(typeof relative === 'string' && relative && !path.isAbsolute(relative)
    && !relative.includes('\\') && relative.split('/').every(part => part && part !== '.' && part !== '..'), 'PACKAGE_PATH_INVALID');
  let file = fs.realpathSync(root);
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    assert(!fs.lstatSync(file).isSymbolicLink(), 'PACKAGE_SYMLINK_REFUSED');
  }
  assert(fs.statSync(file).isFile(), 'PACKAGE_FILE_REQUIRED');
  return file;
}
function pinned(root, descriptor) {
  assert(descriptor && /^[a-f0-9]{64}$/.test(descriptor.sha256 || ''), 'PACKAGE_PIN_REQUIRED');
  const bytes = fs.readFileSync(safeFile(root, descriptor.path));
  assert.equal(sha(bytes), descriptor.sha256, 'PACKAGE_INPUT_CHANGED');
  return bytes;
}
function verifyReadingReview(review, reading, basis, sourceUnits) {
  assert.equal(review.schema, 'post-ready-reading-source-review/1');
  assert.equal(review.reviewer_kind, 'AGENT_SOURCE_REVIEW');
  assert.equal(review.human_review, 'NOT_REVIEWED');
  assert.equal(review.fact_acceptance, false);
  assert.equal(review.reading_sha256, sha(reading));
  assert.equal(review.basis_sha256, sha(basis));
  assert.equal(review.source_units_sha256, sha(sourceUnits));
  const ids = JSON.parse(reading).draft.events.map(event => event.id);
  assert.deepEqual([...review.event_ids].sort(), [...ids].sort(), 'READING_REVIEW_INCOMPLETE');
  assert.equal(new Set(review.event_ids).size, ids.length);
  assert.deepEqual(review.findings, [], 'READING_REVIEW_FINDINGS');
  assert(typeof review.rationale === 'string' && review.rationale.trim(), 'READING_REVIEW_RATIONALE_REQUIRED');
}
async function verifyInstalledPackage({ repositoryRoot = process.cwd(), descriptor }) {
  const verified = await require('../lib/server/completed-reading-packages').verifyCompletedReadingPackage({ repositoryRoot, descriptor });
  return { ...verified, search: verified.prepared.index };
}
async function installCompletedReading(input) {
  const repositoryRoot = fs.realpathSync(input.repositoryRoot || process.cwd());
  assert(/^[a-z0-9][a-z0-9-]{0,99}$/.test(input.key || ''), 'PACKAGE_KEY_INVALID');
  assert(typeof input.label === 'string' && input.label.trim() && input.label.length <= 200, 'PACKAGE_LABEL_INVALID');
  const registration = JSON.parse(pinned(repositoryRoot, input.registration));
  const compiledBytes = pinned(repositoryRoot, input.compiled), compiled = JSON.parse(compiledBytes);
  const resolver = loadCompiledRegisteredReadingResolver({ directory: repositoryRoot, registration, compiled: input.compiled });
  const selection = selectionOf(registration);
  const resolved = await resolver.resolvePreview(selection);
  const reviewBytes = pinned(repositoryRoot, input.review), reading = pinned(repositoryRoot, input.reading),
    basis = pinned(repositoryRoot, input.basis), sourceUnits = pinned(repositoryRoot, input.sourceUnits);
  verifyReadingReview(JSON.parse(reviewBytes), reading, basis, sourceUnits);
  assert.equal(JSON.parse(reading).revision, registration.reading_revision, 'REVIEW_REVISION_CHANGED');
  assert.deepEqual(JSON.parse(reading).draft, resolved.preview.draft, 'REVIEW_READING_CHANGED');
  assert.deepEqual(JSON.parse(sourceUnits).map(({index, text}) => ({index, text})), resolved.preview.sourceUnits,
    'REVIEW_SOURCES_CHANGED');
  assert.equal(JSON.parse(basis).fact_account.account_id, registration.fact_account_id, 'REVIEW_FACTS_CHANGED');
  const groupingCoverageBytes = input.groupingCoverage ? pinned(repositoryRoot, input.groupingCoverage) : null;
  const parsedBasis=JSON.parse(basis),sourceCollection=parsedBasis.fact_account.source_binding.source_collection;
  let snapshot,canonicalBytes;
  if(sourceCollection){
    assert(Array.isArray(input.sources)&&input.sources.length===2,'PACKAGE_ALL_SOURCES_REQUIRED');
    assert.equal(input.sources[0].sourceDirectory,input.sourceDirectory,'PACKAGE_BASE_SOURCE_CHANGED');
    const loaded=input.sources.map(source=>require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({
      directory:path.resolve(repositoryRoot,source.sourceDirectory)}));
    snapshot=input.sources.map(source=>JSON.parse(pinned(repositoryRoot,source.snapshot)));
    canonicalBytes=require('../lib/server/combined-source-collection').verifySourceBundles({
      binding:parsedBasis.fact_account.source_binding,bundles:loaded,transaction_id:registration.transaction_id}).canonical_bytes;
    require('../lib/server/combined-source-collection').readSourceSnapshots({binding:parsedBasis.fact_account.source_binding,
      snapshot,canonical_bytes:canonicalBytes});
  }else{
    assert(input.sources===undefined,'PACKAGE_UNEXPECTED_SOURCES');
    snapshot=JSON.parse(pinned(repositoryRoot,input.snapshot));
    canonicalBytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({
      directory:path.resolve(repositoryRoot,input.sourceDirectory)}).readCanonicalBytes();
  }
  let prepared = require('./experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch({
    basis: parsedBasis, snapshot,
    grouping_coverage: groupingCoverageBytes ? JSON.parse(groupingCoverageBytes) : null,
    canonical_bytes:canonicalBytes });
  const legacyReviewBytes=input.legacySearchExclusions?pinned(repositoryRoot,input.legacySearchExclusions):null;
  assert.equal(input.legacySearchExclusionSuccessor===true,!!legacyReviewBytes,'PACKAGE_LEGACY_SEARCH_AUTHORITY_REQUIRED');
  const legacyParentPrepared=legacyReviewBytes?prepared:null;
  if(legacyReviewBytes){
    assert(!groupingCoverageBytes,'PACKAGE_LEGACY_SEARCH_SCOPE_INVALID');
    prepared=require('../lib/server/legacy-search-exclusions').applyLegacySearchExclusions({
      parent:legacyParentPrepared,basisBytes:basis,registration,review:JSON.parse(legacyReviewBytes)});
  }
  assert.equal(prepared.index.events.length, resolved.preview.draft.events.length, 'SEARCH_EVENTS_CHANGED');
  const files = new Map([['.extract-runs/compiled.json', compiledBytes], ['registration.json', json(registration)],
    ['source-review.json', reviewBytes], ['reviewed/reading.json', reading], ['reviewed/basis.json', basis],
    ['reviewed/source-units.json', sourceUnits], ['search/preparation.json', json(prepared.preparation)],
    ['search/search-index.json', json(prepared.index)], ['search/semantic-review.json', json(prepared.semantic_review)]]);
  if (groupingCoverageBytes) files.set('search/grouping-coverage.json', groupingCoverageBytes);
  if(legacyReviewBytes){
    files.set('search/legacy-exclusions-review.json',legacyReviewBytes);
    files.set('search/legacy-parent-prepared.json',json(legacyParentPrepared));
  }
  for (const entry of compiled.inputs) {
    const bytes = pinned(repositoryRoot, entry);
    assert.equal(bytes.length, entry.bytes);
    assert(!files.has(entry.path), 'PACKAGE_COPY_COLLISION');
    files.set(entry.path, bytes);
  }
  const metadata = { dealName: input.label, searchAvailable: true, registration,
    compiled: { path: '.extract-runs/compiled.json', sha256: sha(compiledBytes) },
    search: { registration_id: registration.registration_id, reading_revision: registration.reading_revision,
      preparation_id: prepared.preparation.preparation_id, index_id: prepared.index.index_id,
      canonical_sha256: prepared.preparation.basis.canonical_sha256,
      source_count: prepared.index.background_passages.length,
      source_set_sha256: sha(JSON.stringify(prepared.index.background_passages.map(row => ({
        source_index: row.source_index, source_unit_id: row.source_unit_id, text_sha256: sha(row.text) })))) } };
  if (input.artifact) {
    const artifactBytes = pinned(repositoryRoot, input.artifact), artifact = JSON.parse(artifactBytes);
    assert.deepEqual(artifact.compiled, input.compiled, 'ARTIFACT_COMPILED_CHANGED');
    metadata.artifact = Object.fromEntries(REVIEW_FIELDS.filter(key => Object.hasOwn(artifact, key)).map(key => [key, artifact[key]]));
    files.set('reviewed/artifact-location.json', artifactBytes);
  }
  files.set('metadata.json', json(metadata));
  const stored = new Map(), objects = {};
  for (const bytes of files.values()) {
    const hash = sha(bytes);
    if (objects[hash]) continue;
    const compressed = gzipSync(bytes, { level: 9 }), name = `objects/${hash}.json.gz`;
    stored.set(name, compressed);
    objects[hash] = { path: name, encoding: 'gzip', bytes: bytes.length, stored_bytes: compressed.length, sha256: sha(compressed) };
  }
  const body = { schema: 'completed-reading-package/2', key: input.key, label: input.label, registration,
    compiled: metadata.compiled, files: Object.fromEntries([...files].map(([name, bytes]) => [name, sha(bytes)])),
    objects,
    provider_calls: 0, human_review: 'NOT_REVIEWED', fact_acceptance: false };
  const receiptBytes = json({ ...body, receipt_id: contentId('completed-reading-package', body) });
  const descriptor = { key: input.key, label: input.label, selection,
    directory: `server-data/completed-readings/${input.key}/${registration.reading_revision}${groupingCoverageBytes || legacyReviewBytes ? '-s' + sha(receiptBytes).slice(0, 16) : ''}-p2`, receiptSha256: sha(receiptBytes) };
  const output = path.join(repositoryRoot, descriptor.directory);
  if (!fs.existsSync(output)) {
    const parent = path.dirname(output);
    fs.mkdirSync(parent, { recursive: true });
    assert.equal(fs.realpathSync(parent), parent, 'PACKAGE_SYMLINK_REFUSED');
    const staging = path.join(repositoryRoot, '.extract-runs/completed-reading-install-staging');
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    assert.equal(fs.realpathSync(staging), staging, 'PACKAGE_SYMLINK_REFUSED');
    const temporary = fs.mkdtempSync(path.join(staging, 'package-'));
    for (const [name, bytes] of [...stored, ['receipt.json', receiptBytes]]) {
      const target = path.join(temporary, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    }
    fs.renameSync(temporary, output);
  }
  await verifyInstalledPackage({ repositoryRoot, descriptor });
  const packageRuntime = require('../lib/server/completed-reading-packages');
  await packageRuntime.verifyCompletedReadingPackage({ repositoryRoot, descriptor });
  const runtime = await packageRuntime.createCompletedReadingRuntimes({ repositoryRoot, descriptor });
  await runtime.reading.readPage(selection);
  for (const view of ['process', 'documents', 'advisers']) await runtime.reading.demand(selection, {
    mode: 'view', revision: registration.reading_revision, preview_id: registration.preview_id, view });
  const indexFile = path.join(repositoryRoot, 'server-data/completed-reading-packages.json');
  const lockDirectory = path.join(repositoryRoot, '.extract-runs', 'completed-reading-install-lock');
  fs.mkdirSync(lockDirectory, { recursive: true, mode: 0o700 });
  const release = require('../lib/storylines/private-kernel-lock').acquirePrivateKernelLock({
    directory: lockDirectory, name: '.index.kernel-lock', legacy_name: '.index-lock' });
  try {
    const latest = fs.existsSync(indexFile) ? read(safeFile(repositoryRoot, 'server-data/completed-reading-packages.json'))
      : { schema: 'completed-reading-packages/1', packages: [] };
    assert.equal(latest.schema, 'completed-reading-packages/1');
    packageRuntime.validatePackageDescriptors(latest.packages);
    const prior = latest.packages.find(row => row.key === descriptor.key);
    if(legacyReviewBytes)assert(prior,'PACKAGE_LEGACY_SEARCH_PARENT_REQUIRED');
    const migration = prior && !isDeepStrictEqual(prior, descriptor);
    const legacyDirectory = descriptor.directory.replace(/-p2$/, '');
    const superseded = migration ? prior : input.supersedesReceiptSha256 && fs.existsSync(path.join(repositoryRoot, legacyDirectory))
      ? { ...descriptor, directory: legacyDirectory, receiptSha256: input.supersedesReceiptSha256 } : null;
    let archive = null;
    if (superseded) {
      assert.equal(input.supersedesReceiptSha256, superseded.receiptSha256, 'PACKAGE_KEY_ALREADY_REGISTERED');
      if (input.undatedPriceCorrectionSuccessor === true) {
        require('../lib/server/cougar-undated-price-correction').verifyPackageSuccessor({
          prior:superseded,next:descriptor,basis:JSON.parse(basis),coverage:JSON.parse(groupingCoverageBytes)});
      } else assert.deepEqual(superseded.selection, descriptor.selection, 'PACKAGE_MIGRATION_SELECTION_CHANGED');
      const verifiedPrior = await verifyInstalledPackage({ repositoryRoot, descriptor: superseded });
      if (input.undatedPriceCorrectionSuccessor === true) {
        assert.equal(input.searchEligibilitySuccessor,undefined);
        assert.equal(verifiedPrior.receipt.schema,'completed-reading-package/2');
      } else if (input.legacySearchExclusionSuccessor === true) {
        assert(legacyReviewBytes&&!groupingCoverageBytes,'PACKAGE_LEGACY_SEARCH_SCOPE_INVALID');
        assert.equal(input.searchEligibilitySuccessor,undefined);
        assert.equal(JSON.parse(legacyReviewBytes).parent_receipt_sha256,superseded.receiptSha256,'PACKAGE_LEGACY_SEARCH_PARENT_CHANGED');
        assert.equal(verifiedPrior.receipt.schema,'completed-reading-package/2');
        const unchanged=values=>Object.fromEntries(Object.entries(values).filter(([name])=>!name.startsWith('search/')&&name!=='metadata.json'));
        assert.deepEqual(unchanged(verifiedPrior.receipt.files),unchanged(body.files),'PACKAGE_SEARCH_SUCCESSOR_READING_CHANGED');
        assert.deepEqual(verifiedPrior.receipt.registration,registration);
        assert.deepEqual(verifiedPrior.search,legacyParentPrepared.index,'PACKAGE_LEGACY_SEARCH_PARENT_CHANGED');
      } else if (input.searchEligibilitySuccessor === true) {
        assert(groupingCoverageBytes, 'PACKAGE_SEARCH_SUCCESSOR_COVERAGE_REQUIRED');
        assert.equal(verifiedPrior.receipt.schema, 'completed-reading-package/2');
        const unchanged = values => Object.fromEntries(Object.entries(values).filter(([name]) => !name.startsWith('search/') && name !== 'metadata.json'));
        assert.deepEqual(unchanged(verifiedPrior.receipt.files), unchanged(body.files), 'PACKAGE_SEARCH_SUCCESSOR_READING_CHANGED');
        assert.deepEqual(verifiedPrior.receipt.registration, registration);
        require('../lib/server/grouping-search-eligibility').verifySearchEligibilitySuccessor(verifiedPrior.search, prepared.index);
      } else {
        assert.equal(verifiedPrior.receipt.schema, 'completed-reading-package/1', 'PACKAGE_MIGRATION_VERSION_INVALID');
        assert.deepEqual(verifiedPrior.receipt.files, body.files, 'PACKAGE_MIGRATION_CONTENT_CHANGED');
      }
      archive = path.join(repositoryRoot, '.extract-runs/completed-reading-package-archives', superseded.receiptSha256);
      fs.mkdirSync(path.dirname(archive), { recursive: true });
      assert(!fs.existsSync(archive), 'PACKAGE_ARCHIVE_EXISTS');
    }
    const sizes = directory => fs.readdirSync(directory, { withFileTypes: true }).reduce((sum, entry) => {
      const filename = path.join(directory, entry.name);
      assert(!entry.isSymbolicLink(), 'PACKAGE_SYMLINK_REFUSED');
      if (superseded && filename === path.join(repositoryRoot, superseded.directory)) return sum;
      return sum + (entry.isDirectory() ? sizes(filename) : fs.statSync(filename).size);
    }, 0);
    assert(sizes(path.join(repositoryRoot, 'server-data')) <= 150000000, 'PACKAGE_DEPLOYMENT_DATA_BUDGET_EXCEEDED');
    if (!prior || migration) {
      const packages = [...latest.packages.filter(row => row.key !== descriptor.key), descriptor];
      packageRuntime.validatePackageDescriptors(packages);
      const temporary = path.join(lockDirectory, `index-${process.pid}-${Date.now()}.json`);
      fs.writeFileSync(temporary, json({ ...latest, packages }), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, indexFile);
    }
    if (superseded) fs.renameSync(path.join(repositoryRoot, superseded.directory), archive);
  } finally { release(); }
  return descriptor;
}
module.exports = { installCompletedReading, verifyInstalledPackage, verifyReadingReview, sha };
if (require.main === module) installCompletedReading(read(process.argv[2]))
  .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
