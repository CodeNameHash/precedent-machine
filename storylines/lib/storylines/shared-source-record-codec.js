'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharedSourceCore = require('@precedent-machine/shared-source-core');
const { projectDocument } = require('./released-shared-source-core');

const PACKAGE_VERSION = '1.0.3';
const COMPONENT_VERSION = 'SHARED_SEC_INGEST/V1.0.3';
const COMPONENT_DIGEST = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4';
const CANONICAL_BYTES_SHA256 = '1f32deed8ac4f987199cac402a10dd3173291bc869d05a94d86ec1b0c18094f1';
const MAX_RECORD_BYTES = 50 * 1024 * 1024;
const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 1_000_000;
const DIGEST = /^[a-f0-9]{64}$/;
const CIK = /^[0-9]{10}$/;
const ACCESSION = /^[0-9]{10}-[0-9]{2}-[0-9]{6}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const BINARY_FIELDS = ['exact_response_bytes_base64', 'canonical_utf8_base64',
  'canonical_to_raw_source_map_base64'];
const DOCUMENT_KEYS = ['schema_version', 'document_id', 'transaction_id', 'sec_identity',
  'sec_locator', 'requested_url', 'validated_final_url', 'redirect_chain', 'response_metadata',
  'exact_response_bytes_base64', 'raw_sha256', 'raw_byte_length', 'canonical_utf8_base64',
  'canonical_sha256', 'canonical_byte_length', 'source_map_encoding',
  'canonical_to_raw_source_map_base64', 'source_map_digest', 'source_map_compressed_sha256',
  'predecessor_document_id', 'version_ordinal', 'component_version', 'component_digest',
  'canonicalisation_profile'];

function defaultFailure(code) { return new Error(`SHARED_SOURCE_RECORD_CODEC_${code}`); }
function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function loadCanonicalModule(failure) {
  const entry = require.resolve('@precedent-machine/shared-source-core');
  const root = fs.realpathSync(path.dirname(entry));
  const packagePath = path.join(root, 'package.json');
  const modulePath = path.join(root, 'canonical-bytes.js');
  let packageRecord;
  let metadata;
  try {
    packageRecord = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    metadata = fs.lstatSync(modulePath);
  } catch { throw failure('CANONICAL_PACKAGE_MISMATCH'); }
  if (packageRecord.version !== PACKAGE_VERSION || path.basename(entry) !== 'index.js'
    || !metadata.isFile() || metadata.isSymbolicLink() || fs.realpathSync(modulePath) !== modulePath
    || hash(fs.readFileSync(modulePath)) !== CANONICAL_BYTES_SHA256
    || sharedSourceCore.COMPONENT_VERSION !== COMPONENT_VERSION
    || sharedSourceCore.COMPONENT_CODE_DIGEST !== COMPONENT_DIGEST) {
    throw failure('CANONICAL_PACKAGE_MISMATCH');
  }
  const loaded = require(modulePath);
  if (typeof loaded.canonicalJson !== 'function' || typeof loaded.contentId !== 'function'
    || typeof loaded.sha256Hex !== 'function') throw failure('CANONICAL_PACKAGE_MISMATCH');
  return loaded;
}

function createSharedSourceRecordCodec({ failure = defaultFailure } = {}) {
  if (typeof failure !== 'function') throw defaultFailure('CONFIG_INVALID');
  const canonical = loadCanonicalModule(failure);

  function plainJson(value) {
    let nodes = 0;
    const seen = new Set();
    function visit(item, depth) {
      nodes += 1;
      if (nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) throw failure('RECORD_INVALID');
      if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) throw failure('RECORD_INVALID');
        return;
      }
      if (typeof item !== 'object' || seen.has(item)) throw failure('RECORD_INVALID');
      if ((Array.isArray(item) && Object.getPrototypeOf(item) !== Array.prototype)
        || (!Array.isArray(item)
          && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))) {
        throw failure('RECORD_INVALID');
      }
      const keys = Reflect.ownKeys(item);
      if (keys.some(key => typeof key !== 'string')) throw failure('RECORD_INVALID');
      seen.add(item);
      try {
        const selectedKeys = Array.isArray(item) ? keys.filter(key => key !== 'length') : keys;
        if (Array.isArray(item) && (selectedKeys.length !== item.length
          || selectedKeys.some((key, index) => key !== String(index)))) {
          throw failure('RECORD_INVALID');
        }
        for (const key of selectedKeys) {
          const descriptor = Object.getOwnPropertyDescriptor(item, key);
          if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
            throw failure('RECORD_INVALID');
          }
          visit(descriptor.value, depth + 1);
        }
      } finally { seen.delete(item); }
    }
    visit(value, 0);
    let encoded;
    try { encoded = canonical.canonicalJson(value); } catch { throw failure('RECORD_INVALID'); }
    const bytes = Buffer.from(encoded, 'utf8');
    if (bytes.length < 1 || bytes.length > MAX_RECORD_BYTES) throw failure('RECORD_TOO_LARGE');
    return { value: JSON.parse(encoded), encoded, bytes };
  }

  function cloneRecord(value) { return plainJson(value).value; }
  function canonicalJson(value) { return plainJson(value).encoded; }
  function canonicalEqual(left, right) { return canonicalJson(left) === canonicalJson(right); }
  function transactionRecord(value) {
    const record = cloneRecord(value);
    if (!exactKeys(record, ['schema_version', 'transaction_id', 'target_identity',
      'transaction_anchor', 'announced_transaction_ordinal', 'identity_payload',
      'component_version', 'component_digest'])
      || record.schema_version !== 'SHARED_SOURCE_TRANSACTION/V1'
      || typeof record.transaction_id !== 'string' || !DIGEST.test(record.transaction_id)
      || typeof record.target_identity !== 'string' || !CIK.test(record.target_identity)
      || !exactKeys(record.transaction_anchor,
        ['issuer_cik', 'accession_number', 'document_role'])
      || typeof record.transaction_anchor.issuer_cik !== 'string'
      || !CIK.test(record.transaction_anchor.issuer_cik)
      || typeof record.transaction_anchor.accession_number !== 'string'
      || !ACCESSION.test(record.transaction_anchor.accession_number)
      || typeof record.transaction_anchor.document_role !== 'string'
      || !ROLE.test(record.transaction_anchor.document_role)
      || !Number.isSafeInteger(record.announced_transaction_ordinal)
      || record.announced_transaction_ordinal < 0
      || record.component_version !== COMPONENT_VERSION || record.component_digest !== COMPONENT_DIGEST
      || canonical.canonicalJson(record.identity_payload) !== canonical.canonicalJson({
        schema: 'PUBLIC_MA_DEAL/V1', payload: { target_cik: record.target_identity,
          transaction_anchor: record.transaction_anchor,
          announced_transaction_ordinal: record.announced_transaction_ordinal } })
      || canonical.sha256Hex(canonical.canonicalJson(record.identity_payload)) !== record.transaction_id) {
      throw failure('TRANSACTION_INVALID');
    }
    return record;
  }
  function admissionRecord(value) {
    const record = cloneRecord(value);
    if (!exactKeys(record, ['schema_version', 'transaction_id', 'document_ids',
      'component_version', 'component_digest', 'admission_set_id'])
      || record.schema_version !== 'SHARED_SOURCE_ADMISSION_SET/V1'
      || typeof record.transaction_id !== 'string' || !DIGEST.test(record.transaction_id)
      || typeof record.admission_set_id !== 'string' || !DIGEST.test(record.admission_set_id)
      || !Array.isArray(record.document_ids) || record.document_ids.length < 1
      || record.document_ids.length > 100 || record.document_ids.some(id =>
        typeof id !== 'string' || !DIGEST.test(id))
      || new Set(record.document_ids).size !== record.document_ids.length
      || record.component_version !== COMPONENT_VERSION || record.component_digest !== COMPONENT_DIGEST) {
      throw failure('ADMISSION_INVALID');
    }
    const { admission_set_id: omitted, ...body } = record;
    if (canonical.contentId('SHARED_SOURCE_ADMISSION_SET/V1', body) !== record.admission_set_id) {
      throw failure('ADMISSION_INVALID');
    }
    return record;
  }
  function documentRecord(value) {
    const record = cloneRecord(value);
    if (!exactKeys(record, DOCUMENT_KEYS) || record.schema_version !== 'SHARED_SEC_DOCUMENT/V1'
      || typeof record.document_id !== 'string' || !DIGEST.test(record.document_id)
      || typeof record.transaction_id !== 'string' || !DIGEST.test(record.transaction_id)
      || !exactKeys(record.sec_locator, ['issuer_cik', 'accession_number', 'document_name'])
      || !exactKeys(record.sec_identity,
        ['issuer_cik', 'accession_number', 'document_name', 'source_role'])
      || typeof record.sec_locator.issuer_cik !== 'string'
      || !CIK.test(record.sec_locator.issuer_cik)
      || typeof record.sec_locator.accession_number !== 'string'
      || !ACCESSION.test(record.sec_locator.accession_number)
      || typeof record.sec_locator.document_name !== 'string'
      || record.sec_locator.document_name.length < 1 || record.sec_locator.document_name.length > 256
      || canonical.canonicalJson(record.sec_identity) !== canonical.canonicalJson({ ...record.sec_locator,
        source_role: record.sec_identity.source_role })
      || typeof record.sec_identity.source_role !== 'string'
      || !ROLE.test(record.sec_identity.source_role)
      || !Number.isSafeInteger(record.version_ordinal) || record.version_ordinal < 1
      || record.version_ordinal > 2_147_483_647
      || (record.predecessor_document_id !== null
        && (typeof record.predecessor_document_id !== 'string'
          || !DIGEST.test(record.predecessor_document_id)))
      || record.component_version !== COMPONENT_VERSION || record.component_digest !== COMPONENT_DIGEST
      || typeof record.exact_response_bytes_base64 !== 'string'
      || typeof record.canonical_utf8_base64 !== 'string'
      || typeof record.canonical_to_raw_source_map_base64 !== 'string') {
      throw failure('DOCUMENT_INVALID');
    }
    try { projectDocument(record); } catch { throw failure('DOCUMENT_INVALID'); }
    return record;
  }
  function documentDescriptor(value) {
    const document = documentRecord(value);
    const body = plainJson(document).bytes;
    const metadata = cloneRecord(document);
    for (const field of BINARY_FIELDS) delete metadata[field];
    const immutable = cloneRecord(document);
    delete immutable.predecessor_document_id;
    delete immutable.version_ordinal;
    return { document, body,
      row: { metadata, object_sha256: hash(body), object_byte_length: body.length,
        immutable_sha256: canonical.sha256Hex(canonical.canonicalJson(immutable)) } };
  }
  function prepareWriteBatch(value) {
    const batch = cloneRecord(value);
    if (exactKeys(batch, ['transactions'])) {
      if (!Array.isArray(batch.transactions) || batch.transactions.length !== 1) {
        throw failure('BATCH_INVALID');
      }
      const transaction = transactionRecord(batch.transactions[0]);
      return { kind: 'TRANSACTION', batch: { transactions: [transaction] }, transaction };
    }
    if (!exactKeys(batch, ['documents', 'admissions']) || !Array.isArray(batch.documents)
      || batch.documents.length < 1 || batch.documents.length > 100
      || !Array.isArray(batch.admissions) || batch.admissions.length !== 1) {
      throw failure('BATCH_INVALID');
    }
    const documents = batch.documents.map(documentDescriptor);
    const admission = admissionRecord(batch.admissions[0]);
    if (documents.some(item => item.document.transaction_id !== admission.transaction_id)
      || !canonicalEqual(documents.map(item => item.document.document_id), admission.document_ids)) {
      throw failure('BATCH_INVALID');
    }
    return { kind: 'ADMISSION', batch: { documents: documents.map(item => item.document),
      admissions: [admission] }, documents, admission };
  }

  return Object.freeze({ cloneRecord, transactionRecord, admissionRecord, documentRecord,
    documentDescriptor, prepareWriteBatch, canonicalEqual, canonicalJson });
}

module.exports = { createSharedSourceRecordCodec };
