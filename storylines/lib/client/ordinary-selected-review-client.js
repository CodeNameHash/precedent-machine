'use strict';

const { assertOrdinaryFieldOriginNotices } = require('../storylines/ordinary-field-origin-notices');
const { assertLawyerFactPublicRequest, assertLawyerFactPublicAcknowledgement,
  assertLawyerFactPublicProjection }
  = require('../storylines/ordinary-lawyer-fact-public-contract');
const { parseOrdinarySelectedReviewActionDraftState }
  = require('./ordinary-selected-review-action-draft-client');

const CREATE_SCHEMA = 'storylines-ordinary-selected-review-browser-create/1.0.0';
const BATCH_SCHEMA = 'storylines-ordinary-selected-review-browser-batch/1.0.0';
const PUBLICATION_SCHEMA = 'storylines-ordinary-selected-review-browser-publication/1.0.0';
const NEGATIVE_PUBLICATION_SCHEMA = 'storylines-ordinary-negative-disclosure-browser-publication/1.0.0';
const NEGATIVE_JOB_ID = /^ordinary-negative-disclosure-job:[a-f0-9]{64}$/;
const NEGATIVE_STATEMENT = 'No exclusivity arrangement is disclosed in the examined Background section.';
const REPLAY_SCHEMA = 'storylines-ordinary-selected-review-browser-replay/1.0.0';
const ENDPOINT = '/api/storylines/selected-review';
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const BASE_REVISION_ID = /^revision:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const OVERLAY_ID = /^review-overlay:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const REVIEWED_SNAPSHOT_ID = /^reviewed-snapshot:[a-f0-9]{64}$/;
const TRUST_ENVELOPE_ID = /^trust-envelope:[a-f0-9]{64}$/;
const PUBLICATION_CONFIRMATION_ID = /^selected-publication-confirmation:[a-f0-9]{64}$/;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MAX_BYTES = 131072;
const MAX_STATE_BYTES = 524288;
const GROUP_ITEM_KEYS = ['candidate_id', 'concept_id', 'original_selected_revision_id',
  'original_selected_value_id', 'current_displayed_revision_id', 'current_displayed_value_id',
  'current_value', 'current_evidence_span_ids', 'checked_references',
  'current_review_state', 'current_decision'];
const PRIVATE_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
  'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token',
  'private_path', 'directory', 'cache_directory', 'selected_review_decision_operations',
  'receipt', 'receipt_id', 'request_binding', 'binding', 'model_runs', 'raw_response',
  'stdout', 'stderr']);

function fail(code) { return new Error(`ORDINARY_SELECTED_REVIEW_CLIENT_${code}`); }
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}
function checkedReferenceShape(reference) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
  if (['CANDIDATE', 'PRIOR_CONTEXT'].includes(reference.kind)) {
    return exactKeys(reference, ['kind', 'candidate_id', 'concept_id', 'evidence_span_id'])
      && CANDIDATE_ID.test(reference.candidate_id || '');
  }
  return reference.kind === 'SOURCE_ANCHOR'
    && exactKeys(reference, ['kind', 'concept_id', 'document_id', 'source_unit_id', 'evidence_span_id'])
    && typeof reference.document_id === 'string' && reference.document_id.length > 0
    && typeof reference.source_unit_id === 'string' && reference.source_unit_id.length > 0;
}
function validateCheckedProcessReferences(_conceptId, value, evidenceSpanIds, rows) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Array.isArray(evidenceSpanIds) || !Array.isArray(rows)) return false;
  const seen = new Set();
  return rows.every(row => {
    if (!exactKeys(row, ['field', 'index', 'concept_id', 'evidence_span_id'])
      || typeof row.field !== 'string' || !/^[a-z][a-z0-9_]{0,127}$/.test(row.field)
      || !Number.isSafeInteger(row.index) || row.index < 0
      || typeof row.concept_id !== 'string' || typeof row.evidence_span_id !== 'string'
      || !evidenceSpanIds.includes(row.evidence_span_id)) return false;
    const key = `${row.field}\u0000${row.index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const fieldValue = value[row.field];
    const references = Array.isArray(fieldValue) ? fieldValue : fieldValue == null ? [] : [fieldValue];
    const reference = references[row.index];
    return checkedReferenceShape(reference)
      && reference.concept_id === row.concept_id
      && reference.evidence_span_id === row.evidence_span_id;
  });
}
function copyData(value, maxBytes = MAX_BYTES) {
  let nodes = 0;
  const seen = new Set();
  function visit(data, depth) {
    if (++nodes > 20000 || depth > 32) throw fail('DATA_INVALID');
    if (data === null || ['string', 'boolean'].includes(typeof data)) return;
    if (typeof data === 'number' && Number.isFinite(data)) return;
    if (!data || typeof data !== 'object' || seen.has(data)
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(data))) {
      throw fail('DATA_INVALID');
    }
    seen.add(data);
    const descriptors = Object.getOwnPropertyDescriptors(data);
    if (Array.isArray(data)) {
      if (Reflect.ownKeys(descriptors).length !== data.length + 1) throw fail('DATA_INVALID');
      for (let index = 0; index < data.length; index++) {
        if (!dataProperty(data, String(index))) throw fail('DATA_INVALID');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(data) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw fail('DATA_INVALID');
      }
      visit(descriptor.value, depth + 1);
    }
    seen.delete(data);
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).byteLength > maxBytes) throw fail('DATA_INVALID');
  return JSON.parse(json);
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
function safeValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('DATA_INVALID');
  const selected = copyData(value);
  function visit(data) {
    if (!data || typeof data !== 'object') return;
    for (const [key, child] of Object.entries(data)) {
      if (PRIVATE_KEYS.has(key.toLowerCase())) throw fail('DATA_INVALID');
      visit(child);
    }
  }
  visit(selected);
  return selected;
}
async function valueId(value, cryptoProvider) {
  const selected = safeValue(value);
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(stable(selected)));
    const digest = new Uint8Array(await cryptoProvider.subtle.digest('SHA-256', bytes));
    if (digest.length !== 32) throw new Error();
    return `ordinary-draft-value:${Array.from(digest,
      byte => byte.toString(16).padStart(2, '0')).join('')}`;
  } catch { throw fail('DATA_INVALID'); }
}
function sameData(left, right) {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}
function replayReasonMatchesCount(reason, count) {
  return count === 0 ? reason === 'NO_EXACT_MATCH'
    : count === 1 ? reason === 'MATCH_OUTSIDE_SELECTED_BATCH'
      : reason === 'AMBIGUOUS_MATCH';
}
function createKey(jobId) { return `storylines:ordinary-selected-review:create:v1:${jobId}`; }
function batchKey(jobId, batchId) {
  return `storylines:ordinary-selected-review:batch:v1:${jobId}:${batchId}`;
}
function publicationKey(jobId, batchId) {
  if (NEGATIVE_JOB_ID.test(batchId || '')) return `storylines:ordinary-negative-disclosure:publication:v1:${jobId}:${batchId}`;
  return `storylines:ordinary-selected-review:publication:v1:${jobId}:${batchId}`;
}
function publicationField(id) {
  return NEGATIVE_JOB_ID.test(id || '') ? 'negative_disclosure_job_id' : 'selected_review_batch_id';
}
function publicationTarget(input) {
  return Object.hasOwn(input, 'negative_disclosure_job_id')
    ? input.negative_disclosure_job_id : input.selected_review_batch_id;
}
function isPublicationTarget(id) { return BATCH_ID.test(id || '') || NEGATIVE_JOB_ID.test(id || ''); }
function assertNegativeProposal(value) {
  const selected = safePublicData(value);
  if (!exactKeys(selected, ['ordinary_negative_disclosure_inventory_id', 'claim', 'aggregate_state',
    'fact_state', 'eligibility_state', 'examiner_origin', 'candidate_source_audit_id',
    'ordinary_governed_source_descriptor_id', 'source_scope'])
    || !/^ordinary-negative-disclosure-inventory:[a-f0-9]{64}$/.test(selected.ordinary_negative_disclosure_inventory_id || '')
    || !exactKeys(selected.claim, ['claim_id', 'statement'])
    || selected.claim.claim_id !== 'exclusivity.arrangement_disclosed_in_background'
    || selected.claim.statement !== NEGATIVE_STATEMENT
    || selected.aggregate_state !== 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION'
    || selected.fact_state !== 'ABSENT' || selected.eligibility_state !== 'PROPOSED'
    || selected.examiner_origin !== 'MACHINE'
    || !/^candidate-source-audit:[a-f0-9]{64}$/.test(selected.candidate_source_audit_id || '')
    || (selected.ordinary_governed_source_descriptor_id !== null
      && !/^ordinary-governed-source-descriptor:[a-f0-9]{64}$/.test(selected.ordinary_governed_source_descriptor_id || ''))) {
    throw fail('RESPONSE_INVALID');
  }
  const scope = selected.source_scope;
  if (!exactKeys(scope, ['schema', 'background_examination_scope_id', 'governance_basis',
    'source_bundle_id', 'document_id', 'source_role', 'scope_kind', 'section_id', 'start_byte',
    'end_byte', 'examined_source_unit_ids', 'whole_background_section_complete',
    'whole_filing_complete', 'sec_cutoff'])
    || scope.schema !== 'storylines-ordinary-background-examination-scope/1.0.0'
    || !/^background-examination-scope:[a-f0-9]{64}$/.test(scope.background_examination_scope_id || '')
    || !/^local-source-bundle:[a-f0-9]{64}$/.test(scope.source_bundle_id || '')
    || !/^[a-f0-9]{64}$/.test(scope.document_id || '')
    || !/^[A-Z][A-Z0-9_]{0,127}$/.test(scope.source_role || '')
    || scope.scope_kind !== 'EXACT_BACKGROUND_SECTION'
    || !/^(?:background-section|structural-range):[a-f0-9]{64}$/.test(scope.section_id || '')
    || !Number.isSafeInteger(scope.start_byte) || scope.start_byte < 0
    || !Number.isSafeInteger(scope.end_byte) || scope.end_byte <= scope.start_byte
    || !Array.isArray(scope.examined_source_unit_ids) || !scope.examined_source_unit_ids.length
    || scope.examined_source_unit_ids.some(id => !/^source-unit:[a-f0-9]{64}$/.test(id))
    || new Set(scope.examined_source_unit_ids).size !== scope.examined_source_unit_ids.length
    || scope.whole_background_section_complete !== true || scope.whole_filing_complete !== false
    || scope.sec_cutoff !== null
    || !['GOVERNED_DESCRIPTOR', 'VERIFIED_LEGACY_LOCAL_BUNDLE'].includes(scope.governance_basis)
    || (scope.governance_basis === 'GOVERNED_DESCRIPTOR')
      !== (selected.ordinary_governed_source_descriptor_id !== null)) throw fail('RESPONSE_INVALID');
  return selected;
}
function replayKey(jobId, batchId) {
  return `storylines:ordinary-selected-review:replay:v1:${jobId}:${batchId}`;
}
function authoredDraftKey(jobId, batchId) {
  return `storylines:ordinary-selected-review:action-drafts:v1:${jobId}:${batchId}`;
}
function hasBlockingAuthoredWork(storage, jobId, batchId, snapshotId) {
  const text = readText(storage, authoredDraftKey(jobId, batchId));
  if (text === null) return false;
  let state;
  try { state = parseOrdinarySelectedReviewActionDraftState(text,
    { job_id: jobId, selected_review_batch_id: batchId, analysis_snapshot_id: snapshotId }); }
  catch { throw fail('STATE_INVALID'); }
  return state.drafts.some(entry => {
    const operation = entry?.operation;
    if (entry.closed === true) {
      return false;
    }
    if (operation?.status === 'PENDING' || operation?.status === 'REBASE_REQUIRED') return true;
    const currentAccepted = operation?.status === 'ACKNOWLEDGED'
      && operation.captured_draft_revision === entry.draft_revision;
    return !currentAccepted;
  });
}
function lockName(jobId) { return `storylines:ordinary-selected-review:job:v1:${jobId}`; }
function readText(storage, key) {
  try { return storage.getItem(key); } catch { throw fail('STORAGE_READ_FAILED'); }
}
function writeText(storage, key, text) {
  if (new TextEncoder().encode(text).byteLength > MAX_STATE_BYTES) throw fail('STATE_TOO_LARGE');
  try { storage.setItem(key, text); } catch { throw fail('STORAGE_WRITE_FAILED'); }
}
function parseCreateRequest(requestJson, jobId, requestId) {
  let request;
  try { request = JSON.parse(requestJson); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(request, ['action', 'job_id', 'mode', 'selected_candidate_ids', 'request_id'])
    || request.action !== 'create_batch' || request.job_id !== jobId
    || !['CALIBRATION', 'EXCEPTION'].includes(request.mode)
    || !Array.isArray(request.selected_candidate_ids) || request.selected_candidate_ids.length < 1
    || request.selected_candidate_ids.length > 100
    || request.selected_candidate_ids.some(id => !CANDIDATE_ID.test(id))
    || new Set(request.selected_candidate_ids).size !== request.selected_candidate_ids.length
    || request.request_id !== requestId || JSON.stringify(request) !== requestJson) {
    throw fail('STATE_INVALID');
  }
  return request;
}
function parseCreate(text, jobId) {
  let value;
  try { value = JSON.parse(text); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(value, ['schema', 'job_id', 'status', 'request_id', 'request_json',
    'selected_review_batch_id', 'history']) || value.schema !== CREATE_SCHEMA || value.job_id !== jobId
    || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED', 'READY_FOR_NEW_SELECTION'].includes(value.status)
    || !UUID_V4.test(value.request_id || '') || typeof value.request_json !== 'string'
    || (value.selected_review_batch_id !== null && !BATCH_ID.test(value.selected_review_batch_id))
    || (['PENDING', 'REBASE_REQUIRED'].includes(value.status)
      && value.selected_review_batch_id !== null)
    || (value.status === 'ACKNOWLEDGED' && value.selected_review_batch_id === null)
    || !Array.isArray(value.history) || value.history.length > 100) {
    throw fail('STATE_INVALID');
  }
  parseCreateRequest(value.request_json, jobId, value.request_id);
  const seen = new Set();
  const seenBatches = new Set();
  for (const prior of value.history) {
    if (!exactKeys(prior, ['status', 'request_id', 'request_json', 'selected_review_batch_id'])
      || !['ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(prior.status)
      || !UUID_V4.test(prior.request_id || '') || seen.has(prior.request_id)
      || typeof prior.request_json !== 'string'
      || (prior.status === 'ACKNOWLEDGED'
        ? !BATCH_ID.test(prior.selected_review_batch_id || '')
        : prior.selected_review_batch_id !== null)) throw fail('STATE_INVALID');
    parseCreateRequest(prior.request_json, jobId, prior.request_id);
    if (prior.status === 'ACKNOWLEDGED') {
      if (seenBatches.has(prior.selected_review_batch_id)) throw fail('STATE_INVALID');
      seenBatches.add(prior.selected_review_batch_id);
    }
    seen.add(prior.request_id);
  }
  const finalHistory = value.history.at(-1);
  if (value.status === 'READY_FOR_NEW_SELECTION') {
    if (!finalHistory || finalHistory.request_id !== value.request_id
      || finalHistory.request_json !== value.request_json
      || finalHistory.selected_review_batch_id !== value.selected_review_batch_id) {
      throw fail('STATE_INVALID');
    }
  } else if (seen.has(value.request_id)
    || (value.status === 'ACKNOWLEDGED'
      && seenBatches.has(value.selected_review_batch_id))) throw fail('STATE_INVALID');
  return copyData(value, MAX_STATE_BYTES);
}
async function assertGroupResponse(body, request, cryptoProvider) {
  if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || body.state !== 'READY' || body.ordinary_analysis_job_id !== request.job_id
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')) throw fail('RESPONSE_INVALID');
  const result = body.result;
  const resultKeys = ['selected_review_batch_id', 'mode', 'assessment_partition',
    'qualification_effect', 'store_version', 'overlay_head_id', 'items'];
  if ((!exactKeys(result, resultKeys) && !exactKeys(result, [...resultKeys, 'replay_issues'])
      && !exactKeys(result, [...resultKeys, 'replay_issues', 'field_origin_comparison']))
    || !BATCH_ID.test(result.selected_review_batch_id || '') || result.mode !== request.mode
    || result.assessment_partition !== 'DEVELOPMENT' || result.qualification_effect !== 'NONE'
    || !Number.isSafeInteger(result.store_version) || result.store_version < 1
    || (result.overlay_head_id !== null && !OVERLAY_ID.test(result.overlay_head_id || ''))
    || (Object.hasOwn(result, 'replay_issues')
      && (!Array.isArray(result.replay_issues) || result.replay_issues.length > 1000))
    || !Array.isArray(result.items) || result.items.length !== request.selected_candidate_ids.length) {
    throw fail('RESPONSE_INVALID');
  }
  if (!Object.hasOwn(result, 'replay_issues')) result.replay_issues = [];
  if (Object.hasOwn(result, 'field_origin_comparison')) {
    try { assertOrdinaryFieldOriginNotices(result.field_origin_comparison, {
      batchId:result.selected_review_batch_id,snapshotId:body.analysis_snapshot_id,items:result.items}); }
    catch { throw fail('RESPONSE_INVALID'); }
  }
  for (const issue of result.replay_issues) {
    if (!exactKeys(issue, ['replay_issue_id', 'source_review_overlay_id', 'source_candidate_id',
      'source_evidence_span_id', 'match_count', 'admission_lineage_match', 'reason', 'disposition',
      'source_selected_review_batch_id', 'target_selected_review_batch_id'])
      || !/^correction-replay-issue:[a-f0-9]{64}$/.test(issue.replay_issue_id || '')
      || !OVERLAY_ID.test(issue.source_review_overlay_id || '')
      || !CANDIDATE_ID.test(issue.source_candidate_id || '')
      || !EVIDENCE_ID.test(issue.source_evidence_span_id || '')
      || !Number.isSafeInteger(issue.match_count) || issue.match_count < 0
      || !replayReasonMatchesCount(issue.reason, issue.match_count)
      || typeof issue.admission_lineage_match !== 'boolean' || issue.disposition !== 'review_queue'
      || !['NO_EXACT_MATCH', 'AMBIGUOUS_MATCH', 'MATCH_OUTSIDE_SELECTED_BATCH'].includes(issue.reason)
      || !BATCH_ID.test(issue.source_selected_review_batch_id || '')
      || issue.target_selected_review_batch_id !== result.selected_review_batch_id) {
      throw fail('RESPONSE_INVALID');
    }
  }
  const expected = new Set(request.selected_candidate_ids);
  const seen = new Set();
  for (const item of result.items) {
    if (!exactKeys(item, GROUP_ITEM_KEYS) || !expected.has(item.candidate_id) || seen.has(item.candidate_id)
      || typeof item.concept_id !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(item.concept_id)
      || !BASE_REVISION_ID.test(item.original_selected_revision_id || '')
      || !VALUE_ID.test(item.original_selected_value_id || '')
      || !REVISION_ID.test(item.current_displayed_revision_id || '')
      || !VALUE_ID.test(item.current_displayed_value_id || '')
      || !item.current_value || typeof item.current_value !== 'object' || Array.isArray(item.current_value)
      || !Array.isArray(item.current_evidence_span_ids) || item.current_evidence_span_ids.length < 1
      || item.current_evidence_span_ids.length > 1000
      || item.current_evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
      || new Set(item.current_evidence_span_ids).size !== item.current_evidence_span_ids.length
      || !Array.isArray(item.checked_references) || item.checked_references.length > 1000
      || !validateCheckedProcessReferences(item.concept_id, item.current_value,
        item.current_evidence_span_ids, item.checked_references)
      || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)) {
      throw fail('RESPONSE_INVALID');
    }
    const currentDecision = item.current_decision;
    const expectedState = currentDecision?.decision === 'REJECT' ? 'REJECTED'
      : currentDecision?.decision === 'DEFER' ? 'DEFERRED'
        : ['ACCEPT', 'EDIT'].includes(currentDecision?.decision) ? 'ACCEPTED' : null;
    if ((item.current_review_state === 'PROPOSED' && currentDecision !== null)
      || (currentDecision !== null
        && (!exactKeys(currentDecision, ['review_overlay_id', 'decision', 'reason', 'reviewed_at'])
        || !OVERLAY_ID.test(currentDecision.review_overlay_id || '')
        || expectedState !== item.current_review_state
        || typeof currentDecision.reason !== 'string' || currentDecision.reason.trim().length === 0
        || currentDecision.reason.length > 4096
        || typeof currentDecision.reviewed_at !== 'string'
        || !Number.isFinite(Date.parse(currentDecision.reviewed_at))
        || new Date(currentDecision.reviewed_at).toISOString() !== currentDecision.reviewed_at))) {
      throw fail('RESPONSE_INVALID');
    }
    let currentValueId;
    try { currentValueId = await valueId(item.current_value, cryptoProvider); }
    catch { throw fail('RESPONSE_INVALID'); }
    if (item.current_displayed_value_id !== currentValueId
      || (item.current_displayed_revision_id === item.original_selected_revision_id
        && (item.current_displayed_value_id !== item.original_selected_value_id
          || item.current_review_state !== 'PROPOSED'))) throw fail('RESPONSE_INVALID');
    seen.add(item.candidate_id);
  }
  return copyData(result);
}
function safePublicData(value) {
  const selected = copyData({ value });
  function visit(data) {
    if (!data || typeof data !== 'object') return;
    for (const [key, child] of Object.entries(data)) {
      if (PRIVATE_KEYS.has(key.toLowerCase())) throw fail('RESPONSE_INVALID');
      visit(child);
    }
  }
  visit(selected);
  return selected.value;
}
function assertPublicationFact(value) {
  if (!exactKeys(value, ['occurrence_id', 'revision_id', 'candidate_id', 'concept_id', 'value',
    'evidence_span_id', 'evidence_span_ids']) || !OCCURRENCE_ID.test(value.occurrence_id || '')
    || !REVISION_ID.test(value.revision_id || '') || !CANDIDATE_ID.test(value.candidate_id || '')
    || typeof value.concept_id !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(value.concept_id)
    || !EVIDENCE_ID.test(value.evidence_span_id || '') || !Array.isArray(value.evidence_span_ids)
    || value.evidence_span_ids.length < 1 || value.evidence_span_ids.length > 1000
    || value.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(value.evidence_span_ids).size !== value.evidence_span_ids.length
    || !value.evidence_span_ids.includes(value.evidence_span_id)) throw fail('RESPONSE_INVALID');
  safeValue(value.value);
}
function assertPublicationExclusion(value) {
  if (!exactKeys(value, ['candidate_id', 'occurrence_id', 'concept_id', 'revision_id',
    'review_state', 'disposition', 'disposition_reason'])
    || !CANDIDATE_ID.test(value.candidate_id || '') || !OCCURRENCE_ID.test(value.occurrence_id || '')
    || typeof value.concept_id !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(value.concept_id)
    || !REVISION_ID.test(value.revision_id || '')
    || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(value.review_state)
    || !['resolved', 'review_queue', 'open_world'].includes(value.disposition)
    || (value.disposition_reason !== null && (typeof value.disposition_reason !== 'string'
      || !/^[A-Z0-9_.:-]+$/.test(value.disposition_reason)))) throw fail('RESPONSE_INVALID');
}
function assertPublicationSummary(body, jobId, batchId, snapshotId = null) {
  if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || body.state !== 'READY' || body.ordinary_analysis_job_id !== jobId
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')
    || (snapshotId !== null && body.analysis_snapshot_id !== snapshotId)) throw fail('RESPONSE_INVALID');
  const result = body.result;
  const authored = Object.hasOwn(result || {}, 'included_lawyer_facts');
  const negative = Object.hasOwn(result || {}, 'negative_disclosure');
  const keys = ['publication_confirmation_id', 'status', 'blockers', 'review_scope',
    'qualification_effect', 'coverage_state', 'legal_coverage_confirmation', 'absence_confirmation',
    'expected_store_version', 'expected_overlay_head_id', 'expected_active_release_id',
    'included_accepted_facts', 'selected_exclusions', 'unselected_candidate_count',
    ...(authored ? ['included_lawyer_facts', 'expected_lawyer_fact_head_id'] : []),
    ...(negative ? ['negative_disclosure'] : []),
    'relationship_outcomes', 'source_scope', 'source_gaps', 'failed_source_unit_ids', 'prior_version'];
  if (!exactKeys(result, keys) || !PUBLICATION_CONFIRMATION_ID.test(result.publication_confirmation_id || '')
    || !['READY', 'BLOCKED', 'CURRENT'].includes(result.status)
    || !Array.isArray(result.blockers) || result.blockers.length > 1000
    || result.blockers.some(code => typeof code !== 'string' || !/^[A-Z0-9_.:-]+$/.test(code))
    || (result.status === 'BLOCKED') !== (result.blockers.length > 0)
    || result.review_scope !== (NEGATIVE_JOB_ID.test(batchId || '')
      ? 'NEGATIVE_DISCLOSURE_ONLY' : 'SELECTED_REVIEW_BATCH') || result.qualification_effect !== 'NONE'
    || result.coverage_state !== 'PARTIAL' || result.legal_coverage_confirmation !== 'NONE'
    || result.absence_confirmation !== (negative ? 'THIS_ACTION' : 'NONE')
    || (NEGATIVE_JOB_ID.test(batchId || '') && !negative)
    || !Number.isSafeInteger(result.expected_store_version)
    || result.expected_store_version < 0
    || (result.expected_overlay_head_id !== null && !OVERLAY_ID.test(result.expected_overlay_head_id || ''))
    || (result.expected_active_release_id !== null && !RELEASE_ID.test(result.expected_active_release_id || ''))
    || !Array.isArray(result.included_accepted_facts) || result.included_accepted_facts.length > 1000
    || !Array.isArray(result.selected_exclusions) || result.selected_exclusions.length > 100
    || !Number.isSafeInteger(result.unselected_candidate_count) || result.unselected_candidate_count < 0
    || !Array.isArray(result.relationship_outcomes) || result.relationship_outcomes.length > 20000
    || !Array.isArray(result.source_gaps) || result.source_gaps.length > 20000
    || !Array.isArray(result.failed_source_unit_ids) || result.failed_source_unit_ids.length > 20000
    || result.failed_source_unit_ids.some(id => !/^source-unit:[a-f0-9]{64}$/.test(id))) {
    throw fail('RESPONSE_INVALID');
  }
  if (negative) assertNegativeProposal(result.negative_disclosure);
  if (authored) {
    if (!Array.isArray(result.included_lawyer_facts) || result.included_lawyer_facts.length < 1
      || result.included_lawyer_facts.length > 1000
      || !/^lawyer-authored-fact:[a-f0-9]{64}$/.test(result.expected_lawyer_fact_head_id || '')) {
      throw fail('RESPONSE_INVALID');
    }
    const factIds = new Set();
    for (const fact of result.included_lawyer_facts) {
      try { assertLawyerFactPublicProjection(fact); } catch { throw fail('RESPONSE_INVALID'); }
      if (factIds.has(fact.lawyer_fact_id)) throw fail('RESPONSE_INVALID');
      factIds.add(fact.lawyer_fact_id);
    }
    if (!factIds.has(result.expected_lawyer_fact_head_id)) throw fail('RESPONSE_INVALID');
  }
  const included = new Set();
  for (const fact of result.included_accepted_facts) {
    assertPublicationFact(fact);
    if (included.has(fact.candidate_id)) throw fail('RESPONSE_INVALID');
    included.add(fact.candidate_id);
  }
  const excluded = new Set();
  for (const item of result.selected_exclusions) {
    assertPublicationExclusion(item);
    if (included.has(item.candidate_id) || excluded.has(item.candidate_id)) throw fail('RESPONSE_INVALID');
    excluded.add(item.candidate_id);
  }
  for (const relation of result.relationship_outcomes) {
    if (!exactKeys(relation, ['relationship', 'candidate_id', 'related_candidate_id',
      'candidate_included', 'related_candidate_included', 'link_review_state'])
      || typeof relation.relationship !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(relation.relationship)
      || !CANDIDATE_ID.test(relation.candidate_id || '')
      || !CANDIDATE_ID.test(relation.related_candidate_id || '')
      || typeof relation.candidate_included !== 'boolean'
      || typeof relation.related_candidate_included !== 'boolean'
      || typeof relation.link_review_state !== 'string'
      || !/^[A-Z][A-Z0-9_]{0,63}$/.test(relation.link_review_state)) throw fail('RESPONSE_INVALID');
  }
  safePublicData(result.source_scope);
  result.source_gaps.forEach(safePublicData);
  if (result.prior_version !== null) {
    const negativeOnly = NEGATIVE_JOB_ID.test(batchId || '');
    if (!exactKeys(result.prior_version, ['storyline_release_id', 'reviewed_snapshot_id',
      ...(!negativeOnly ? ['outcomes'] : [])])
      || !RELEASE_ID.test(result.prior_version.storyline_release_id || '')
      || !REVIEWED_SNAPSHOT_ID.test(result.prior_version.reviewed_snapshot_id || '')
      || (!negativeOnly && (!Array.isArray(result.prior_version.outcomes)
        || result.prior_version.outcomes.length > 1000))) {
      throw fail('RESPONSE_INVALID');
    }
    for (const outcome of result.prior_version.outcomes || []) {
      if (!exactKeys(outcome, ['candidate_id', 'prior_revision_id', 'current_revision_id',
        'current_review_state', 'outcome']) || !CANDIDATE_ID.test(outcome.candidate_id || '')
        || !REVISION_ID.test(outcome.prior_revision_id || '')
        || !REVISION_ID.test(outcome.current_revision_id || '')
        || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(outcome.current_review_state)
        || !['RECONFIRMED_BY_CURRENT_SELECTION', 'EXCLUDED_BY_CURRENT_DECISION',
          'REPLACED_BY_CURRENT_REVIEW', 'CARRIED_CURRENT_ACCEPTED_REVISION',
          'NEEDS_REVIEW_CHANGED_REVISION'].includes(outcome.outcome)) throw fail('RESPONSE_INVALID');
    }
  }
  return { analysis_snapshot_id: body.analysis_snapshot_id, summary: copyData(result) };
}
function publicationRequest(jobId, batchId, displayed) {
  const summary = displayed.summary;
  return { action: 'publish_reviewed_version', job_id: jobId, [publicationField(batchId)]: batchId,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id };
}
function assertPublicationResult(body, request, snapshotId) {
  if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || body.state !== 'READY' || body.ordinary_analysis_job_id !== request.job_id
    || body.analysis_snapshot_id !== snapshotId) throw fail('RESPONSE_INVALID');
  const result = body.result;
  if (!exactKeys(result, ['publication_confirmation_id', 'trust_envelope_id', 'reviewed_snapshot_id',
    'storyline_release_id', 'parent_release_id', 'active_release_id', 'former_release_id', 'published_at'])
    || result.publication_confirmation_id !== request.publication_confirmation_id
    || !TRUST_ENVELOPE_ID.test(result.trust_envelope_id || '')
    || !REVIEWED_SNAPSHOT_ID.test(result.reviewed_snapshot_id || '')
    || !RELEASE_ID.test(result.storyline_release_id || '')
    || result.active_release_id !== result.storyline_release_id
    || (result.parent_release_id !== null && !RELEASE_ID.test(result.parent_release_id || ''))
    || result.former_release_id !== result.parent_release_id
    || typeof result.published_at !== 'string' || !Number.isFinite(Date.parse(result.published_at))
    || new Date(result.published_at).toISOString() !== result.published_at) throw fail('RESPONSE_INVALID');
  return copyData(result);
}
function parsePublicationOperation(value, jobId, batchId, snapshotId, allowPending) {
  if (!exactKeys(value, ['status', 'publication_confirmation_id', 'summary_json',
    'request_json', 'acknowledgement'])
    || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(value.status)
    || (!allowPending && value.status === 'PENDING')
    || !PUBLICATION_CONFIRMATION_ID.test(value.publication_confirmation_id || '')
    || typeof value.summary_json !== 'string' || typeof value.request_json !== 'string') throw fail('STATE_INVALID');
  let displayed;
  let request;
  try {
    displayed = JSON.parse(value.summary_json);
    request = JSON.parse(value.request_json);
  } catch { throw fail('STATE_INVALID'); }
  const checked = assertPublicationSummary({ state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: displayed?.analysis_snapshot_id, result: displayed?.summary }, jobId, batchId, snapshotId);
  const expectedRequest = publicationRequest(jobId, batchId, checked);
  if (!sameData(request, expectedRequest) || JSON.stringify(request) !== value.request_json
    || JSON.stringify(displayed) !== value.summary_json
    || value.publication_confirmation_id !== request.publication_confirmation_id
    || (value.status === 'ACKNOWLEDGED') !== (value.acknowledgement !== null)) throw fail('STATE_INVALID');
  if (value.acknowledgement !== null) assertPublicationResult({ state: 'READY',
    ordinary_analysis_job_id: jobId, analysis_snapshot_id: snapshotId,
    result: value.acknowledgement }, request, snapshotId);
  return { displayed: checked, request };
}
function parsePublication(text, jobId, batchId) {
  let value;
  try { value = JSON.parse(text); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(value, ['schema', 'job_id', publicationField(batchId), 'analysis_snapshot_id',
    'operation', 'history']) || value.schema !== (NEGATIVE_JOB_ID.test(batchId || '')
      ? NEGATIVE_PUBLICATION_SCHEMA : PUBLICATION_SCHEMA) || value.job_id !== jobId
    || value[publicationField(batchId)] !== batchId || !SNAPSHOT_ID.test(value.analysis_snapshot_id || '')
    || !Array.isArray(value.history) || value.history.length > 100) throw fail('STATE_INVALID');
  const seen = new Set();
  for (const operation of value.history) {
    parsePublicationOperation(operation, jobId, batchId, value.analysis_snapshot_id, false);
    if (seen.has(operation.publication_confirmation_id)) throw fail('STATE_INVALID');
    seen.add(operation.publication_confirmation_id);
  }
  if (value.operation !== null) {
    parsePublicationOperation(value.operation, jobId, batchId, value.analysis_snapshot_id, true);
    if (seen.has(value.operation.publication_confirmation_id)) throw fail('STATE_INVALID');
  }
  return copyData(value, MAX_STATE_BYTES);
}
function parseReplayRequest(requestJson, targetJobId, targetBatchId, requestId) {
  let request;
  try { request = JSON.parse(requestJson); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(request, ['action', 'source_job_id', 'target_job_id',
    'source_selected_review_batch_id', 'target_selected_review_batch_id',
    'source_review_overlay_id', 'replay_request_id', 'expected_source_overlay_head_id',
    'expected_target_overlay_head_id'])
    || request.action !== 'replay_correction' || request.target_job_id !== targetJobId
    || request.target_selected_review_batch_id !== targetBatchId
    || request.replay_request_id !== requestId || !JOB_ID.test(request.source_job_id || '')
    || !JOB_ID.test(targetJobId || '') || !BATCH_ID.test(targetBatchId || '')
    || request.source_job_id === targetJobId
    || !BATCH_ID.test(request.source_selected_review_batch_id || '')
    || !OVERLAY_ID.test(request.source_review_overlay_id || '')
    || (request.expected_source_overlay_head_id !== null
      && !OVERLAY_ID.test(request.expected_source_overlay_head_id || ''))
    || (request.expected_target_overlay_head_id !== null
      && !OVERLAY_ID.test(request.expected_target_overlay_head_id || ''))
    || JSON.stringify(request) !== requestJson) throw fail('STATE_INVALID');
  return request;
}
function assertStoredReplayResult(result, request) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || result.replay_request_id !== request.replay_request_id
    || result.source_selected_review_batch_id !== request.source_selected_review_batch_id
    || result.target_selected_review_batch_id !== request.target_selected_review_batch_id
    || result.source_review_overlay_id !== request.source_review_overlay_id) throw fail('STATE_INVALID');
  if (result.disposition === 'REPLAYED') {
    const overlay = result.overlay;
    if (!exactKeys(result, ['disposition', 'replay_request_id', 'source_selected_review_batch_id',
      'target_selected_review_batch_id', 'source_review_overlay_id', 'overlay'])
      || !exactKeys(overlay, ['review_overlay_id', 'candidate_id', 'reviewed_revision_id',
        'decision', 'review_state', 'reviewed_value', 'evidence_span_ids', 'reviewed_at', 'reason'])
      || !OVERLAY_ID.test(overlay.review_overlay_id || '') || !CANDIDATE_ID.test(overlay.candidate_id || '')
      || !REVISION_ID.test(overlay.reviewed_revision_id || '')
      || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(overlay.decision)
      || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(overlay.review_state)
      || !Array.isArray(overlay.evidence_span_ids) || overlay.evidence_span_ids.length < 1
      || overlay.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
      || typeof overlay.reviewed_at !== 'string' || !Number.isFinite(Date.parse(overlay.reviewed_at))
      || typeof overlay.reason !== 'string' || overlay.reason.trim().length === 0) throw fail('STATE_INVALID');
    try { safeValue(overlay.reviewed_value); } catch { throw fail('STATE_INVALID'); }
  } else if (!exactKeys(result, ['replay_issue_id', 'disposition', 'replay_request_id', 'reason',
    'match_count', 'admission_lineage_match', 'source_review_overlay_id', 'source_candidate_id',
    'source_evidence_span_id', 'source_selected_review_batch_id', 'target_selected_review_batch_id'])
    || result.disposition !== 'review_queue'
    || !/^correction-replay-issue:[a-f0-9]{64}$/.test(result.replay_issue_id || '')
    || !Number.isSafeInteger(result.match_count) || result.match_count < 0
    || !replayReasonMatchesCount(result.reason, result.match_count)
    || typeof result.admission_lineage_match !== 'boolean'
    || !CANDIDATE_ID.test(result.source_candidate_id || '')
    || !EVIDENCE_ID.test(result.source_evidence_span_id || '')) throw fail('STATE_INVALID');
}
function parseReplay(text, targetJobId, targetBatchId) {
  let value;
  try { value = JSON.parse(text); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(value, ['schema', 'target_job_id', 'target_selected_review_batch_id',
    'operation', 'history'])
    || value.schema !== REPLAY_SCHEMA || value.target_job_id !== targetJobId
    || value.target_selected_review_batch_id !== targetBatchId
    || !Array.isArray(value.history) || value.history.length > 100) throw fail('STATE_INVALID');
  const seen = new Set();
  function check(operation, allowPending) {
    if (!exactKeys(operation, ['status', 'replay_request_id', 'request_json', 'acknowledgement'])
      || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(operation.status)
      || (!allowPending && operation.status === 'PENDING')
      || !UUID_V4.test(operation.replay_request_id || '') || seen.has(operation.replay_request_id)
      || typeof operation.request_json !== 'string'
      || (operation.status === 'ACKNOWLEDGED') !== (operation.acknowledgement !== null)) {
      throw fail('STATE_INVALID');
    }
    const request = parseReplayRequest(operation.request_json, targetJobId, targetBatchId,
      operation.replay_request_id);
    if (operation.acknowledgement !== null) assertStoredReplayResult(operation.acknowledgement, request);
    seen.add(operation.replay_request_id);
  }
  value.history.forEach(operation => check(operation, false));
  if (value.operation !== null) check(value.operation, true);
  return copyData(value, MAX_STATE_BYTES);
}
function initialBatchState(jobId, snapshotId, result) {
  return { schema: BATCH_SCHEMA, job_id: jobId,
    selected_review_batch_id: result.selected_review_batch_id, analysis_snapshot_id: snapshotId,
    state_revision: 0, server_view: result, candidates: result.items.map(item => ({
      candidate_id: item.candidate_id, draft_revision: 0, draft: null, operation: null,
      operation_history: []
    })) };
}
function assertGroupListResponse(body, jobId) {
  if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || body.state !== 'READY' || body.ordinary_analysis_job_id !== jobId
    || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')) throw fail('RESPONSE_INVALID');
  const result = body.result;
  if (!exactKeys(result, ['total_group_count', 'groups', 'next_cursor'])
    || !Number.isSafeInteger(result.total_group_count) || result.total_group_count < 0
    || !Array.isArray(result.groups) || result.groups.length > 10
    || result.groups.length > result.total_group_count
    || (result.next_cursor !== null && !BATCH_ID.test(result.next_cursor || ''))) throw fail('RESPONSE_INVALID');
  const seen = new Set();
  let previous = null;
  for (const group of result.groups) {
    if (!exactKeys(group, ['selected_review_batch_id', 'mode', 'created_at', 'request_id',
      'selected_candidate_ids', 'counts']) || !BATCH_ID.test(group.selected_review_batch_id || '')
      || !['CALIBRATION', 'EXCEPTION'].includes(group.mode) || !UUID_V4.test(group.request_id || '')
      || typeof group.created_at !== 'string' || !Number.isFinite(Date.parse(group.created_at))
      || new Date(group.created_at).toISOString() !== group.created_at
      || !Array.isArray(group.selected_candidate_ids) || group.selected_candidate_ids.length < 1
      || group.selected_candidate_ids.some(id => !CANDIDATE_ID.test(id))
      || new Set(group.selected_candidate_ids).size !== group.selected_candidate_ids.length
      || seen.has(group.selected_review_batch_id)
      || !exactKeys(group.counts, ['selected', 'proposed', 'accepted', 'rejected', 'deferred'])
      || Object.values(group.counts).some(value => !Number.isSafeInteger(value) || value < 0)
      || group.counts.selected !== group.selected_candidate_ids.length
      || group.counts.proposed + group.counts.accepted + group.counts.rejected
        + group.counts.deferred !== group.counts.selected
      || (previous && (previous.created_at < group.created_at
        || (previous.created_at === group.created_at
          && previous.selected_review_batch_id > group.selected_review_batch_id)))) throw fail('RESPONSE_INVALID');
    seen.add(group.selected_review_batch_id);
    previous = group;
  }
  if (result.next_cursor !== null
    && result.next_cursor !== result.groups.at(-1)?.selected_review_batch_id) throw fail('RESPONSE_INVALID');
  return copyData({ analysis_snapshot_id: body.analysis_snapshot_id, ...result });
}
function assertDraft(draft) {
  if (!exactKeys(draft, ['decision', 'reason', 'edited_value'])
    || ![null, 'ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(draft.decision)
    || typeof draft.reason !== 'string' || draft.reason.length > 4096
    || (draft.decision === 'EDIT'
      ? !draft.edited_value || typeof draft.edited_value !== 'object' || Array.isArray(draft.edited_value)
      : draft.edited_value !== null)) throw fail('DRAFT_INVALID');
  try {
    copyData(draft);
    if (draft.edited_value !== null) safeValue(draft.edited_value);
  } catch { throw fail('DRAFT_INVALID'); }
}
function parseDecisionRequest(operation, jobId, batchId, candidateId) {
  if (!exactKeys(operation, ['status', 'decision_request_id', 'captured_draft_revision',
    'request_json', 'acknowledgement'])
    || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(operation.status)
    || !UUID_V4.test(operation.decision_request_id || '')
    || !Number.isSafeInteger(operation.captured_draft_revision)
    || operation.captured_draft_revision < 1 || typeof operation.request_json !== 'string') {
    throw fail('STATE_INVALID');
  }
  let request;
  try { request = JSON.parse(operation.request_json); } catch { throw fail('STATE_INVALID'); }
  const replacement = request?.revision_intent === 'REPLACE_TERMINAL';
  const keys = ['action', 'job_id', 'selected_review_batch_id', 'candidate_id',
    'decision_request_id', 'expected_displayed_revision_id', 'expected_displayed_value_id',
    'expected_overlay_head_id', ...(replacement ? ['revision_intent'] : []), 'decision', 'reason',
    ...(request?.decision === 'EDIT' ? ['edited_value'] : [])];
  if (!exactKeys(request, keys) || request.action !== 'append_decision' || request.job_id !== jobId
    || request.selected_review_batch_id !== batchId || request.candidate_id !== candidateId
    || request.decision_request_id !== operation.decision_request_id
    || !REVISION_ID.test(request.expected_displayed_revision_id || '')
    || !VALUE_ID.test(request.expected_displayed_value_id || '')
    || (request.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(request.expected_overlay_head_id || ''))
    || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(request.decision)
    || typeof request.reason !== 'string' || request.reason.trim().length === 0
    || request.reason.length > 4096 || JSON.stringify(request) !== operation.request_json
    || (request.decision === 'EDIT'
      && (!request.edited_value || typeof request.edited_value !== 'object'
        || Array.isArray(request.edited_value)))) throw fail('STATE_INVALID');
  try {
    copyData(request);
    if (request.decision === 'EDIT') safeValue(request.edited_value);
  } catch { throw fail('STATE_INVALID'); }
  return request;
}
async function assertDecisionResult(body, request, snapshotId, cryptoProvider) {
  if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || body.state !== 'READY' || body.ordinary_analysis_job_id !== request.job_id
    || body.analysis_snapshot_id !== snapshotId) throw fail('RESPONSE_INVALID');
  const result = body.result;
  const replacement = request.revision_intent === 'REPLACE_TERMINAL';
  if (!exactKeys(result, ['decision_request_id', 'selected_review_batch_id', 'candidate_id',
    ...(replacement ? ['reconsideration_overlay'] : []), 'overlay'])
    || result.decision_request_id !== request.decision_request_id
    || result.selected_review_batch_id !== request.selected_review_batch_id
    || result.candidate_id !== request.candidate_id) throw fail('RESPONSE_INVALID');
  const overlay = result.overlay;
  const state = request.decision === 'REJECT' ? 'REJECTED'
    : request.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED';
  if (!exactKeys(overlay, ['review_overlay_id', 'reviewed_revision_id', 'review_state',
    'decision', 'reviewed_value', 'evidence_span_ids', 'reviewed_at', 'reason'])
    || !OVERLAY_ID.test(overlay.review_overlay_id || '')
    || !/^reviewed-revision:[a-f0-9]{64}$/.test(overlay.reviewed_revision_id || '')
    || overlay.review_state !== state || overlay.decision !== request.decision
    || overlay.reason !== request.reason || !Array.isArray(overlay.evidence_span_ids)
    || overlay.evidence_span_ids.length < 1 || overlay.evidence_span_ids.length > 1000
    || overlay.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(overlay.evidence_span_ids).size !== overlay.evidence_span_ids.length
    || typeof overlay.reviewed_at !== 'string' || !Number.isFinite(Date.parse(overlay.reviewed_at))
    || new Date(overlay.reviewed_at).toISOString() !== overlay.reviewed_at
    || !overlay.reviewed_value || typeof overlay.reviewed_value !== 'object'
    || Array.isArray(overlay.reviewed_value)) {
    throw fail('RESPONSE_INVALID');
  }
  let reviewedValueId;
  try { reviewedValueId = await valueId(overlay.reviewed_value, cryptoProvider); }
  catch { throw fail('RESPONSE_INVALID'); }
  if (request.decision === 'EDIT'
    ? !sameData(overlay.reviewed_value, request.edited_value)
    : reviewedValueId !== request.expected_displayed_value_id) throw fail('RESPONSE_INVALID');
  if (replacement) {
    const reconsideration = result.reconsideration_overlay;
    const keys = ['review_overlay_id', 'reviewed_revision_id', 'review_state', 'decision',
      'reviewed_at', 'reason', 'reconsidered_review_overlay_id'];
    if (!exactKeys(reconsideration, keys)
      || !OVERLAY_ID.test(reconsideration.review_overlay_id || '')
      || reconsideration.reviewed_revision_id !== request.expected_displayed_revision_id
      || reconsideration.review_state !== 'PROPOSED' || reconsideration.decision !== 'RECONSIDER'
      || reconsideration.reviewed_at !== overlay.reviewed_at
      || reconsideration.reason !== 'Replaced by a later explicit selected-review decision.'
      || !OVERLAY_ID.test(reconsideration.reconsidered_review_overlay_id || '')
      || reconsideration.review_overlay_id === overlay.review_overlay_id
      || [reconsideration.review_overlay_id, overlay.review_overlay_id]
        .includes(reconsideration.reconsidered_review_overlay_id)) throw fail('RESPONSE_INVALID');
  }
  return copyData(result);
}
async function assertStoredOperation(operation, jobId, batchId, candidateId, snapshotId,
  draftRevision, draft, cryptoProvider) {
  const request = parseDecisionRequest(operation, jobId, batchId, candidateId);
  if (operation.captured_draft_revision > draftRevision
    || (operation.status === 'ACKNOWLEDGED'
      ? !operation.acknowledgement : operation.acknowledgement !== null)) {
    throw fail('STATE_INVALID');
  }
  if (operation.captured_draft_revision === draftRevision
    && (!draft || draft.decision !== request.decision || draft.reason !== request.reason
      || !sameData(draft.edited_value, request.decision === 'EDIT' ? request.edited_value : null))) {
    throw fail('STATE_INVALID');
  }
  if (operation.acknowledgement) {
    await assertDecisionResult({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_snapshot_id: snapshotId, result: operation.acknowledgement }, request, snapshotId,
    cryptoProvider);
  }
  return request;
}
async function parseBatch(text, jobId, batchId, cryptoProvider) {
  let value;
  try { value = JSON.parse(text); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(value, ['schema', 'job_id', 'selected_review_batch_id', 'analysis_snapshot_id',
    'state_revision', 'server_view', 'candidates']) || value.schema !== BATCH_SCHEMA
    || value.job_id !== jobId || value.selected_review_batch_id !== batchId
    || !SNAPSHOT_ID.test(value.analysis_snapshot_id || '') || !Number.isSafeInteger(value.state_revision)
    || value.state_revision < 0 || !Array.isArray(value.candidates) || value.candidates.length < 1
    || value.candidates.length > 100) throw fail('STATE_INVALID');
  const ids = new Set();
  const operationIds = new Set();
  for (const candidate of value.candidates) {
    if (!exactKeys(candidate, ['candidate_id', 'draft_revision', 'draft', 'operation', 'operation_history'])
      || !CANDIDATE_ID.test(candidate.candidate_id || '') || ids.has(candidate.candidate_id)
      || !Number.isSafeInteger(candidate.draft_revision) || candidate.draft_revision < 0
      || !Array.isArray(candidate.operation_history) || candidate.operation_history.length > 100) {
      throw fail('STATE_INVALID');
    }
    if (candidate.draft !== null) {
      try { assertDraft(candidate.draft); } catch { throw fail('STATE_INVALID'); }
    }
    if (candidate.operation !== null) {
      await assertStoredOperation(candidate.operation, jobId, batchId, candidate.candidate_id,
        value.analysis_snapshot_id, candidate.draft_revision, candidate.draft, cryptoProvider);
      if (operationIds.has(candidate.operation.decision_request_id)) throw fail('STATE_INVALID');
      operationIds.add(candidate.operation.decision_request_id);
    }
    for (const operation of candidate.operation_history) {
      await assertStoredOperation(operation, jobId, batchId, candidate.candidate_id,
        value.analysis_snapshot_id, candidate.draft_revision, candidate.draft, cryptoProvider);
      if (operation.status === 'PENDING' || operationIds.has(operation.decision_request_id)) {
        throw fail('STATE_INVALID');
      }
      operationIds.add(operation.decision_request_id);
    }
    ids.add(candidate.candidate_id);
  }
  if (!value.server_view || value.server_view.selected_review_batch_id !== batchId
    || !Array.isArray(value.server_view.items)
    || value.server_view.items.length !== value.candidates.length
    || value.server_view.items.some(item => !ids.has(item.candidate_id))) throw fail('STATE_INVALID');
  const withoutDecisionKeys = GROUP_ITEM_KEYS.filter(key => key !== 'current_decision');
  const withoutCheckedKeys = GROUP_ITEM_KEYS.filter(key => key !== 'checked_references');
  const legacyItemKeys = GROUP_ITEM_KEYS.filter(key =>
    !['current_decision', 'checked_references'].includes(key));
  const checkedServerView = { ...value.server_view,
    items: value.server_view.items.map(item => {
      if (exactKeys(item, legacyItemKeys)) {
        return { ...item, checked_references: [], current_decision: null };
      }
      if (exactKeys(item, withoutDecisionKeys)) return { ...item, current_decision: null };
      if (exactKeys(item, withoutCheckedKeys)) return { ...item, checked_references: [] };
      return item;
    }) };
  try {
    await assertGroupResponse({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_snapshot_id: value.analysis_snapshot_id, result: checkedServerView }, {
      job_id: jobId, mode: checkedServerView.mode, selected_candidate_ids: [...ids]
    }, cryptoProvider);
  } catch { throw fail('STATE_INVALID'); }
  return copyData(value, MAX_STATE_BYTES);
}
function sameGroupViewExceptAddedDecision(prior, next) {
  const strip = view => ({ ...view, items: view.items.map(item => {
    const { current_decision: omitted, ...body } = item;
    void omitted;
    return body;
  }) });
  return sameData(strip(prior), strip(next)) && prior.items.every((item, index) =>
    !Object.hasOwn(item, 'current_decision')
      || sameData(item.current_decision, next.items[index].current_decision));
}
function assertJob(jobId) { if (!JOB_ID.test(jobId || '')) throw fail('INPUT_INVALID'); }
function assertDependencies(storage, locks, fetcher, uuidFactory, cryptoProvider, timeoutMs) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || !locks || typeof locks.request !== 'function' || typeof fetcher !== 'function'
    || typeof uuidFactory !== 'function' || typeof cryptoProvider?.subtle?.digest !== 'function'
    || !Number.isSafeInteger(timeoutMs)
    || timeoutMs < 1 || timeoutMs > 30000) throw fail('DEPENDENCY_INVALID');
}
async function fetchJson(fetcher, url, options, timeoutMs) {
  const controller = new AbortController();
  let rejectTimeout;
  const timeout = new Promise((_resolve, reject) => {
    rejectTimeout = () => { controller.abort(); reject(fail('REQUEST_UNCERTAIN')); };
  });
  const timer = setTimeout(rejectTimeout, timeoutMs);
  try {
    return await Promise.race([(async () => {
      const response = await fetcher(url, { ...options, signal: controller.signal });
      let body;
      try { body = copyData(await response.json()); } catch { throw fail('RESPONSE_INVALID'); }
      return { status: response.status, body };
    })(), timeout]);
  } catch (error) {
    if (error?.message?.startsWith('ORDINARY_SELECTED_REVIEW_CLIENT_')) throw error;
    throw fail('REQUEST_UNCERTAIN');
  } finally { clearTimeout(timer); }
}
function post(fetcher, requestJson, timeoutMs) {
  return fetchJson(fetcher, ENDPOINT, { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: requestJson }, timeoutMs);
}

function createOrdinarySelectedReviewClient({ storage, locks, fetcher = globalThis.fetch,
  uuidFactory = () => globalThis.crypto.randomUUID(), cryptoProvider = globalThis.crypto,
  timeout_ms: timeoutMs = 15000 } = {}) {
  assertDependencies(storage, locks, fetcher, uuidFactory, cryptoProvider, timeoutMs);

  async function savedCreate(jobId) {
    assertJob(jobId);
    const text = readText(storage, createKey(jobId));
    return text === null ? null : parseCreate(text, jobId);
  }

  async function savedBatch(jobId, batchId) {
    assertJob(jobId);
    if (!BATCH_ID.test(batchId || '')) throw fail('INPUT_INVALID');
    const text = readText(storage, batchKey(jobId, batchId));
    return text === null ? null : parseBatch(text, jobId, batchId, cryptoProvider);
  }

  async function savedPublication(jobId, batchId) {
    assertJob(jobId);
    if (!isPublicationTarget(batchId)) throw fail('INPUT_INVALID');
    const text = readText(storage, publicationKey(jobId, batchId));
    return text === null ? null : parsePublication(text, jobId, batchId);
  }

  async function savedReplay(jobId, batchId) {
    assertJob(jobId);
    if (!BATCH_ID.test(batchId || '')) throw fail('INPUT_INVALID');
    const text = readText(storage, replayKey(jobId, batchId));
    return text === null ? null : parseReplay(text, jobId, batchId);
  }

  async function sendCreate(saved) {
    const response = await post(fetcher, saved.request_json, timeoutMs);
    if (response.status === 409) {
      if (!exactKeys(response.body, ['error'])
        || !['request_conflict', 'selection_conflict'].includes(response.body.error)) {
        throw fail('RESPONSE_INVALID');
      }
      const acknowledged = await locks.request(lockName(saved.job_id), async () => {
        const current = await savedCreate(saved.job_id);
        if (!current || current.request_json !== saved.request_json
          || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(current.status)) throw fail('STATE_CHANGED');
        if (current.status === 'ACKNOWLEDGED') {
          const state = await savedBatch(saved.job_id, current.selected_review_batch_id);
          if (!state) throw fail('STATE_CHANGED');
          return state.server_view;
        }
        current.status = 'REBASE_REQUIRED';
        writeText(storage, createKey(saved.job_id), JSON.stringify(current));
        return null;
      });
      if (acknowledged) return copyData(acknowledged);
      throw fail('REBASE_REQUIRED');
    }
    if (response.status !== 200) throw fail('REQUEST_UNCERTAIN');
    const request = JSON.parse(saved.request_json);
    const result = await assertGroupResponse(response.body, request, cryptoProvider);
    let acceptedResult = result;
    await locks.request(lockName(saved.job_id), async () => {
      const current = await savedCreate(saved.job_id);
      if (!current || current.request_json !== saved.request_json
        || !['PENDING', 'ACKNOWLEDGED'].includes(current.status)) throw fail('STATE_CHANGED');
      if (current.status === 'ACKNOWLEDGED'
        && current.selected_review_batch_id !== result.selected_review_batch_id) {
        throw fail('STATE_CHANGED');
      }
      if (current.history.some(prior => prior.status === 'ACKNOWLEDGED'
        && prior.selected_review_batch_id === result.selected_review_batch_id)) {
        throw fail('STATE_CHANGED');
      }
      const key = batchKey(saved.job_id, result.selected_review_batch_id);
      const existingText = readText(storage, key);
      if (existingText === null) {
        writeText(storage, key, JSON.stringify(initialBatchState(saved.job_id,
          response.body.analysis_snapshot_id, result)));
      } else {
        const existing = await parseBatch(existingText, saved.job_id,
          result.selected_review_batch_id, cryptoProvider);
        const stableItems = result.items.every(item => {
          const prior = existing.server_view.items.find(row => row.candidate_id === item.candidate_id);
          return prior?.original_selected_revision_id === item.original_selected_revision_id
            && prior.original_selected_value_id === item.original_selected_value_id;
        });
        if (existing.analysis_snapshot_id !== response.body.analysis_snapshot_id
          || existing.server_view.mode !== result.mode || !stableItems) throw fail('STATE_CHANGED');
        acceptedResult = existing.server_view;
      }
      current.status = 'ACKNOWLEDGED';
      current.selected_review_batch_id = result.selected_review_batch_id;
      writeText(storage, createKey(saved.job_id), JSON.stringify(current));
    });
    return copyData(acceptedResult);
  }

  async function prepareCreate(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'mode', 'selected_candidate_ids'])) throw fail('INPUT_INVALID');
    assertJob(selected.job_id);
    const saved = await locks.request(lockName(selected.job_id), async () => {
      const existingText = readText(storage, createKey(selected.job_id));
      if (existingText !== null
        && parseCreate(existingText, selected.job_id).status !== 'READY_FOR_NEW_SELECTION') {
        throw fail('CREATE_EXISTS');
      }
      let requestId;
      try { requestId = uuidFactory(); } catch { throw fail('IDENTITY_UNAVAILABLE'); }
      if (!UUID_V4.test(requestId || '')) throw fail('IDENTITY_UNAVAILABLE');
      const request = { action: 'create_batch', ...selected, request_id: requestId };
      const value = { schema: CREATE_SCHEMA, job_id: selected.job_id, status: 'PENDING',
        request_id: requestId, request_json: JSON.stringify(request), selected_review_batch_id: null,
        history: existingText === null ? [] : parseCreate(existingText, selected.job_id).history };
      parseCreate(JSON.stringify(value), selected.job_id);
      writeText(storage, createKey(selected.job_id), JSON.stringify(value));
      return value;
    });
    return sendCreate(saved);
  }

  async function retryCreate(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id'])) throw fail('INPUT_INVALID');
    assertJob(selected.job_id);
    const saved = await locks.request(lockName(selected.job_id), async () => {
      const current = await savedCreate(selected.job_id);
      if (!current || current.status !== 'PENDING') throw fail('CREATE_NOT_PENDING');
      return current;
    });
    return sendCreate(saved);
  }

  async function beginNewSelection(input) {
    const selected = copyData(input);
    const preserveTerminalDrafts = selected.preserve_terminal_drafts === true;
    const keys = ['job_id', 'expected_selected_review_batch_id',
      ...(preserveTerminalDrafts ? ['preserve_terminal_drafts'] : [])];
    if (!exactKeys(selected, keys)
      || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.expected_selected_review_batch_id || '')) throw fail('INPUT_INVALID');
    return locks.request(lockName(selected.job_id), async () => {
      const current = await savedCreate(selected.job_id);
      if (!current || current.status !== 'ACKNOWLEDGED'
        || current.selected_review_batch_id !== selected.expected_selected_review_batch_id) {
        throw fail('STATE_CHANGED');
      }
      const batch = await savedBatch(selected.job_id, selected.expected_selected_review_batch_id);
      if (!batch) throw fail('STATE_CHANGED');
      if (hasBlockingAuthoredWork(storage, selected.job_id,
        selected.expected_selected_review_batch_id, batch.analysis_snapshot_id)) {
        throw fail('UNSETTLED_REVIEW');
      }
      if (!batch || batch.candidates.some(candidate => {
        const operation = candidate.operation;
        const currentReviewState = batch.server_view.items
          .find(item => item.candidate_id === candidate.candidate_id)?.current_review_state;
        return operation === null ? candidate.draft_revision > 0
          : operation.status !== 'ACKNOWLEDGED'
            || (operation.captured_draft_revision !== candidate.draft_revision
              && (!preserveTerminalDrafts
                || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(currentReviewState)));
      })) throw fail('UNSETTLED_REVIEW');
      if (current.history.length >= 100) throw fail('HISTORY_FULL');
      current.history.push({ status: current.status, request_id: current.request_id,
        request_json: current.request_json, selected_review_batch_id: current.selected_review_batch_id });
      current.status = 'READY_FOR_NEW_SELECTION';
      writeText(storage, createKey(selected.job_id), JSON.stringify(current));
      return copyData(current);
    });
  }

  async function beginNewCreateIntent(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'expected_request_id'])
      || !JOB_ID.test(selected.job_id || '') || !UUID_V4.test(selected.expected_request_id || '')) {
      throw fail('INPUT_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => {
      const current = await savedCreate(selected.job_id);
      if (!current || current.status !== 'REBASE_REQUIRED'
        || current.request_id !== selected.expected_request_id) throw fail('STATE_CHANGED');
      if (current.history.length >= 100) throw fail('HISTORY_FULL');
      current.history.push({ status: current.status, request_id: current.request_id,
        request_json: current.request_json, selected_review_batch_id: null });
      current.status = 'READY_FOR_NEW_SELECTION';
      writeText(storage, createKey(selected.job_id), JSON.stringify(current));
      return copyData(current);
    });
  }

  async function updateDraft(input) {
    const selected = copyData(input);
    const keys = ['job_id', 'selected_review_batch_id', 'candidate_id',
      'expected_draft_revision', 'draft'];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !CANDIDATE_ID.test(selected.candidate_id || '')
      || !Number.isSafeInteger(selected.expected_draft_revision)
      || selected.expected_draft_revision < 0) throw fail('INPUT_INVALID');
    assertDraft(selected.draft);
    return locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      if (!state) throw fail('BATCH_NOT_FOUND');
      const candidate = state.candidates.find(row => row.candidate_id === selected.candidate_id);
      if (!candidate) throw fail('CANDIDATE_NOT_FOUND');
      if (candidate.draft_revision !== selected.expected_draft_revision) {
        throw fail('CROSS_TAB_CONFLICT');
      }
      candidate.draft = copyData(selected.draft);
      candidate.draft_revision++;
      state.state_revision++;
      writeText(storage, batchKey(selected.job_id, selected.selected_review_batch_id),
        JSON.stringify(state));
      return copyData(candidate);
    });
  }

  async function markDecisionRebase(jobId, batchId, candidateId, requestJson) {
    return locks.request(lockName(jobId), async () => {
      const state = await savedBatch(jobId, batchId);
      const candidate = state?.candidates.find(row => row.candidate_id === candidateId);
      if (!candidate || candidate.operation?.request_json !== requestJson) throw fail('STATE_CHANGED');
      if (candidate.operation.status === 'ACKNOWLEDGED') {
        return copyData(candidate.operation.acknowledgement);
      }
      if (candidate.operation.status === 'REBASE_REQUIRED') return null;
      candidate.operation.status = 'REBASE_REQUIRED';
      state.state_revision++;
      writeText(storage, batchKey(jobId, batchId), JSON.stringify(state));
      return null;
    });
  }

  async function sendDecision(jobId, batchId, candidateId, operation, snapshotId) {
    const response = await post(fetcher, operation.request_json, timeoutMs);
    if (response.status === 409) {
      if (!exactKeys(response.body, ['error'])
        || !['review_changed', 'request_conflict'].includes(response.body.error)) {
        throw fail('RESPONSE_INVALID');
      }
      const acknowledged = await markDecisionRebase(jobId, batchId, candidateId,
        operation.request_json);
      if (acknowledged) return acknowledged;
      throw fail('REBASE_REQUIRED');
    }
    if (response.status !== 200) throw fail('REQUEST_UNCERTAIN');
    const request = parseDecisionRequest(operation, jobId, batchId, candidateId);
    const result = await assertDecisionResult(response.body, request, snapshotId, cryptoProvider);
    await locks.request(lockName(jobId), async () => {
      const state = await savedBatch(jobId, batchId);
      const candidate = state?.candidates.find(row => row.candidate_id === candidateId);
      if (!candidate || candidate.operation?.request_json !== operation.request_json
        || !['PENDING', 'ACKNOWLEDGED'].includes(candidate.operation.status)) {
        throw fail('STATE_CHANGED');
      }
      if (candidate.operation.status === 'ACKNOWLEDGED') {
        if (!sameData(candidate.operation.acknowledgement, result)) throw fail('STATE_CHANGED');
        return;
      }
      candidate.operation.status = 'ACKNOWLEDGED';
      candidate.operation.acknowledgement = result;
      state.state_revision++;
      writeText(storage, batchKey(jobId, batchId), JSON.stringify(state));
    });
    return result;
  }

  async function prepareDecision(input) {
    const selected = copyData(input);
    const replacement = selected.revision_intent === 'REPLACE_TERMINAL';
    const keys = ['job_id', 'selected_review_batch_id', 'candidate_id', 'expected_draft_revision',
      ...(replacement ? ['revision_intent'] : [])];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !CANDIDATE_ID.test(selected.candidate_id || '')
      || !Number.isSafeInteger(selected.expected_draft_revision)
      || selected.expected_draft_revision < 1) throw fail('INPUT_INVALID');
    let requestId;
    try { requestId = uuidFactory(); } catch { throw fail('IDENTITY_UNAVAILABLE'); }
    if (!UUID_V4.test(requestId || '')) throw fail('IDENTITY_UNAVAILABLE');
    const prepared = await locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      if (!state) throw fail('BATCH_NOT_FOUND');
      const candidate = state.candidates.find(row => row.candidate_id === selected.candidate_id);
      const item = state.server_view.items.find(row => row.candidate_id === selected.candidate_id);
      if (!candidate || !item) throw fail('CANDIDATE_NOT_FOUND');
      if (state.candidates.some(row => row.candidate_id !== selected.candidate_id
        && row.operation?.status === 'PENDING')) throw fail('DECISION_PENDING');
      if (replacement
        ? !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
          || !/^reviewed-revision:[a-f0-9]{64}$/.test(item.current_displayed_revision_id || '')
          || !OVERLAY_ID.test(state.server_view.overlay_head_id || '')
        : item.current_review_state !== 'PROPOSED') throw fail('DECISION_STATE_INVALID');
      if (candidate.draft_revision !== selected.expected_draft_revision) throw fail('CROSS_TAB_CONFLICT');
      if (!candidate.draft?.decision || !candidate.draft.reason.trim()) throw fail('DRAFT_INCOMPLETE');
      if (candidate.operation?.status === 'PENDING') throw fail('DECISION_PENDING');
      if (candidate.operation?.status === 'REBASE_REQUIRED') throw fail('REBASE_REQUIRED');
      if (candidate.operation?.status === 'ACKNOWLEDGED'
        && candidate.operation.captured_draft_revision === candidate.draft_revision) {
        throw fail('NO_NEW_INTENT');
      }
      const usedRequestIds = new Set(state.candidates.flatMap(row => [
        ...(row.operation ? [row.operation.decision_request_id] : []),
        ...row.operation_history.map(prior => prior.decision_request_id)
      ]));
      if (usedRequestIds.has(requestId)) throw fail('STATE_INVALID');
      if (candidate.operation) {
        if (candidate.operation_history.length >= 100) throw fail('HISTORY_FULL');
        candidate.operation_history.push(copyData(candidate.operation));
      }
      const request = { action: 'append_decision', job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id,
        candidate_id: selected.candidate_id, decision_request_id: requestId,
        expected_displayed_revision_id: item.current_displayed_revision_id,
        expected_displayed_value_id: item.current_displayed_value_id,
        expected_overlay_head_id: state.server_view.overlay_head_id,
        ...(replacement ? { revision_intent: 'REPLACE_TERMINAL' } : {}),
        decision: candidate.draft.decision, reason: candidate.draft.reason,
        ...(candidate.draft.decision === 'EDIT'
          ? { edited_value: copyData(candidate.draft.edited_value) } : {}) };
      candidate.operation = { status: 'PENDING', decision_request_id: requestId,
        captured_draft_revision: candidate.draft_revision, request_json: JSON.stringify(request),
        acknowledgement: null };
      state.state_revision++;
      parseDecisionRequest(candidate.operation, selected.job_id,
        selected.selected_review_batch_id, selected.candidate_id);
      writeText(storage, batchKey(selected.job_id, selected.selected_review_batch_id),
        JSON.stringify(state));
      return { operation: copyData(candidate.operation), snapshotId: state.analysis_snapshot_id };
    });
    return sendDecision(selected.job_id, selected.selected_review_batch_id,
      selected.candidate_id, prepared.operation, prepared.snapshotId);
  }

  async function retryPending(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'candidate_id'])
      || !JOB_ID.test(selected.job_id || '') || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !CANDIDATE_ID.test(selected.candidate_id || '')) throw fail('INPUT_INVALID');
    const prepared = await locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      const candidate = state?.candidates.find(row => row.candidate_id === selected.candidate_id);
      if (!candidate?.operation || candidate.operation.status !== 'PENDING') {
        throw fail('DECISION_NOT_PENDING');
      }
      return { operation: copyData(candidate.operation), snapshotId: state.analysis_snapshot_id };
    });
    return sendDecision(selected.job_id, selected.selected_review_batch_id,
      selected.candidate_id, prepared.operation, prepared.snapshotId);
  }

  async function beginNewIntent(input) {
    const selected = copyData(input);
    const keys = ['job_id', 'selected_review_batch_id', 'candidate_id',
      'expected_decision_request_id'];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !CANDIDATE_ID.test(selected.candidate_id || '')
      || !UUID_V4.test(selected.expected_decision_request_id || '')) throw fail('INPUT_INVALID');
    return locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      const candidate = state?.candidates.find(row => row.candidate_id === selected.candidate_id);
      if (!candidate) throw fail('CANDIDATE_NOT_FOUND');
      if (candidate.operation?.status !== 'REBASE_REQUIRED'
        || candidate.operation.decision_request_id !== selected.expected_decision_request_id) {
        throw fail('STATE_CHANGED');
      }
      if (candidate.operation_history.length >= 100) throw fail('HISTORY_FULL');
      candidate.operation_history.push(copyData(candidate.operation));
      candidate.operation = null;
      state.state_revision++;
      writeText(storage, batchKey(selected.job_id, selected.selected_review_batch_id),
        JSON.stringify(state));
      return copyData(candidate);
    });
  }

  async function refreshBatch(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id'])
      || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')) throw fail('INPUT_INVALID');
    const before = await locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      if (!state) throw fail('BATCH_NOT_FOUND');
      return copyData(state);
    });
    const query = new URLSearchParams({ job_id: selected.job_id,
      selected_review_batch_id: selected.selected_review_batch_id });
    const response = await fetchJson(fetcher, `${ENDPOINT}?${query}`, {
      credentials: 'same-origin' }, timeoutMs);
    if (response.status !== 200) throw fail('GROUP_UNAVAILABLE');
    const request = { job_id: selected.job_id, mode: before.server_view.mode,
      selected_candidate_ids: before.candidates.map(row => row.candidate_id) };
    const result = await assertGroupResponse(response.body, request, cryptoProvider);
    if (result.selected_review_batch_id !== selected.selected_review_batch_id
      || response.body.analysis_snapshot_id !== before.analysis_snapshot_id) {
      throw fail('RESPONSE_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => {
      const state = await savedBatch(selected.job_id, selected.selected_review_batch_id);
      if (!state || state.analysis_snapshot_id !== before.analysis_snapshot_id) throw fail('STATE_CHANGED');
      const stableOriginals = result.items.every(item => {
        const saved = state.server_view.items.find(row => row.candidate_id === item.candidate_id);
        return saved?.original_selected_revision_id === item.original_selected_revision_id
          && saved.original_selected_value_id === item.original_selected_value_id;
      });
      if (!stableOriginals) throw fail('RESPONSE_INVALID');
      if (result.store_version < state.server_view.store_version
        || (result.store_version === state.server_view.store_version
          && !sameGroupViewExceptAddedDecision(state.server_view, result))) throw fail('STALE_RESPONSE');
      state.server_view = result;
      state.state_revision++;
      writeText(storage, batchKey(selected.job_id, selected.selected_review_batch_id),
        JSON.stringify(state));
      return copyData(state);
    });
  }

  async function replayCorrection(input) {
    const selected = copyData(input);
    const keys = ['source_job_id', 'target_job_id', 'source_selected_review_batch_id',
      'target_selected_review_batch_id', 'source_review_overlay_id', 'replay_request_id',
      'expected_source_overlay_head_id', 'expected_target_overlay_head_id'];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.source_job_id || '')
      || !JOB_ID.test(selected.target_job_id || '') || selected.source_job_id === selected.target_job_id
      || !BATCH_ID.test(selected.source_selected_review_batch_id || '')
      || !BATCH_ID.test(selected.target_selected_review_batch_id || '')
      || !/^review-overlay:[a-f0-9]{64}$/.test(selected.source_review_overlay_id || '')
      || !UUID_V4.test(selected.replay_request_id || '')
      || (selected.expected_source_overlay_head_id !== null
        && !/^review-overlay:[a-f0-9]{64}$/.test(selected.expected_source_overlay_head_id || ''))
      || (selected.expected_target_overlay_head_id !== null
        && !/^review-overlay:[a-f0-9]{64}$/.test(selected.expected_target_overlay_head_id || ''))) {
      throw fail('INPUT_INVALID');
    }
    const response = await fetchJson(fetcher, ENDPOINT, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        action: 'replay_correction', ...selected
      }) }, timeoutMs);
    if (response.status === 409) throw fail('REVIEW_CHANGED');
    if (response.status !== 200) throw fail('REPLAY_UNAVAILABLE');
    const body = copyData(response.body);
    if (!exactKeys(body, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
      || body.state !== 'READY' || body.ordinary_analysis_job_id !== selected.target_job_id
      || !SNAPSHOT_ID.test(body.analysis_snapshot_id || '')) throw fail('RESPONSE_INVALID');
    const result = body.result;
    if (result?.disposition === 'REPLAYED') {
      const overlay = result.overlay;
      if (!exactKeys(result, ['disposition', 'replay_request_id', 'source_selected_review_batch_id',
        'target_selected_review_batch_id', 'source_review_overlay_id', 'overlay'])
        || result.replay_request_id !== selected.replay_request_id
        || result.source_selected_review_batch_id !== selected.source_selected_review_batch_id
        || result.target_selected_review_batch_id !== selected.target_selected_review_batch_id
        || result.source_review_overlay_id !== selected.source_review_overlay_id
        || !exactKeys(overlay, ['review_overlay_id', 'candidate_id', 'reviewed_revision_id',
          'decision', 'review_state', 'reviewed_value', 'evidence_span_ids', 'reviewed_at', 'reason'])
        || !/^review-overlay:[a-f0-9]{64}$/.test(overlay.review_overlay_id || '')
        || !CANDIDATE_ID.test(overlay.candidate_id || '')
        || !/^(?:revision|reviewed-revision):[a-f0-9]{64}$/.test(overlay.reviewed_revision_id || '')
        || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(overlay.decision)
        || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(overlay.review_state)
        || !Array.isArray(overlay.evidence_span_ids)
        || overlay.evidence_span_ids.length < 1
        || overlay.evidence_span_ids.some(id => !/^evidence-span:[a-f0-9]{64}$/.test(id))
        || typeof overlay.reviewed_at !== 'string' || !Number.isFinite(Date.parse(overlay.reviewed_at))
        || typeof overlay.reason !== 'string' || overlay.reason.trim().length === 0) {
        throw fail('RESPONSE_INVALID');
      }
      try { safeValue(overlay.reviewed_value); } catch { throw fail('RESPONSE_INVALID'); }
    } else if (!exactKeys(result, ['replay_issue_id', 'disposition', 'replay_request_id', 'reason', 'match_count',
      'admission_lineage_match', 'source_review_overlay_id', 'source_candidate_id',
      'source_evidence_span_id', 'source_selected_review_batch_id', 'target_selected_review_batch_id'])
      || result.disposition !== 'review_queue'
      || result.replay_request_id !== selected.replay_request_id
      || result.source_review_overlay_id !== selected.source_review_overlay_id
      || !/^correction-replay-issue:[a-f0-9]{64}$/.test(result.replay_issue_id || '')
      || !['NO_EXACT_MATCH', 'AMBIGUOUS_MATCH', 'MATCH_OUTSIDE_SELECTED_BATCH'].includes(result.reason)
      || !Number.isSafeInteger(result.match_count) || result.match_count < 0
      || !replayReasonMatchesCount(result.reason, result.match_count)
      || typeof result.admission_lineage_match !== 'boolean'
      || !/^review-overlay:[a-f0-9]{64}$/.test(result.source_review_overlay_id || '')
      || !CANDIDATE_ID.test(result.source_candidate_id || '')
      || !/^evidence-span:[a-f0-9]{64}$/.test(result.source_evidence_span_id || '')
      || result.source_selected_review_batch_id !== selected.source_selected_review_batch_id
      || result.target_selected_review_batch_id !== selected.target_selected_review_batch_id) {
      throw fail('RESPONSE_INVALID');
    }
    return body.result;
  }

  async function sendSavedReplay(saved) {
    const operation = saved.operation;
    const request = parseReplayRequest(operation.request_json, saved.target_job_id,
      saved.target_selected_review_batch_id, operation.replay_request_id);
    const { action: omittedAction, ...input } = request;
    void omittedAction;
    let result;
    try { result = await replayCorrection(input); }
    catch (error) {
      if (!error.message?.endsWith('_REVIEW_CHANGED')) throw error;
      await locks.request(lockName(saved.target_job_id), async () => {
        const current = await savedReplay(saved.target_job_id, saved.target_selected_review_batch_id);
        if (!current?.operation || current.operation.request_json !== operation.request_json) {
          throw fail('STATE_CHANGED');
        }
        if (current.operation.status === 'ACKNOWLEDGED') return;
        current.operation.status = 'REBASE_REQUIRED';
        writeText(storage, replayKey(saved.target_job_id, saved.target_selected_review_batch_id),
          JSON.stringify(current));
      });
      throw fail('REBASE_REQUIRED');
    }
    await locks.request(lockName(saved.target_job_id), async () => {
      const current = await savedReplay(saved.target_job_id, saved.target_selected_review_batch_id);
      if (!current?.operation || current.operation.request_json !== operation.request_json
        || !['PENDING', 'ACKNOWLEDGED'].includes(current.operation.status)) throw fail('STATE_CHANGED');
      if (current.operation.status === 'ACKNOWLEDGED') {
        if (!sameData(current.operation.acknowledgement, result)) throw fail('STATE_CHANGED');
        return;
      }
      current.operation.status = 'ACKNOWLEDGED';
      current.operation.acknowledgement = copyData(result);
      parseReplay(JSON.stringify(current), saved.target_job_id, saved.target_selected_review_batch_id);
      writeText(storage, replayKey(saved.target_job_id, saved.target_selected_review_batch_id),
        JSON.stringify(current));
    });
    return copyData(result);
  }

  async function prepareReplay(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['source_job_id', 'target_job_id', 'source_selected_review_batch_id',
      'target_selected_review_batch_id', 'source_review_overlay_id',
      'expected_source_overlay_head_id', 'expected_target_overlay_head_id'])) throw fail('INPUT_INVALID');
    let requestId;
    try { requestId = uuidFactory(); } catch { throw fail('IDENTITY_UNAVAILABLE'); }
    if (!UUID_V4.test(requestId || '')) throw fail('IDENTITY_UNAVAILABLE');
    const request = { action: 'replay_correction', ...selected, replay_request_id: requestId };
    const operation = { status: 'PENDING', replay_request_id: requestId,
      request_json: JSON.stringify(request), acknowledgement: null };
    let saved;
    await locks.request(lockName(selected.target_job_id), async () => {
      const current = await savedReplay(selected.target_job_id, selected.target_selected_review_batch_id);
      if (current?.operation) throw fail('REPLAY_EXISTS');
      saved = current || { schema: REPLAY_SCHEMA, target_job_id: selected.target_job_id,
      target_selected_review_batch_id: selected.target_selected_review_batch_id,
      operation: null, history: [] };
      saved.operation = operation;
      parseReplay(JSON.stringify(saved), selected.target_job_id, selected.target_selected_review_batch_id);
      writeText(storage, replayKey(selected.target_job_id, selected.target_selected_review_batch_id),
        JSON.stringify(saved));
    });
    return sendSavedReplay(saved);
  }

  async function retryReplay(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['target_job_id', 'target_selected_review_batch_id'])) {
      throw fail('INPUT_INVALID');
    }
    const saved = await locks.request(lockName(selected.target_job_id), async () => {
      const current = await savedReplay(selected.target_job_id,
        selected.target_selected_review_batch_id);
      if (!current?.operation || current.operation.status !== 'PENDING') throw fail('REPLAY_NOT_PENDING');
      return current;
    });
    return sendSavedReplay(saved);
  }

  async function beginNewReplayIntent(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['target_job_id', 'target_selected_review_batch_id',
      'expected_replay_request_id']) || !JOB_ID.test(selected.target_job_id || '')
      || !BATCH_ID.test(selected.target_selected_review_batch_id || '')
      || !UUID_V4.test(selected.expected_replay_request_id || '')) throw fail('INPUT_INVALID');
    return locks.request(lockName(selected.target_job_id), async () => {
      const state = await savedReplay(selected.target_job_id,
        selected.target_selected_review_batch_id);
      if (!state?.operation || state.operation.replay_request_id !== selected.expected_replay_request_id
        || !['ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(state.operation.status)) {
        throw fail('STATE_CHANGED');
      }
      if (state.history.length >= 100) throw fail('HISTORY_FULL');
      state.history.push(copyData(state.operation));
      state.operation = null;
      parseReplay(JSON.stringify(state), selected.target_job_id, selected.target_selected_review_batch_id);
      writeText(storage, replayKey(selected.target_job_id, selected.target_selected_review_batch_id),
        JSON.stringify(state));
      return copyData(state);
    });
  }

  async function listReviewGroups(input) {
    const selected = copyData(input);
    const keys = ['job_id', ...(Object.hasOwn(selected, 'after_selected_review_batch_id')
      ? ['after_selected_review_batch_id'] : []), ...(Object.hasOwn(selected, 'limit') ? ['limit'] : [])];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.job_id || '')
      || (selected.after_selected_review_batch_id != null
        && !BATCH_ID.test(selected.after_selected_review_batch_id || ''))
      || (selected.limit != null && (!Number.isSafeInteger(selected.limit)
        || selected.limit < 1 || selected.limit > 10))) throw fail('INPUT_INVALID');
    const query = new URLSearchParams({ job_id: selected.job_id, view: 'review_groups',
      after: selected.after_selected_review_batch_id || '', limit: String(selected.limit || 10) });
    const response = await fetchJson(fetcher, `${ENDPOINT}?${query}`, {
      credentials: 'same-origin' }, timeoutMs);
    if (response.status !== 200) throw fail('GROUP_UNAVAILABLE');
    return assertGroupListResponse(response.body, selected.job_id);
  }

  async function loadReviewGroup(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'analysis_snapshot_id', 'group'])
      || !JOB_ID.test(selected.job_id || '') || !SNAPSHOT_ID.test(selected.analysis_snapshot_id || '')) {
      throw fail('INPUT_INVALID');
    }
    const listed = assertGroupListResponse({ state: 'READY', ordinary_analysis_job_id: selected.job_id,
      analysis_snapshot_id: selected.analysis_snapshot_id,
      result: { total_group_count: 1, groups: [selected.group], next_cursor: null } }, selected.job_id);
    const group = listed.groups[0];
    const query = new URLSearchParams({ job_id: selected.job_id,
      selected_review_batch_id: group.selected_review_batch_id });
    const response = await fetchJson(fetcher, `${ENDPOINT}?${query}`, {
      credentials: 'same-origin' }, timeoutMs);
    if (response.status !== 200) throw fail('GROUP_UNAVAILABLE');
    const result = await assertGroupResponse(response.body, { job_id: selected.job_id,
      mode: group.mode, selected_candidate_ids: group.selected_candidate_ids }, cryptoProvider);
    if (result.selected_review_batch_id !== group.selected_review_batch_id
      || response.body.analysis_snapshot_id !== listed.analysis_snapshot_id
      || !sameData(result.items.map(item => item.candidate_id), group.selected_candidate_ids)) {
      throw fail('RESPONSE_INVALID');
    }
    return { analysis_snapshot_id: listed.analysis_snapshot_id, server_view: result };
  }

  async function openDiscoveredGroup(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'analysis_snapshot_id', 'group'])
      || !JOB_ID.test(selected.job_id || '') || !SNAPSHOT_ID.test(selected.analysis_snapshot_id || '')) {
      throw fail('INPUT_INVALID');
    }
    const listed = assertGroupListResponse({ state: 'READY', ordinary_analysis_job_id: selected.job_id,
      analysis_snapshot_id: selected.analysis_snapshot_id,
      result: { total_group_count: 1, groups: [selected.group], next_cursor: null } }, selected.job_id);
    const group = listed.groups[0];
    const query = new URLSearchParams({ job_id: selected.job_id,
      selected_review_batch_id: group.selected_review_batch_id });
    const response = await fetchJson(fetcher, `${ENDPOINT}?${query}`, {
      credentials: 'same-origin' }, timeoutMs);
    if (response.status !== 200) throw fail('GROUP_UNAVAILABLE');
    const result = await assertGroupResponse(response.body, { job_id: selected.job_id,
      mode: group.mode, selected_candidate_ids: group.selected_candidate_ids }, cryptoProvider);
    if (result.selected_review_batch_id !== group.selected_review_batch_id
      || response.body.analysis_snapshot_id !== listed.analysis_snapshot_id
      || !sameData(result.items.map(item => item.candidate_id), group.selected_candidate_ids)) {
      throw fail('RESPONSE_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => {
      if (await savedCreate(selected.job_id)) throw fail('CREATE_EXISTS');
      const initial = initialBatchState(selected.job_id, listed.analysis_snapshot_id, result);
      const key = batchKey(selected.job_id, group.selected_review_batch_id);
      const existingText = readText(storage, key);
      if (existingText !== null) {
        const existing = await parseBatch(existingText, selected.job_id,
          group.selected_review_batch_id, cryptoProvider);
        if (!sameData(existing, initial)) throw fail('STATE_CHANGED');
      } else writeText(storage, key, JSON.stringify(initial));
      const request = { action: 'create_batch', job_id: selected.job_id, mode: group.mode,
        selected_candidate_ids: group.selected_candidate_ids, request_id: group.request_id };
      const create = { schema: CREATE_SCHEMA, job_id: selected.job_id, status: 'ACKNOWLEDGED',
        request_id: group.request_id, request_json: JSON.stringify(request),
        selected_review_batch_id: group.selected_review_batch_id, history: [] };
      parseCreate(JSON.stringify(create), selected.job_id);
      writeText(storage, createKey(selected.job_id), JSON.stringify(create));
      return copyData(initial);
    });
  }

  async function loadPublicationSummary(input) {
    const selected = copyData(input);
    const target = publicationTarget(selected);
    const field = publicationField(target);
    const negative = NEGATIVE_JOB_ID.test(target || '');
    if (!exactKeys(selected, ['job_id', field])
      || !JOB_ID.test(selected.job_id || '')
      || !isPublicationTarget(target)) throw fail('INPUT_INVALID');
    const batch = negative ? null : await savedBatch(selected.job_id, target);
    if (!negative && !batch) throw fail('BATCH_NOT_FOUND');
    const query = new URLSearchParams({ job_id: selected.job_id,
      [field]: target,
      view: negative ? 'negative_disclosure_publication_summary' : 'publication_summary' });
    const response = await fetchJson(fetcher, `${ENDPOINT}?${query}`, {
      credentials: 'same-origin' }, timeoutMs);
    if (response.status !== 200) throw fail('PUBLICATION_SUMMARY_UNAVAILABLE');
    return assertPublicationSummary(response.body, selected.job_id, target,
      batch?.analysis_snapshot_id || null);
  }

  function negativeInput(input, withId = false, source = false) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', ...(withId ? ['negative_disclosure_job_id'] : []),
      ...(source ? ['after'] : [])]) || !JOB_ID.test(selected.job_id || '')
      || (withId && !NEGATIVE_JOB_ID.test(selected.negative_disclosure_job_id || ''))
      || (source && selected.after !== '' && !/^source-unit:[a-f0-9]{64}$/.test(selected.after || ''))) {
      throw fail('INPUT_INVALID');
    }
    return selected;
  }
  function negativeEnvelope(response, jobId) {
    if (response.status !== 200 || !exactKeys(response.body,
      ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
      || response.body.ordinary_analysis_job_id !== jobId
      || !['READY', 'UNAVAILABLE'].includes(response.body.state)
      || (response.body.analysis_snapshot_id !== null
        && !SNAPSHOT_ID.test(response.body.analysis_snapshot_id || ''))) throw fail('RESPONSE_INVALID');
    if (response.body.state === 'UNAVAILABLE' && response.body.result !== null) throw fail('RESPONSE_INVALID');
    return { analysis_snapshot_id: response.body.analysis_snapshot_id,
      result: safePublicData(response.body.result) };
  }
  function negativeStatus(response, jobId) {
    const envelope = negativeEnvelope(response, jobId);
    const result = envelope.result;
    if (result === null) return envelope;
    if (!exactKeys(result, ['schema', 'negative_disclosure_job_id', 'status', 'version',
      'created_at', 'updated_at'])
      || result.schema !== 'storylines-ordinary-negative-disclosure-status/1.0.0'
      || !['NOT_RUN', 'QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(result.status)
      || !Number.isSafeInteger(result.version) || result.version < 0
      || (result.status === 'NOT_RUN' ? result.negative_disclosure_job_id !== null
        || result.version !== 0 || result.created_at !== null || result.updated_at !== null
        : !NEGATIVE_JOB_ID.test(result.negative_disclosure_job_id || '')
          || !SNAPSHOT_ID.test(envelope.analysis_snapshot_id || '')
          || ![result.created_at, result.updated_at].every(value => typeof value === 'string'
            && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value)
          || Date.parse(result.updated_at) < Date.parse(result.created_at))) throw fail('RESPONSE_INVALID');
    return envelope;
  }
  async function loadNegativeDisclosureStatus(input) {
    const selected = negativeInput(input);
    const query = new URLSearchParams({ ...selected, view: 'negative_disclosure_status' });
    return negativeStatus(await fetchJson(fetcher, `${ENDPOINT}?${query}`,
      { credentials: 'same-origin' }, timeoutMs), selected.job_id);
  }
  async function prepareNegativeDisclosure(input) {
    const selected = negativeInput(input);
    return locks.request(lockName(selected.job_id), async () => negativeStatus(await post(fetcher,
      JSON.stringify({ action: 'prepare_negative_disclosure', ...selected }), timeoutMs), selected.job_id));
  }
  async function retryNegativeDisclosure(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'retry_of_negative_disclosure_job_id'])
      || !JOB_ID.test(selected.job_id || '')
      || !NEGATIVE_JOB_ID.test(selected.retry_of_negative_disclosure_job_id || '')) {
      throw fail('INPUT_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => negativeStatus(await post(fetcher,
      JSON.stringify({ action: 'retry_negative_disclosure', ...selected }), timeoutMs), selected.job_id));
  }
  async function loadNegativeDisclosureResult(input) {
    const selected = negativeInput(input, true);
    const query = new URLSearchParams({ ...selected, view: 'negative_disclosure_result' });
    const envelope = negativeEnvelope(await fetchJson(fetcher, `${ENDPOINT}?${query}`,
      { credentials: 'same-origin' }, timeoutMs), selected.job_id);
    const result = envelope.result;
    if (!result || result.negative_disclosure_job_id !== selected.negative_disclosure_job_id
      || !SNAPSHOT_ID.test(envelope.analysis_snapshot_id || '')
      || !exactKeys(result, ['status', 'negative_disclosure_job_id', 'negative_disclosure',
        'examined_passage_count', 'source_label'])
      || !['HUMAN_CONFIRMATION_REQUIRED', 'DISCLOSED', 'AMBIGUOUS', 'FAILED'].includes(result.status)) {
      throw fail('RESPONSE_INVALID');
    }
    const failedBeforeExamination = result.status === 'FAILED'
      && result.examined_passage_count === null && result.source_label === null;
    if (!failedBeforeExamination && (!Number.isSafeInteger(result.examined_passage_count)
      || result.examined_passage_count < 1 || typeof result.source_label !== 'string'
      || !/^[A-Z][A-Z0-9_]{0,127}$/.test(result.source_label))) throw fail('RESPONSE_INVALID');
    if (result.status === 'HUMAN_CONFIRMATION_REQUIRED') {
      assertNegativeProposal(result.negative_disclosure);
      if (result.negative_disclosure.source_scope.examined_source_unit_ids.length
        !== result.examined_passage_count) throw fail('RESPONSE_INVALID');
    } else if (result.negative_disclosure !== null) throw fail('RESPONSE_INVALID');
    return envelope;
  }
  async function loadNegativeDisclosureSource(input) {
    const selected = negativeInput(input, true, true);
    const query = new URLSearchParams({ ...selected, limit: '8', view: 'negative_disclosure_source' });
    const envelope = negativeEnvelope(await fetchJson(fetcher, `${ENDPOINT}?${query}`,
      { credentials: 'same-origin' }, timeoutMs), selected.job_id);
    const result = envelope.result;
    if (!exactKeys(result, ['schema', 'negative_disclosure_job_id', 'source_units', 'next_cursor'])
      || result.schema !== 'storylines-ordinary-negative-disclosure-source-page/1.0.0'
      || result.negative_disclosure_job_id !== selected.negative_disclosure_job_id
      || !Array.isArray(result.source_units)
      || !result.source_units.length || result.source_units.length > 8
      || result.source_units.some(unit => !exactKeys(unit, ['source_unit_id', 'text'])
        || !/^source-unit:[a-f0-9]{64}$/.test(unit.source_unit_id || '') || typeof unit.text !== 'string')
      || new Set(result.source_units.map(unit => unit.source_unit_id)).size !== result.source_units.length
      || (result.next_cursor !== null && result.next_cursor !== result.source_units.at(-1).source_unit_id)) {
      throw fail('RESPONSE_INVALID');
    }
    return envelope;
  }

  async function appendLawyerAuthoredFact(requestJson) {
    let request;
    try { request = assertLawyerFactPublicRequest(JSON.parse(requestJson)); }
    catch { throw fail('INPUT_INVALID'); }
    if (JSON.stringify(request) !== requestJson) throw fail('INPUT_INVALID');
    const response = await post(fetcher, requestJson, timeoutMs);
    if (response.status === 409 || response.status === 422) {
      const allowed = response.status === 409 ? ['review_changed', 'request_conflict']
        : ['fact_not_accepted'];
      if (!exactKeys(response.body, ['error']) || !allowed.includes(response.body.error)) {
        throw fail('RESPONSE_INVALID');
      }
      throw Object.assign(fail('REQUEST_REFUSED'), { code: response.body.error });
    }
    if (response.status !== 200) throw fail('REQUEST_UNCERTAIN');
    if (!exactKeys(response.body, ['state', 'ordinary_analysis_job_id',
      'analysis_snapshot_id', 'result']) || response.body.state !== 'READY'
      || response.body.ordinary_analysis_job_id !== request.job_id
      || response.body.analysis_snapshot_id !== request.analysis_snapshot_id) throw fail('RESPONSE_INVALID');
    try { return assertLawyerFactPublicAcknowledgement(response.body.result, request); }
    catch { throw fail('RESPONSE_INVALID'); }
  }

  async function markPublicationRebase(jobId, batchId, requestJson) {
    return locks.request(lockName(jobId), async () => {
      const state = await savedPublication(jobId, batchId);
      if (!state?.operation || state.operation.request_json !== requestJson) throw fail('STATE_CHANGED');
      if (state.operation.status === 'ACKNOWLEDGED') return copyData(state.operation.acknowledgement);
      if (state.operation.status === 'REBASE_REQUIRED') return null;
      state.operation.status = 'REBASE_REQUIRED';
      writeText(storage, publicationKey(jobId, batchId), JSON.stringify(state));
      return null;
    });
  }

  async function sendPublication(jobId, batchId, operation, snapshotId) {
    const response = await post(fetcher, operation.request_json, timeoutMs);
    if (response.status === 409) {
      if (!exactKeys(response.body, ['error'])
        || !['review_changed', 'request_conflict', 'publication_not_ready'].includes(response.body.error)) {
        throw fail('RESPONSE_INVALID');
      }
      const acknowledged = await markPublicationRebase(jobId, batchId, operation.request_json);
      if (acknowledged) return acknowledged;
      throw fail('REBASE_REQUIRED');
    }
    if (response.status !== 200) throw fail('REQUEST_UNCERTAIN');
    const request = JSON.parse(operation.request_json);
    const result = assertPublicationResult(response.body, request, snapshotId);
    await locks.request(lockName(jobId), async () => {
      const state = await savedPublication(jobId, batchId);
      if (!state?.operation || state.operation.request_json !== operation.request_json
        || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(state.operation.status)) {
        throw fail('STATE_CHANGED');
      }
      if (state.operation.status === 'ACKNOWLEDGED') {
        if (!sameData(state.operation.acknowledgement, result)) throw fail('STATE_CHANGED');
        return;
      }
      state.operation.status = 'ACKNOWLEDGED';
      state.operation.acknowledgement = result;
      writeText(storage, publicationKey(jobId, batchId), JSON.stringify(state));
    });
    return result;
  }

  async function preparePublication(input) {
    const selected = copyData(input);
    const target = publicationTarget(selected);
    const field = publicationField(target);
    const negative = NEGATIVE_JOB_ID.test(target || '');
    if (!exactKeys(selected, ['job_id', field, 'publication_summary'])
      || !JOB_ID.test(selected.job_id || '')
      || !isPublicationTarget(target)) throw fail('INPUT_INVALID');
    const prepared = await locks.request(lockName(selected.job_id), async () => {
      const batch = negative ? null : await savedBatch(selected.job_id, target);
      if (!negative && !batch) throw fail('BATCH_NOT_FOUND');
      if (batch && hasBlockingAuthoredWork(storage, selected.job_id,
        target, batch.analysis_snapshot_id)) throw fail('UNSETTLED_REVIEW');
      const displayed = assertPublicationSummary({ state: 'READY',
        ordinary_analysis_job_id: selected.job_id,
        analysis_snapshot_id: selected.publication_summary?.analysis_snapshot_id,
        result: selected.publication_summary?.summary }, selected.job_id,
      target, batch?.analysis_snapshot_id || null);
      if (displayed.summary.status !== 'READY'
        || (batch && (displayed.summary.expected_store_version !== batch.server_view.store_version
          || displayed.summary.expected_overlay_head_id !== batch.server_view.overlay_head_id))) {
        throw fail('PUBLICATION_SUMMARY_STALE');
      }
      const request = publicationRequest(selected.job_id, target, displayed);
      let state = await savedPublication(selected.job_id, target);
      if (!state) state = { schema: negative ? NEGATIVE_PUBLICATION_SCHEMA : PUBLICATION_SCHEMA,
        job_id: selected.job_id, [field]: target,
        analysis_snapshot_id: displayed.analysis_snapshot_id, operation: null, history: [] };
      if (state.analysis_snapshot_id !== displayed.analysis_snapshot_id) throw fail('STATE_CHANGED');
      if (state.operation?.publication_confirmation_id === request.publication_confirmation_id) {
        if (state.operation.status === 'ACKNOWLEDGED') {
          return { acknowledged: copyData(state.operation.acknowledgement) };
        }
        throw fail(state.operation.status === 'PENDING' ? 'PUBLICATION_PENDING' : 'REBASE_REQUIRED');
      }
      if (state.operation) {
        if (state.operation.status !== 'ACKNOWLEDGED') throw fail(
          state.operation.status === 'PENDING' ? 'PUBLICATION_PENDING' : 'REBASE_REQUIRED');
        if (state.history.length >= 100) throw fail('HISTORY_FULL');
        state.history.push(copyData(state.operation));
      }
      const operation = { status: 'PENDING',
        publication_confirmation_id: request.publication_confirmation_id,
        summary_json: JSON.stringify(displayed), request_json: JSON.stringify(request), acknowledgement: null };
      state.operation = operation;
      parsePublication(JSON.stringify(state), selected.job_id, target);
      writeText(storage, publicationKey(selected.job_id, target), JSON.stringify(state));
      return { operation: copyData(operation), snapshotId: state.analysis_snapshot_id };
    });
    if (prepared.acknowledged) return prepared.acknowledged;
    return sendPublication(selected.job_id, target,
      prepared.operation, prepared.snapshotId);
  }

  async function retryPublication(input) {
    const selected = copyData(input);
    const target = publicationTarget(selected);
    if (!exactKeys(selected, ['job_id', publicationField(target)])
      || !JOB_ID.test(selected.job_id || '')
      || !isPublicationTarget(target)) throw fail('INPUT_INVALID');
    const prepared = await locks.request(lockName(selected.job_id), async () => {
      const state = await savedPublication(selected.job_id, target);
      if (!state?.operation || state.operation.status !== 'PENDING') {
        throw fail('PUBLICATION_NOT_PENDING');
      }
      return { operation: copyData(state.operation), snapshotId: state.analysis_snapshot_id };
    });
    return sendPublication(selected.job_id, target,
      prepared.operation, prepared.snapshotId);
  }

  async function beginNewPublicationIntent(input) {
    const selected = copyData(input);
    const target = publicationTarget(selected);
    if (!exactKeys(selected, ['job_id', publicationField(target),
      'expected_publication_confirmation_id']) || !JOB_ID.test(selected.job_id || '')
      || !isPublicationTarget(target)
      || !PUBLICATION_CONFIRMATION_ID.test(selected.expected_publication_confirmation_id || '')) {
      throw fail('INPUT_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => {
      const state = await savedPublication(selected.job_id, target);
      if (!state?.operation || state.operation.status !== 'REBASE_REQUIRED'
        || state.operation.publication_confirmation_id !== selected.expected_publication_confirmation_id) {
        throw fail('STATE_CHANGED');
      }
      if (state.history.length >= 100) throw fail('HISTORY_FULL');
      state.history.push(copyData(state.operation));
      state.operation = null;
      writeText(storage, publicationKey(selected.job_id, target), JSON.stringify(state));
      return copyData(state);
    });
  }

  function subscribeKey(key, selected, listener, eventTarget) {
    if (typeof listener !== 'function' || !eventTarget
      || typeof eventTarget.addEventListener !== 'function'
      || typeof eventTarget.removeEventListener !== 'function') throw fail('INPUT_INVALID');
    const handler = event => {
      if (event?.key === key) listener({ type: 'EXTERNAL_CHANGE', ...selected });
    };
    eventTarget.addEventListener('storage', handler);
    return () => eventTarget.removeEventListener('storage', handler);
  }

  function subscribe(input, listener, eventTarget = globalThis.window) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id'])
      || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')) throw fail('INPUT_INVALID');
    return subscribeKey(batchKey(selected.job_id, selected.selected_review_batch_id),
      selected, listener, eventTarget);
  }

  function subscribeCreate(input, listener, eventTarget = globalThis.window) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id']) || !JOB_ID.test(selected.job_id || '')) {
      throw fail('INPUT_INVALID');
    }
    return subscribeKey(createKey(selected.job_id), selected, listener, eventTarget);
  }

  function readCreate(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id'])) throw fail('INPUT_INVALID');
    return savedCreate(selected.job_id);
  }

  function readBatch(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id'])) throw fail('INPUT_INVALID');
    return savedBatch(selected.job_id, selected.selected_review_batch_id);
  }

  function readPublication(input) {
    const selected = copyData(input);
    const target = publicationTarget(selected);
    if (!exactKeys(selected, ['job_id', publicationField(target)])) throw fail('INPUT_INVALID');
    return savedPublication(selected.job_id, target);
  }

  function readReplay(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['target_job_id', 'target_selected_review_batch_id'])) {
      throw fail('INPUT_INVALID');
    }
    return savedReplay(selected.target_job_id, selected.target_selected_review_batch_id);
  }

  return { prepareCreate, retryCreate, beginNewSelection, beginNewCreateIntent,
    loadNegativeDisclosureStatus, prepareNegativeDisclosure, retryNegativeDisclosure,
    loadNegativeDisclosureResult,
    loadNegativeDisclosureSource,
    readCreate, readBatch, readPublication, readReplay, loadPublicationSummary,
    listReviewGroups, loadReviewGroup, openDiscoveredGroup,
    updateDraft, prepareDecision, retryPending, beginNewIntent, refreshBatch, replayCorrection, subscribe,
    subscribeCreate, prepareReplay, retryReplay, beginNewReplayIntent,
    preparePublication, retryPublication, beginNewPublicationIntent, appendLawyerAuthoredFact };
}

module.exports = { BATCH_SCHEMA, CREATE_SCHEMA, PUBLICATION_SCHEMA, REPLAY_SCHEMA,
  createOrdinarySelectedReviewClient };
