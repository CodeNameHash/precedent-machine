'use strict';

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const LAWYER_FACT_ID = /^lawyer-authored-fact:[a-f0-9]{64}$/;
const AUTHORED_REVISION_ID = /^lawyer-authored-revision:[a-f0-9]{64}$/;
const OVERLAY_ID = /^review-overlay:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const EFFECTS = new Set(['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT']);
const PRIVATE_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
  'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token']);
const MAX_BYTES = 131072;
const DRAFT_KEYS = ['effect', 'source_candidate_id', 'expected_source_revision_id',
  'expected_source_value_id', 'previous_lawyer_fact_id', 'expected_authored_revision_id',
  'expected_authored_value_id', 'concept_id', 'value', 'evidence_selection',
  'expected_overlay_head_id', 'expected_lawyer_fact_head_id', 'reason'];

const fail = code => new Error(`ORDINARY_LAWYER_FACT_PUBLIC_CONTRACT_${code}`);
const dataProperty = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
  && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value');
const exactKeys = (value, keys) => value !== null && typeof value === 'object'
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));

function copyData(value) {
  let nodes = 0;
  const seen = new Set();
  function visit(item, depth) {
    if (++nodes > 20000 || depth > 32) throw fail('DATA_INVALID');
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || seen.has(item)
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(item))) {
      throw fail('DATA_INVALID');
    }
    seen.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Array.isArray(item)) {
      if (Reflect.ownKeys(descriptors).length !== item.length + 1) throw fail('DATA_INVALID');
      for (let index = 0; index < item.length; index++) {
        if (!dataProperty(item, String(index))) throw fail('DATA_INVALID');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
        || PRIVATE_KEYS.has(key.toLowerCase())) throw fail('DATA_INVALID');
      visit(descriptor.value, depth + 1);
    }
    seen.delete(item);
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).byteLength > MAX_BYTES) throw fail('DATA_INVALID');
  return JSON.parse(json);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
const sameData = (left, right) => JSON.stringify(stable(left)) === JSON.stringify(stable(right));

function assertEvidence(value) {
  if (value?.kind === 'EXISTING_SPANS') {
    if (!exactKeys(value, ['kind', 'primary_evidence_span_id', 'evidence_span_ids'])
      || !EVIDENCE_ID.test(value.primary_evidence_span_id || '')
      || !Array.isArray(value.evidence_span_ids) || value.evidence_span_ids.length < 1
      || value.evidence_span_ids.length > 100
      || value.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
      || new Set(value.evidence_span_ids).size !== value.evidence_span_ids.length
      || !sameData(value.evidence_span_ids, [...value.evidence_span_ids].sort())
      || !value.evidence_span_ids.includes(value.primary_evidence_span_id)) throw fail('REQUEST_INVALID');
    return;
  }
  if (!exactKeys(value, ['kind', 'document_id', 'source_unit_id', 'start_byte', 'end_byte'])
    || value.kind !== 'SOURCE_RANGE' || typeof value.document_id !== 'string' || !value.document_id
    || !/^source-unit:[a-f0-9]{64}$/.test(value.source_unit_id || '')
    || !Number.isSafeInteger(value.start_byte) || !Number.isSafeInteger(value.end_byte)
    || value.start_byte < 0 || value.end_byte <= value.start_byte) throw fail('REQUEST_INVALID');
}

function assertLawyerFactPublicRequest(value) {
  const selected = copyData(value);
  const keys = ['action', 'job_id', 'analysis_snapshot_id', 'selected_review_batch_id',
    'authoring_request_id', ...DRAFT_KEYS];
  if (!exactKeys(selected, keys) || selected.action !== 'append_lawyer_authored_fact'
    || !JOB_ID.test(selected.job_id || '') || !SNAPSHOT_ID.test(selected.analysis_snapshot_id || '')
    || !BATCH_ID.test(selected.selected_review_batch_id || '')
    || !UUID.test(selected.authoring_request_id || '') || !EFFECTS.has(selected.effect)
    || typeof selected.concept_id !== 'string' || !selected.concept_id
    || !selected.value || typeof selected.value !== 'object' || Array.isArray(selected.value)
    || typeof selected.reason !== 'string' || !selected.reason.trim() || selected.reason.length > 4096
    || (selected.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_overlay_head_id || ''))
    || (selected.expected_lawyer_fact_head_id !== null
      && !LAWYER_FACT_ID.test(selected.expected_lawyer_fact_head_id || ''))) throw fail('REQUEST_INVALID');
  const sourceNull = selected.source_candidate_id === null
    && selected.expected_source_revision_id === null && selected.expected_source_value_id === null;
  const priorNull = selected.previous_lawyer_fact_id === null
    && selected.expected_authored_revision_id === null && selected.expected_authored_value_id === null;
  if (selected.effect === 'ADD_MISSING_FACT' ? !sourceNull || !priorNull
    : selected.effect === 'RECLASSIFY_FINDING'
      ? !CANDIDATE_ID.test(selected.source_candidate_id || '')
        || !REVISION_ID.test(selected.expected_source_revision_id || '')
        || !VALUE_ID.test(selected.expected_source_value_id || '') || !priorNull
      : !sourceNull || !LAWYER_FACT_ID.test(selected.previous_lawyer_fact_id || '')
        || !AUTHORED_REVISION_ID.test(selected.expected_authored_revision_id || '')
        || !VALUE_ID.test(selected.expected_authored_value_id || '')) throw fail('REQUEST_INVALID');
  assertEvidence(selected.evidence_selection);
  return selected;
}

function assertLawyerFactPublicAcknowledgement(value, request) {
  const expected = assertLawyerFactPublicRequest(request);
  const selected = copyData(value);
  const keys = ['job_id', 'analysis_snapshot_id', 'selected_review_batch_id',
    'authoring_request_id', 'effect', 'lawyer_fact_id', 'authored_revision_id',
    'prior_lawyer_fact_id', 'concept_id', 'value', 'primary_evidence_span_id',
    'evidence_span_ids', 'evidence_selection', 'reviewed_at', 'reason', 'review_state'];
  if (!exactKeys(selected, keys) || selected.job_id !== expected.job_id
    || selected.analysis_snapshot_id !== expected.analysis_snapshot_id
    || selected.selected_review_batch_id !== expected.selected_review_batch_id
    || selected.authoring_request_id !== expected.authoring_request_id
    || selected.effect !== expected.effect || !LAWYER_FACT_ID.test(selected.lawyer_fact_id || '')
    || !AUTHORED_REVISION_ID.test(selected.authored_revision_id || '')
    || selected.prior_lawyer_fact_id !== expected.previous_lawyer_fact_id
    || selected.concept_id !== expected.concept_id || !sameData(selected.value, expected.value)
    || !sameData(selected.evidence_selection, expected.evidence_selection)
    || !EVIDENCE_ID.test(selected.primary_evidence_span_id || '')
    || !Array.isArray(selected.evidence_span_ids) || selected.evidence_span_ids.length < 1
    || selected.evidence_span_ids.length > 100
    || selected.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(selected.evidence_span_ids).size !== selected.evidence_span_ids.length
    || !selected.evidence_span_ids.includes(selected.primary_evidence_span_id)
    || typeof selected.reviewed_at !== 'string' || !Number.isFinite(Date.parse(selected.reviewed_at))
    || new Date(selected.reviewed_at).toISOString() !== selected.reviewed_at
    || selected.reason !== expected.reason || selected.review_state !== 'ACCEPTED') {
    throw fail('ACKNOWLEDGEMENT_INVALID');
  }
  if (expected.evidence_selection.kind === 'EXISTING_SPANS'
    && (selected.primary_evidence_span_id !== expected.evidence_selection.primary_evidence_span_id
      || !sameData(selected.evidence_span_ids, expected.evidence_selection.evidence_span_ids))) {
    throw fail('ACKNOWLEDGEMENT_INVALID');
  }
  return selected;
}

function assertLawyerFactPublicProjection(value) {
  const fact = copyData(value);
  if (!exactKeys(fact, ['lawyer_fact_id', 'effect', 'prior_lawyer_fact_id', 'reclassified_source',
    'concept_id', 'value', 'occurrence_id', 'authored_revision_id', 'prior_authored_revision_id',
    'primary_evidence_span_id', 'evidence_span_ids', 'reviewed_at', 'reason', 'review_state'])
    || !LAWYER_FACT_ID.test(fact.lawyer_fact_id || '')
    || !AUTHORED_REVISION_ID.test(fact.authored_revision_id || '')
    || !/^occurrence:[a-f0-9]{64}$/.test(fact.occurrence_id || '')
    || !EFFECTS.has(fact.effect) || typeof fact.concept_id !== 'string' || !fact.concept_id
    || !fact.value || typeof fact.value !== 'object' || Array.isArray(fact.value)
    || typeof fact.reason !== 'string' || !fact.reason.trim() || fact.reason.length > 4096
    || fact.review_state !== 'ACCEPTED' || typeof fact.reviewed_at !== 'string'
    || !Number.isFinite(Date.parse(fact.reviewed_at))
    || new Date(fact.reviewed_at).toISOString() !== fact.reviewed_at) throw fail('PROJECTION_INVALID');
  assertEvidence({ kind: 'EXISTING_SPANS', primary_evidence_span_id: fact.primary_evidence_span_id,
    evidence_span_ids: fact.evidence_span_ids });
  const source = fact.reclassified_source;
  if (source !== null && (!exactKeys(source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
    || !CANDIDATE_ID.test(source.candidate_id || '') || !REVISION_ID.test(source.revision_id || '')
    || !VALUE_ID.test(source.value_id || '') || typeof source.concept_id !== 'string'
    || !source.concept_id)) throw fail('PROJECTION_INVALID');
  if (fact.effect === 'ADD_MISSING_FACT'
    ? fact.prior_lawyer_fact_id !== null || fact.prior_authored_revision_id !== null || source !== null
    : fact.effect === 'RECLASSIFY_FINDING'
      ? fact.prior_lawyer_fact_id !== null || fact.prior_authored_revision_id !== null || source === null
      : !LAWYER_FACT_ID.test(fact.prior_lawyer_fact_id || '')
        || !AUTHORED_REVISION_ID.test(fact.prior_authored_revision_id || '')) throw fail('PROJECTION_INVALID');
  return fact;
}

module.exports = { assertLawyerFactPublicRequest, assertLawyerFactPublicAcknowledgement,
  assertLawyerFactPublicProjection };
