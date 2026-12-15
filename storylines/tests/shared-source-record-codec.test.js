'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { createSharedSourceRecordCodec } = require('../lib/storylines/shared-source-record-codec');
const { canonicalJson, contentId } = require(path.join(
  path.dirname(require.resolve('@precedent-machine/shared-source-core')), 'canonical-bytes'));

const clone = value => structuredClone(value);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const codec = createSharedSourceRecordCodec();
const INVALID = /SHARED_SOURCE_RECORD_CODEC_/;
let fixturePromise;

async function fixture() {
  if (!fixturePromise) fixturePromise = (async () => {
    class RecordingStore extends MemoryStore {
      async writeBatch(batch) { this.lastBatch = clone(batch); return super.writeBatch(batch); }
    }
    const store = new RecordingStore();
    const core = createSharedSourceCore({ store, clock: () => new Date('2026-09-06T12:00:00.000Z'),
      lookup: async () => [{ address: '23.62.25.91', family: 4 }],
      transport: async url => new Response(`<html><body><p>Offline codec source ${url}</p></body></html>`,
        { status: 200, headers: { 'content-type': 'text/html' } }) });
    const input = { target_identity: '1000000000', transaction_anchor: {
      issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
      document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 };
    const transactionId = await core.registerTransaction(input);
    await core.admitDealSources({ transaction_id: transactionId, sources: ['123', 'other.htm'].map(name => ({
      sec_url: `https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/${name}`,
      source_role: 'MERGER_PROXY_DEFINITIVE'
    })) });
    const batch = clone(store.lastBatch);
    const maximumId = await core.registerTransaction({ ...input,
      announced_transaction_ordinal: Number.MAX_SAFE_INTEGER });
    const foreignId = await core.registerTransaction({ ...input, announced_transaction_ordinal: 1 });
    const numericTargetId = await core.registerTransaction({ ...input, target_identity: 1000000000 });
    const numericIssuerId = await core.registerTransaction({ ...input,
      transaction_anchor: { ...input.transaction_anchor, issuer_cik: 1000000000 } });
    return { transaction: clone(store.transactions.get(transactionId)), batch,
      maximum: clone(store.transactions.get(maximumId)), foreign: clone(store.transactions.get(foreignId)),
      numericTarget: clone(store.transactions.get(numericTargetId)),
      numericIssuer: clone(store.transactions.get(numericIssuerId)) };
  })();
  return clone(await fixturePromise);
}

function withAdmissionId(record) {
  const { admission_set_id: omitted, ...body } = record;
  return { ...body, admission_set_id: contentId('SHARED_SOURCE_ADMISSION_SET/V1', body) };
}

test('actual Core batches validate without changing package records or their arrays', async () => {
  const value = await fixture();
  const before = canonicalJson(value);
  assert.deepEqual(codec.transactionRecord(value.transaction), value.transaction);
  assert.deepEqual(codec.admissionRecord(value.batch.admissions[0]), value.batch.admissions[0]);
  assert.deepEqual(codec.documentRecord(value.batch.documents[0]), value.batch.documents[0]);
  const transaction = codec.prepareWriteBatch({ transactions: [value.transaction] });
  assert.equal(transaction.kind, 'TRANSACTION');
  const prepared = codec.prepareWriteBatch(value.batch);
  assert.equal(prepared.kind, 'ADMISSION');
  assert.deepEqual(prepared.batch, value.batch);
  prepared.batch.documents[0].response_metadata.headers.extra = 'isolated';
  prepared.batch.admissions[0].document_ids.reverse();
  assert.equal(canonicalJson(value), before);
  assert.equal(codec.canonicalEqual({ b: [null, false, 0, 'é'], a: 1 },
    { a: 1, b: [null, false, 0, 'é'] }), true);
  assert.deepEqual(codec.cloneRecord(Object.assign(Object.create(null), { array: [] })), { array: [] });
});

test('descriptor hashes preserve every package field except the two allowed history fields', async () => {
  const { batch } = await fixture();
  const document = batch.documents[0];
  const original = codec.documentDescriptor(document);
  assert.equal(original.body.toString('utf8'), canonicalJson(document));
  assert.equal(original.row.object_sha256, hash(original.body));
  assert.equal(original.row.object_byte_length, original.body.length);
  for (const field of ['exact_response_bytes_base64', 'canonical_utf8_base64',
    'canonical_to_raw_source_map_base64']) assert.equal(Object.hasOwn(original.row.metadata, field), false);
  const changedHistory = { ...clone(document), predecessor_document_id: 'a'.repeat(64), version_ordinal: 20 };
  const historical = codec.documentDescriptor(changedHistory);
  assert.notEqual(historical.row.object_sha256, original.row.object_sha256);
  assert.equal(historical.row.immutable_sha256, original.row.immutable_sha256);
  const changedMetadata = clone(document);
  changedMetadata.response_metadata.headers.etag = 'different response metadata';
  assert.notEqual(codec.documentDescriptor(changedMetadata).row.immutable_sha256, original.row.immutable_sha256);
});

test('closed package records and nested identities reject extra or missing keys', async () => {
  const value = await fixture();
  for (const [name, record] of [['transactionRecord', value.transaction],
    ['admissionRecord', value.batch.admissions[0]], ['documentRecord', value.batch.documents[0]]]) {
    assert.throws(() => codec[name]({ ...record, extra: true }), INVALID);
    for (const key of Object.keys(record)) {
      const missing = clone(record); delete missing[key];
      assert.throws(() => codec[name](missing), INVALID, `${name} requires ${key}`);
    }
  }
  for (const field of ['transaction_anchor', 'identity_payload']) {
    const transaction = clone(value.transaction); transaction[field].extra = true;
    assert.throws(() => codec.transactionRecord(transaction), INVALID);
  }
  for (const field of ['sec_identity', 'sec_locator']) {
    const document = clone(value.batch.documents[0]); document[field].extra = true;
    assert.throws(() => codec.documentRecord(document), INVALID);
  }
  for (const batch of [null, [], {}, { transactions: [] }, { transactions: [value.transaction], extra: true },
    { ...value.batch, transactions: [value.transaction] }, { documents: [], admissions: value.batch.admissions }]) {
    assert.throws(() => codec.prepareWriteBatch(batch), INVALID);
  }
});

test('transaction identity accepts the released safe integer maximum and refuses numeric text coercion', async () => {
  const value = await fixture();
  assert.deepEqual(codec.transactionRecord(value.maximum), value.maximum);
  assert.throws(() => codec.transactionRecord(value.numericTarget), /TRANSACTION_INVALID/);
  assert.throws(() => codec.transactionRecord(value.numericIssuer), /TRANSACTION_INVALID/);
  for (const ordinal of [-1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    const transaction = clone(value.transaction);
    transaction.announced_transaction_ordinal = ordinal;
    transaction.identity_payload.payload.announced_transaction_ordinal = ordinal;
    transaction.transaction_id = hash(canonicalJson(transaction.identity_payload));
    assert.throws(() => codec.transactionRecord(transaction), /TRANSACTION_INVALID/);
  }
  const wrongId = clone(value.transaction); wrongId.transaction_id = value.foreign.transaction_id;
  assert.throws(() => codec.transactionRecord(wrongId), /TRANSACTION_INVALID/);
  const wrongPayload = clone(value.transaction);
  wrongPayload.identity_payload.payload.target_cik = '0000000001';
  assert.throws(() => codec.transactionRecord(wrongPayload), /TRANSACTION_INVALID/);
});

test('document identity and history reject wrong types and unsafe version values', async () => {
  const document = (await fixture()).batch.documents[0];
  for (const field of ['document_id', 'transaction_id', 'predecessor_document_id']) {
    for (const invalid of [123, true, {}, []]) {
      assert.throws(() => codec.documentRecord({ ...clone(document), [field]: invalid }), INVALID);
    }
  }
  for (const field of ['issuer_cik', 'accession_number', 'document_name']) {
    const changed = clone(document);
    changed.sec_locator[field] = field === 'document_name' ? 123 : 1000000000;
    changed.sec_identity[field] = changed.sec_locator[field];
    assert.throws(() => codec.documentRecord(changed), /DOCUMENT_INVALID/);
  }
  const mismatch = clone(document); mismatch.sec_identity.document_name = 'wrong.htm';
  assert.throws(() => codec.documentRecord(mismatch), /DOCUMENT_INVALID/);
  for (const version of [0, -1, 1.5, '1', 2_147_483_648, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => codec.documentRecord({ ...clone(document), version_ordinal: version }), /DOCUMENT_INVALID/);
  }
  assert.doesNotThrow(() => codec.documentRecord({ ...clone(document), version_ordinal: 2_147_483_647 }));
});

test('admission hashes and batch membership refuse foreign, duplicate and reordered members', async () => {
  const value = await fixture();
  const admission = value.batch.admissions[0];
  assert.throws(() => codec.admissionRecord({ ...admission, admission_set_id: 'f'.repeat(64) }), /ADMISSION_INVALID/);
  for (const members of [[], [123], [null], [admission.document_ids[0], admission.document_ids[0]]]) {
    assert.throws(() => codec.admissionRecord(withAdmissionId({ ...admission, document_ids: members })), /ADMISSION_INVALID/);
  }
  for (const changed of [
    withAdmissionId({ ...admission, transaction_id: value.foreign.transaction_id }),
    withAdmissionId({ ...admission, document_ids: ['f'.repeat(64)] }),
    withAdmissionId({ ...admission, document_ids: [...admission.document_ids].reverse() })
  ]) {
    assert.doesNotThrow(() => codec.admissionRecord(changed));
    assert.throws(() => codec.prepareWriteBatch({ ...clone(value.batch), admissions: [changed] }), /BATCH_INVALID/);
  }
  const foreignDocument = clone(value.batch);
  foreignDocument.documents[0].transaction_id = value.foreign.transaction_id;
  assert.throws(() => codec.prepareWriteBatch(foreignDocument), /BATCH_INVALID/);
});

test('admission and batch counts remain within the 100-document contract', async () => {
  const value = await fixture();
  const members = Array.from({ length: 100 }, (_, index) => hash(`synthetic-member-${index}`));
  const maximum = withAdmissionId({ ...value.batch.admissions[0], document_ids: members });
  assert.deepEqual(codec.admissionRecord(maximum), maximum);
  const excessive = withAdmissionId({ ...maximum, document_ids: [...members, hash('one-more-member')] });
  assert.throws(() => codec.admissionRecord(excessive), /ADMISSION_INVALID/);
  assert.throws(() => codec.prepareWriteBatch({ documents: Array(101).fill(value.batch.documents[0]),
    admissions: [maximum] }), /BATCH_INVALID/);
  assert.throws(() => codec.prepareWriteBatch({ documents: value.batch.documents,
    admissions: [value.batch.admissions[0], value.batch.admissions[0]] }), /BATCH_INVALID/);
  assert.throws(() => codec.prepareWriteBatch({ transactions: [value.transaction, value.foreign] }), /BATCH_INVALID/);
});

test('package bytes, maps and pinned component identities cannot be altered silently', async () => {
  const original = (await fixture()).batch.documents[0];
  for (const field of ['raw_sha256', 'canonical_sha256', 'source_map_digest',
    'source_map_compressed_sha256', 'component_digest']) {
    assert.throws(() => codec.documentRecord({ ...clone(original), [field]: 'a'.repeat(64) }), /DOCUMENT_INVALID/);
  }
  for (const field of ['exact_response_bytes_base64', 'canonical_utf8_base64', 'canonical_to_raw_source_map_base64']) {
    for (const value of ['', 'YQ==', `${original[field]}\n`]) {
      assert.throws(() => codec.documentRecord({ ...clone(original), [field]: value }), /DOCUMENT_INVALID/);
    }
  }
  const changedProfile = clone(original); changedProfile.canonicalisation_profile.config_digest = 'a'.repeat(64);
  assert.throws(() => codec.documentRecord(changedProfile), /DOCUMENT_INVALID/);
});

test('plain data validation rejects unsupported values, object prototypes and cycles', () => {
  const self = {}; self.self = self;
  const arrayCycle = []; arrayCycle.push(arrayCycle);
  for (const value of [undefined, 1n, Symbol('x'), () => 1, NaN, Infinity, -Infinity,
    new Date(), new Map(), new Set(), new Uint8Array([1]), Buffer.from('x'), /x/,
    Object.assign(Object.create({ inherited: true }), { x: 1 }), self, arrayCycle]) {
    assert.throws(() => codec.cloneRecord(value), /RECORD_INVALID/);
  }
  const shared = { x: [1, 2] };
  const result = codec.cloneRecord([shared, shared]);
  assert.deepEqual(result, [{ x: [1, 2] }, { x: [1, 2] }]);
  assert.notEqual(result[0], result[1]);
});

test('own accessors, hidden keys and sparse or extended arrays fail before execution', () => {
  let reads = 0;
  for (const array of [false, true]) {
    for (const kind of ['accessor', 'hidden', 'symbol', 'extra', 'sparse']) {
      if (!array && ['extra', 'sparse'].includes(kind)) continue;
      const value = array ? [1] : { key: 1 };
      if (kind === 'accessor') Object.defineProperty(value, array ? '0' : 'key', { enumerable: true,
        get() { reads += 1; throw new Error('must not run'); } });
      if (kind === 'hidden') Object.defineProperty(value, 'hidden', { value: true });
      if (kind === 'symbol') value[Symbol('hidden')] = true;
      if (kind === 'extra') value.extra = true;
      if (kind === 'sparse') value.length = 2;
      assert.throws(() => codec.cloneRecord(value), /RECORD_INVALID/);
    }
  }
  assert.equal(reads, 0);
});

test('array prototypes cannot execute inherited accessors or replace the serialised data', () => {
  let calls = 0;
  const getter = Object.setPrototypeOf([7], { get map() { calls += 1; return Array.prototype.map; } });
  const replacement = Object.setPrototypeOf([7], { map() { calls += 1; return ['999']; } });
  class DerivedArray extends Array {}
  for (const value of [getter, replacement, new DerivedArray(7), Object.setPrototypeOf([7], null)]) {
    assert.throws(() => codec.cloneRecord(value), /RECORD_INVALID/);
  }
  assert.equal(calls, 0);
  assert.deepEqual(codec.cloneRecord([7]), [7]);
});

test('record depth and node limits permit their boundary and reject larger inputs', () => {
  let depth = null;
  for (let index = 0; index < 64; index += 1) depth = { child: depth };
  assert.doesNotThrow(() => codec.cloneRecord(depth));
  assert.throws(() => codec.cloneRecord({ child: depth }), /RECORD_INVALID/);
  assert.equal(codec.cloneRecord(Array(999_999).fill(null)).length, 999_999);
  assert.throws(() => codec.cloneRecord(Array(1_000_000).fill(null)), /RECORD_INVALID/);
});

test('the record size limit counts UTF-8 bytes, including the JSON representation', () => {
  const maximum = 50 * 1024 * 1024;
  const text = 'é'.repeat((maximum - 2) / 2);
  assert.equal(Buffer.byteLength(JSON.stringify(text)), maximum);
  assert.ok(codec.cloneRecord(text) === text, 'exactly 50 MiB remains supported');
  assert.throws(() => codec.cloneRecord(`${text}a`), /RECORD_TOO_LARGE/);
});
