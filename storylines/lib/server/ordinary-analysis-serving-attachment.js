'use strict';

const { isDeepStrictEqual } = require('node:util');

const { contentId } = require('../storylines/phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { deriveOrdinaryAnalysisResultReceiptId }
  = require('./ordinary-analysis-result-package');
const { validateOrdinaryAnalysisServingMetadata }
  = require('./ordinary-analysis-serving-artifact');

const ATTACHMENT_SCHEMA = 'storylines-ordinary-analysis-serving-attachment/1.0.0';
const ATTACHMENT_ID = /^ordinary-analysis-serving-attachment:[a-f0-9]{64}$/;
const RECEIPT_ID = /^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/;

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVING_ATTACHMENT_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function plainData(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== 'object') return typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  if (seen.has(value)) return false;
  seen.add(value);
  try {
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) return false;
    if (Array.isArray(value)) {
      const expected = [...value.keys()].map(String).concat('length');
      if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !plainData(descriptor.value, seen)) return false;
    }
    return true;
  } finally {
    seen.delete(value);
  }
}
function exactInput(value, keys) {
  return plainData(value) && value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function assertReadyJob(value) {
  try { assertOrdinaryAnalysisJob(value); } catch { fail('JOB_INVALID'); }
  if (value.status !== 'READY' || value.claim !== null) fail('JOB_INVALID');
  return value;
}
function attachmentBody(value) {
  return { schema: value.schema, authority: clone(value.authority),
    result_package_receipt_id: value.result_package_receipt_id,
    manifest_descriptor: clone(value.manifest_descriptor) };
}
function validatedParts(input) {
  if (!exactInput(input, ['job', 'authority', 'result_package_receipt_id',
    'manifest_descriptor'])) fail('INPUT_INVALID');
  const selected = clone(input);
  const job = assertReadyJob(selected.job);
  let metadata;
  try { metadata = validateOrdinaryAnalysisServingMetadata({ authority: selected.authority,
    manifest_descriptor: selected.manifest_descriptor }); }
  catch { fail('METADATA_INVALID'); }
  if (metadata.authority.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
    || metadata.authority.job_version !== job.version
    || !isDeepStrictEqual(metadata.authority.request_binding, job.request.binding)
    || !isDeepStrictEqual(metadata.authority.ready_outcome, job.outcome)) fail('JOB_MISMATCH');
  if (!RECEIPT_ID.test(selected.result_package_receipt_id || '')) fail('RECEIPT_MISMATCH');
  let receiptId;
  try { receiptId = deriveOrdinaryAnalysisResultReceiptId({ job,
    files: metadata.authority.package_files }); }
  catch { fail('RECEIPT_MISMATCH'); }
  if (receiptId !== selected.result_package_receipt_id) fail('RECEIPT_MISMATCH');
  return { job, authority: metadata.authority,
    result_package_receipt_id: receiptId,
    manifest_descriptor: metadata.manifest_descriptor };
}

function createOrdinaryAnalysisServingAttachment(input = {}) {
  const selected = validatedParts(input);
  const body = { schema: ATTACHMENT_SCHEMA, authority: clone(selected.authority),
    result_package_receipt_id: selected.result_package_receipt_id,
    manifest_descriptor: clone(selected.manifest_descriptor) };
  return deepFreeze({ attachment_id: contentId('ordinary-analysis-serving-attachment', body),
    ...body });
}

function validateOrdinaryAnalysisServingAttachment(input = {}) {
  if (!exactInput(input, ['job', 'attachment'])) fail('INPUT_INVALID');
  const selected = clone(input);
  const attachment = selected.attachment;
  if (!exactInput(attachment, ['attachment_id', 'schema', 'authority',
    'result_package_receipt_id', 'manifest_descriptor'])
    || attachment.schema !== ATTACHMENT_SCHEMA || !ATTACHMENT_ID.test(attachment.attachment_id || '')
    || attachment.attachment_id !== contentId('ordinary-analysis-serving-attachment',
      attachmentBody(attachment))) fail('ID_INVALID');
  validatedParts({ job: selected.job, authority: attachment.authority,
    result_package_receipt_id: attachment.result_package_receipt_id,
    manifest_descriptor: attachment.manifest_descriptor });
  return deepFreeze(clone(attachment));
}

module.exports = { ATTACHMENT_SCHEMA, createOrdinaryAnalysisServingAttachment,
  validateOrdinaryAnalysisServingAttachment };
