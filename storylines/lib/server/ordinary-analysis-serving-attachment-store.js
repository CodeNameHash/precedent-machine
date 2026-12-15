'use strict';

const { isDeepStrictEqual } = require('node:util');

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { validateOrdinaryAnalysisServingAttachment }
  = require('./ordinary-analysis-serving-attachment');

const INSTALL_RPC = 'storyline_install_analysis_serving_attachment';
const READ_RPC = 'storyline_read_analysis_serving_attachment';

function fail(code) {
  return new Error(`ORDINARY_ANALYSIS_SERVING_ATTACHMENT_STORE_${code}`);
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

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readyJob(input) {
  if (!exactInput(input, ['job'])) throw fail('INPUT_INVALID');
  const selected = clone(input.job);
  try { assertOrdinaryAnalysisJob(selected); } catch { throw fail('JOB_INVALID'); }
  if (selected.status !== 'READY' || selected.claim !== null) throw fail('JOB_INVALID');
  return selected;
}

function selectedInstall(input) {
  if (!exactInput(input, ['job', 'attachment'])) throw fail('INPUT_INVALID');
  const job = clone(input.job);
  const attachment = clone(input.attachment);
  try { return { job, attachment: validateOrdinaryAnalysisServingAttachment({ job, attachment }) }; }
  catch { throw fail('ATTACHMENT_INVALID'); }
}

function responseEnvelope(value) {
  const legacy = exactInput(value, ['data', 'error']);
  const installed = exactInput(value,
    ['success', 'data', 'error', 'count', 'status', 'statusText']);
  if (!legacy && !installed) throw fail('RESPONSE_INVALID');
  const selected = clone(value);
  if (installed && (typeof selected.success !== 'boolean'
    || selected.count !== null || !Number.isSafeInteger(selected.status)
    || selected.status < 100 || selected.status > 599
    || typeof selected.statusText !== 'string'
    || selected.success !== (selected.error === null)
    || (selected.success && (selected.status < 200 || selected.status >= 300)))) {
    throw fail('RESPONSE_INVALID');
  }
  return selected;
}

function checkedAttachment(job, value) {
  try { return validateOrdinaryAnalysisServingAttachment({ job, attachment: value }); }
  catch { throw fail('RESPONSE_INVALID'); }
}

function createSupabaseOrdinaryAnalysisServingAttachmentStore({ client } = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (!client || typeof client.rpc !== 'function') throw fail('CLIENT_REQUIRED');

  async function readSelected(job) {
    let response;
    try {
      response = await client.rpc(READ_RPC, {
        p_ordinary_analysis_job_id: job.ordinary_analysis_job_id,
        p_expected_version: job.version
      });
    } catch { throw fail('READ_FAILED'); }
    const envelope = responseEnvelope(response);
    if (envelope.error !== null) throw fail('READ_FAILED');
    return envelope.data === null ? null : checkedAttachment(job, envelope.data);
  }

  return Object.freeze({
    async read(input) {
      return readSelected(readyJob(input));
    },

    async install(input) {
      const selected = selectedInstall(input);
      const args = { p_attachment: clone(selected.attachment) };
      let response;
      let uncertain = false;
      try { response = await client.rpc(INSTALL_RPC, args); }
      catch { uncertain = true; }
      if (!uncertain) {
        let envelope;
        try { envelope = responseEnvelope(response); }
        catch (error) { throw error; }
        if (envelope.error === null) {
          const saved = checkedAttachment(selected.job, envelope.data);
          if (!isDeepStrictEqual(saved, selected.attachment)) throw fail('RESPONSE_MISMATCH');
          return saved;
        }
        uncertain = true;
      }
      if (uncertain) {
        let recovered;
        try { recovered = await readSelected(selected.job); }
        catch { throw fail('INSTALL_FAILED'); }
        if (recovered !== null && isDeepStrictEqual(recovered, selected.attachment)) return recovered;
        throw fail('INSTALL_FAILED');
      }
      throw fail('INSTALL_FAILED');
    }
  });
}

module.exports = { INSTALL_RPC, READ_RPC,
  createSupabaseOrdinaryAnalysisServingAttachmentStore };
