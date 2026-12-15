'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { installCompletedReading, verifyInstalledPackage, sha } = require('../scripts/install-completed-reading.cjs');
const ROOT = path.resolve(__dirname, '..');
const originalDirectory = '.extract-runs/metsera-board-detail-consolidated-local-20261027-v1';
const read = file => JSON.parse(fs.readFileSync(file));
test('private completed reading installs with all provenance, reopens independently, is idempotent, and detects tampering', async t => {
  if (!fs.existsSync(path.join(ROOT, originalDirectory, 'compiled.json'))) return t.skip('Private completed reading unavailable');
  const repositoryRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'completed-install-test-')));
  t.after(() => fs.rmSync(repositoryRoot, { recursive: true, force: true }));
  const compiled = read(path.join(ROOT, originalDirectory, 'compiled.json'));
  const copy = relative => {
    const target = path.join(repositoryRoot, relative); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, relative), target); return { path: relative, sha256: sha(fs.readFileSync(target)) };
  };
  const save = (name, value) => {
    const relative = '.extract-runs/test/' + name, target = path.join(repositoryRoot, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, JSON.stringify(value) + '\n');
    return { path: relative, sha256: sha(fs.readFileSync(target)) };
  };
  for (const entry of compiled.inputs) copy(entry.path);
  const reading = copy(originalDirectory + '/reading.json');
  const basis = copy(compiled.inputs.find(entry => entry.path.endsWith('.basis.json')).path);
  const basisValue = read(path.join(repositoryRoot, basis.path));
  const sourceDirectory = '.extract-runs/combined-product-metsera-20260913';
  const snapshotValue = read(path.join(ROOT, '.extract-runs/combined-summer-diligence-repair-20260914/proposed-snapshot.json'));
  assert.equal(snapshotValue.analysis_snapshot_id, basisValue.fact_account.source_binding.analysis_snapshot_id);
  const sourceUnits = save('source-units.json', compiled.preview.sourceUnits);
  const review = save('source-review.json', { schema: 'post-ready-reading-source-review/1', reviewer_kind: 'AGENT_SOURCE_REVIEW',
    human_review: 'NOT_REVIEWED', fact_acceptance: false, reading_sha256: reading.sha256, basis_sha256: basis.sha256,
    source_units_sha256: sourceUnits.sha256, event_ids: compiled.preview.draft.events.map(event => event.id), findings: [],
    rationale: 'Synthetic gate fixture for installation tests only. Not a substantive review.' });
  const input = { repositoryRoot, key: 'test-metsera', label: 'Metsera test', sourceDirectory,
    registration: copy(originalDirectory + '/registration.json'), compiled: copy(originalDirectory + '/compiled.json'),
    artifact: copy(originalDirectory + '/artifact-location.json'),
    reading, basis, sourceUnits, review, snapshot: save('snapshot.json', snapshotValue) };
  await assert.rejects(installCompletedReading({ ...input, review: { ...review, sha256: '0'.repeat(64) } }), /PACKAGE_INPUT_CHANGED/);
  assert(!fs.existsSync(path.join(repositoryRoot, 'server-data/completed-reading-packages.json')));
  const descriptor = await installCompletedReading(input);
  assert.deepEqual(await installCompletedReading(input), descriptor);
  const index = read(path.join(repositoryRoot, 'server-data/completed-reading-packages.json'));
  assert.deepEqual(index.packages, [descriptor]);
  const opened = await verifyInstalledPackage({ repositoryRoot, descriptor });
  assert.equal(opened.search.events.length, compiled.preview.draft.events.length);
  const metadata = opened.metadata;
  assert.equal(opened.receipt.schema, 'completed-reading-package/2');
  assert(Object.keys(opened.receipt.objects).length < Object.keys(opened.receipt.files).length);
  assert(!fs.existsSync(path.join(opened.root, '.extract-runs')));
  assert.match(metadata.search.source_set_sha256, /^[a-f0-9]{64}$/);
  const { createRegisteredCombinedReadingSearchRuntime } = require('../lib/server/registered-combined-reading-search');
  const search = createRegisteredCombinedReadingSearchRuntime({
    readingRuntime: { readPage: selection => opened.resolver.resolvePreview(selection) }, searchBindings: [metadata.search],
    loadSearch: async () => opened.prepared });
  assert.equal((await search.questionInput(descriptor.selection)).index.index_id, opened.search.index_id);
  const { createCompletedReadingRuntimes, verifyCompletedReadingPackage } = require('../lib/server/completed-reading-packages');
  const runtime = await createCompletedReadingRuntimes({ repositoryRoot, descriptor });
  assert.equal((await runtime.reading.readPage(descriptor.selection)).preview.draft.events.length, compiled.preview.draft.events.length);
  assert.equal((await runtime.search.metadata(descriptor.selection)).indexId, opened.search.index_id);
  assert.equal((await runtime.search.questionInput(descriptor.selection)).index.index_id, opened.search.index_id);
  const metadataSearch = await runtime.search.metadata(descriptor.selection);
  const matches = await runtime.search.search(descriptor.selection, { index: metadataSearch.indexId, q: 'Pfizer' });
  assert(matches.results.length > 0);
  const original = require('../lib/server/registered-combined-reading-runtime').createRegisteredCombinedReadingRuntime({
    directory: ROOT, registrations: [compiled.registration], artifacts: { [compiled.registration.registration_id]: {
      ...read(path.join(ROOT, originalDirectory, 'artifact-location.json')), dealName: input.label } } });
  assert.deepEqual(await runtime.reading.readPage(descriptor.selection), await original.readPage(descriptor.selection));
  for (const view of ['process', 'documents', 'advisers']) {
    const query = { mode: 'view', revision: descriptor.selection.reading_revision, preview_id: compiled.registration.preview_id, view };
    assert.deepEqual(await runtime.reading.demand(descriptor.selection, query), await original.demand(descriptor.selection, query));
  }
  const clean = await require('../scripts/verify-completed-reading-package.cjs').verifyPackage({
    key: input.key, repositoryRoot, cleanCopy: true, query: 'Pfizer' });
  assert.equal(clean.events, compiled.preview.draft.events.length);
  assert(clean.search.matches > 0);
  const legacyDirectory = descriptor.directory.replace(/-p2$/, ''), legacyRoot = path.join(repositoryRoot, legacyDirectory);
  const { gunzipSync } = require('node:zlib');
  for (const [relative, hash] of Object.entries(opened.receipt.files)) {
    const filename = path.join(legacyRoot, relative); fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, gunzipSync(fs.readFileSync(path.join(opened.root, opened.receipt.objects[hash].path))));
  }
  const { receipt_id, objects, ...legacyBody } = opened.receipt; legacyBody.schema = 'completed-reading-package/1';
  const legacyReceipt = Buffer.from(JSON.stringify({ ...legacyBody,
    receipt_id: require('../lib/storylines/phase0-analysis').contentId('completed-reading-package', legacyBody) }) + '\n');
  fs.writeFileSync(path.join(legacyRoot, 'receipt.json'), legacyReceipt);
  const legacyDescriptor = { ...descriptor, directory: legacyDirectory, receiptSha256: sha(legacyReceipt) };
  fs.writeFileSync(path.join(repositoryRoot, 'server-data/completed-reading-packages.json'),
    JSON.stringify({ schema: 'completed-reading-packages/1', packages: [legacyDescriptor] }));
  await assert.rejects(installCompletedReading(input), /PACKAGE_KEY_ALREADY_REGISTERED/);
  assert.deepEqual(await installCompletedReading({ ...input, supersedesReceiptSha256: legacyDescriptor.receiptSha256 }), descriptor);
  assert(!fs.existsSync(legacyRoot));
  assert(fs.existsSync(path.join(repositoryRoot, '.extract-runs/completed-reading-package-archives', legacyDescriptor.receiptSha256, 'receipt.json')));
  const searchObject = opened.receipt.objects[opened.receipt.files['search/search-index.json']];
  fs.appendFileSync(path.join(opened.root, searchObject.path), ' ');
  await assert.rejects(verifyInstalledPackage({ repositoryRoot, descriptor }), /HASH_CHANGED/);
  await assert.rejects(verifyCompletedReadingPackage({ repositoryRoot, descriptor }));
});
