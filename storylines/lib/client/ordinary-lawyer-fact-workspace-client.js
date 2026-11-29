'use strict';

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const LAWYER_FACT_ID = /^lawyer-authored-fact:[a-f0-9]{64}$/;
const AUTHORED_REVISION_ID = /^lawyer-authored-revision:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const ENDPOINT = '/api/storylines/selected-review';
const MAX_BYTES = 1024 * 1024;
const MAX_CACHE_ENTRIES = 16;
const PRIVATE_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
  'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token']);

const fail = code => Object.assign(new Error(`ORDINARY_LAWYER_FACT_WORKSPACE_CLIENT_${code}`),
  { code });
const dataProperty = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
  && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value');
const exactKeys = (value, keys) => value !== null && typeof value === 'object'
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));

function copyData(value) {
  let nodes = 0;
  const seen = new Set();
  function visit(item, depth) {
    if (++nodes > 20000 || depth > 16) throw fail('RESPONSE_INVALID');
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || seen.has(item)
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(item))) {
      throw fail('RESPONSE_INVALID');
    }
    seen.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Array.isArray(item)) {
      if (Reflect.ownKeys(descriptors).length !== item.length + 1) throw fail('RESPONSE_INVALID');
      for (let index = 0; index < item.length; index++) {
        if (!dataProperty(item, String(index))) throw fail('RESPONSE_INVALID');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
        || PRIVATE_KEYS.has(key.toLowerCase())) {
        throw fail('RESPONSE_INVALID');
      }
      visit(descriptor.value, depth + 1);
    }
    seen.delete(item);
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).byteLength > MAX_BYTES) throw fail('RESPONSE_INVALID');
  return JSON.parse(json);
}

function validateInput(value) {
  const input = copyData(value);
  if (!exactKeys(input, ['job_id', 'analysis_snapshot_id', 'selected_review_batch_id',
    'lawyer_fact_head_id', 'source_unit']) || !JOB_ID.test(input.job_id || '')
    || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || !BATCH_ID.test(input.selected_review_batch_id || '')
    || (input.lawyer_fact_head_id !== null
      && !LAWYER_FACT_ID.test(input.lawyer_fact_head_id || ''))
    || !exactKeys(input.source_unit, ['document_id', 'source_unit_id', 'start_byte', 'end_byte',
      'text_sha256']) || typeof input.source_unit.document_id !== 'string'
    || !input.source_unit.document_id || !SOURCE_UNIT_ID.test(input.source_unit.source_unit_id || '')
    || !Number.isSafeInteger(input.source_unit.start_byte)
    || !Number.isSafeInteger(input.source_unit.end_byte) || input.source_unit.start_byte < 0
    || input.source_unit.end_byte <= input.source_unit.start_byte
    || !SHA256.test(input.source_unit.text_sha256 || '')) throw fail('INPUT_INVALID');
  return input;
}

function validateWorkspaceInput(value) {
  let input;
  try { input = copyData(value); } catch { throw fail('INPUT_INVALID'); }
  if (!exactKeys(input, ['job_id', 'analysis_snapshot_id', 'selected_review_batch_id'])
    || !JOB_ID.test(input.job_id || '') || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || !BATCH_ID.test(input.selected_review_batch_id || '')) throw fail('INPUT_INVALID');
  return input;
}

function assertSourceMetadata(value) {
  if (!exactKeys(value, ['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'])
    || typeof value.document_id !== 'string' || !value.document_id
    || !SOURCE_UNIT_ID.test(value.source_unit_id || '') || !Number.isSafeInteger(value.start_byte)
    || !Number.isSafeInteger(value.end_byte) || value.start_byte < 0
    || value.end_byte <= value.start_byte || !SHA256.test(value.text_sha256 || '')) {
    throw fail('RESPONSE_INVALID');
  }
}

function assertSafeFact(value) {
  const keys = ['lawyer_fact_id', 'effect', 'prior_lawyer_fact_id', 'reclassified_source',
    'concept_id', 'value', 'occurrence_id', 'authored_revision_id',
    'prior_authored_revision_id', 'primary_evidence_span_id', 'evidence_span_ids',
    'reviewed_at', 'reason', 'review_state'];
  if (!exactKeys(value, keys) || !LAWYER_FACT_ID.test(value.lawyer_fact_id || '')
    || !['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT'].includes(value.effect)
    || typeof value.concept_id !== 'string' || !value.concept_id || !value.value
    || typeof value.value !== 'object' || Array.isArray(value.value)
    || !OCCURRENCE_ID.test(value.occurrence_id || '')
    || !AUTHORED_REVISION_ID.test(value.authored_revision_id || '')
    || !EVIDENCE_ID.test(value.primary_evidence_span_id || '')
    || !Array.isArray(value.evidence_span_ids) || value.evidence_span_ids.length < 1
    || value.evidence_span_ids.length > 100
    || value.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(value.evidence_span_ids).size !== value.evidence_span_ids.length
    || JSON.stringify(value.evidence_span_ids) !== JSON.stringify([...value.evidence_span_ids].sort())
    || !value.evidence_span_ids.includes(value.primary_evidence_span_id)
    || typeof value.reviewed_at !== 'string' || !Number.isFinite(Date.parse(value.reviewed_at))
    || new Date(value.reviewed_at).toISOString() !== value.reviewed_at
    || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 4096
    || value.review_state !== 'ACCEPTED') throw fail('RESPONSE_INVALID');
  if (value.reclassified_source !== null
    && (!exactKeys(value.reclassified_source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
      || !CANDIDATE_ID.test(value.reclassified_source.candidate_id || '')
      || !REVISION_ID.test(value.reclassified_source.revision_id || '')
      || !VALUE_ID.test(value.reclassified_source.value_id || '')
      || typeof value.reclassified_source.concept_id !== 'string'
      || !value.reclassified_source.concept_id)) throw fail('RESPONSE_INVALID');
  if (value.effect === 'ADD_MISSING_FACT'
    ? value.prior_lawyer_fact_id !== null || value.prior_authored_revision_id !== null
      || value.reclassified_source !== null
    : value.effect === 'RECLASSIFY_FINDING'
      ? value.prior_lawyer_fact_id !== null || value.prior_authored_revision_id !== null
        || value.reclassified_source === null
      : !LAWYER_FACT_ID.test(value.prior_lawyer_fact_id || '')
        || !AUTHORED_REVISION_ID.test(value.prior_authored_revision_id || '')) {
    throw fail('RESPONSE_INVALID');
  }
}

function assertWorkspaceFact(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Object.hasOwn(value, 'evidence_selection')) throw fail('RESPONSE_INVALID');
  const { evidence_selection: selection, ...projection } = value;
  assertSafeFact(projection);
  if (selection?.kind === 'EXISTING_SPANS') {
    if (!exactKeys(selection, ['kind', 'primary_evidence_span_id', 'evidence_span_ids'])
      || selection.primary_evidence_span_id !== projection.primary_evidence_span_id
      || JSON.stringify(selection.evidence_span_ids) !== JSON.stringify(projection.evidence_span_ids)) {
      throw fail('RESPONSE_INVALID');
    }
    return;
  }
  if (!exactKeys(selection, ['kind', 'document_id', 'source_unit_id', 'start_byte', 'end_byte'])
    || selection.kind !== 'SOURCE_RANGE' || typeof selection.document_id !== 'string'
    || !selection.document_id || !SOURCE_UNIT_ID.test(selection.source_unit_id || '')
    || !Number.isSafeInteger(selection.start_byte) || !Number.isSafeInteger(selection.end_byte)
    || selection.start_byte < 0 || selection.end_byte <= selection.start_byte
    || projection.evidence_span_ids.length !== 1
    || projection.primary_evidence_span_id !== projection.evidence_span_ids[0]) {
    throw fail('RESPONSE_INVALID');
  }
}

async function sha256(text, cryptoProvider) {
  let bytes;
  try {
    bytes = new TextEncoder().encode(text);
    const digest = new Uint8Array(await cryptoProvider.subtle.digest('SHA-256', bytes));
    if (digest.length !== 32) throw new Error();
    return { bytes, digest: Array.from(digest,
      byte => byte.toString(16).padStart(2, '0')).join('') };
  } catch { throw fail('RESPONSE_INVALID'); }
}

function createOrdinaryLawyerFactWorkspaceClient({ fetcher = globalThis.fetch,
  cryptoProvider = globalThis.crypto, timeout_ms: timeoutMs = 15000 } = {}) {
  if (typeof fetcher !== 'function' || typeof cryptoProvider?.subtle?.digest !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw fail('DEPENDENCY_INVALID');
  }
  const cache = new Map();
  const scopePrefix = input => JSON.stringify([input.job_id, input.analysis_snapshot_id,
    input.selected_review_batch_id]);
  const cacheKey = input => JSON.stringify([scopePrefix(input), input.lawyer_fact_head_id,
    input.source_unit]);

  async function fetchSource(input) {
    const query = new URLSearchParams({ view: 'authoring_source', job_id: input.job_id,
      selected_review_batch_id: input.selected_review_batch_id,
      source_unit_id: input.source_unit.source_unit_id });
    const controller = new AbortController();
    let timeout;
    try {
      const work = (async () => {
        const response = await fetcher(`${ENDPOINT}?${query}`, { method: 'GET',
          credentials: 'same-origin', headers: { Accept: 'application/json' },
          signal: controller.signal });
        let body;
        try { body = copyData(await response.json()); } catch (error) {
          if (error?.code) throw error;
          throw fail('RESPONSE_INVALID');
        }
        if (response.status !== 200) throw fail('REQUEST_FAILED');
        if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
          || body.state !== 'READY' || body.ordinary_analysis_job_id !== input.job_id
          || body.analysis_snapshot_id !== input.analysis_snapshot_id
          || !exactKeys(body.result, ['analysis_snapshot_id', 'selected_review_batch_id', 'source_unit'])
          || body.result.analysis_snapshot_id !== input.analysis_snapshot_id
          || body.result.selected_review_batch_id !== input.selected_review_batch_id
          || !exactKeys(body.result.source_unit, ['document_id', 'source_unit_id', 'start_byte',
            'end_byte', 'text_sha256', 'text'])) throw fail('RESPONSE_INVALID');
        const unit = body.result.source_unit;
        if (typeof unit.text !== 'string'
          || unit.document_id !== input.source_unit.document_id
          || unit.source_unit_id !== input.source_unit.source_unit_id
          || unit.start_byte !== input.source_unit.start_byte
          || unit.end_byte !== input.source_unit.end_byte
          || unit.text_sha256 !== input.source_unit.text_sha256) throw fail('RESPONSE_INVALID');
        const hashed = await sha256(unit.text, cryptoProvider);
        if (hashed.bytes.length !== unit.end_byte - unit.start_byte
          || hashed.digest !== unit.text_sha256) throw fail('RESPONSE_INVALID');
        return copyData(unit);
      })();
      return await Promise.race([work,
        new Promise((_resolve, reject) => {
          timeout = setTimeout(() => { controller.abort(); reject(fail('REQUEST_FAILED')); }, timeoutMs);
        })
      ]);
    } catch (error) {
      if (error?.code) throw error;
      throw fail('REQUEST_FAILED');
    } finally { clearTimeout(timeout); }
  }

  async function fetchWorkspace(input) {
    const query = new URLSearchParams({ view: 'authoring_workspace', job_id: input.job_id,
      selected_review_batch_id: input.selected_review_batch_id });
    const controller = new AbortController();
    let timeout;
    try {
      const work = (async () => {
        const response = await fetcher(`${ENDPOINT}?${query}`, { method: 'GET',
          credentials: 'same-origin', headers: { Accept: 'application/json' },
          signal: controller.signal });
        let body;
        try { body = copyData(await response.json()); } catch (error) {
          if (error?.code) throw error;
          throw fail('RESPONSE_INVALID');
        }
        if (response.status !== 200) throw fail('REQUEST_FAILED');
        if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
          || body.state !== 'READY' || body.ordinary_analysis_job_id !== input.job_id
          || body.analysis_snapshot_id !== input.analysis_snapshot_id) throw fail('RESPONSE_INVALID');
        const result = body.result;
        if (!exactKeys(result, ['schema', 'analysis_snapshot_id', 'selected_review_batch_id',
          'lawyer_fact_head_id', 'lawyer_authored_facts', 'source_units'])
          || result.schema !== 'storylines-lawyer-fact-authoring-workspace-public/1.0.0'
          || result.analysis_snapshot_id !== input.analysis_snapshot_id
          || result.selected_review_batch_id !== input.selected_review_batch_id
          || (result.lawyer_fact_head_id !== null
            && !LAWYER_FACT_ID.test(result.lawyer_fact_head_id || ''))
          || !Array.isArray(result.lawyer_authored_facts)
          || result.lawyer_authored_facts.length > 100
          || !Array.isArray(result.source_units) || result.source_units.length > 1000) {
          throw fail('RESPONSE_INVALID');
        }
        for (const fact of result.lawyer_authored_facts) assertWorkspaceFact(fact);
        for (const unit of result.source_units) assertSourceMetadata(unit);
        const factIds = result.lawyer_authored_facts.map(row => row.lawyer_fact_id);
        const revisionIds = result.lawyer_authored_facts.map(row => row.authored_revision_id);
        const unitIds = result.source_units.map(row => row.source_unit_id);
        if (new Set(factIds).size !== factIds.length
          || new Set(revisionIds).size !== revisionIds.length
          || new Set(unitIds).size !== unitIds.length
          || (result.lawyer_fact_head_id === null) !== (factIds.length === 0)
          || (result.lawyer_fact_head_id !== null
            && !factIds.includes(result.lawyer_fact_head_id))) throw fail('RESPONSE_INVALID');
        return copyData(result);
      })();
      return await Promise.race([work, new Promise((_resolve, reject) => {
        timeout = setTimeout(() => { controller.abort(); reject(fail('REQUEST_FAILED')); }, timeoutMs);
      })]);
    } catch (error) {
      if (error?.code) throw error;
      throw fail('REQUEST_FAILED');
    } finally { clearTimeout(timeout); }
  }

  function loadSourceUnit(value) {
    const input = validateInput(value);
    const prefix = scopePrefix(input);
    for (const [key, entry] of cache) {
      if (entry.scope === prefix && entry.head !== input.lawyer_fact_head_id) cache.delete(key);
    }
    const key = cacheKey(input);
    const current = cache.get(key);
    if (current) return current.promise.then(copyData);
    let promise = fetchSource(input);
    promise = promise.catch(error => {
      if (cache.get(key)?.promise === promise) cache.delete(key);
      throw error;
    });
    cache.set(key, { scope: prefix, head: input.lawyer_fact_head_id, promise });
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    return promise.then(copyData);
  }

  async function loadWorkspace(value) {
    const input = validateWorkspaceInput(value);
    const result = await fetchWorkspace(input);
    const prefix = scopePrefix(input);
    for (const [key, entry] of cache) {
      if (entry.scope === prefix && entry.head !== result.lawyer_fact_head_id) cache.delete(key);
    }
    return result;
  }

  return { loadWorkspace, loadSourceUnit };
}

module.exports = { createOrdinaryLawyerFactWorkspaceClient };
