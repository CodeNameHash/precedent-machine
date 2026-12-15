'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePackageDescriptors } = require('../lib/server/completed-reading-packages');

const descriptor = () => ({ key: 'sample', label: 'Target / Buyer', receiptSha256: 'a'.repeat(64),
  directory: 'server-data/completed-readings/sample/' + 'b'.repeat(64),
  selection: { selection_kind: 'COMBINED_READING', registration_key: 'sample-v1',
    transaction_id: 'c'.repeat(64), reading_revision: 'b'.repeat(64) } });

test('completed package descriptors pin one exact private reading and directory', () => {
  const row = descriptor();
  assert.deepEqual(validatePackageDescriptors([row]), [row]);
  assert.equal(validatePackageDescriptors([{ ...row, directory: row.directory + '-p2' }]).length, 1);
  assert.equal(validatePackageDescriptors([{ ...row, directory: row.directory + '-s' + row.receiptSha256.slice(0, 16) + '-p2' }]).length, 1);
  assert.throws(() => validatePackageDescriptors([{ ...row, directory: row.directory + '-s' + '0'.repeat(16) + '-p2' }]), /CATALOGUE_INVALID/);
  assert.deepEqual(validatePackageDescriptors([]), []);
  for (const patch of [
    { directory: '../sample' }, { directory: row.directory + '/..' },
    { receiptSha256: 'not-a-hash' }, { key: '../sample' }, { label: '' },
    { selection: { ...row.selection, reading_revision: 'd'.repeat(64) } },
    { selection: { ...row.selection, selection_kind: 'OTHER' } },
    { selection: { ...row.selection, transaction_id: null } },
    { selection: { ...row.selection, unpinned: true } }, { unpinned: true }
  ]) assert.throws(() => validatePackageDescriptors([{ ...row, ...patch }]), /CATALOGUE_INVALID/);
});

test('compressed provenance rejects changed storage, raw bytes, decompression bounds and object aliases', async t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const { gzipSync } = require('node:zlib'), { createHash } = require('node:crypto');
  const { contentId } = require('../lib/storylines/phase0-analysis');
  const { verifyCompletedReadingPackage } = require('../lib/server/completed-reading-packages');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const repositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'compressed-package-test-'));
  t.after(() => fs.rmSync(repositoryRoot, { recursive: true, force: true }));
  const row = descriptor(); row.directory += '-p2';
  const root = path.join(repositoryRoot, row.directory), bytes = Buffer.from('{"unchanged":"source"}\n');
  fs.mkdirSync(path.join(root, 'objects'), { recursive: true });
  const hash = sha(bytes), compressed = gzipSync(bytes), objectPath = `objects/${hash}.json.gz`;
  const original = { schema: 'completed-reading-package/2', key: row.key, label: row.label,
    registration: row.selection, human_review: 'NOT_REVIEWED', fact_acceptance: false,
    files: { 'metadata.json': hash }, objects: { [hash]: { path: objectPath, encoding: 'gzip',
      bytes: bytes.length, stored_bytes: compressed.length, sha256: sha(compressed) } } };
  const verify = async (mutate, storage = compressed) => {
    const body = structuredClone(original); mutate(body);
    const receipt = Buffer.from(JSON.stringify({ ...body, receipt_id: contentId('completed-reading-package', body) }));
    fs.writeFileSync(path.join(root, 'receipt.json'), receipt);
    fs.writeFileSync(path.join(root, objectPath), storage);
    return verifyCompletedReadingPackage({ repositoryRoot, descriptor: { ...row, receiptSha256: sha(receipt) } });
  };
  await assert.rejects(verify(() => {}, Buffer.concat([compressed, Buffer.from('x')])), /HASH_CHANGED/);
  await assert.rejects(verify(body => { body.objects[hash].bytes = 2; }), /larger than|buffer|Buffer/);
  const replacement = gzipSync(Buffer.from('{"unchanged":"wrong!"}\n'));
  await assert.rejects(verify(body => { body.objects[hash].sha256 = sha(replacement);
    body.objects[hash].stored_bytes = replacement.length; }, replacement), /OBJECT_CHANGED/);
  await assert.rejects(verify(body => { body.objects[hash].path = '../outside.gz'; }), /OBJECT_INVALID/);
  await assert.rejects(verify(body => { body.objects['d'.repeat(64)] = body.objects[hash]; }), /OBJECT_SET_INVALID/);
  await assert.rejects(verify(body => { body.files = { '../metadata.json': hash }; }), /PATH_INVALID/);
});

test('completed package descriptors reject duplicate keys or registrations', () => {
  const first = descriptor();
  const second = { ...descriptor(), key: 'second', directory: first.directory.replace('/sample/', '/second/') };
  assert.throws(() => validatePackageDescriptors([first, first]), /CATALOGUE_INVALID/);
  assert.throws(() => validatePackageDescriptors([first, second]), /CATALOGUE_INVALID/);
  second.selection = { ...second.selection, registration_key: 'second-v1' };
  assert.equal(validatePackageDescriptors([first, second]).length, 2);
  assert.throws(() => validatePackageDescriptors(Array(101).fill(first)), /CATALOGUE_INVALID/);
});
