'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const runtime = require('../lib/server/completed-reading-packages');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(root) {
  const descriptor = { key: 'cache-test', label: 'Target / Buyer', receiptSha256: '',
    directory: 'server-data/completed-readings/cache-test/' + 'b'.repeat(64),
    selection: { selection_kind: 'COMBINED_READING', registration_key: 'cache-test',
      transaction_id: 'c'.repeat(64), reading_revision: 'b'.repeat(64) } };
  const directory = path.join(root, descriptor.directory);
  fs.mkdirSync(path.join(directory, 'search'), { recursive: true });
  const metadata = Buffer.from(JSON.stringify({ registration: descriptor.selection, dealName: descriptor.label, searchAvailable: true }));
  const index = Buffer.from(JSON.stringify({ records: [{ id: 'one' }], background_passages: [{ text: 'source' }] }));
  fs.writeFileSync(path.join(directory, 'metadata.json'), metadata);
  fs.writeFileSync(path.join(directory, 'search/search-index.json'), index);
  const body = { schema: 'completed-reading-package/1', key: descriptor.key, label: descriptor.label,
    registration: descriptor.selection, human_review: 'NOT_REVIEWED', fact_acceptance: false,
    files: { 'metadata.json': sha(metadata), 'search/search-index.json': sha(index) } };
  const receipt = Buffer.from(JSON.stringify({ ...body, receipt_id: contentId('completed-reading-package', body) }));
  descriptor.receiptSha256 = sha(receipt); fs.writeFileSync(path.join(directory, 'receipt.json'), receipt);
  select(root, descriptor);
  return descriptor;
}
function select(root, descriptor) {
  fs.mkdirSync(path.join(root, 'server-data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'server-data/completed-reading-packages.json'),
    JSON.stringify({ schema: 'completed-reading-packages/1', packages: [descriptor] }));
}

test('catalogue cache binds root and every descriptor identity, retaining cold verification', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogue-cache-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogue-cache-other-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); });
  const descriptor = fixture(root), load = () => runtime.loadCompletedPackageCatalogueMetadata({ repositoryRoot: root });
  const first = load(); assert.equal(first[0].metadata.recordCount, 1);
  assert.equal(load()[0], first[0]);
  assert.throws(() => { first[0].metadata.recordCount = 999; }, TypeError);
  select(other, descriptor);
  assert.throws(() => runtime.loadCompletedPackageCatalogueMetadata({ repositoryRoot: other }), /ENOENT/);
  for (const changed of [
    { ...descriptor, label: 'Different buyer' },
    { ...descriptor, receiptSha256: '0'.repeat(64) },
    { ...descriptor, selection: { ...descriptor.selection, transaction_id: 'd'.repeat(64) } },
    { ...descriptor, selection: { ...descriptor.selection, registration_key: 'other' } },
    { ...descriptor, directory: descriptor.directory.replace(/b{64}$/, 'd'.repeat(64)),
      selection: { ...descriptor.selection, reading_revision: 'd'.repeat(64) } }
  ]) {
    select(root, changed);
    assert.throws(load, /RECEIPT_INVALID|HASH_CHANGED|ENOENT/);
  }
  select(root, descriptor); assert.equal(load()[0], first[0]);
  fs.cpSync(path.join(root, descriptor.directory), path.join(other, descriptor.directory), { recursive: true });
  fs.appendFileSync(path.join(other, descriptor.directory, 'metadata.json'), 'changed');
  assert.throws(() => runtime.loadCompletedPackageCatalogueMetadata({ repositoryRoot: other }), /HASH_CHANGED/);
});

test('runtime cache binds root and descriptor, captures root before deferred load and retries failures', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-cache-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-cache-other-'));
  const cwd = process.cwd();
  t.after(() => { process.chdir(cwd); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); });
  const descriptor = fixture(root); select(other, descriptor);
  process.chdir(root);
  const first = runtime.completedReadingRuntimesForSelection(descriptor.selection);
  assert.equal(runtime.completedReadingRuntimesForSelection(descriptor.selection), first);
  process.chdir(other);
  const second = runtime.completedReadingRuntimesForSelection(descriptor.selection);
  assert.notEqual(second, first);
  await assert.rejects(second.search.metadata(descriptor.selection), /ENOENT/);
  // The deliberately incomplete fixture reaches its missing logical file only in the captured first root.
  await assert.rejects(first.search.metadata(descriptor.selection), /FILE_MISSING/);
  fs.cpSync(path.join(root, descriptor.directory), path.join(other, descriptor.directory), { recursive: true });
  await assert.rejects(second.search.metadata(descriptor.selection), /FILE_MISSING/);
  for (const changed of [
    { ...descriptor, label: 'Different buyer' },
    { ...descriptor, receiptSha256: '0'.repeat(64) },
    { ...descriptor, directory: descriptor.directory.replace(/b{64}$/, 'd'.repeat(64)),
      selection: { ...descriptor.selection, reading_revision: 'd'.repeat(64) } }
  ]) {
    select(other, changed);
    const next = runtime.completedReadingRuntimesForSelection(changed.selection);
    assert.notEqual(next, second);
    await assert.rejects(next.search.metadata(changed.selection), /RECEIPT_INVALID|HASH_CHANGED|ENOENT/);
  }
});
