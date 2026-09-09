'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { assertOrdinaryNegativeDisclosureJob }
  = require('../storylines/ordinary-negative-disclosure-job');
const { assertOrdinaryNegativeDisclosureAudit, assertOrdinaryNegativeDisclosureInventory,
  createOrdinaryNegativeDisclosureInventory }
  = require('../storylines/ordinary-negative-disclosure-inventory');

const ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_SCHEMA
  = 'storylines-ordinary-negative-disclosure-receipt/1.0.0';
const RECEIPT_KEYS = ['schema', 'receipt_id', 'negative_disclosure_job_id', 'request',
  'audit', 'inventory'];

function fail(code, cause) {
  const error = new Error(`ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  if (![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors).filter(key => key !== 'length');
  const valid = keys.every(key => typeof key === 'string' && descriptors[key].enumerable
    && Object.hasOwn(descriptors[key], 'value') && plainData(descriptors[key].value, seen));
  seen.delete(value);
  return valid && (!Array.isArray(value) || keys.length === value.length
    && keys.every((key, index) => key === String(index)));
}
function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && plainData(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}
function clone(value) { return structuredClone(value); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function body(receipt) {
  return Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== 'receipt_id'));
}

function bindings({ analysis_snapshot: snapshot,
  background_examination_source: backgroundSource } = {}) {
  if (!snapshot || !backgroundSource) fail('BINDINGS_REQUIRED');
  return { snapshot, backgroundSource };
}

function assertOrdinaryNegativeDisclosureReceipt(receipt,
  { job, analysis_snapshot: snapshot,
    background_examination_source: backgroundSource } = {}) {
  if (!job) fail('JOB_REQUIRED');
  try { assertOrdinaryNegativeDisclosureJob(job); } catch (error) { fail('JOB_INVALID', error); }
  bindings({ analysis_snapshot: snapshot, background_examination_source: backgroundSource });
  if (!exactObject(receipt, RECEIPT_KEYS)
    || receipt.schema !== ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_SCHEMA
    || !/^ordinary-negative-disclosure-receipt:[a-f0-9]{64}$/.test(receipt.receipt_id || '')
    || receipt.receipt_id !== contentId('ordinary-negative-disclosure-receipt', body(receipt))
    || receipt.negative_disclosure_job_id !== job.negative_disclosure_job_id
    || !isDeepStrictEqual(receipt.request, job.request)) fail('INVALID');
  try {
    assertOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
      candidate_source_audit: receipt.audit,
      background_examination_source: backgroundSource });
  } catch (error) { fail('AUDIT_INVALID', error); }
  const examination = receipt.audit.negative_disclosure_examination;
  const auditProfileIdentity = {
    profile_id: receipt.audit.audit_profile.profile_id,
    version: receipt.audit.audit_profile.version,
    contract_version: receipt.audit.audit_profile.contract_version,
    digest: contentId('ordinary-analysis-profile', receipt.audit.audit_profile).split(':')[1]
  };
  if (receipt.audit.base_analysis_snapshot_id !== job.request.analysis_snapshot_id
    || !isDeepStrictEqual(auditProfileIdentity, job.request.audit_profile_identity)
    || examination.source_scope.source_bundle_id !== job.request.source_bundle_id
    || examination.source_scope.background_examination_scope_id
      !== job.request.background_examination_scope_id) fail('REQUEST_BINDING_MISMATCH');
  if (examination.aggregate_state === 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION') {
    if (receipt.inventory === null) fail('INVENTORY_REQUIRED');
    try {
      assertOrdinaryNegativeDisclosureInventory(receipt.inventory, {
        analysis_snapshot: snapshot, candidate_source_audit: receipt.audit,
        background_examination_source: backgroundSource });
    } catch (error) { fail('INVENTORY_INVALID', error); }
  } else if (receipt.inventory !== null) fail('INVENTORY_FORBIDDEN');
  if (job.status === 'READY'
    && !isDeepStrictEqual(job.outcome, { receipt })) fail('READY_JOB_MISMATCH');
  return receipt;
}

function createOrdinaryNegativeDisclosureReceipt({ job, analysis_snapshot: snapshot,
  candidate_source_audit: audit, background_examination_source: backgroundSource } = {}) {
  if (!job) fail('JOB_REQUIRED');
  try { assertOrdinaryNegativeDisclosureJob(job); } catch (error) { fail('JOB_INVALID', error); }
  if (job.status !== 'RUNNING') fail('JOB_NOT_RUNNING');
  try {
    assertOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
      candidate_source_audit: audit, background_examination_source: backgroundSource });
  } catch (error) { fail('AUDIT_INVALID', error); }
  const negative = audit.negative_disclosure_examination.aggregate_state
    === 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION';
  const receiptBody = { schema: ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_SCHEMA,
    negative_disclosure_job_id: job.negative_disclosure_job_id, request: clone(job.request),
    audit: clone(audit), inventory: negative ? createOrdinaryNegativeDisclosureInventory({
      analysis_snapshot: snapshot, candidate_source_audit: audit,
      background_examination_source: backgroundSource }) : null };
  const receipt = { receipt_id: contentId('ordinary-negative-disclosure-receipt', receiptBody),
    ...receiptBody };
  assertOrdinaryNegativeDisclosureReceipt(receipt, { job, analysis_snapshot: snapshot,
    background_examination_source: backgroundSource });
  return deepFreeze(receipt);
}

module.exports = { ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_SCHEMA,
  assertOrdinaryNegativeDisclosureReceipt, createOrdinaryNegativeDisclosureReceipt };
