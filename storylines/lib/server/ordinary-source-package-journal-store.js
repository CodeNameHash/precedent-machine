'use strict';

const { createClient } = require('@supabase/supabase-js');
const { assertOrdinarySourceIntakeRequest }
  = require('../storylines/ordinary-source-intake-request');
const { contentId } = require('../storylines/phase0-analysis');
const { assertOrdinarySourcePackageJournalRecord }
  = require('../storylines/ordinary-source-package-journal');
const { createSharedSourceRecordCodec }
  = require('../storylines/shared-source-record-codec');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');

const TABLE = 'storyline_source_intake_packages';
const FIELDS = 'ordinary_source_package_journal_id,ordinary_source_intake_id,record';
const MAX_RECORD_BYTES = 1024 * 1024;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function failure(code) {
  return new Error(`ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_${code}`);
}

function exactTime(value) {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== keys.length) return false;
  return keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
}

function postgresJsonText(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(postgresJsonText).join(', ')}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}: ${postgresJsonText(value[key])}`).join(', ')}}`;
}

function createSupabaseOrdinarySourcePackageJournalStore({ env = process.env,
  clientFactory = createClient, intake_request: intakeRequest,
  requested_at: requestedAt, claim_token: claimToken } = {}) {
  let config;
  try {
    config = loadOrdinaryAnalysisJobStoreConfig(env);
    assertOrdinarySourceIntakeRequest(intakeRequest);
  } catch {
    throw failure('CONFIG_INVALID');
  }
  if (!exactTime(requestedAt) || typeof claimToken !== 'string' || !UUID.test(claimToken)
    || typeof clientFactory !== 'function') throw failure('CONFIG_INVALID');
  let client;
  try {
    client = clientFactory(config.url, config.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
  } catch { throw failure('CONFIG_INVALID'); }
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    throw failure('CONFIG_INVALID');
  }
  const codec = createSharedSourceRecordCodec({ failure });
  const boundIntake = codec.cloneRecord(intakeRequest);
  const boundIntakeId = boundIntake.ordinary_source_intake_id;
  const boundJournalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: boundIntakeId
  });

  function assertId(id) {
    if (id !== boundJournalId) throw failure('INPUT_INVALID');
    return id;
  }

  function validateRecord(value) {
    let record;
    try {
      record = assertOrdinarySourcePackageJournalRecord(value, {
        intake_request: boundIntake,
        requested_at: requestedAt
      });
      const canonicalBytes = Buffer.byteLength(codec.canonicalJson(record), 'utf8');
      const databaseBytes = Buffer.byteLength(postgresJsonText(record), 'utf8');
      if (canonicalBytes > MAX_RECORD_BYTES || databaseBytes > MAX_RECORD_BYTES) {
        throw failure('RECORD_TOO_LARGE');
      }
    } catch {
      throw failure('RECORD_INVALID');
    }
    return record;
  }

  function classifyResponse(value) {
    if (!exactObject(value, ['success', 'error', 'data', 'count', 'status', 'statusText'])
      || typeof value.success !== 'boolean' || value.data === undefined
      || value.error === undefined || typeof value.statusText !== 'string'
      || (value.count !== null && (!Number.isSafeInteger(value.count) || value.count < 0))
      || !Number.isSafeInteger(value.status)) return { state: 'INVALID' };
    if (value.success === true && value.error === null
      && value.status >= 200 && value.status <= 299) {
      return { state: 'SUCCESS', data: value.data };
    }
    if (value.success === false && value.error && typeof value.error === 'object'
      && value.data === null && value.count === null
      && value.status === 0 && value.statusText === '') return { state: 'UNCERTAIN' };
    return { state: 'REJECTED' };
  }

  function resultData(value, operation) {
    const response = classifyResponse(value);
    if (response.state !== 'SUCCESS') throw failure(`${operation}_FAILED`);
    return response.data;
  }

  function validateRow(value, id) {
    let row;
    try { row = codec.cloneRecord(value); } catch { throw failure('READ_FAILED'); }
    if (!exactObject(row,
      ['ordinary_source_package_journal_id', 'ordinary_source_intake_id', 'record'])
      || row.ordinary_source_package_journal_id !== id
      || row.ordinary_source_intake_id !== boundIntakeId) throw failure('READ_FAILED');
    try { return validateRecord(row.record); } catch { throw failure('READ_FAILED'); }
  }

  async function get(id) {
    assertId(id);
    let result;
    try {
      result = await client.from(TABLE).select(FIELDS)
        .eq('ordinary_source_package_journal_id', id).maybeSingle();
    } catch { throw failure('READ_FAILED'); }
    const data = resultData(result, 'READ');
    if (data === null) return null;
    return validateRow(data, id);
  }

  async function mutate({ id, record, name, args, operation }) {
    let result;
    let response;
    try {
      result = await client.rpc(name, args);
      response = classifyResponse(result);
    } catch { response = { state: 'UNCERTAIN' }; }
    if (response.state === 'UNCERTAIN') {
      let saved;
      try { saved = await get(id); } catch { throw failure(`${operation}_FAILED`); }
      if (saved === null || !codec.canonicalEqual(saved, record)) {
        throw failure(`${operation}_FAILED`);
      }
      return saved;
    }
    if (response.state !== 'SUCCESS') throw failure(`${operation}_FAILED`);
    let returned;
    try { returned = validateRecord(response.data); }
    catch { throw failure(`${operation}_FAILED`); }
    if (!codec.canonicalEqual(returned, record)) throw failure(`${operation}_FAILED`);
    let saved;
    try { saved = await get(id); } catch { throw failure(`${operation}_FAILED`); }
    if (saved === null || !codec.canonicalEqual(saved, record)) {
      throw failure(`${operation}_FAILED`);
    }
    return saved;
  }

  async function putIfAbsent(id, value) {
    assertId(id);
    const record = validateRecord(value);
    if (record.ordinary_source_package_journal_id !== id
      || record.state !== 'PACKAGE_SAVED' || record.version !== 0) {
      throw failure('INPUT_INVALID');
    }
    return mutate({ id, record, name: 'source_intake_package_save', operation: 'SAVE',
      args: { p_journal_id: id, p_claim_token: claimToken,
        p_record: codec.cloneRecord(record) } });
  }

  async function compareAndSwap(id, expectedVersion, value) {
    assertId(id);
    const record = validateRecord(value);
    if (expectedVersion !== 0 || record.ordinary_source_package_journal_id !== id
      || record.state !== 'ADMISSION_CONFIRMED' || record.version !== expectedVersion + 1) {
      throw failure('INPUT_INVALID');
    }
    return mutate({ id, record, name: 'source_intake_package_confirm', operation: 'CONFIRM',
      args: { p_journal_id: id, p_claim_token: claimToken,
        p_expected_version: expectedVersion, p_record: codec.cloneRecord(record) } });
  }

  return Object.freeze({
    get,
    putIfAbsent,
    compareAndSwap
  });
}

module.exports = { createSupabaseOrdinarySourcePackageJournalStore };
