'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { MAX_SHARED_SOURCE_BODY_BYTES } = require('./shared-source-body-storage');
const { createSharedSourceRecordCodec }
  = require('../storylines/shared-source-record-codec');

const DIGEST = /^[a-f0-9]{64}$/;
const CIK = /^[0-9]{10}$/;
const ACCESSION = /^[0-9]{10}-[0-9]{2}-[0-9]{6}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const DOCUMENT_ROW_KEYS = ['document_id', 'transaction_id', 'source_role', 'version_ordinal',
  'predecessor_document_id', 'metadata', 'object_sha256', 'object_byte_length', 'immutable_sha256'];

function failure(code) { return new Error(`SHARED_SOURCE_STORE_${code}`); }
function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function createSupabaseSharedSourceStore({ env = process.env, clientFactory = createClient,
  bodyStorage } = {}) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  if (!bodyStorage || typeof bodyStorage.read !== 'function' || typeof bodyStorage.put !== 'function'
    || typeof clientFactory !== 'function') throw failure('CONFIG_INVALID');
  const codec = createSharedSourceRecordCodec({ failure });
  const { cloneRecord, transactionRecord, admissionRecord, documentRecord,
    documentDescriptor: descriptor, prepareWriteBatch, canonicalEqual, canonicalJson } = codec;
  const client = clientFactory(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    throw failure('CONFIG_INVALID');
  }

  function exactResult(result) {
    const minimal = exactKeys(result, ['data', 'error']);
    const installed = exactKeys(result,
      ['success', 'error', 'data', 'count', 'status', 'statusText']);
    if (!minimal && !installed) throw failure('DATABASE_RESPONSE_INVALID');
    const keys = installed
      ? ['success', 'error', 'data', 'count', 'status', 'statusText'] : ['data', 'error'];
    const values = {};
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(result, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
        || descriptor.value === undefined) throw failure('DATABASE_RESPONSE_INVALID');
      values[key] = descriptor.value;
    }
    if (installed && (typeof values.success !== 'boolean'
      || (values.count !== null && (!Number.isSafeInteger(values.count) || values.count < 0))
      || !Number.isSafeInteger(values.status) || typeof values.statusText !== 'string')) {
      throw failure('DATABASE_RESPONSE_INVALID');
    }
    if (installed) {
      const success = values.success === true && values.error === null
        && values.status >= 200 && values.status <= 299;
      const rejected = values.success === false && values.error !== null && values.data === null
        && (values.status === 0 || (values.status >= 400 && values.status <= 599));
      if (!success && !rejected) throw failure('DATABASE_RESPONSE_INVALID');
    }
    if (values.error !== null) throw failure('DATABASE_FAILED');
    return values.data === null ? null : cloneRecord(values.data);
  }
  async function query(table, filters, order) {
    let result;
    try {
      let request = client.from(table).select(table === 'shared_source_transactions'
        || table === 'shared_source_admissions' ? 'record' : DOCUMENT_ROW_KEYS.join(','));
      for (const [column, value] of Object.entries(filters)) request = request.eq(column, value);
      if (order) request = request.order(order, { ascending: false }).limit(1);
      result = await request.maybeSingle();
    } catch { throw failure('READ_FAILED'); }
    try {
      const data = exactResult(result);
      if (data !== null && !exactKeys(data, table === 'shared_source_documents'
        ? DOCUMENT_ROW_KEYS : ['record'])) throw failure('DATABASE_RESPONSE_INVALID');
      return data;
    } catch { throw failure('READ_FAILED'); }
  }
  async function storedDocument(row) {
    let selected;
    try {
      selected = cloneRecord(row);
      if (!exactKeys(selected, DOCUMENT_ROW_KEYS)
        || !DIGEST.test(selected.document_id || '') || !DIGEST.test(selected.transaction_id || '')
        || !ROLE.test(selected.source_role || '') || !Number.isSafeInteger(selected.version_ordinal)
        || (selected.predecessor_document_id !== null
          && !DIGEST.test(selected.predecessor_document_id || ''))
        || !DIGEST.test(selected.object_sha256 || '') || !DIGEST.test(selected.immutable_sha256 || '')
        || !Number.isSafeInteger(selected.object_byte_length)
        || selected.object_byte_length < 1 || selected.object_byte_length > MAX_SHARED_SOURCE_BODY_BYTES) {
        throw failure('DOCUMENT_STORED_INVALID');
      }
      const bytes = await bodyStorage.read({ key: `objects/${selected.object_sha256}.json`,
        sha256: selected.object_sha256, byteLength: selected.object_byte_length,
        maxBytes: MAX_SHARED_SOURCE_BODY_BYTES });
      if (!Buffer.isBuffer(bytes) || bytes.length !== selected.object_byte_length
        || hash(bytes) !== selected.object_sha256) throw failure('DOCUMENT_BODY_INVALID');
      const text = bytes.toString('utf8');
      const parsed = JSON.parse(text);
      const checked = documentRecord(parsed);
      if (canonicalJson(checked) !== text) throw failure('DOCUMENT_BODY_INVALID');
      const derived = descriptor(checked).row;
      if (!canonicalEqual(derived.metadata, selected.metadata)
        || derived.object_sha256 !== selected.object_sha256
        || derived.object_byte_length !== selected.object_byte_length
        || derived.immutable_sha256 !== selected.immutable_sha256
        || checked.document_id !== selected.document_id
        || checked.transaction_id !== selected.transaction_id
        || checked.sec_identity.source_role !== selected.source_role
        || checked.version_ordinal !== selected.version_ordinal
        || checked.predecessor_document_id !== selected.predecessor_document_id) {
        throw failure('DOCUMENT_BODY_INVALID');
      }
      return checked;
    } catch { throw failure('READ_FAILED'); }
  }
  async function getTransaction(transactionId) {
    if (typeof transactionId !== 'string' || !DIGEST.test(transactionId)) {
      throw failure('INPUT_INVALID');
    }
    const row = await query('shared_source_transactions', { transaction_id: transactionId });
    if (row === null) return null;
    try {
      const record = transactionRecord(row.record);
      if (record.transaction_id !== transactionId) throw failure('TRANSACTION_INVALID');
      return record;
    } catch { throw failure('READ_FAILED'); }
  }
  async function getAdmission(admissionSetId) {
    if (typeof admissionSetId !== 'string' || !DIGEST.test(admissionSetId)) {
      throw failure('INPUT_INVALID');
    }
    const row = await query('shared_source_admissions', { admission_set_id: admissionSetId });
    if (row === null) return null;
    try {
      const record = admissionRecord(row.record);
      if (record.admission_set_id !== admissionSetId) throw failure('ADMISSION_INVALID');
      return record;
    } catch { throw failure('READ_FAILED'); }
  }
  async function getDocument(documentId) {
    if (typeof documentId !== 'string' || !DIGEST.test(documentId)) {
      throw failure('INPUT_INVALID');
    }
    const row = await query('shared_source_documents', { document_id: documentId });
    if (row === null) return null;
    const document = await storedDocument(row);
    if (document.document_id !== documentId) throw failure('READ_FAILED');
    return document;
  }
  async function getDocumentByLocator(locator) {
    const selected = cloneRecord(locator);
    if (!exactKeys(selected, ['issuer_cik', 'accession_number', 'document_name'])
      || typeof selected.issuer_cik !== 'string' || !CIK.test(selected.issuer_cik)
      || typeof selected.accession_number !== 'string' || !ACCESSION.test(selected.accession_number)
      || typeof selected.document_name !== 'string' || selected.document_name.length < 1
      || selected.document_name.length > 256) throw failure('INPUT_INVALID');
    const row = await query('shared_source_documents', selected, 'version_ordinal');
    if (row === null) return null;
    const document = await storedDocument(row);
    if (!canonicalEqual(document.sec_locator, selected)) throw failure('READ_FAILED');
    return document;
  }
  async function getLatestDocumentVersion(input) {
    const selected = cloneRecord(input);
    if (!exactKeys(selected, ['transaction_id', 'source_role'])
      || typeof selected.transaction_id !== 'string' || !DIGEST.test(selected.transaction_id)
      || typeof selected.source_role !== 'string' || !ROLE.test(selected.source_role)) {
      throw failure('INPUT_INVALID');
    }
    const row = await query('shared_source_documents', selected, 'version_ordinal');
    if (row === null) return null;
    const document = await storedDocument(row);
    if (document.transaction_id !== selected.transaction_id
      || document.sec_identity.source_role !== selected.source_role) throw failure('READ_FAILED');
    return document;
  }
  function replayLineageAllowed(incoming, stored) {
    const left = cloneRecord(incoming);
    const right = cloneRecord(stored);
    delete left.predecessor_document_id;
    delete left.version_ordinal;
    delete right.predecessor_document_id;
    delete right.version_ordinal;
    return canonicalEqual(left, right);
  }
  async function existingAdmissionMatches(admission, documents) {
    const existing = await getAdmission(admission.admission_set_id);
    if (!existing) return false;
    if (!canonicalEqual(existing, admission)) throw failure('REPLAY_CONFLICT');
    const byId = new Map(documents.map(item => [item.document.document_id, item.document]));
    for (const documentId of admission.document_ids) {
      const incoming = byId.get(documentId);
      const stored = await getDocument(documentId);
      if (!incoming || !stored || !replayLineageAllowed(incoming, stored)) {
        throw failure('REPLAY_CONFLICT');
      }
    }
    return true;
  }
  async function rpc(batch) {
    let result;
    try { result = await client.rpc('shared_source_write_batch', { batch }); }
    catch { throw failure('DATABASE_FAILED'); }
    return exactResult(result);
  }
  function committed(value, key, id) {
    return exactKeys(value, ['state', key]) && value.state === 'COMMITTED' && value[key] === id;
  }
  async function writeBatch(input) {
    const prepared = prepareWriteBatch(input);
    if (prepared.kind === 'TRANSACTION') {
      const { transaction } = prepared;
      let result;
      try { result = await rpc({ transactions: [transaction] }); } catch { result = null; }
      if (committed(result, 'transaction_id', transaction.transaction_id)) return result;
      let existing;
      try { existing = await getTransaction(transaction.transaction_id); } catch { existing = null; }
      if (existing && canonicalEqual(existing, transaction)) {
        return { state: 'COMMITTED', transaction_id: transaction.transaction_id };
      }
      throw failure('WRITE_FAILED');
    }
    const { documents, admission } = prepared;
    if (await existingAdmissionMatches(admission, documents)) {
      return { state: 'COMMITTED', admission_set_id: admission.admission_set_id };
    }
    for (const item of documents) {
      let saved;
      try {
        saved = cloneRecord(await bodyStorage.put({ key: `objects/${item.row.object_sha256}.json`,
          bytes: item.body }));
      } catch { throw failure('BODY_WRITE_FAILED'); }
      if (!exactKeys(saved, ['key', 'sha256', 'byte_length'])
        || saved.key !== `objects/${item.row.object_sha256}.json`
        || saved.sha256 !== item.row.object_sha256 || saved.byte_length !== item.body.length) {
        throw failure('BODY_WRITE_FAILED');
      }
    }
    const rpcBatch = { documents: documents.map(item => item.row), admissions: [admission] };
    let result;
    try { result = await rpc(rpcBatch); } catch { result = null; }
    if (committed(result, 'admission_set_id', admission.admission_set_id)) return result;
    if (await existingAdmissionMatches(admission, documents)) {
      return { state: 'COMMITTED', admission_set_id: admission.admission_set_id };
    }
    throw failure('WRITE_FAILED');
  }

  return Object.freeze({ getTransaction, getDocumentByLocator, getLatestDocumentVersion,
    writeBatch, getDocument, getAdmission });
}

module.exports = { createSupabaseSharedSourceStore };
