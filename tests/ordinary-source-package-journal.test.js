'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const recordedPackage = require('./fixtures/ordinary-source-package-journal-recorded.json');
const { createSharedSourceCore, MemoryStore }
  = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { assertOrdinarySourcePackageJournalRecord, createOrdinarySourcePackageJournal }
  = require('../lib/storylines/ordinary-source-package-journal');
const { createSharedSourceRecordCodec }
  = require('../lib/storylines/shared-source-record-codec');

const URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/metsera-20251029.htm';
const REQUESTED_AT = '2026-09-06T10:00:00.000Z';
const REQUEST = { source_selection_key: 'metsera-proxy', source_url: URL,
  request_nonce: '11111111-1111-4111-8111-111111111111' };
const BINDING = {
  transaction_input: { target_identity: '0002040807', transaction_anchor: {
    issuer_cik: '0002040807', accession_number: '0001193125-25-210030',
    document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'metsera-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'disclosure-2.1', version: '2.1.0', digest: 'b'.repeat(64) }
};

function intake(request = REQUEST, binding = BINDING) {
  return createOrdinarySourceIntakeRequest({ request, catalogue: {
    resolve() { return structuredClone(binding); }
  } });
}

function clone(value) { return structuredClone(value); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
const codec = createSharedSourceRecordCodec();

function coreFor(store, { bytes, clock, transportCalls = () => {} }) {
  return createSharedSourceCore({ store,
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    transport: async () => {
      transportCalls();
      const body = Buffer.from(bytes);
      return new Response(body, { status: 200, headers: {
        'content-type': 'text/html', 'content-length': String(body.length)
      } });
    }, clock: () => new Date(clock) });
}

class RegistryStore extends MemoryStore {
  constructor(events) {
    super();
    this.events = events;
    this.failAdmission = null;
    this.documentsById = new Map();
  }
  async writeBatch(batch) {
    const admission = Array.isArray(batch.admissions);
    this.events.push(admission ? 'registry:admission' : 'registry:transaction');
    if (admission && this.failAdmission === 'BEFORE') throw new Error('lost-before-write');
    if (admission && this.admissions.has(batch.admissions[0].admission_set_id)) return;
    await super.writeBatch(batch);
    for (const document of batch.documents || []) {
      if (!this.documentsById.has(document.document_id)) {
        this.documentsById.set(document.document_id, clone(document));
      }
    }
    if (admission && this.failAdmission === 'AFTER') throw new Error('lost-after-write');
  }
  async getDocument(id) { return this.documentsById.get(id) || null; }
  async getAdmission(id) { return this.admissions.get(id) || null; }
}

function journalStore(events) {
  const rows = new Map();
  const controls = { losePutReply: false, loseCasReply: false };
  return {
    rows, controls,
    async get(id) { events.push('journal:get'); return rows.has(id) ? clone(rows.get(id)) : null; },
    async putIfAbsent(id, record) {
      events.push('journal:put');
      if (!rows.has(id)) rows.set(id, clone(record));
      if (controls.losePutReply) { controls.losePutReply = false; throw new Error('lost-put'); }
    },
    async compareAndSwap(id, version, record) {
      events.push('journal:cas');
      const saved = rows.get(id);
      if (!saved || saved.version !== version) throw new Error('stale');
      rows.set(id, clone(record));
      if (controls.loseCasReply) { controls.loseCasReply = false; throw new Error('lost-cas'); }
    }
  };
}

function bodyStorage(events) {
  const files = new Map();
  return {
    files,
    async put({ key, bytes }) {
      events.push('body:put');
      if (!files.has(key)) files.set(key, Buffer.from(bytes));
      else assert.deepEqual(files.get(key), bytes);
      return { key, sha256: sha256(bytes), byte_length: bytes.length };
    },
    async read({ key, sha256: digest, byteLength }) {
      events.push('body:read');
      const value = files.get(key);
      if (!value) return null;
      assert.equal(sha256(value), digest);
      assert.equal(value.length, byteLength);
      return Buffer.from(value);
    }
  };
}

function fixture() {
  const events = [];
  const registry = new RegistryStore(events);
  const journals = journalStore(events);
  const bodies = bodyStorage(events);
  let transportCalls = 0;
  const state = { bytes: '<html><body>Initial filing</body></html>',
    clock: '2026-09-06T10:01:00.000Z' };
  const intakeRequest = intake();
  function wrapper(request = intakeRequest) {
    return createOrdinarySourcePackageJournal({ core_store: registry,
      journal_store: journals, body_storage: bodies, intake_request: request,
      requested_at: REQUESTED_AT });
  }
  function core(journal) {
    return coreFor(journal.store, { bytes: state.bytes, clock: state.clock,
      transportCalls() { transportCalls += 1; } });
  }
  async function run(journal = wrapper()) {
    const sourceCore = core(journal);
    const transactionId = await sourceCore.registerTransaction(BINDING.transaction_input);
    const admissionSetId = await sourceCore.admitDealSources({ transaction_id: transactionId,
      sources: [{ sec_url: URL, source_role: BINDING.source_role }] });
    return { journal, transactionId, admissionSetId };
  }
  return { events, registry, journals, bodies, state, intakeRequest, wrapper, core, run,
    transportCalls: () => transportCalls };
}

test('actual Core saves one exact package before registry forwarding and confirms its return', async () => {
  const f = fixture();
  const result = await f.run();
  const saved = await result.journal.readState();
  assert.equal(saved.state, 'PACKAGE_SAVED');
  assert.equal(saved.version, 0);
  assert.equal(saved.transaction_id, result.transactionId);
  assert.equal(saved.admission_set_id, result.admissionSetId);
  const bodyPut = f.events.indexOf('body:put');
  const journalPut = f.events.indexOf('journal:put');
  const registryWrite = f.events.indexOf('registry:admission');
  assert.ok(bodyPut >= 0 && bodyPut < journalPut && journalPut < registryWrite);
  assert.equal(f.bodies.files.size, 1);
  const fullRecord = clone([...f.journals.rows.values()][0]);
  assert.equal(fullRecord.registry_admission_basis, 'NEW_ADMISSION');
  const packageBody = Object.fromEntries(['transaction_id', 'admission_set_id',
    'registry_admission_basis', 'document_ids', 'objects', 'registry_batch']
    .map(key => [key, fullRecord[key]]));
  assert.equal(fullRecord.package_digest, sha256(Buffer.from(codec.canonicalJson(packageBody))));
  const { record_sha256: recordHash, ...recordBody } = fullRecord;
  assert.equal(recordHash, sha256(Buffer.from(codec.canonicalJson(recordBody))));
  assert.deepEqual(assertOrdinarySourcePackageJournalRecord(fullRecord, {
    intake_request: f.intakeRequest,
    requested_at: REQUESTED_AT
  }), fullRecord);
  await assert.rejects(async () => assertOrdinarySourcePackageJournalRecord({
    ...fullRecord, extra: true
  }, { intake_request: f.intakeRequest, requested_at: REQUESTED_AT }), /RECORD_INVALID/);
  const fullDocument = JSON.parse([...f.bodies.files.values()][0].toString('utf8'));
  assert.equal(fullDocument.requested_url, URL);
  assert.equal(fullDocument.sec_identity.source_role, BINDING.source_role);
  const recordedDocument = JSON.parse(Buffer.from(recordedPackage.object_bytes_base64, 'base64'));
  for (const key of ['exact_response_bytes_base64', 'raw_sha256', 'canonical_utf8_base64',
    'canonical_sha256', 'source_map_digest', 'component_digest', 'canonicalisation_profile']) {
    assert.deepEqual(fullDocument[key], recordedDocument[key]);
  }
  assert.deepEqual(zlib.inflateRawSync(Buffer.from(fullDocument.canonical_to_raw_source_map_base64, 'base64')),
    zlib.inflateRawSync(Buffer.from(recordedDocument.canonical_to_raw_source_map_base64, 'base64')));

  const confirmed = await result.journal.confirmCoreResult({ admission_set_id: result.admissionSetId });
  assert.equal(confirmed.state, 'ADMISSION_CONFIRMED');
  assert.deepEqual(confirmed.confirmation,
    { basis: 'CORE_RETURN_AND_REGISTRY', admission_set_id: result.admissionSetId });
  assert.equal((await result.journal.readState()).state, 'ADMISSION_CONFIRMED');
  await assert.rejects(result.journal.confirmCoreResult({ admission_set_id: 'f'.repeat(64) }),
    /CORE_RESULT_MISMATCH/);
});

test('cold replay preserves the recorded package across compression runtimes without fetching', async () => {
  const f = fixture();
  const original = clone(recordedPackage.record);
  assert.equal(original.package_digest,
    '211acb0ac46a76065f48b65a7224a9aeab587c8f528320429c86fff0aa89eb4d');
  assert.equal(original.record_sha256,
    'e8268f54a9ba8b43b47adef993240f508123b86040a078b39e9c4d3869b2cb30');
  assert.deepEqual(original.intake_request, f.intakeRequest);
  const bytes = Buffer.from(recordedPackage.object_bytes_base64, 'base64');
  const object = original.objects[0];
  assert.equal(sha256(bytes), object.sha256);
  assert.equal(bytes.length, object.byte_length);
  await f.registry.writeBatch({ transactions: [clone(recordedPackage.transaction)] });
  f.journals.rows.set(original.ordinary_source_package_journal_id, clone(original));
  f.bodies.files.set(object.key, Buffer.from(bytes));
  const journal = f.wrapper();
  assert.equal((await journal.readState()).state, 'PACKAGE_SAVED');
  const replayed = await journal.replaySavedPackage();
  assert.equal(replayed.state, 'ADMISSION_CONFIRMED');
  assert.equal(replayed.admission_set_id, original.admission_set_id);
  assert.equal(replayed.package_digest, original.package_digest);
  assert.equal(f.transportCalls(), 0);
  assert.equal(f.bodies.files.size, 1);
  assert.deepEqual(f.bodies.files.get(object.key), bytes);
  assert.deepEqual(await f.registry.getDocument(object.document_id), JSON.parse(bytes));
  assert.deepEqual(recordedPackage.record, original);
  assert.equal((await f.wrapper().readState()).state, 'ADMISSION_CONFIRMED');
});

test('cold replay uses only the saved object and batch after pre-registry failure', async () => {
  const f = fixture();
  const journal = f.wrapper();
  const sourceCore = f.core(journal);
  const transactionId = await sourceCore.registerTransaction(BINDING.transaction_input);
  f.registry.failAdmission = 'BEFORE';
  await assert.rejects(sourceCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] }));
  const pending = await journal.readState();
  assert.equal(pending.state, 'PACKAGE_SAVED');
  assert.equal(f.registry.admissions.size, 0);
  await assert.rejects(journal.confirmCoreResult({ admission_set_id: pending.admission_set_id }),
    /REGISTRY_INCOMPLETE/);
  const calls = f.transportCalls();

  f.registry.failAdmission = null;
  const cold = f.wrapper();
  const replayed = await cold.replaySavedPackage();
  assert.equal(replayed.state, 'ADMISSION_CONFIRMED');
  assert.equal(replayed.confirmation.basis, 'SAVED_PACKAGE_REGISTRY_REPLAY');
  assert.equal(f.transportCalls(), calls);
  assert.equal(f.registry.admissions.has(replayed.admission_set_id), true);
});

test('lost registry and journal replies succeed only after complete exact readback', async () => {
  const f = fixture();
  f.registry.failAdmission = 'AFTER';
  f.journals.controls.losePutReply = true;
  const result = await f.run();
  assert.equal((await result.journal.readState()).state, 'PACKAGE_SAVED');
  f.journals.controls.loseCasReply = true;
  assert.equal((await result.journal.confirmCoreResult({
    admission_set_id: result.admissionSetId })).state, 'ADMISSION_CONFIRMED');
  assert.equal(f.registry.admissions.size, 1);
  assert.equal(f.journals.rows.size, 1);
});

test('confirmed reads reverify every registry row and every immutable saved object', async () => {
  const f = fixture();
  const result = await f.run();
  await result.journal.confirmCoreResult({ admission_set_id: result.admissionSetId });
  const document = [...f.registry.documentsById.values()][0];
  document.response_metadata.headers.changed = 'true';
  await assert.rejects(result.journal.readState(), /REGISTRY_MISMATCH|REGISTRY_INVALID/);

  const f2 = fixture();
  const second = await f2.run();
  const [key] = f2.bodies.files.keys();
  f2.bodies.files.set(key, Buffer.from('{}'));
  await assert.rejects(second.journal.readState(), /OBJECT_READ_FAILED|OBJECT_INVALID/);
});

test('new admission confirmation requires exact registry lineage', async () => {
  const f = fixture();
  const result = await f.run();
  const document = [...f.registry.documentsById.values()][0];
  document.version_ordinal += 1;

  await assert.rejects(result.journal.confirmCoreResult({
    admission_set_id: result.admissionSetId
  }), /REGISTRY_MISMATCH/);
  assert.equal((await result.journal.readState()).state, 'PACKAGE_SAVED');
});

test('pending new admission refuses lineage-different component re-entry', async () => {
  const f = fixture();
  const journal = f.wrapper();
  const sourceCore = f.core(journal);
  const transactionId = await sourceCore.registerTransaction(BINDING.transaction_input);
  f.registry.failAdmission = 'BEFORE';
  await assert.rejects(sourceCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] }));

  const document = JSON.parse([...f.bodies.files.values()][0].toString('utf8'));
  document.version_ordinal += 1;
  const admissions = clone([...f.journals.rows.values()][0].registry_batch.admissions);
  f.registry.failAdmission = null;

  await assert.rejects(journal.store.writeBatch({ documents: [document], admissions }),
    /JOURNAL_CONFLICT/);
  assert.equal(f.registry.admissions.size, 0);
});

test('same intake refuses another fingerprint or package and multi-document batches before writes', async () => {
  const f = fixture();
  const first = await f.run();
  const changedRequest = intake({ ...REQUEST,
    source_url: URL.replace('20251029', '20251030') });
  await assert.rejects(f.wrapper(changedRequest).readState(), /RECORD_INVALID/);

  const priorBodyPuts = f.events.filter(value => value === 'body:put').length;
  f.state.bytes = '<html><body>Changed filing</body></html>';
  f.state.clock = '2026-09-06T10:02:00.000Z';
  const repeatedCore = f.core(first.journal);
  await assert.rejects(repeatedCore.admitDealSources({ transaction_id: first.transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] }), /JOURNAL_CONFLICT/);
  assert.equal(f.events.filter(value => value === 'body:put').length, priorBodyPuts);

  const storedBatch = [...f.journals.rows.values()][0].registry_batch;
  const before = f.events.length;
  await assert.rejects(first.journal.store.writeBatch({
    documents: [JSON.parse([...f.bodies.files.values()][0].toString('utf8')),
      JSON.parse([...f.bodies.files.values()][0].toString('utf8'))],
    admissions: storedBatch.admissions
  }), /BATCH_INVALID|PACKAGE_BINDING_MISMATCH/);
  assert.equal(f.events.length, before);
});

test('cold reopen refuses a re-signed internally valid package from another request', async () => {
  const f = fixture();
  const first = await f.run();
  const foreignInput = { ...BINDING.transaction_input, announced_transaction_ordinal: 1 };
  const foreignRegistry = fixture().registry;
  const foreignCore = coreFor(foreignRegistry, { bytes: '<html><body>Foreign filing</body></html>',
    clock: '2026-09-06T10:05:00.000Z' });
  const foreignTransactionId = await foreignCore.registerTransaction(foreignInput);
  const foreignAdmissionId = await foreignCore.admitDealSources({ transaction_id: foreignTransactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] });
  const foreignAdmission = await foreignRegistry.getAdmission(foreignAdmissionId);
  const foreignDocument = await foreignRegistry.getDocument(foreignAdmission.document_ids[0]);
  await f.registry.writeBatch({ transactions: [await foreignRegistry.getTransaction(foreignTransactionId)] });
  const foreignDescriptor = codec.documentDescriptor(foreignDocument);
  const object = { document_id: foreignDocument.document_id,
    key: `objects/${foreignDescriptor.row.object_sha256}.json`,
    sha256: foreignDescriptor.row.object_sha256,
    byte_length: foreignDescriptor.body.length };
  f.bodies.files.set(object.key, Buffer.from(foreignDescriptor.body));

  const [journalId, current] = [...f.journals.rows.entries()][0];
  const forged = clone(current);
  forged.transaction_id = foreignTransactionId;
  forged.admission_set_id = foreignAdmissionId;
  forged.document_ids = [foreignDocument.document_id];
  forged.objects = [object];
  forged.registry_batch = { documents: [foreignDescriptor.row], admissions: [foreignAdmission] };
  const packageBody = { transaction_id: forged.transaction_id,
    admission_set_id: forged.admission_set_id, registry_admission_basis: forged.registry_admission_basis,
    document_ids: forged.document_ids,
    objects: forged.objects, registry_batch: forged.registry_batch };
  forged.package_digest = sha256(Buffer.from(codec.canonicalJson(packageBody)));
  const { record_sha256: omitted, ...recordBody } = forged;
  forged.record_sha256 = sha256(Buffer.from(codec.canonicalJson(recordBody)));
  f.journals.rows.set(journalId, forged);

  await assert.rejects(first.journal.readState(),
    /PACKAGE_BINDING_MISMATCH|REGISTRY_TRANSACTION_INVALID/);
});

test('existing whole-admission replay ignores only valid lineage and preserves confirmation', async () => {
  const f = fixture();
  const initialCore = coreFor(f.registry, { bytes: '<html><body>Original</body></html>',
    clock: '2026-09-06T10:10:00.000Z' });
  const transactionId = await initialCore.registerTransaction(BINDING.transaction_input);
  const originalAdmissionId = await initialCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] });
  const originalAdmission = await f.registry.getAdmission(originalAdmissionId);
  const originalDocument = await f.registry.getDocument(originalAdmission.document_ids[0]);
  const laterCore = coreFor(f.registry, { bytes: '<html><body>Later head</body></html>',
    clock: '2026-09-06T10:11:00.000Z' });
  await laterCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] });
  const latestBefore = await f.registry.getLatestDocumentVersion({ transaction_id: transactionId,
    source_role: BINDING.source_role });
  assert.notEqual(latestBefore.document_id, originalDocument.document_id);

  f.state.bytes = '<html><body>Original</body></html>';
  f.state.clock = '2026-09-06T10:10:00.000Z';
  const journal = f.wrapper();
  const replayCore = f.core(journal);
  assert.equal(await replayCore.registerTransaction(BINDING.transaction_input), transactionId);
  assert.equal(await replayCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] }), originalAdmissionId);
  assert.equal([...f.journals.rows.values()][0].registry_admission_basis, 'WHOLE_EXISTING_ADMISSION');
  const incoming = JSON.parse([...f.bodies.files.values()][0].toString('utf8'));
  assert.notEqual(incoming.version_ordinal, originalDocument.version_ordinal);
  assert.notEqual(incoming.predecessor_document_id, originalDocument.predecessor_document_id);
  assert.equal((await journal.confirmCoreResult({
    admission_set_id: originalAdmissionId })).state, 'ADMISSION_CONFIRMED');
  assert.equal((await journal.readState()).state, 'ADMISSION_CONFIRMED');

  const before = { bodyPuts: f.events.filter(value => value === 'body:put').length,
    admissionWrites: f.events.filter(value => value === 'registry:admission').length };
  assert.equal(await replayCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] }), originalAdmissionId);
  assert.deepEqual({ bodyPuts: f.events.filter(value => value === 'body:put').length,
    admissionWrites: f.events.filter(value => value === 'registry:admission').length }, before);
  assert.equal((await f.registry.getLatestDocumentVersion({ transaction_id: transactionId,
    source_role: BINDING.source_role })).document_id, latestBefore.document_id);
});

test('configuration, transaction, source URL and role bindings fail closed', async () => {
  const f = fixture();
  assert.throws(() => createOrdinarySourcePackageJournal(), /INTAKE_REQUEST_INVALID/);
  const journal = f.wrapper();
  const sourceCore = f.core(journal);
  await assert.rejects(sourceCore.registerTransaction({ ...BINDING.transaction_input,
    announced_transaction_ordinal: 1 }), /TRANSACTION_BINDING_MISMATCH/);
  const transactionId = await sourceCore.registerTransaction(BINDING.transaction_input);
  await assert.rejects(sourceCore.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: 'OTHER_ROLE' }] }), /PACKAGE_BINDING_MISMATCH/);
  assert.equal(f.journals.rows.size, 0);
  assert.equal(f.bodies.files.size, 0);
});
