'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { gunzipSync } = require('node:zlib');
const { installCompletedReading, sha } = require('./install-completed-reading.cjs');
async function rebuild({ key, coverageFile, legacyReviewFile, legacySnapshotFile, repositoryRoot = process.cwd() }) {
  const descriptors = require('../lib/server/completed-reading-packages').loadCompletedPackageDescriptors({ repositoryRoot });
  const prior = descriptors.find(row => row.key === key); assert(prior, 'PACKAGE_NOT_FOUND');
  const verified = await require('../lib/server/completed-reading-packages').verifyCompletedReadingPackage({ repositoryRoot, descriptor: prior });
  assert.equal(verified.receipt.schema, 'completed-reading-package/2');
  const bytes = name => gunzipSync(fs.readFileSync(path.join(repositoryRoot, prior.directory,
    verified.receipt.objects[verified.receipt.files[name]].path)));
  const basis = JSON.parse(bytes('reviewed/basis.json'));
  assert(!!coverageFile!==!!legacyReviewFile,'EXACTLY_ONE_SEARCH_REVIEW_REQUIRED');
  const legacyReview=legacyReviewFile?JSON.parse(fs.readFileSync(path.resolve(repositoryRoot,legacyReviewFile))):null;
  const coverage=coverageFile?JSON.parse(fs.readFileSync(path.resolve(repositoryRoot,coverageFile))):null;
  const eligibility=coverage?require('../lib/server/grouping-search-eligibility').groupingSearchEligibility({ ...basis, grouping_coverage: coverage }):null;
  if(legacyReview)assert.equal(legacyReview.parent_receipt_sha256,prior.receiptSha256,'LEGACY_SEARCH_PARENT_CHANGED');
  const held = new Set((eligibility?.held_record_refs||legacyReview.entries.map(row=>row.record_ref)).map(ref => ref.record_id));
  const exposed = verified.prepared.index.records.filter(row => held.has(row.record_ref.record_id) && row.coded_search_eligible);
  if (!exposed.length) return { state: 'UNCHANGED_NO_EXPOSED_HELD_RECORDS', descriptor: prior };
  const directory = path.join(repositoryRoot, '.extract-runs/search-eligibility-successors', key, prior.receiptSha256);
  fs.mkdirSync(directory, { recursive: true });
  const pin = filename => ({ path: path.relative(repositoryRoot, filename), sha256: sha(fs.readFileSync(filename)) });
  const save = (name, value) => {
    const filename = path.join(directory, name); fs.mkdirSync(path.dirname(filename), { recursive: true });
    if (fs.existsSync(filename)) assert.deepEqual(fs.readFileSync(filename), value);
    else fs.writeFileSync(filename, value, { flag: 'wx' });
    return pin(filename);
  };
  const compiled = JSON.parse(bytes('.extract-runs/compiled.json'));
  const sourceDirectory=legacyReview?path.dirname(compiled.inputs.find(row=>row.path.endsWith('/local-source-bundle.json')).path)
    :basis.reviewed_grouping_binding.existing_deal_inputs.config.product_directory;
  if(legacyReview)assert(typeof legacySnapshotFile==='string','LEGACY_SEARCH_SNAPSHOT_REQUIRED');
  const snapshot=legacyReview?JSON.parse(fs.readFileSync(path.resolve(repositoryRoot,legacySnapshotFile)))
    :require('../lib/storylines/phase1a-store').createFilePhase1AStore({
      directory: path.join(sourceDirectory, 'analysis'), readOnly: true }).getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  assert(snapshot, 'SNAPSHOT_NOT_FOUND');
  assert.equal(snapshot.analysis_snapshot_id,basis.fact_account.source_binding.analysis_snapshot_id,'SNAPSHOT_CHANGED');
  const location = { sourceDirectory: path.relative(repositoryRoot, sourceDirectory),
    previewDirectory: path.dirname(compiled.inputs.find(row => row.path.endsWith('.basis.json')).path) };
  const rebuilt = await require('../lib/server/compiled-registered-reading').buildCompiledRegisteredReadingPackage({
    directory: repositoryRoot, registration: verified.receipt.registration, ...location });
  assert.deepEqual(rebuilt.value, compiled, 'SEARCH_SUCCESSOR_RECOMPILE_CHANGED');
  let compiledPin = save('compiled.json', bytes('.extract-runs/compiled.json'));
  let artifact;
  if (verified.receipt.files['reviewed/artifact-location.json']) {
    const value = JSON.parse(bytes('reviewed/artifact-location.json'));
    compiledPin = pin(path.join(repositoryRoot, value.compiled.path));
    assert.deepEqual(compiledPin, value.compiled);
    artifact = save('artifact-location.json', bytes('reviewed/artifact-location.json'));
  }
  const input = { repositoryRoot, key, label: prior.label, sourceDirectory: location.sourceDirectory,
    registration: save('registration.json', bytes('registration.json')), compiled: compiledPin,
    review: save('source-review.json', bytes('source-review.json')),
    reading: save('reading.json', bytes('reviewed/reading.json')), basis: save('basis.json', bytes('reviewed/basis.json')),
    sourceUnits: save('source-units.json', bytes('reviewed/source-units.json')),
    snapshot: save('snapshot.json', Buffer.from(JSON.stringify(snapshot) + '\n')),
    ...(legacyReview?{legacySearchExclusions:pin(path.resolve(repositoryRoot,legacyReviewFile)),legacySearchExclusionSuccessor:true}
      :{groupingCoverage:pin(path.resolve(repositoryRoot,coverageFile)),searchEligibilitySuccessor:true}),
    supersedesReceiptSha256: prior.receiptSha256, ...(artifact ? { artifact } : {}) };
  save('install-input.json', Buffer.from(JSON.stringify(input, null, 2) + '\n'));
  const descriptor = await installCompletedReading(input);
  const clean = await require('./verify-completed-reading-package.cjs').verifyPackage({ key, repositoryRoot, cleanCopy: true });
  const result = { state: 'INSTALLED', descriptor, prior, excluded_held_record_ids: exposed.map(row => row.record_ref.record_id),
    recompiled_reading_unchanged: true, clean_copy: clean, provider_calls: 0, human_review: 'NOT_REVIEWED', fact_acceptance: false };
  save('result.json', Buffer.from(JSON.stringify(result, null, 2) + '\n'));
  return result;
}
module.exports = { rebuild };
if (require.main === module) rebuild({ key: process.argv[2], coverageFile: process.argv[3] })
  .then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
