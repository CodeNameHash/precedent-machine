'use strict';

const crypto = require('node:crypto');
const { CANONICALISATION_PROFILE } = require('@precedent-machine/shared-source-core');
const { contentId } = require('./phase0-analysis');
const { assertOrdinarySourceIntakeRequest }
  = require('./ordinary-source-intake-request');
const { RELEASED_SHARED_SOURCE_CORE } = require('./released-shared-source-core');
const { createSharedSourceRecordCodec } = require('./shared-source-record-codec');

const ORDINARY_SOURCE_PACKAGE_JOURNAL_SCHEMA = 'storylines-ordinary-source-package-journal/1.0.0';
const ORDINARY_SOURCE_PACKAGE_JOURNAL_PRODUCER = Object.freeze({
  producer_id: 'storylines-ordinary-source-package-journal',
  version: '1.0.0'
});
const CORE_RELEASE = Object.freeze({
  component_version: RELEASED_SHARED_SOURCE_CORE.component_version,
  component_digest: RELEASED_SHARED_SOURCE_CORE.component_code_digest
});
const DIGEST = /^[a-f0-9]{64}$/;
const JOURNAL_ID = /^ordinary-source-package-journal:[a-f0-9]{64}$/;
const CIK = /^\d{10}$/;
const ACCESSION = /^\d{10}-\d{2}-\d{6}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const MAX_OBJECT_BYTES = 50 * 1024 * 1024;
const DOCUMENT_METADATA_KEYS = ['schema_version', 'document_id', 'transaction_id',
  'sec_identity', 'sec_locator', 'requested_url', 'validated_final_url', 'redirect_chain',
  'response_metadata', 'raw_sha256', 'raw_byte_length', 'canonical_sha256',
  'canonical_byte_length', 'source_map_encoding', 'source_map_digest',
  'source_map_compressed_sha256', 'predecessor_document_id', 'version_ordinal',
  'component_version', 'component_digest', 'canonicalisation_profile'];
const REQUIRED_STORE_METHODS = ['getTransaction', 'getDocumentByLocator',
  'getLatestDocumentVersion', 'writeBatch', 'getDocument', 'getAdmission'];

function failure(code) {
  return new Error(`ORDINARY_SOURCE_PACKAGE_JOURNAL_${code}`);
}

function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== keys.length) return false;
  return keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
}

function exactTime(value) {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

function hash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function stringMap(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).every(key => typeof key === 'string'
      && typeof value[key] === 'string');
}

function validateDocumentDescriptor(descriptor, object, intake, transactionId, codec) {
  const metadata = descriptor?.metadata;
  const locator = metadata?.sec_locator;
  const identity = metadata?.sec_identity;
  const response = metadata?.response_metadata;
  const redirects = metadata?.redirect_chain;
  const anchor = intake.binding.transaction_input.transaction_anchor;
  if (!exactObject(descriptor,
    ['metadata', 'object_sha256', 'object_byte_length', 'immutable_sha256'])
    || !exactObject(metadata, DOCUMENT_METADATA_KEYS)
    || descriptor.object_sha256 !== object.sha256
    || descriptor.object_byte_length !== object.byte_length
    || !DIGEST.test(descriptor.immutable_sha256 || '')
    || metadata.schema_version !== 'SHARED_SEC_DOCUMENT/V1'
    || metadata.document_id !== object.document_id
    || metadata.transaction_id !== transactionId
    || !exactObject(locator, ['issuer_cik', 'accession_number', 'document_name'])
    || !exactObject(identity, ['issuer_cik', 'accession_number', 'document_name', 'source_role'])
    || !CIK.test(locator.issuer_cik || '') || !ACCESSION.test(locator.accession_number || '')
    || typeof locator.document_name !== 'string' || locator.document_name.length < 1
    || locator.document_name.length > 256
    || !codec.canonicalEqual(identity, { ...locator, source_role: intake.binding.source_role })
    || identity.issuer_cik !== anchor.issuer_cik
    || metadata.requested_url !== intake.public.source_url
    || typeof metadata.validated_final_url !== 'string'
    || !Array.isArray(redirects) || redirects.some(item => !exactObject(item, ['from', 'to', 'status'])
      || typeof item.from !== 'string' || typeof item.to !== 'string'
      || !Number.isSafeInteger(item.status))
    || !exactObject(response, ['status', 'content_type', 'retrieved_at', 'headers'])
    || !Number.isSafeInteger(response.status) || response.status !== 200
    || typeof response.content_type !== 'string' || response.content_type.length < 1
    || !exactTime(response.retrieved_at) || !stringMap(response.headers)
    || !DIGEST.test(metadata.raw_sha256 || '')
    || !Number.isSafeInteger(metadata.raw_byte_length) || metadata.raw_byte_length < 1
    || !DIGEST.test(metadata.canonical_sha256 || '')
    || !Number.isSafeInteger(metadata.canonical_byte_length) || metadata.canonical_byte_length < 1
    || typeof metadata.source_map_encoding !== 'string' || metadata.source_map_encoding.length < 1
    || !DIGEST.test(metadata.source_map_digest || '')
    || !DIGEST.test(metadata.source_map_compressed_sha256 || '')
    || (metadata.predecessor_document_id !== null
      && !DIGEST.test(metadata.predecessor_document_id || ''))
    || !Number.isSafeInteger(metadata.version_ordinal) || metadata.version_ordinal < 1
    || metadata.component_version !== CORE_RELEASE.component_version
    || metadata.component_digest !== CORE_RELEASE.component_digest
    || !codec.canonicalEqual(metadata.canonicalisation_profile, CANONICALISATION_PROFILE)) {
    throw failure('RECORD_INVALID');
  }
}

function createJournalRecordValidator({ intake_request: intakeRequest,
  requested_at: requestedAt } = {}) {
  try { assertOrdinarySourceIntakeRequest(intakeRequest); } catch {
    throw failure('INTAKE_REQUEST_INVALID');
  }
  if (!exactTime(requestedAt)) throw failure('REQUESTED_AT_INVALID');
  const codec = createSharedSourceRecordCodec({ failure });
  const boundIntake = codec.cloneRecord(intakeRequest);
  const journalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: boundIntake.ordinary_source_intake_id
  });
  function packageDigest(value) {
    return hash(Buffer.from(codec.canonicalJson(value), 'utf8'));
  }
  function recordDigest(record) {
    const { record_sha256: omitted, ...body } = record;
    return packageDigest(body);
  }
  return value => {
    const record = codec.cloneRecord(value);
    if (!exactObject(record, ['schema', 'ordinary_source_package_journal_id', 'version',
      'state', 'intake_request', 'requested_at', 'producer', 'core_release', 'transaction_id',
      'admission_set_id', 'registry_admission_basis', 'document_ids', 'objects',
      'registry_batch', 'package_digest', 'confirmation', 'record_sha256'])
      || record.schema !== ORDINARY_SOURCE_PACKAGE_JOURNAL_SCHEMA
      || !JOURNAL_ID.test(record.ordinary_source_package_journal_id)
      || record.ordinary_source_package_journal_id !== journalId
      || ![0, 1].includes(record.version)
      || !['PACKAGE_SAVED', 'ADMISSION_CONFIRMED'].includes(record.state)
      || (record.state === 'PACKAGE_SAVED' && (record.version !== 0 || record.confirmation !== null))
      || (record.state === 'ADMISSION_CONFIRMED' && (record.version !== 1
        || !exactObject(record.confirmation, ['basis', 'admission_set_id'])
        || !['CORE_RETURN_AND_REGISTRY', 'SAVED_PACKAGE_REGISTRY_REPLAY']
          .includes(record.confirmation.basis)
        || record.confirmation.admission_set_id !== record.admission_set_id))
      || !codec.canonicalEqual(record.intake_request, boundIntake)
      || record.requested_at !== requestedAt
      || !codec.canonicalEqual(record.producer, ORDINARY_SOURCE_PACKAGE_JOURNAL_PRODUCER)
      || !codec.canonicalEqual(record.core_release, CORE_RELEASE)
      || typeof record.transaction_id !== 'string' || !DIGEST.test(record.transaction_id)
      || typeof record.admission_set_id !== 'string' || !DIGEST.test(record.admission_set_id)
      || !['NEW_ADMISSION', 'WHOLE_EXISTING_ADMISSION']
        .includes(record.registry_admission_basis)
      || !Array.isArray(record.document_ids) || record.document_ids.length !== 1
      || typeof record.document_ids[0] !== 'string' || !DIGEST.test(record.document_ids[0])
      || !Array.isArray(record.objects) || record.objects.length !== 1
      || !exactObject(record.objects[0], ['document_id', 'key', 'sha256', 'byte_length'])
      || record.objects[0].document_id !== record.document_ids[0]
      || record.objects[0].key !== `objects/${record.objects[0].sha256}.json`
      || !DIGEST.test(record.objects[0].sha256)
      || !Number.isSafeInteger(record.objects[0].byte_length)
      || record.objects[0].byte_length < 1
      || record.objects[0].byte_length > MAX_OBJECT_BYTES
      || !exactObject(record.registry_batch, ['documents', 'admissions'])
      || !Array.isArray(record.registry_batch.documents)
      || record.registry_batch.documents.length !== 1
      || !Array.isArray(record.registry_batch.admissions)
      || record.registry_batch.admissions.length !== 1
      || !DIGEST.test(record.package_digest) || !DIGEST.test(record.record_sha256)
      || record.package_digest !== packageDigest({ transaction_id: record.transaction_id,
        admission_set_id: record.admission_set_id,
        registry_admission_basis: record.registry_admission_basis,
        document_ids: record.document_ids, objects: record.objects,
        registry_batch: record.registry_batch })
      || record.record_sha256 !== recordDigest(record)) {
      throw failure('RECORD_INVALID');
    }
    const descriptor = record.registry_batch.documents[0];
    validateDocumentDescriptor(descriptor, record.objects[0], boundIntake,
      record.transaction_id, codec);
    const admission = codec.admissionRecord(record.registry_batch.admissions[0]);
    if (admission.admission_set_id !== record.admission_set_id
      || admission.transaction_id !== record.transaction_id
      || !codec.canonicalEqual(admission.document_ids, record.document_ids)) {
      throw failure('RECORD_INVALID');
    }
    return record;
  };
}

function assertOrdinarySourcePackageJournalRecord(value, options) {
  return createJournalRecordValidator(options)(value);
}

function createOrdinarySourcePackageJournal({ core_store: coreStore,
  journal_store: journalStore, body_storage: bodyStorage,
  intake_request: intakeRequest, requested_at: requestedAt } = {}) {
  try { assertOrdinarySourceIntakeRequest(intakeRequest); } catch {
    throw failure('INTAKE_REQUEST_INVALID');
  }
  if (!exactTime(requestedAt)
    || !coreStore || REQUIRED_STORE_METHODS.some(name => typeof coreStore[name] !== 'function')
    || !journalStore || typeof journalStore.get !== 'function'
    || typeof journalStore.putIfAbsent !== 'function'
    || typeof journalStore.compareAndSwap !== 'function'
    || !bodyStorage || typeof bodyStorage.put !== 'function'
    || typeof bodyStorage.read !== 'function') throw failure('CONFIG_INVALID');

  const codec = createSharedSourceRecordCodec({ failure });
  const boundIntake = codec.cloneRecord(intakeRequest);
  const journalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: boundIntake.ordinary_source_intake_id
  });
  const assertJournalRecord = createJournalRecordValidator({
    intake_request: boundIntake,
    requested_at: requestedAt
  });
  let registeredTransactionId = null;

  function packageDigest(value) {
    return hash(Buffer.from(codec.canonicalJson(value), 'utf8'));
  }

  function recordDigest(record) {
    const { record_sha256: omitted, ...body } = record;
    return packageDigest(body);
  }

  function bindingBody() {
    return {
      intake_request: boundIntake,
      requested_at: requestedAt,
      producer: ORDINARY_SOURCE_PACKAGE_JOURNAL_PRODUCER,
      core_release: CORE_RELEASE
    };
  }

  function assertBoundTransaction(transaction) {
    const input = boundIntake.binding.transaction_input;
    if (!codec.canonicalEqual({
      target_identity: transaction.target_identity,
      transaction_anchor: transaction.transaction_anchor,
      announced_transaction_ordinal: transaction.announced_transaction_ordinal
    }, input)) throw failure('TRANSACTION_BINDING_MISMATCH');
    return transaction;
  }

  function assertPackageBinding(prepared, transactionId) {
    if (prepared.kind !== 'ADMISSION' || prepared.documents.length !== 1
      || prepared.admission.transaction_id !== transactionId
      || prepared.documents[0].document.transaction_id !== transactionId
      || prepared.documents[0].document.requested_url !== boundIntake.public.source_url
      || prepared.documents[0].document.sec_identity.source_role !== boundIntake.binding.source_role) {
      throw failure('PACKAGE_BINDING_MISMATCH');
    }
    return prepared;
  }

  async function readBoundTransaction(transactionId) {
    let value;
    try { value = await coreStore.getTransaction(transactionId); }
    catch { throw failure('REGISTRY_TRANSACTION_INVALID'); }
    if (value == null) throw failure('REGISTRY_TRANSACTION_INVALID');
    let transaction;
    try { transaction = assertBoundTransaction(codec.transactionRecord(value)); }
    catch { throw failure('REGISTRY_TRANSACTION_INVALID'); }
    if (transaction.transaction_id !== transactionId) {
      throw failure('REGISTRY_TRANSACTION_INVALID');
    }
    registeredTransactionId = transactionId;
    return transaction;
  }

  function summary(record) {
    return codec.cloneRecord({
      ordinary_source_package_journal_id: record.ordinary_source_package_journal_id,
      state: record.state,
      version: record.version,
      transaction_id: record.transaction_id,
      admission_set_id: record.admission_set_id,
      document_ids: record.document_ids,
      package_digest: record.package_digest,
      confirmation: record.confirmation
    });
  }

  async function readSavedRecord({ required = false } = {}) {
    let value;
    try { value = await journalStore.get(journalId); }
    catch { throw failure('JOURNAL_READ_FAILED'); }
    if (value == null) {
      if (required) throw failure('PACKAGE_NOT_SAVED');
      return null;
    }
    return assertJournalRecord(value);
  }

  async function loadGraph(record) {
    const saved = assertJournalRecord(record);
    const object = saved.objects[0];
    let bytes;
    try { bytes = await bodyStorage.read({ key: object.key, sha256: object.sha256,
      byteLength: object.byte_length }); }
    catch { throw failure('OBJECT_READ_FAILED'); }
    if (!Buffer.isBuffer(bytes) || bytes.length !== object.byte_length || hash(bytes) !== object.sha256) {
      throw failure('OBJECT_READ_FAILED');
    }
    let document;
    try {
      document = JSON.parse(bytes.toString('utf8'));
      if (!Buffer.from(codec.canonicalJson(document), 'utf8').equals(bytes)) {
        throw failure('OBJECT_INVALID');
      }
      document = codec.documentRecord(document);
    } catch (error) {
      if (error?.message?.startsWith('ORDINARY_SOURCE_PACKAGE_JOURNAL_')) throw error;
      throw failure('OBJECT_INVALID');
    }
    const prepared = assertPackageBinding(codec.prepareWriteBatch({ documents: [document],
      admissions: saved.registry_batch.admissions }), saved.transaction_id);
    if (!codec.canonicalEqual(prepared.documents[0].row, saved.registry_batch.documents[0])
      || prepared.admission.admission_set_id !== saved.admission_set_id
      || document.document_id !== saved.document_ids[0]
      || document.transaction_id !== saved.transaction_id) throw failure('OBJECT_GRAPH_MISMATCH');
    await readBoundTransaction(saved.transaction_id);
    return { record: saved, document,
      batch: { documents: [document], admissions: [prepared.admission] } };
  }

  function immutableDocumentEqual(incoming, stored) {
    const left = codec.cloneRecord(incoming);
    const right = codec.cloneRecord(stored);
    delete left.predecessor_document_id;
    delete left.version_ordinal;
    delete right.predecessor_document_id;
    delete right.version_ordinal;
    return codec.canonicalEqual(left, right);
  }

  async function registryAdmissionBasis(prepared) {
    let admission;
    try { admission = await coreStore.getAdmission(prepared.admission.admission_set_id); }
    catch { throw failure('REGISTRY_READ_FAILED'); }
    if (admission == null) return 'NEW_ADMISSION';
    let document;
    try { document = await coreStore.getDocument(prepared.documents[0].document.document_id); }
    catch { throw failure('REGISTRY_READ_FAILED'); }
    if (document == null) throw failure('REGISTRY_INCOMPLETE');
    let checkedAdmission;
    let checkedDocument;
    try {
      checkedAdmission = codec.admissionRecord(admission);
      checkedDocument = codec.documentRecord(document);
    } catch { throw failure('REGISTRY_INVALID'); }
    if (!codec.canonicalEqual(checkedAdmission, prepared.admission)
      || !immutableDocumentEqual(prepared.documents[0].document, checkedDocument)) {
      throw failure('REGISTRY_MISMATCH');
    }
    return 'WHOLE_EXISTING_ADMISSION';
  }

  async function proveRegistry(graph) {
    let admission;
    let document;
    try {
      [admission, document] = await Promise.all([
        coreStore.getAdmission(graph.record.admission_set_id),
        coreStore.getDocument(graph.document.document_id)
      ]);
    } catch { throw failure('REGISTRY_READ_FAILED'); }
    if (admission == null || document == null) throw failure('REGISTRY_INCOMPLETE');
    let checkedAdmission;
    let checkedDocument;
    try {
      checkedAdmission = codec.admissionRecord(admission);
      checkedDocument = codec.documentRecord(document);
    } catch { throw failure('REGISTRY_INVALID'); }
    const documentMatches = graph.record.registry_admission_basis === 'WHOLE_EXISTING_ADMISSION'
      ? immutableDocumentEqual(graph.document, checkedDocument)
      : codec.canonicalEqual(graph.document, checkedDocument);
    if (!codec.canonicalEqual(checkedAdmission, graph.batch.admissions[0]) || !documentMatches) {
      throw failure('REGISTRY_MISMATCH');
    }
  }

  async function installRecord(record) {
    try { await journalStore.putIfAbsent(journalId, codec.cloneRecord(record)); } catch {}
    const saved = await readSavedRecord({ required: true });
    if (!codec.canonicalEqual(saved, record)) throw failure('JOURNAL_CONFLICT');
    return saved;
  }

  async function confirmRecord(record, basis) {
    if (record.state === 'ADMISSION_CONFIRMED') return record;
    const next = { ...record, version: 1, state: 'ADMISSION_CONFIRMED',
      confirmation: { basis, admission_set_id: record.admission_set_id } };
    next.record_sha256 = recordDigest(next);
    try { await journalStore.compareAndSwap(journalId, 0, codec.cloneRecord(next)); } catch {}
    const saved = await readSavedRecord({ required: true });
    if (!codec.canonicalEqual(saved, next)) throw failure('JOURNAL_CONFIRMATION_CONFLICT');
    return saved;
  }

  async function saveObject(item) {
    const key = `objects/${item.row.object_sha256}.json`;
    let receipt;
    try { receipt = await bodyStorage.put({ key, bytes: Buffer.from(item.body) }); }
    catch { throw failure('OBJECT_WRITE_FAILED'); }
    if (!exactObject(receipt, ['key', 'sha256', 'byte_length'])
      || receipt.key !== key || receipt.sha256 !== item.row.object_sha256
      || receipt.byte_length !== item.body.length) throw failure('OBJECT_WRITE_FAILED');
    let saved;
    try { saved = await bodyStorage.read({ key, sha256: receipt.sha256,
      byteLength: receipt.byte_length }); }
    catch { throw failure('OBJECT_READ_FAILED'); }
    if (!Buffer.isBuffer(saved) || !saved.equals(item.body)) throw failure('OBJECT_READ_FAILED');
    return { document_id: item.document.document_id, ...receipt };
  }

  async function forwardWithReadback(batch, graphFactory) {
    try {
      return await coreStore.writeBatch(codec.cloneRecord(batch));
    } catch {
      const graph = await graphFactory();
      await proveRegistry(graph);
      return { state: 'COMMITTED', admission_set_id: graph.record.admission_set_id };
    }
  }

  const store = Object.freeze({
    async getTransaction(id) {
      const value = await coreStore.getTransaction(id);
      if (value !== null && value !== undefined) {
        const transaction = assertBoundTransaction(codec.transactionRecord(value));
        if (transaction.transaction_id !== id) throw failure('TRANSACTION_BINDING_MISMATCH');
        registeredTransactionId = transaction.transaction_id;
        return codec.cloneRecord(transaction);
      }
      return value;
    },
    async getDocumentByLocator(locator) {
      return coreStore.getDocumentByLocator(locator);
    },
    async getLatestDocumentVersion(key) {
      return coreStore.getLatestDocumentVersion(key);
    },
    async writeBatch(value) {
      const prepared = codec.prepareWriteBatch(value);
      if (prepared.kind === 'TRANSACTION') {
        assertBoundTransaction(prepared.transaction);
        let result;
        try { result = await coreStore.writeBatch(codec.cloneRecord(prepared.batch)); }
        catch {
          let saved;
          try { saved = await coreStore.getTransaction(prepared.transaction.transaction_id); }
          catch { throw failure('TRANSACTION_WRITE_FAILED'); }
          if (!saved || !codec.canonicalEqual(codec.transactionRecord(saved), prepared.transaction)) {
            throw failure('TRANSACTION_WRITE_FAILED');
          }
          result = { state: 'COMMITTED', transaction_id: prepared.transaction.transaction_id };
        }
        registeredTransactionId = prepared.transaction.transaction_id;
        return result;
      }
      if (registeredTransactionId === null) throw failure('PACKAGE_BINDING_MISMATCH');
      assertPackageBinding(prepared, registeredTransactionId);
      const admissionBasis = await registryAdmissionBasis(prepared);
      const expectedObject = {
        document_id: prepared.documents[0].document.document_id,
        key: `objects/${prepared.documents[0].row.object_sha256}.json`,
        sha256: prepared.documents[0].row.object_sha256,
        byte_length: prepared.documents[0].body.length
      };
      const packageBody = {
        transaction_id: registeredTransactionId,
        admission_set_id: prepared.admission.admission_set_id,
        registry_admission_basis: admissionBasis,
        document_ids: prepared.admission.document_ids,
        objects: [expectedObject],
        registry_batch: { documents: [prepared.documents[0].row],
          admissions: [prepared.admission] }
      };
      const record = {
        schema: ORDINARY_SOURCE_PACKAGE_JOURNAL_SCHEMA,
        ordinary_source_package_journal_id: journalId,
        version: 0,
        state: 'PACKAGE_SAVED',
        ...bindingBody(),
        ...packageBody,
        package_digest: packageDigest(packageBody),
        confirmation: null,
        record_sha256: null
      };
      record.record_sha256 = recordDigest(record);
      const existing = await readSavedRecord();
      if (existing) {
        const existingGraph = await loadGraph(existing);
        const documentMatches = existing.registry_admission_basis
          === 'WHOLE_EXISTING_ADMISSION'
          ? immutableDocumentEqual(prepared.documents[0].document, existingGraph.document)
          : codec.canonicalEqual(prepared.documents[0].document, existingGraph.document);
        if (!codec.canonicalEqual(existingGraph.batch.admissions[0], prepared.admission)
          || !documentMatches) {
          throw failure('JOURNAL_CONFLICT');
        }
        if (existing.state === 'ADMISSION_CONFIRMED') {
          await proveRegistry(existingGraph);
          return { state: 'COMMITTED', admission_set_id: existing.admission_set_id };
        }
        return forwardWithReadback(existingGraph.batch, async () => existingGraph);
      }
      const savedObject = await saveObject(prepared.documents[0]);
      if (!codec.canonicalEqual(savedObject, expectedObject)) throw failure('OBJECT_WRITE_FAILED');
      const saved = await installRecord(record);
      const graph = await loadGraph(saved);
      return forwardWithReadback(graph.batch, async () => graph);
    },
    async getDocument(id) { return coreStore.getDocument(id); },
    async getAdmission(id) { return coreStore.getAdmission(id); }
  });

  return Object.freeze({
    store,
    async readState() {
      const saved = await readSavedRecord();
      if (saved === null) return null;
      const graph = await loadGraph(saved);
      if (saved.state === 'ADMISSION_CONFIRMED') await proveRegistry(graph);
      return summary(saved);
    },
    async replaySavedPackage() {
      const graph = await loadGraph(await readSavedRecord({ required: true }));
      if (graph.record.state === 'PACKAGE_SAVED') {
        await forwardWithReadback(graph.batch, async () => graph);
        await proveRegistry(graph);
        graph.record = await confirmRecord(graph.record, 'SAVED_PACKAGE_REGISTRY_REPLAY');
      } else {
        await proveRegistry(graph);
      }
      return summary(graph.record);
    },
    async confirmCoreResult(value) {
      if (!exactObject(value, ['admission_set_id'])
        || typeof value.admission_set_id !== 'string' || !DIGEST.test(value.admission_set_id)) {
        throw failure('CORE_RESULT_INVALID');
      }
      const graph = await loadGraph(await readSavedRecord({ required: true }));
      if (value.admission_set_id !== graph.record.admission_set_id) {
        throw failure('CORE_RESULT_MISMATCH');
      }
      await proveRegistry(graph);
      const confirmed = await confirmRecord(graph.record, 'CORE_RETURN_AND_REGISTRY');
      return summary(confirmed);
    }
  });
}

module.exports = { ORDINARY_SOURCE_PACKAGE_JOURNAL_SCHEMA,
  ORDINARY_SOURCE_PACKAGE_JOURNAL_PRODUCER, assertOrdinarySourcePackageJournalRecord,
  createOrdinarySourcePackageJournal };
