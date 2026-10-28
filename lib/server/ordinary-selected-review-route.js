'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { contentId } = require('../storylines/phase0-analysis');
const { validateCheckedProcessReferences }
  = require('../storylines/process-profile-runtime');
const { isDeepStrictEqual } = require('node:util');
const { assertPersistentSourceEvidenceOption } = require('../storylines/persistent-source-evidence');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE } = require('../storylines/phase2-proposal-origin-profile');
const { REPORTED_OCCURRENCE_PROCESS_PROFILE } = require('../storylines/phase2-reported-occurrence-profile');
const { assertOrdinaryNegativeDisclosureProposal }
  = require('../storylines/ordinary-negative-disclosure-publication');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MAX_PUBLIC_BYTES = 128 * 1024;
const MAX_INTERNAL_RESULT_BYTES = 8 * 1024 * 1024;
const NEGATIVE_JOB_ID = /^ordinary-negative-disclosure-job:[a-f0-9]{64}$/;
const id = (value, prefix) => typeof value === 'string'
  && new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value);
const exactKeys = (value, keys) => value !== null && typeof value === 'object'
  && !Array.isArray(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));

function copyData(value, maximumBytes = MAX_PUBLIC_BYTES) {
  let nodes = 0;
  function check(data, depth) {
    if (++nodes > 20000 || depth > 32) throw new Error('INVALID_DATA');
    if (data === null || ['string', 'boolean'].includes(typeof data)) return;
    if (typeof data === 'number' && Number.isFinite(data)) return;
    if (!data || typeof data !== 'object'
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(data))) {
      throw new Error('INVALID_DATA');
    }
    const descriptors = Object.getOwnPropertyDescriptors(data);
    if (Array.isArray(data) && Reflect.ownKeys(descriptors).length !== data.length + 1) {
      throw new Error('INVALID_DATA');
    }
    if (Array.isArray(data)) {
      for (let index = 0; index < data.length; index++) {
        if (!Object.hasOwn(descriptors, String(index))) throw new Error('INVALID_DATA');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(data) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
        || (Array.isArray(data) && !/^(0|[1-9][0-9]*)$/.test(key))) throw new Error('INVALID_DATA');
      check(descriptor.value, depth + 1);
    }
  }
  check(value, 0);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > maximumBytes) throw new Error('INVALID_DATA');
  return JSON.parse(json);
}

function readInput(query) {
  const input = copyData(query);
  if (input.view === 'negative_disclosure_status') {
    if (!exactKeys(input, ['view', 'job_id']) || !id(input.job_id, 'ordinary-analysis-job')) {
      throw new Error('INVALID_DATA');
    }
    return { method: 'getNegativeDisclosureStatus', view: input.view,
      input: { job_id: input.job_id } };
  }
  if (['negative_disclosure_result', 'negative_disclosure_publication_summary']
    .includes(input.view)) {
    if (!exactKeys(input, ['view', 'job_id', 'negative_disclosure_job_id'])
      || !id(input.job_id, 'ordinary-analysis-job')
      || !NEGATIVE_JOB_ID.test(input.negative_disclosure_job_id || '')) throw new Error('INVALID_DATA');
    return { method: input.view === 'negative_disclosure_result'
      ? 'readNegativeDisclosureResult' : 'getNegativeDisclosurePublicationSummary',
    view: input.view, input: { job_id: input.job_id,
      negative_disclosure_job_id: input.negative_disclosure_job_id } };
  }
  if (input.view === 'negative_disclosure_source') {
    if (!exactKeys(input, ['view', 'job_id', 'negative_disclosure_job_id', 'after', 'limit'])
      || !id(input.job_id, 'ordinary-analysis-job')
      || !NEGATIVE_JOB_ID.test(input.negative_disclosure_job_id || '')
      || (input.after !== '' && !id(input.after, 'source-unit'))
      || !/^[1-8]$/.test(input.limit || '')) throw new Error('INVALID_DATA');
    return { method: 'readNegativeDisclosureSource', view: input.view,
      input: { job_id: input.job_id,
        negative_disclosure_job_id: input.negative_disclosure_job_id,
        after_source_unit_id: input.after || null, limit: Number(input.limit) } };
  }
  if (input.view === 'authoring_workspace') {
    if (!exactKeys(input, ['view', 'job_id', 'selected_review_batch_id'])
      || !id(input.job_id, 'ordinary-analysis-job')
      || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')) throw new Error('INVALID_DATA');
    return { method: 'readAuthoringWorkspace', view: input.view,
      input: { job_id: input.job_id, selected_review_batch_id: input.selected_review_batch_id } };
  }
  if (input.view === 'authoring_source') {
    if (!exactKeys(input, ['view', 'job_id', 'selected_review_batch_id', 'source_unit_id'])
      || !id(input.job_id, 'ordinary-analysis-job')
      || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')
      || !id(input.source_unit_id, 'source-unit')) throw new Error('INVALID_DATA');
    return { method: 'readAuthoringWorkspace', view: input.view, source_unit_id: input.source_unit_id,
      input: { job_id: input.job_id, selected_review_batch_id: input.selected_review_batch_id } };
  }
  if (input.view === 'review_groups') {
    const allowed = ['job_id', 'view', 'after', 'limit'];
    if (!exactKeys(input, allowed) || !id(input.job_id, 'ordinary-analysis-job')
      || (input.after !== '' && !id(input.after, 'ordinary-selected-review-batch'))
      || !/^(?:[1-9]|10)$/.test(input.limit || '')) throw new Error('INVALID_DATA');
    return { method: 'listReviewGroups', input: { job_id: input.job_id,
      after_selected_review_batch_id: input.after || null, limit: Number(input.limit) } };
  }
  const summary = exactKeys(input, ['job_id', 'selected_review_batch_id', 'view'])
    && input.view === 'publication_summary';
  if ((!summary && !exactKeys(input, ['job_id', 'selected_review_batch_id']))
    || !id(input.job_id, 'ordinary-analysis-job')
    || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')) throw new Error('INVALID_DATA');
  const { view: omitted, ...selected } = input;
  void omitted;
  return { method: summary ? 'getPublicationSummary' : 'readBatch', input: selected };
}

function publicGroupList(envelope) {
  const result = envelope.result;
  if (!exactKeys(result, ['total_group_count', 'groups', 'next_cursor'])
    || !Number.isSafeInteger(result.total_group_count) || result.total_group_count < 0
    || !Array.isArray(result.groups) || result.groups.length > 10
    || result.groups.length > result.total_group_count
    || (result.next_cursor !== null && !id(result.next_cursor, 'ordinary-selected-review-batch'))) invalidResult();
  let previous = null;
  for (const group of result.groups) {
    if (!exactKeys(group, ['selected_review_batch_id', 'mode', 'created_at', 'request_id',
      'selected_candidate_ids', 'counts'])
      || !id(group.selected_review_batch_id, 'ordinary-selected-review-batch')
      || !['CALIBRATION', 'EXCEPTION'].includes(group.mode)
      || !isoTime(group.created_at) || !UUID.test(group.request_id || '')
      || !Array.isArray(group.selected_candidate_ids) || group.selected_candidate_ids.length < 1
      || group.selected_candidate_ids.length > 100
      || group.selected_candidate_ids.some(value => !id(value, 'candidate'))
      || new Set(group.selected_candidate_ids).size !== group.selected_candidate_ids.length
      || !exactKeys(group.counts, ['selected', 'proposed', 'accepted', 'rejected', 'deferred'])
      || Object.values(group.counts).some(value => !Number.isSafeInteger(value) || value < 0)
      || group.counts.selected !== group.selected_candidate_ids.length
      || group.counts.proposed + group.counts.accepted + group.counts.rejected
        + group.counts.deferred !== group.counts.selected
      || (previous && (previous.created_at < group.created_at
        || (previous.created_at === group.created_at
          && previous.selected_review_batch_id > group.selected_review_batch_id)))) invalidResult();
    previous = group;
  }
  if (result.next_cursor !== null
    && result.next_cursor !== result.groups.at(-1)?.selected_review_batch_id) invalidResult();
  return result;
}

function writeInput(body) {
  const input = copyData(body);
  if (input.action === 'prepare_negative_disclosure') {
    if (!exactKeys(input, ['action', 'job_id']) || !id(input.job_id, 'ordinary-analysis-job')) {
      throw new Error('INVALID_DATA');
    }
    return { method: 'prepareNegativeDisclosure', input: { job_id: input.job_id } };
  }
  if (input.action === 'retry_negative_disclosure') {
    if (!exactKeys(input, ['action', 'job_id', 'retry_of_negative_disclosure_job_id'])
      || !id(input.job_id, 'ordinary-analysis-job')
      || !NEGATIVE_JOB_ID.test(input.retry_of_negative_disclosure_job_id || '')) {
      throw new Error('INVALID_DATA');
    }
    return { method: 'retryNegativeDisclosure', input: { job_id: input.job_id,
      retry_of_negative_disclosure_job_id: input.retry_of_negative_disclosure_job_id } };
  }
  if (input.action === 'append_lawyer_authored_fact') {
    const { assertLawyerFactPublicRequest } = require('../storylines/ordinary-lawyer-fact-public-contract');
    const { action: omitted, ...selected } = assertLawyerFactPublicRequest(input);
    void omitted;
    return { method: 'appendLawyerAuthoredFact', input: selected };
  }
  if (input.action === 'replay_correction') {
    if (!exactKeys(input, ['action', 'source_job_id', 'target_job_id',
      'source_selected_review_batch_id', 'target_selected_review_batch_id',
      'source_review_overlay_id', 'replay_request_id', 'expected_source_overlay_head_id',
      'expected_target_overlay_head_id'])
      || !id(input.source_job_id, 'ordinary-analysis-job')
      || !id(input.target_job_id, 'ordinary-analysis-job')
      || input.source_job_id === input.target_job_id
      || !id(input.source_selected_review_batch_id, 'ordinary-selected-review-batch')
      || !id(input.target_selected_review_batch_id, 'ordinary-selected-review-batch')
      || !id(input.source_review_overlay_id, 'review-overlay')
      || !UUID.test(input.replay_request_id || '')
      || (input.expected_source_overlay_head_id !== null
        && !id(input.expected_source_overlay_head_id, 'review-overlay'))
      || (input.expected_target_overlay_head_id !== null
        && !id(input.expected_target_overlay_head_id, 'review-overlay'))) throw new Error('INVALID_DATA');
    const { action, ...selected } = input;
    void action;
    return { method: 'replayCorrection', input: selected };
  }
  if (!id(input?.job_id, 'ordinary-analysis-job')) throw new Error('INVALID_DATA');
  if (input.action === 'create_batch') {
    if (!exactKeys(input, ['action', 'job_id', 'mode', 'selected_candidate_ids', 'request_id'])
      || !['CALIBRATION', 'EXCEPTION'].includes(input.mode)
      || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
      || !Array.isArray(input.selected_candidate_ids) || input.selected_candidate_ids.length < 1
      || input.selected_candidate_ids.length > 100
      || input.selected_candidate_ids.some(value => !id(value, 'candidate'))
      || new Set(input.selected_candidate_ids).size !== input.selected_candidate_ids.length) {
      throw new Error('INVALID_DATA');
    }
  } else if (input.action === 'append_decision') {
    const replacement = input.revision_intent === 'REPLACE_TERMINAL';
    const keys = ['action', 'job_id', 'selected_review_batch_id', 'candidate_id', 'decision_request_id',
      'expected_displayed_revision_id', 'expected_displayed_value_id', 'expected_overlay_head_id',
      ...(replacement ? ['revision_intent'] : []),
      'decision', 'reason', ...(input.decision === 'EDIT' ? ['edited_value'] : [])];
    if (!exactKeys(input, keys) || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')
      || !id(input.candidate_id, 'candidate') || typeof input.decision_request_id !== 'string'
      || !UUID.test(input.decision_request_id)
      || (!id(input.expected_displayed_revision_id, 'revision')
        && !id(input.expected_displayed_revision_id, 'reviewed-revision'))
      || !id(input.expected_displayed_value_id, 'ordinary-draft-value')
      || (input.expected_overlay_head_id !== null && !id(input.expected_overlay_head_id, 'review-overlay'))
      || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(input.decision)
      || typeof input.reason !== 'string' || input.reason.trim().length === 0 || input.reason.length > 4096
      || (input.decision === 'EDIT' && (!input.edited_value || typeof input.edited_value !== 'object'
        || Array.isArray(input.edited_value)))) throw new Error('INVALID_DATA');
  } else if (input.action === 'publish_reviewed_version') {
    const negativeOnly = Object.hasOwn(input, 'negative_disclosure_job_id');
    const keys = negativeOnly ? ['action', 'job_id', 'negative_disclosure_job_id',
      'publication_confirmation_id', 'expected_store_version', 'expected_overlay_head_id',
      'expected_active_release_id'] : ['action', 'job_id', 'selected_review_batch_id',
      'publication_confirmation_id', 'expected_store_version', 'expected_overlay_head_id',
      'expected_active_release_id'];
    if (!exactKeys(input, keys)
      || (negativeOnly ? !NEGATIVE_JOB_ID.test(input.negative_disclosure_job_id || '')
        : !id(input.selected_review_batch_id, 'ordinary-selected-review-batch'))
      || !id(input.publication_confirmation_id, 'selected-publication-confirmation')
      || !Number.isSafeInteger(input.expected_store_version) || input.expected_store_version < 0
      || (input.expected_overlay_head_id !== null
        && !id(input.expected_overlay_head_id, 'review-overlay'))
      || (input.expected_active_release_id !== null
        && !id(input.expected_active_release_id, 'storyline-release'))) throw new Error('INVALID_DATA');
  } else throw new Error('INVALID_DATA');
  const { action, ...selected } = input;
  return { method: action === 'create_batch' ? 'createBatch'
    : action === 'append_decision' ? 'appendDecision'
      : Object.hasOwn(selected, 'negative_disclosure_job_id')
        ? 'publishNegativeDisclosureReviewedVersion' : 'publishReviewedVersion', input: selected };
}

function publicAuthoringSource(envelope, selected) {
  const result = envelope.result;
  if (!exactKeys(result, ['schema', 'analysis_snapshot_id', 'selected_review_batch_id',
    'lawyer_fact_head_id', 'lawyer_authored_facts', 'source_units'])
    || result.schema !== 'storylines-lawyer-fact-authoring-workspace/1.0.0'
    || result.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.selected_review_batch_id !== selected.input.selected_review_batch_id
    || !Array.isArray(result.source_units)) invalidResult();
  if (selected.view === 'authoring_workspace') {
    if ((result.lawyer_fact_head_id !== null && !id(result.lawyer_fact_head_id, 'lawyer-authored-fact'))
      || !Array.isArray(result.lawyer_authored_facts)) invalidResult();
    const factIds = result.lawyer_authored_facts.map(row => row?.lawyer_fact_id);
    if (new Set(factIds).size !== factIds.length
      || (factIds.length === 0) !== (result.lawyer_fact_head_id === null)
      || (result.lawyer_fact_head_id !== null && !factIds.includes(result.lawyer_fact_head_id))) invalidResult();
    const units = result.source_units.map(unit => {
      if (!exactKeys(unit, ['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256', 'text'])
        || !id(unit.source_unit_id, 'source-unit') || typeof unit.document_id !== 'string'
        || !unit.document_id || !Number.isSafeInteger(unit.start_byte) || unit.start_byte < 0
        || !Number.isSafeInteger(unit.end_byte) || unit.end_byte <= unit.start_byte
        || !/^[a-f0-9]{64}$/.test(unit.text_sha256 || '')) invalidResult();
      const { text: omitted, ...metadata } = unit;
      void omitted;
      return metadata;
    });
    if (new Set(units.map(row => row.source_unit_id)).size !== units.length) invalidResult();
    return { schema: 'storylines-lawyer-fact-authoring-workspace-public/1.0.0',
      analysis_snapshot_id: result.analysis_snapshot_id,
      selected_review_batch_id: result.selected_review_batch_id,
      lawyer_fact_head_id: result.lawyer_fact_head_id,
      lawyer_authored_facts: result.lawyer_authored_facts.map(fact => ({
        ...publicAuthoredFactMetadata(fact, envelope.analysis_snapshot_id),
        evidence_selection: authoredEvidenceSelection(fact)
      })), source_units: units };
  }
  const matches = result.source_units.filter(row => row?.source_unit_id === selected.source_unit_id);
  if (matches.length !== 1) invalidResult();
  const unit = matches[0];
  const { sha256 } = require('../storylines/utf8-coordinates');
  if (!exactKeys(unit, ['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256', 'text'])
    || typeof unit.document_id !== 'string' || !unit.document_id
    || !Number.isSafeInteger(unit.start_byte) || unit.start_byte < 0
    || !Number.isSafeInteger(unit.end_byte) || unit.end_byte <= unit.start_byte
    || typeof unit.text !== 'string'
    || Buffer.byteLength(unit.text, 'utf8') !== unit.end_byte - unit.start_byte
    || sha256(Buffer.from(unit.text, 'utf8')) !== unit.text_sha256) invalidResult();
  return { analysis_snapshot_id: result.analysis_snapshot_id,
    selected_review_batch_id: result.selected_review_batch_id, source_unit: unit };
}

function authoredEvidenceSelection(fact) {
  if (!Array.isArray(fact.evidence_records)
    || fact.evidence_records.length !== fact.evidence_span_ids.length
    || !isDeepStrictEqual(fact.evidence_records.map(row => row.evidence_span_id).sort(),
      [...fact.evidence_span_ids].sort())) invalidResult();
  if (fact.evidence_records.every(row => row.verification_state === 'EXACT_UNIQUE_MATCH')) {
    return { kind: 'EXISTING_SPANS', primary_evidence_span_id: fact.primary_evidence_span_id,
      evidence_span_ids: fact.evidence_span_ids };
  }
  const record = fact.evidence_records[0];
  if (fact.evidence_records.length !== 1 || record.verification_state !== 'EXACT_LAWYER_SELECTED_RANGE'
    || !id(record.source_unit_id, 'source-unit') || typeof record.document_id !== 'string'
    || !record.document_id || !Number.isSafeInteger(record.start_byte) || record.start_byte < 0
    || !Number.isSafeInteger(record.end_byte) || record.end_byte <= record.start_byte) invalidResult();
  return { kind: 'SOURCE_RANGE', document_id: record.document_id, source_unit_id: record.source_unit_id,
    start_byte: record.start_byte, end_byte: record.end_byte };
}

function publicAuthoredFactMetadata(fact, snapshotId) {
  if (!exactKeys(fact, ['lawyer_fact_id', 'schema', 'analysis_snapshot_id', 'selected_review_batch_id',
    'effect', 'prior_lawyer_fact_id', 'reclassified_source', 'concept_id', 'value', 'occurrence_id',
    'authored_revision_id', 'prior_authored_revision_id', 'primary_evidence_span_id', 'evidence_span_ids',
    'evidence_records', 'admission_set_id', 'previous_lawyer_fact_head_id', 'reviewer_id',
    'reviewed_at', 'reason', 'review_state']) || fact.analysis_snapshot_id !== snapshotId
    || fact.schema !== 'storylines-lawyer-authored-fact/1.0.0'
    || !id(fact.lawyer_fact_id, 'lawyer-authored-fact')
    || !id(fact.authored_revision_id, 'lawyer-authored-revision')
    || !id(fact.occurrence_id, 'occurrence')
    || !['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT'].includes(fact.effect)
    || fact.review_state !== 'ACCEPTED' || !isoTime(fact.reviewed_at)
    || typeof fact.concept_id !== 'string' || !fact.concept_id
    || (fact.prior_lawyer_fact_id !== null && !id(fact.prior_lawyer_fact_id, 'lawyer-authored-fact'))
    || (fact.prior_authored_revision_id !== null
      && !id(fact.prior_authored_revision_id, 'lawyer-authored-revision'))
    || typeof fact.reason !== 'string' || !fact.reason.trim() || fact.reason.length > 4096
    || !evidenceIds(fact.evidence_span_ids)
    || !fact.evidence_span_ids.includes(fact.primary_evidence_span_id)) invalidResult();
  if (fact.reclassified_source !== null
    && (!exactKeys(fact.reclassified_source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
      || !id(fact.reclassified_source.candidate_id, 'candidate')
      || !revisionId(fact.reclassified_source.revision_id)
      || !id(fact.reclassified_source.value_id, 'ordinary-draft-value')
      || typeof fact.reclassified_source.concept_id !== 'string'
      || !fact.reclassified_source.concept_id)) invalidResult();
  safeValue(fact.value);
  const { lawyer_fact_id: factId, ...body } = fact;
  const revision = { occurrence_id: fact.occurrence_id,
    prior_authored_revision_id: fact.prior_authored_revision_id, value: fact.value,
    primary_evidence_span_id: fact.primary_evidence_span_id, evidence_span_ids: fact.evidence_span_ids,
    reviewer_id: fact.reviewer_id, reviewed_at: fact.reviewed_at, reason: fact.reason };
  if (factId !== contentId('lawyer-authored-fact', body)
    || fact.authored_revision_id !== contentId('lawyer-authored-revision', revision)) invalidResult();
  const result = Object.fromEntries(['lawyer_fact_id', 'effect', 'prior_lawyer_fact_id',
    'reclassified_source', 'concept_id', 'value', 'occurrence_id', 'authored_revision_id',
    'prior_authored_revision_id', 'primary_evidence_span_id', 'evidence_span_ids',
    'reviewed_at', 'reason', 'review_state'].map(key => [key, fact[key]]));
  safePublicData(result);
  const { assertLawyerFactPublicProjection } = require('../storylines/ordinary-lawyer-fact-public-contract');
  return assertLawyerFactPublicProjection(result);
}

function publicLawyerFact(envelope, input, reviewer) {
  const fact = envelope.result;
  const keys = ['lawyer_fact_id', 'schema', 'analysis_snapshot_id', 'selected_review_batch_id',
    'effect', 'prior_lawyer_fact_id', 'reclassified_source', 'concept_id', 'value',
    'occurrence_id', 'authored_revision_id', 'prior_authored_revision_id',
    'primary_evidence_span_id', 'evidence_span_ids', 'evidence_records', 'admission_set_id',
    'previous_lawyer_fact_head_id', 'reviewer_id', 'reviewed_at', 'reason', 'review_state'];
  if (!exactKeys(fact, keys) || fact.schema !== 'storylines-lawyer-authored-fact/1.0.0'
    || fact.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || fact.analysis_snapshot_id !== input.analysis_snapshot_id
    || fact.selected_review_batch_id !== input.selected_review_batch_id
    || fact.reviewer_id !== reviewer.reviewer_id
    || fact.previous_lawyer_fact_head_id !== input.expected_lawyer_fact_head_id
    || fact.prior_authored_revision_id !== input.expected_authored_revision_id
    || !id(fact.occurrence_id, 'occurrence')
    || !Array.isArray(fact.evidence_records) || !evidenceIds(fact.evidence_span_ids)
    || fact.evidence_records.length !== fact.evidence_span_ids.length) invalidResult();
  const { lawyer_fact_id: factId, ...body } = fact;
  const revision = { occurrence_id: fact.occurrence_id,
    prior_authored_revision_id: fact.prior_authored_revision_id, value: fact.value,
    primary_evidence_span_id: fact.primary_evidence_span_id, evidence_span_ids: fact.evidence_span_ids,
    reviewer_id: fact.reviewer_id, reviewed_at: fact.reviewed_at, reason: fact.reason };
  if (factId !== contentId('lawyer-authored-fact', body)
    || fact.authored_revision_id !== contentId('lawyer-authored-revision', revision)) invalidResult();
  if (input.effect === 'RECLASSIFY_FINDING') {
    if (!exactKeys(fact.reclassified_source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
      || fact.reclassified_source.candidate_id !== input.source_candidate_id
      || fact.reclassified_source.revision_id !== input.expected_source_revision_id
      || fact.reclassified_source.value_id !== input.expected_source_value_id
      || typeof fact.reclassified_source.concept_id !== 'string'
      || !fact.reclassified_source.concept_id
      || fact.reclassified_source.concept_id === input.concept_id) invalidResult();
  } else if (input.effect === 'ADD_MISSING_FACT' && fact.reclassified_source !== null) invalidResult();
  else if (fact.reclassified_source !== null
    && (!exactKeys(fact.reclassified_source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
      || !id(fact.reclassified_source.candidate_id, 'candidate')
      || !revisionId(fact.reclassified_source.revision_id)
      || !id(fact.reclassified_source.value_id, 'ordinary-draft-value')
      || typeof fact.reclassified_source.concept_id !== 'string'
      || !fact.reclassified_source.concept_id)) invalidResult();
  const { sha256 } = require('../storylines/utf8-coordinates');
  for (const record of fact.evidence_records) {
    if (!exactKeys(record, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
      'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])
      || !id(record.source_unit_id, 'source-unit') || typeof record.document_id !== 'string'
      || !record.document_id || !Number.isSafeInteger(record.start_byte) || record.start_byte < 0
      || !Number.isSafeInteger(record.end_byte) || record.end_byte <= record.start_byte
      || typeof record.quotation !== 'string' || !record.quotation.trim()
      || Buffer.byteLength(record.quotation, 'utf8') !== record.end_byte - record.start_byte
      || record.quotation_sha256 !== sha256(Buffer.from(record.quotation, 'utf8'))
      || !['EXACT_UNIQUE_MATCH', 'EXACT_LAWYER_SELECTED_RANGE'].includes(record.verification_state)) invalidResult();
    const { evidence_span_id: evidenceId, ...evidenceBody } = record;
    if (evidenceId !== contentId('evidence-span', evidenceBody)) invalidResult();
  }
  if (!isDeepStrictEqual(fact.evidence_records.map(row => row.evidence_span_id).sort(),
    [...fact.evidence_span_ids].sort())) invalidResult();
  if (input.evidence_selection.kind === 'SOURCE_RANGE') {
    const selection = input.evidence_selection;
    const record = fact.evidence_records[0];
    if (fact.evidence_records.length !== 1
      || !['document_id', 'source_unit_id', 'start_byte', 'end_byte']
        .every(key => record[key] === selection[key])
      || record.verification_state !== 'EXACT_LAWYER_SELECTED_RANGE'
      || [...record.quotation].length > 800) invalidResult();
  }
  const acknowledgement = { job_id: input.job_id, analysis_snapshot_id: fact.analysis_snapshot_id,
    selected_review_batch_id: fact.selected_review_batch_id,
    authoring_request_id: input.authoring_request_id, effect: fact.effect,
    lawyer_fact_id: fact.lawyer_fact_id, authored_revision_id: fact.authored_revision_id,
    prior_lawyer_fact_id: fact.prior_lawyer_fact_id, concept_id: fact.concept_id, value: fact.value,
    primary_evidence_span_id: fact.primary_evidence_span_id, evidence_span_ids: fact.evidence_span_ids,
    evidence_selection: input.evidence_selection, reviewed_at: fact.reviewed_at,
    reason: fact.reason, review_state: fact.review_state };
  const { assertLawyerFactPublicAcknowledgement } = require('../storylines/ordinary-lawyer-fact-public-contract');
  return assertLawyerFactPublicAcknowledgement(acknowledgement,
    { action: 'append_lawyer_authored_fact', ...input });
}

function publicReplay(envelope, input, reviewer) {
  const result = envelope.result;
  if (result?.disposition === 'REPLAYED') {
    const overlay = result.overlay;
    const keys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id', 'occurrence_id',
      'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id', 'evidence_span_ids',
      'admission_set_id', 'previous_overlay_head_id', 'decision', 'reviewed_value', 'reviewer_id',
      'reviewed_at', 'reason', 'replay_key', 'review_state'];
    if (!exactKeys(result, ['disposition', 'overlay', 'replay_request_id', 'source_job_id',
      'source_selected_review_batch_id', 'target_selected_review_batch_id',
      'source_review_overlay_id']) || !exactKeys(overlay, keys)
      || result.replay_request_id !== input.replay_request_id
      || result.source_job_id !== input.source_job_id
      || result.source_selected_review_batch_id !== input.source_selected_review_batch_id
      || result.target_selected_review_batch_id !== input.target_selected_review_batch_id
      || result.source_review_overlay_id !== input.source_review_overlay_id
      || overlay.analysis_snapshot_id !== envelope.analysis_snapshot_id
      || overlay.reviewer_id !== reviewer.reviewer_id || !id(overlay.review_overlay_id, 'review-overlay')
      || !id(overlay.candidate_id, 'candidate') || !id(overlay.occurrence_id, 'occurrence')
      || !revisionId(overlay.prior_revision_id) || !revisionId(overlay.reviewed_revision_id)
      || !id(overlay.evidence_span_id, 'evidence-span') || !evidenceIds(overlay.evidence_span_ids)
      || !overlay.evidence_span_ids.includes(overlay.evidence_span_id)
      || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(overlay.decision)
      || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(overlay.review_state)
      || !isoTime(overlay.reviewed_at) || typeof overlay.reason !== 'string'
      || overlay.reason.trim().length === 0 || overlay.reason.length > 4096) invalidResult();
    safeValue(overlay.reviewed_value);
    const { review_overlay_id: overlayId, review_state: omittedState, ...overlayBody } = overlay;
    void omittedState;
    const revision = { occurrence_id: overlay.occurrence_id,
      prior_revision_id: overlay.prior_revision_id, value: overlay.reviewed_value,
      evidence_span_id: overlay.evidence_span_id, evidence_span_ids: overlay.evidence_span_ids,
      review_state: overlay.review_state, reviewer_id: overlay.reviewer_id,
      reviewed_at: overlay.reviewed_at, reason: overlay.reason };
    if (overlayId !== contentId('review-overlay', overlayBody)
      || overlay.reviewed_revision_id !== contentId('reviewed-revision', revision)) invalidResult();
    return { disposition: result.disposition, replay_request_id: result.replay_request_id,
      source_selected_review_batch_id: result.source_selected_review_batch_id,
      target_selected_review_batch_id: result.target_selected_review_batch_id,
      source_review_overlay_id: result.source_review_overlay_id, overlay: {
      review_overlay_id: overlay.review_overlay_id, candidate_id: overlay.candidate_id,
      reviewed_revision_id: overlay.reviewed_revision_id, decision: overlay.decision,
      review_state: overlay.review_state, reviewed_value: overlay.reviewed_value,
      evidence_span_ids: overlay.evidence_span_ids, reviewed_at: overlay.reviewed_at,
      reason: overlay.reason
    } };
  }
  const keys = ['replay_issue_id', 'source_job_id', 'source_review_overlay_id', 'source_candidate_id',
    'source_occurrence_id', 'source_evidence_span_id', 'target_analysis_snapshot_id',
    'match_count', 'admission_lineage_match', 'reason', 'disposition', 'replay_request_id',
    'request_fingerprint', 'source_selected_review_batch_id', 'target_selected_review_batch_id'];
  if (!exactKeys(result, keys) || result.disposition !== 'review_queue'
    || result.target_analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.source_job_id !== input.source_job_id
    || result.replay_request_id !== input.replay_request_id
    || result.source_review_overlay_id !== input.source_review_overlay_id
    || result.source_selected_review_batch_id !== input.source_selected_review_batch_id
    || result.target_selected_review_batch_id !== input.target_selected_review_batch_id
    || !id(result.replay_issue_id, 'correction-replay-issue')
    || !id(result.source_review_overlay_id, 'review-overlay')
    || !id(result.source_candidate_id, 'candidate') || !id(result.source_occurrence_id, 'occurrence')
    || !id(result.source_evidence_span_id, 'evidence-span')
    || !id(result.source_selected_review_batch_id, 'ordinary-selected-review-batch')
    || !id(result.target_selected_review_batch_id, 'ordinary-selected-review-batch')
    || !Number.isSafeInteger(result.match_count) || result.match_count < 0
    || !replayReasonMatchesCount(result.reason, result.match_count)
    || typeof result.admission_lineage_match !== 'boolean'
    || !['NO_EXACT_MATCH', 'AMBIGUOUS_MATCH', 'MATCH_OUTSIDE_SELECTED_BATCH'].includes(result.reason)
    || !UUID.test(result.replay_request_id || '')
    || !id(result.request_fingerprint, 'ordinary-selected-correction-replay-request')) invalidResult();
  const { replay_issue_id: issueId, source_job_id: omittedSourceJobId, ...issueBody } = result;
  void omittedSourceJobId;
  if (issueId !== contentId('correction-replay-issue', issueBody)) invalidResult();
  return { replay_issue_id: result.replay_issue_id, disposition: result.disposition,
    replay_request_id: result.replay_request_id,
    reason: result.reason, match_count: result.match_count,
    admission_lineage_match: result.admission_lineage_match,
    source_review_overlay_id: result.source_review_overlay_id,
    source_candidate_id: result.source_candidate_id,
    source_evidence_span_id: result.source_evidence_span_id,
    source_selected_review_batch_id: result.source_selected_review_batch_id,
    target_selected_review_batch_id: result.target_selected_review_batch_id };
}

function replayReasonMatchesCount(reason, count) {
  return count === 0 ? reason === 'NO_EXACT_MATCH'
    : count === 1 ? reason === 'MATCH_OUTSIDE_SELECTED_BATCH'
      : reason === 'AMBIGUOUS_MATCH';
}

function invalidResult() { throw new Error('SELECTED_REVIEW_PUBLIC_RESULT_INVALID'); }
function safeValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidResult();
  const privateKeys = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
    'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token',
    'private_path', 'directory', 'cache_directory', 'selected_review_decision_operations',
    'receipt', 'receipt_id', 'request_binding', 'binding', 'model_runs', 'raw_response', 'stdout', 'stderr']);
  function visit(data) {
    if (!data || typeof data !== 'object') return;
    for (const [key, child] of Object.entries(data)) {
      if (privateKeys.has(key.toLowerCase())) invalidResult();
      visit(child);
    }
  }
  visit(value);
  return value;
}
function evidenceIds(value) {
  return Array.isArray(value) && value.length > 0 && value.length <= 1000
    && value.every(item => id(item, 'evidence-span')) && new Set(value).size === value.length;
}
function isoTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}
function currentDecision(value, reviewState) {
  if (value === null) return null;
  const expectedState = value?.decision === 'REJECT' ? 'REJECTED'
    : value?.decision === 'DEFER' ? 'DEFERRED'
      : ['ACCEPT', 'EDIT'].includes(value?.decision) ? 'ACCEPTED' : null;
  if (!exactKeys(value, ['review_overlay_id', 'decision', 'reason', 'reviewed_at'])
    || !id(value.review_overlay_id, 'review-overlay') || expectedState !== reviewState
    || typeof value.reason !== 'string' || value.reason.trim().length === 0
    || value.reason.length > 4096 || !isoTime(value.reviewed_at)) invalidResult();
  return value;
}
function conceptId(value) {
  return typeof value === 'string' && /^[a-z][a-z0-9_.-]{0,127}$/.test(value);
}
function revisionId(value) {
  return id(value, 'revision') || id(value, 'reviewed-revision');
}
function safePublicData(value) {
  const wrapper = { value };
  safeValue(wrapper);
  return value;
}
function publicationFact(value) {
  if (!exactKeys(value, ['occurrence_id', 'revision_id', 'candidate_id', 'concept_id',
    'value', 'evidence_span_id', 'evidence_span_ids'])
    || !id(value.occurrence_id, 'occurrence') || !revisionId(value.revision_id)
    || !id(value.candidate_id, 'candidate') || !conceptId(value.concept_id)
    || !id(value.evidence_span_id, 'evidence-span') || !evidenceIds(value.evidence_span_ids)
    || !value.evidence_span_ids.includes(value.evidence_span_id)) invalidResult();
  safeValue(value.value);
  return value;
}
function publicationExclusion(value) {
  if (!exactKeys(value, ['candidate_id', 'occurrence_id', 'concept_id', 'revision_id',
    'review_state', 'disposition', 'disposition_reason'])
    || !id(value.candidate_id, 'candidate') || !id(value.occurrence_id, 'occurrence')
    || !conceptId(value.concept_id) || !revisionId(value.revision_id)
    || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(value.review_state)
    || !['resolved', 'review_queue', 'open_world'].includes(value.disposition)
    || (value.disposition_reason !== null && (typeof value.disposition_reason !== 'string'
      || !/^[A-Z0-9_.:-]+$/.test(value.disposition_reason)))) invalidResult();
  return value;
}
function publicationRelationship(value) {
  if (!exactKeys(value, ['relationship', 'candidate_id', 'related_candidate_id',
    'candidate_included', 'related_candidate_included', 'link_review_state'])
    || typeof value.relationship !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(value.relationship)
    || !id(value.candidate_id, 'candidate') || !id(value.related_candidate_id, 'candidate')
    || typeof value.candidate_included !== 'boolean'
    || typeof value.related_candidate_included !== 'boolean'
    || typeof value.link_review_state !== 'string'
    || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value.link_review_state)) invalidResult();
  return value;
}
function publicPublicationSummary(envelope, input) {
  const result = envelope.result;
  const authored = result?.schema === 'storylines-selected-review-publication-summary/2.0.0'
    || (result?.schema === 'storylines-selected-review-publication-summary/3.0.0'
      && Object.hasOwn(result, 'included_lawyer_facts'));
  const negative = result?.schema === 'storylines-selected-review-publication-summary/3.0.0';
  const keys = ['schema', 'analysis_snapshot_id', 'selected_review_batch_id', 'review_scope',
    'qualification_effect', 'coverage_state', 'legal_coverage_confirmation', 'absence_confirmation',
    'expected_store_version', 'expected_overlay_head_id', 'expected_active_release_id',
    'included_revisions', 'included_review_provenance', 'selected_exclusions',
    'unselected_candidates', 'relationship_outcomes', 'source_scope', 'source_gaps',
    'failed_source_unit_ids', 'prior_version', 'blockers', 'status', 'publication_confirmation_id',
    ...(authored ? ['included_lawyer_facts', 'expected_lawyer_fact_head_id'] : []),
    ...(negative ? ['negative_disclosure'] : [])];
  if (!exactKeys(result, keys)
    || (!['storylines-selected-review-publication-summary/1.0.0',
      'storylines-selected-review-publication-summary/2.0.0',
      'storylines-selected-review-publication-summary/3.0.0'].includes(result.schema))
    || result.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.selected_review_batch_id !== input.selected_review_batch_id
    || result.review_scope !== 'SELECTED_REVIEW_BATCH' || result.qualification_effect !== 'NONE'
    || result.coverage_state !== 'PARTIAL' || result.legal_coverage_confirmation !== 'NONE'
    || result.absence_confirmation !== (negative ? 'THIS_ACTION' : 'NONE')
    || !Number.isSafeInteger(result.expected_store_version) || result.expected_store_version < 0
    || (result.expected_overlay_head_id !== null
      && !id(result.expected_overlay_head_id, 'review-overlay'))
    || (result.expected_active_release_id !== null
      && !id(result.expected_active_release_id, 'storyline-release'))
    || !id(result.publication_confirmation_id, 'selected-publication-confirmation')
    || !['READY', 'BLOCKED', 'CURRENT'].includes(result.status)
    || !Array.isArray(result.included_revisions) || result.included_revisions.length > 1000
    || !Array.isArray(result.included_review_provenance)
    || result.included_review_provenance.length !== result.included_revisions.length
    || !Array.isArray(result.selected_exclusions) || result.selected_exclusions.length > 100
    || !Array.isArray(result.unselected_candidates) || result.unselected_candidates.length > 20000
    || !Array.isArray(result.relationship_outcomes) || result.relationship_outcomes.length > 20000
    || !Array.isArray(result.source_gaps) || result.source_gaps.length > 20000
    || !Array.isArray(result.failed_source_unit_ids) || result.failed_source_unit_ids.length > 20000
    || !Array.isArray(result.blockers) || result.blockers.length > 1000
    || result.blockers.some(value => typeof value !== 'string' || !/^[A-Z0-9_.:-]+$/.test(value))
    || new Set(result.blockers).size !== result.blockers.length
    || (result.status === 'BLOCKED') !== (result.blockers.length > 0)) invalidResult();
  const { publication_confirmation_id: confirmationId, ...body } = result;
  if (confirmationId !== contentId('selected-publication-confirmation', body)) invalidResult();
  let lawyerFacts;
  if (authored) {
    if (!id(result.expected_lawyer_fact_head_id, 'lawyer-authored-fact')
      || !Array.isArray(result.included_lawyer_facts) || result.included_lawyer_facts.length < 1
      || result.included_lawyer_facts.length > 1000) invalidResult();
    lawyerFacts = result.included_lawyer_facts.map(fact =>
      publicAuthoredFactMetadata(fact, envelope.analysis_snapshot_id));
    if (new Set(lawyerFacts.map(row => row.lawyer_fact_id)).size !== lawyerFacts.length
      || !lawyerFacts.some(row => row.lawyer_fact_id === result.expected_lawyer_fact_head_id)) invalidResult();
  }
  if (negative) {
    try { assertOrdinaryNegativeDisclosureProposal(result.negative_disclosure); }
    catch { invalidResult(); }
    safePublicData(result.negative_disclosure);
  }

  const includedIds = new Set();
  const includedRevisions = new Map();
  for (const fact of result.included_revisions) {
    publicationFact(fact);
    if (includedIds.has(fact.candidate_id)) invalidResult();
    includedIds.add(fact.candidate_id);
    includedRevisions.set(fact.candidate_id, fact.revision_id);
  }
  const provenanceIds = new Set();
  for (const item of result.included_review_provenance) {
    if (!exactKeys(item, ['candidate_id', 'revision_id', 'review_overlay_id'])
      || !id(item.candidate_id, 'candidate') || !revisionId(item.revision_id)
      || !id(item.review_overlay_id, 'review-overlay') || provenanceIds.has(item.candidate_id)
      || includedRevisions.get(item.candidate_id) !== item.revision_id) invalidResult();
    provenanceIds.add(item.candidate_id);
  }
  for (const collection of [result.selected_exclusions, result.unselected_candidates]) {
    const seen = new Set();
    for (const item of collection) {
      publicationExclusion(item);
      if (seen.has(item.candidate_id)) invalidResult();
      seen.add(item.candidate_id);
    }
  }
  result.relationship_outcomes.forEach(publicationRelationship);
  safePublicData(result.source_scope);
  result.source_gaps.forEach(safePublicData);
  if (result.failed_source_unit_ids.some(value => !id(value, 'source-unit'))
    || new Set(result.failed_source_unit_ids).size !== result.failed_source_unit_ids.length) invalidResult();
  if (result.prior_version !== null) {
    const prior = result.prior_version;
    if (!exactKeys(prior, ['storyline_release_id', 'reviewed_snapshot_id', 'outcomes'])
      || !id(prior.storyline_release_id, 'storyline-release')
      || !id(prior.reviewed_snapshot_id, 'reviewed-snapshot')
      || !Array.isArray(prior.outcomes) || prior.outcomes.length > 1000) invalidResult();
    const seen = new Set();
    for (const outcome of prior.outcomes) {
      if (!exactKeys(outcome, ['candidate_id', 'prior_revision_id', 'current_revision_id',
        'current_review_state', 'outcome'])
        || !id(outcome.candidate_id, 'candidate') || !revisionId(outcome.prior_revision_id)
        || !revisionId(outcome.current_revision_id)
        || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(outcome.current_review_state)
        || !['RECONFIRMED_BY_CURRENT_SELECTION', 'EXCLUDED_BY_CURRENT_DECISION',
          'REPLACED_BY_CURRENT_REVIEW', 'CARRIED_CURRENT_ACCEPTED_REVISION',
          'NEEDS_REVIEW_CHANGED_REVISION'].includes(outcome.outcome)
        || seen.has(outcome.candidate_id)) invalidResult();
      seen.add(outcome.candidate_id);
    }
  }
  return {
    publication_confirmation_id: confirmationId,
    status: result.status,
    blockers: result.blockers,
    review_scope: result.review_scope,
    qualification_effect: result.qualification_effect,
    coverage_state: result.coverage_state,
    legal_coverage_confirmation: result.legal_coverage_confirmation,
    absence_confirmation: result.absence_confirmation,
    expected_store_version: result.expected_store_version,
    expected_overlay_head_id: result.expected_overlay_head_id,
    expected_active_release_id: result.expected_active_release_id,
    included_accepted_facts: result.included_revisions,
    ...(authored ? { included_lawyer_facts: lawyerFacts,
      expected_lawyer_fact_head_id: result.expected_lawyer_fact_head_id } : {}),
    ...(negative ? { negative_disclosure: result.negative_disclosure } : {}),
    selected_exclusions: result.selected_exclusions,
    unselected_candidate_count: result.unselected_candidates.length,
    relationship_outcomes: result.relationship_outcomes,
    source_scope: result.source_scope,
    source_gaps: result.source_gaps,
    failed_source_unit_ids: result.failed_source_unit_ids,
    prior_version: result.prior_version
  };
}

function publicNegativeStatus(envelope) {
  const result = envelope.result;
  if (!exactKeys(result, ['schema', 'negative_disclosure_job_id', 'status', 'version',
    'created_at', 'updated_at'])
    || result.schema !== 'storylines-ordinary-negative-disclosure-status/1.0.0'
    || !['NOT_RUN', 'QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED']
      .includes(result.status)
    || !Number.isSafeInteger(result.version) || result.version < 0
    || (result.status === 'NOT_RUN'
      ? result.negative_disclosure_job_id !== null || result.version !== 0
        || result.created_at !== null || result.updated_at !== null
        || envelope.analysis_snapshot_id !== null
      : !NEGATIVE_JOB_ID.test(result.negative_disclosure_job_id || '')
        || !isoTime(result.created_at) || !isoTime(result.updated_at)
        || !id(envelope.analysis_snapshot_id, 'analysis-snapshot'))) invalidResult();
  return result;
}

function publicNegativePrepare(envelope) {
  const result = publicNegativeStatus(envelope);
  if (result.status === 'NOT_RUN') invalidResult();
  return result;
}

function publicNegativeResult(envelope, input) {
  const result = envelope.result;
  const processing = ['QUEUED', 'RUNNING', 'PAUSED', 'RECOVERY_REQUIRED'].includes(result?.status);
  const examined = ['HUMAN_CONFIRMATION_REQUIRED', 'DISCLOSED', 'AMBIGUOUS'].includes(result?.status);
  const validExaminedMetadata = Number.isSafeInteger(result?.examined_passage_count)
    && result.examined_passage_count >= 1 && typeof result.source_label === 'string'
    && /^[A-Z][A-Z0-9_]{0,127}$/.test(result.source_label);
  if (!exactKeys(result, ['status', 'negative_disclosure_job_id', 'negative_disclosure',
    'examined_passage_count', 'source_label'])
    || result.negative_disclosure_job_id !== input.negative_disclosure_job_id
    || !['QUEUED', 'RUNNING', 'PAUSED', 'FAILED', 'RECOVERY_REQUIRED', 'DISCLOSED', 'AMBIGUOUS',
      'HUMAN_CONFIRMATION_REQUIRED'].includes(result.status)) invalidResult();
  if (result.status === 'HUMAN_CONFIRMATION_REQUIRED') {
    try { assertOrdinaryNegativeDisclosureProposal(result.negative_disclosure); }
    catch { invalidResult(); }
    if (!validExaminedMetadata) invalidResult();
    safePublicData(result.negative_disclosure);
  } else if (result.negative_disclosure !== null
    || (processing && (result.examined_passage_count !== null || result.source_label !== null))
    || (examined && !validExaminedMetadata)
    || (result.status === 'FAILED' && !((result.examined_passage_count === null
      && result.source_label === null) || validExaminedMetadata))) invalidResult();
  return result;
}

function publicNegativeSource(envelope, input) {
  const result = envelope.result;
  if (!exactKeys(result, ['schema', 'negative_disclosure_job_id', 'source_units', 'next_cursor'])
    || result.schema !== 'storylines-ordinary-negative-disclosure-source-page/1.0.0'
    || result.negative_disclosure_job_id !== input.negative_disclosure_job_id
    || !Array.isArray(result.source_units) || result.source_units.length > input.limit
    || (result.next_cursor !== null && !id(result.next_cursor, 'source-unit'))) invalidResult();
  const seen = new Set();
  for (const unit of result.source_units) {
    if (!exactKeys(unit, ['source_unit_id', 'text']) || !id(unit.source_unit_id, 'source-unit')
      || seen.has(unit.source_unit_id) || typeof unit.text !== 'string') invalidResult();
    seen.add(unit.source_unit_id);
  }
  if (result.next_cursor !== null
    && result.next_cursor !== result.source_units.at(-1)?.source_unit_id) invalidResult();
  return result;
}

function publicNegativePublicationSummary(envelope, input) {
  const result = envelope.result;
  const keys = ['schema', 'analysis_snapshot_id', 'review_scope', 'negative_disclosure',
    'expected_store_version', 'expected_overlay_head_id', 'expected_active_release_id',
    'prior_version', 'blockers', 'status', 'publication_confirmation_id'];
  if (!exactKeys(result, keys)
    || result.schema !== 'storylines-negative-disclosure-publication-summary/1.0.0'
    || result.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.review_scope !== 'NEGATIVE_DISCLOSURE_ONLY'
    || !Number.isSafeInteger(result.expected_store_version) || result.expected_store_version < 0
    || (result.expected_overlay_head_id !== null
      && !id(result.expected_overlay_head_id, 'review-overlay'))
    || (result.expected_active_release_id !== null
      && !id(result.expected_active_release_id, 'storyline-release'))
    || !Array.isArray(result.blockers) || result.blockers.length > 1000
    || result.blockers.some(value => typeof value !== 'string' || !/^[A-Z0-9_.:-]+$/.test(value))
    || new Set(result.blockers).size !== result.blockers.length
    || !['READY', 'BLOCKED', 'CURRENT'].includes(result.status)
    || (result.status === 'BLOCKED') !== (result.blockers.length > 0)
    || !id(result.publication_confirmation_id, 'selected-publication-confirmation')) invalidResult();
  try { assertOrdinaryNegativeDisclosureProposal(result.negative_disclosure); }
  catch { invalidResult(); }
  if (result.prior_version !== null
    && (!exactKeys(result.prior_version, ['storyline_release_id', 'reviewed_snapshot_id'])
      || !id(result.prior_version.storyline_release_id, 'storyline-release')
      || !id(result.prior_version.reviewed_snapshot_id, 'reviewed-snapshot'))) invalidResult();
  const { publication_confirmation_id: confirmationId, ...body } = result;
  if (confirmationId !== contentId('selected-publication-confirmation', body)) invalidResult();
  safePublicData(result.negative_disclosure);
  return { publication_confirmation_id: confirmationId, status: result.status,
    blockers: result.blockers, review_scope: result.review_scope,
    qualification_effect: 'NONE', coverage_state: 'PARTIAL',
    legal_coverage_confirmation: 'NONE', absence_confirmation: 'THIS_ACTION',
    expected_store_version: result.expected_store_version,
    expected_overlay_head_id: result.expected_overlay_head_id,
    expected_active_release_id: result.expected_active_release_id,
    included_accepted_facts: [], selected_exclusions: [], unselected_candidate_count: 0,
    relationship_outcomes: [], source_scope: result.negative_disclosure.source_scope,
    source_gaps: [], failed_source_unit_ids: [], prior_version: result.prior_version,
    negative_disclosure: result.negative_disclosure };
}
function publicPublication(envelope, input) {
  const result = envelope.result;
  if (!exactKeys(result, ['publication_confirmation_id', 'trust_envelope_id', 'reviewed_snapshot_id',
    'storyline_release_id', 'parent_release_id', 'active_release_id', 'former_release_id',
    'published_at'])
    || result.publication_confirmation_id !== input.publication_confirmation_id
    || !id(result.trust_envelope_id, 'trust-envelope')
    || !id(result.reviewed_snapshot_id, 'reviewed-snapshot')
    || !id(result.storyline_release_id, 'storyline-release')
    || result.active_release_id !== result.storyline_release_id
    || (result.parent_release_id !== null && !id(result.parent_release_id, 'storyline-release'))
    || result.former_release_id !== result.parent_release_id || !isoTime(result.published_at)) invalidResult();
  return result;
}
function publicGroup(envelope, selected, reviewer) {
  const result = envelope.result;
  const recent = ['storylines-ordinary-selected-review-batch/1.4.0', 'storylines-ordinary-selected-review-batch/1.5.0', 'storylines-ordinary-selected-review-batch/1.6.0'].includes(result?.batch?.schema);
  const processing = recent || result?.batch?.schema === 'storylines-ordinary-selected-review-batch/1.3.0';
  const occurrence = processing || result?.batch?.schema === 'storylines-ordinary-selected-review-batch/1.2.0';
  if (!exactKeys(result, ['batch', 'store_version', 'overlay_head_id', 'replay_issues', 'items',
    ...(occurrence ? ['field_origin_comparison'] : [])])
    || !Number.isSafeInteger(result.store_version) || result.store_version < 1
    || (result.overlay_head_id !== null && !id(result.overlay_head_id, 'review-overlay'))
    || !Array.isArray(result.replay_issues) || result.replay_issues.length > 1000
    || !Array.isArray(result.items) || result.items.length < 1 || result.items.length > 100) invalidResult();
  const batch = result.batch;
  const role = occurrence || batch?.schema === 'storylines-ordinary-selected-review-batch/1.1.0';
  const batchKeys = ['schema', 'selected_review_batch_id', 'mode', 'assessment_partition',
    'qualification_effect', 'request_id', 'request_fingerprint', 'ordinary_analysis_job_id',
    'result_package_receipt_id', 'source_bundle_id', 'analysis_run_id', 'analysis_snapshot_id',
    'candidate_source_audit_id', 'reviewer_id', 'created_at', 'items'];
  if (!exactKeys(batch, [...batchKeys, ...(role ? ['role_source_selection'] : []),
    ...(processing ? ['candidate_proof_processing'] : [])])
    || (!role && batch.schema !== 'storylines-ordinary-selected-review-batch/1.0.0')
    || !id(batch.selected_review_batch_id, 'ordinary-selected-review-batch')
    || batch.ordinary_analysis_job_id !== selected.input.job_id
    || batch.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || batch.reviewer_id !== reviewer.reviewer_id
    || !['CALIBRATION', 'EXCEPTION'].includes(batch.mode)
    || batch.assessment_partition !== 'DEVELOPMENT' || batch.qualification_effect !== 'NONE'
    || !Array.isArray(batch.items) || batch.items.length !== result.items.length) invalidResult();
  if (processing && !isDeepStrictEqual(batch.candidate_proof_processing,
    { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' })) invalidResult();
  if (role) {
    const selection = batch.role_source_selection;
    if (!exactKeys(selection, ['version', 'selection_id', 'persistent_source_evidence'])
      || !(occurrence ? ['ordinary-role-source-selection/2']
        : ['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2']).includes(selection.version)
      || !id(selection.selection_id, 'role-source-retrieval')) invalidResult();
    if (selection.persistent_source_evidence !== null) {
      try { assertPersistentSourceEvidenceOption(selection.persistent_source_evidence,
        recent ? require('../storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE
          : occurrence ? REPORTED_OCCURRENCE_PROCESS_PROFILE : PROPOSAL_ORIGIN_PROCESS_PROFILE,
        recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0'); } catch { invalidResult(); }
    }
  }
  const fingerprintBody = Object.fromEntries(Object.entries(batch)
    .filter(([key]) => !['selected_review_batch_id', 'request_fingerprint', 'created_at'].includes(key)));
  const { selected_review_batch_id: batchId, ...batchBody } = batch;
  if (batchId !== contentId('ordinary-selected-review-batch', batchBody)
    || batch.request_fingerprint !== contentId('ordinary-selected-review-request', fingerprintBody)
    || typeof batch.request_id !== 'string' || !UUID.test(batch.request_id)
    || !id(batch.result_package_receipt_id, 'ordinary-analysis-result-package-receipt')
    || !id(batch.source_bundle_id, 'local-source-bundle') || !id(batch.analysis_run_id, 'analysis-run')
    || !id(batch.candidate_source_audit_id, 'candidate-source-audit')
    || typeof batch.created_at !== 'string' || !Number.isFinite(Date.parse(batch.created_at))
    || new Date(batch.created_at).toISOString() !== batch.created_at) invalidResult();
  if (selected.method === 'readBatch') {
    if (batch.selected_review_batch_id !== selected.input.selected_review_batch_id) invalidResult();
  } else if (batch.request_id !== selected.input.request_id || batch.mode !== selected.input.mode
    || !isDeepStrictEqual(batch.items.map(item => item.candidate_id).sort(),
      [...selected.input.selected_candidate_ids].sort())) invalidResult();
  const seen = new Set();
  for (let index = 0; index < result.items.length; index++) {
    const item = result.items[index];
    const original = batch.items[index];
    if (!exactKeys(original, ['candidate_id', 'selected_revision_id', 'selected_value_id', 'evidence_span_ids'])
      || !exactKeys(item, ['candidate_id', 'concept_id', 'original_selected_revision_id',
        'original_selected_value_id', 'current_displayed_revision_id', 'current_displayed_value_id',
        'current_value', 'current_evidence_span_ids', 'checked_references',
        'current_review_state', 'current_decision'])
      || !id(item.candidate_id, 'candidate') || item.candidate_id !== original.candidate_id
      || seen.has(item.candidate_id) || typeof item.concept_id !== 'string'
      || !/^[a-z][a-z0-9_.-]{0,127}$/.test(item.concept_id)
      || !id(original.selected_revision_id, 'revision')
      || item.original_selected_revision_id !== original.selected_revision_id
      || !id(original.selected_value_id, 'ordinary-draft-value')
      || item.original_selected_value_id !== original.selected_value_id
      || (!id(item.current_displayed_revision_id, 'revision')
        && !id(item.current_displayed_revision_id, 'reviewed-revision'))
      || item.current_displayed_value_id !== contentId('ordinary-draft-value', safeValue(item.current_value))
      || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
      || !evidenceIds(original.evidence_span_ids) || !evidenceIds(item.current_evidence_span_ids)
      || !Array.isArray(item.checked_references) || item.checked_references.length > 1000
      || !validateCheckedProcessReferences(item.concept_id, item.current_value,
        item.current_evidence_span_ids, item.checked_references)
      || (item.current_displayed_revision_id === item.original_selected_revision_id
        && (item.current_displayed_value_id !== item.original_selected_value_id
          || item.current_review_state !== 'PROPOSED'
          || !isDeepStrictEqual(item.current_evidence_span_ids, original.evidence_span_ids)))) invalidResult();
    if (item.current_review_state === 'PROPOSED' && item.current_decision !== null) invalidResult();
    currentDecision(item.current_decision, item.current_review_state);
    seen.add(item.candidate_id);
  }
  for (const issue of result.replay_issues) {
    if (!exactKeys(issue, ['replay_issue_id', 'source_review_overlay_id', 'source_candidate_id',
      'source_evidence_span_id', 'match_count', 'admission_lineage_match', 'reason', 'disposition',
      'source_selected_review_batch_id', 'target_selected_review_batch_id'])
      || !id(issue.replay_issue_id, 'correction-replay-issue')
      || !id(issue.source_review_overlay_id, 'review-overlay')
      || !id(issue.source_candidate_id, 'candidate')
      || !id(issue.source_evidence_span_id, 'evidence-span')
      || !Number.isSafeInteger(issue.match_count) || issue.match_count < 0
      || !replayReasonMatchesCount(issue.reason, issue.match_count)
      || typeof issue.admission_lineage_match !== 'boolean' || issue.disposition !== 'review_queue'
      || !['NO_EXACT_MATCH', 'AMBIGUOUS_MATCH', 'MATCH_OUTSIDE_SELECTED_BATCH'].includes(issue.reason)
      || !id(issue.source_selected_review_batch_id, 'ordinary-selected-review-batch')
      || issue.target_selected_review_batch_id !== batch.selected_review_batch_id) invalidResult();
  }
  if (occurrence) {
    try { require('../storylines/ordinary-field-origin-notices').assertOrdinaryFieldOriginNotices(
      result.field_origin_comparison, {batchId:batch.selected_review_batch_id,
        snapshotId:batch.analysis_snapshot_id,items:result.items}); } catch { invalidResult(); }
    if (result.field_origin_comparison.candidate_source_audit_id !== batch.candidate_source_audit_id) invalidResult();
  }
  return { selected_review_batch_id: batch.selected_review_batch_id,
    mode: batch.mode, assessment_partition: batch.assessment_partition,
    qualification_effect: batch.qualification_effect, store_version: result.store_version,
    overlay_head_id: result.overlay_head_id, replay_issues: result.replay_issues, items: result.items,
    ...(occurrence ? {field_origin_comparison:result.field_origin_comparison} : {}) };
}

function publicDecision(envelope, input, reviewer) {
  const result = envelope.result;
  const replacement = input.revision_intent === 'REPLACE_TERMINAL';
  if (!exactKeys(result, ['decision_request_id', 'selected_review_batch_id', 'candidate_id',
    ...(replacement ? ['reconsideration_overlay'] : []), 'overlay'])
    || result.decision_request_id !== input.decision_request_id
    || result.selected_review_batch_id !== input.selected_review_batch_id
    || result.candidate_id !== input.candidate_id) invalidResult();
  const overlay = result.overlay;
  const reconsideration = replacement ? result.reconsideration_overlay : null;
  const keys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id', 'occurrence_id',
    'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id', 'evidence_span_ids', 'admission_set_id',
    'previous_overlay_head_id', 'decision', 'reviewed_value', 'reviewer_id', 'reviewed_at', 'reason',
    'replay_key', 'review_state'];
  if (!exactKeys(overlay, keys)) invalidResult();
  const reviewState = input.decision === 'DEFER' ? 'DEFERRED'
    : input.decision === 'REJECT' ? 'REJECTED' : 'ACCEPTED';
  if (overlay.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || overlay.candidate_id !== input.candidate_id || overlay.reviewer_id !== reviewer.reviewer_id
    || overlay.prior_revision_id !== input.expected_displayed_revision_id
    || overlay.previous_overlay_head_id !== (replacement
      ? reconsideration?.review_overlay_id : input.expected_overlay_head_id)
    || overlay.decision !== input.decision || overlay.reason !== input.reason
    || overlay.review_state !== reviewState || !evidenceIds(overlay.evidence_span_ids)
    || !id(overlay.occurrence_id, 'occurrence') || typeof overlay.admission_set_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(overlay.admission_set_id)
    || !id(overlay.evidence_span_id, 'evidence-span')
    || !overlay.evidence_span_ids.includes(overlay.evidence_span_id)
    || typeof overlay.reviewed_at !== 'string' || !Number.isFinite(Date.parse(overlay.reviewed_at))
    || new Date(overlay.reviewed_at).toISOString() !== overlay.reviewed_at) invalidResult();
  const replay = overlay.replay_key;
  if (!exactKeys(replay, ['evidence_span_id', 'admission_set_id', 'occurrence_context'])
    || replay.evidence_span_id !== overlay.evidence_span_id
    || replay.admission_set_id !== overlay.admission_set_id
    || !exactKeys(replay.occurrence_context,
      ['concept_id', 'relevant_actors', 'event_anchor', 'document_context'])) invalidResult();
  const context = replay.occurrence_context;
  if (typeof context.concept_id !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(context.concept_id)
    || !context.relevant_actors || typeof context.relevant_actors !== 'object' || Array.isArray(context.relevant_actors)
    || !exactKeys(context.document_context, ['document_id', 'source_unit_id'])
    || typeof context.document_context.document_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(context.document_context.document_id)
    || !id(context.document_context.source_unit_id, 'source-unit')) invalidResult();
  safeValue(overlay.reviewed_value);
  if (input.decision === 'EDIT'
    ? !isDeepStrictEqual(overlay.reviewed_value, input.edited_value)
    : contentId('ordinary-draft-value', overlay.reviewed_value) !== input.expected_displayed_value_id) invalidResult();
  const { review_overlay_id: overlayId, review_state: omittedState, ...body } = overlay;
  void omittedState;
  const revision = { occurrence_id: overlay.occurrence_id, prior_revision_id: overlay.prior_revision_id,
    value: overlay.reviewed_value, evidence_span_id: overlay.evidence_span_id,
    evidence_span_ids: overlay.evidence_span_ids, review_state: overlay.review_state,
    reviewer_id: overlay.reviewer_id, reviewed_at: overlay.reviewed_at, reason: overlay.reason };
  if (overlayId !== contentId('review-overlay', body)
    || overlay.reviewed_revision_id !== contentId('reviewed-revision', revision)) invalidResult();
  let publicReconsideration = null;
  if (replacement) {
    const reconsiderationKeys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id',
      'occurrence_id', 'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id',
      'admission_set_id', 'previous_overlay_head_id', 'decision', 'review_state', 'reviewed_value',
      'reviewer_id', 'reviewed_at', 'reason', 'reconsidered_review_overlay_id', 'replay_key'];
    if (!exactKeys(reconsideration, reconsiderationKeys)
      || reconsideration.analysis_snapshot_id !== envelope.analysis_snapshot_id
      || reconsideration.candidate_id !== input.candidate_id
      || reconsideration.occurrence_id !== overlay.occurrence_id
      || reconsideration.prior_revision_id !== input.expected_displayed_revision_id
      || reconsideration.reviewed_revision_id !== input.expected_displayed_revision_id
      || reconsideration.evidence_span_id !== overlay.evidence_span_id
      || reconsideration.admission_set_id !== overlay.admission_set_id
      || reconsideration.previous_overlay_head_id !== input.expected_overlay_head_id
      || reconsideration.decision !== 'RECONSIDER' || reconsideration.review_state !== 'PROPOSED'
      || reconsideration.reviewer_id !== reviewer.reviewer_id
      || reconsideration.reviewed_at !== overlay.reviewed_at
      || reconsideration.reason !== 'Replaced by a later explicit selected-review decision.'
      || !id(reconsideration.reconsidered_review_overlay_id, 'review-overlay')
      || [reconsideration.review_overlay_id, overlay.review_overlay_id]
        .includes(reconsideration.reconsidered_review_overlay_id)
      || (input.decision !== 'EDIT'
        && !isDeepStrictEqual(reconsideration.reviewed_value, overlay.reviewed_value))
      || !isDeepStrictEqual(reconsideration.replay_key, overlay.replay_key)) invalidResult();
    safeValue(reconsideration.reviewed_value);
    const { review_overlay_id: reconsiderationId, ...reconsiderationBody } = reconsideration;
    if (reconsiderationId !== contentId('review-overlay', reconsiderationBody)
      || contentId('ordinary-draft-value', reconsideration.reviewed_value)
        !== input.expected_displayed_value_id) invalidResult();
    publicReconsideration = {
      review_overlay_id: reconsideration.review_overlay_id,
      reviewed_revision_id: reconsideration.reviewed_revision_id,
      review_state: reconsideration.review_state,
      decision: reconsideration.decision,
      reviewed_at: reconsideration.reviewed_at,
      reason: reconsideration.reason,
      reconsidered_review_overlay_id: reconsideration.reconsidered_review_overlay_id
    };
  }
  return { decision_request_id: result.decision_request_id,
    selected_review_batch_id: result.selected_review_batch_id, candidate_id: result.candidate_id,
    ...(replacement ? { reconsideration_overlay: publicReconsideration } : {}),
    overlay: { review_overlay_id: overlay.review_overlay_id, reviewed_revision_id: overlay.reviewed_revision_id,
      review_state: overlay.review_state, decision: overlay.decision, reviewed_value: overlay.reviewed_value,
      evidence_span_ids: overlay.evidence_span_ids, reviewed_at: overlay.reviewed_at, reason: overlay.reason } };
}

function createOrdinarySelectedReviewHandler({ env = process.env,
  runtimeProvider = () => require('./ordinary-selected-review-runtime').createOrdinarySelectedReviewRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      const reviewer = authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(405, 'method_not_allowed');
      }
      let selected;
      if (req.method === 'GET') {
        try { selected = readInput(req.query ?? {}); }
        catch { return reject(400, 'invalid_request'); }
      } else {
        assertSameOriginWrite(req);
        if (typeof req.headers?.['content-type'] !== 'string'
          || !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(req.headers['content-type'])) {
          return reject(415, 'json_required');
        }
        try {
          if (!exactKeys(copyData(req.query ?? {}), [])) throw new Error('INVALID_DATA');
          selected = writeInput(req.body);
        } catch { return reject(400, 'invalid_request'); }
      }
      const runtime = await runtimeProvider();
      const result = copyData(await runtime[selected.method](selected.input, reviewer),
        MAX_INTERNAL_RESULT_BYTES);
      if (exactKeys(result, ['state']) && result.state === 'NOT_FOUND') return reject(404, 'analysis_not_found');
      if (selected.method === 'getNegativeDisclosureStatus') {
        if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
          && result.ordinary_analysis_job_id === selected.input.job_id
          && result.state === 'UNAVAILABLE' && result.analysis_snapshot_id === null
          && result.result === null) return res.status(200).json(result);
        if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
          && result.state === 'READY' && result.ordinary_analysis_job_id === selected.input.job_id) {
          return res.status(200).json(copyData({ ...result,
            result: publicNegativeStatus(result) }));
        }
        return reject(503, 'selected_review_unavailable');
      }
      const expectedJobIds = selected.method === 'replayCorrection'
        ? [selected.input.source_job_id, selected.input.target_job_id] : [selected.input.job_id];
      if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
        && result.state === 'PENDING' && expectedJobIds.includes(result.ordinary_analysis_job_id)
        && ((result.reason === 'RESULT_NOT_DELIVERED' && result.analysis_status === 'READY')
          || (result.reason === 'ANALYSIS_NOT_READY'
            && ['QUEUED', 'RUNNING', 'PAUSED', 'RECOVERY_REQUIRED', 'FAILED'].includes(result.analysis_status)))) {
        return res.status(202).json(result);
      }
      const expectedJobId = expectedJobIds.at(-1);
      if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
        && result.state === 'READY' && result.ordinary_analysis_job_id === expectedJobId
        && id(result.analysis_snapshot_id, 'analysis-snapshot')) {
        const publicResult = selected.method === 'readAuthoringWorkspace'
          ? publicAuthoringSource(result, selected)
          : selected.method === 'appendLawyerAuthoredFact'
          ? publicLawyerFact(result, selected.input, reviewer)
          : selected.method === 'replayCorrection'
          ? publicReplay(result, selected.input, reviewer)
          : selected.method === 'appendDecision'
          ? publicDecision(result, selected.input, reviewer)
          : selected.method === 'getPublicationSummary'
            ? publicPublicationSummary(result, selected.input)
            : selected.method === 'getNegativeDisclosurePublicationSummary'
              ? publicNegativePublicationSummary(result, selected.input)
              : selected.method === 'readNegativeDisclosureResult'
                ? publicNegativeResult(result, selected.input)
                : selected.method === 'readNegativeDisclosureSource'
                  ? publicNegativeSource(result, selected.input)
                  : ['prepareNegativeDisclosure', 'retryNegativeDisclosure']
                    .includes(selected.method)
                    ? publicNegativePrepare(result)
                    : ['publishReviewedVersion', 'publishNegativeDisclosureReviewedVersion']
                      .includes(selected.method)
              ? publicPublication(result, selected.input)
              : selected.method === 'listReviewGroups' ? publicGroupList(result)
                : publicGroup(result, selected, reviewer);
        return res.status(200).json(copyData({ ...result, result: publicResult }));
      }
      return reject(503, 'selected_review_unavailable');
    } catch (error) {
      if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      if (error?.message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(403, 'cross_origin_forbidden');
      if (['LAWYER_FACT_STALE_HEAD', 'LAWYER_FACT_SOURCE_BINDING_INVALID',
        'LAWYER_FACT_PRIOR_BINDING_INVALID', 'CANDIDATE_RECLASSIFIED_BY_LAWYER_FACT']
        .includes(error?.message)) return reject(409, 'review_changed');
      if (error?.message === 'LAWYER_FACT_REQUEST_CONFLICT') return reject(409, 'request_conflict');
      if (['LAWYER_FACT_INPUT_INVALID', 'LAWYER_FACT_VALUE_INVALID', 'LAWYER_FACT_EVIDENCE_INVALID',
        'LAWYER_FACT_EVIDENCE_CHANGE_REFUSED', 'LAWYER_FACT_DUPLICATE_OCCURRENCE',
        'LAWYER_FACT_SOURCE_SCOPE_INVALID', 'PHASE1B_REVIEW_SCOPE_EXCEEDED']
        .includes(error?.message)) return reject(422, 'fact_not_accepted');
      if (['STALE_OVERLAY_HEAD', 'PHASE1B_STORE_STALE_VERSION', 'SELECTED_REVIEW_DISPLAY_MISMATCH',
        'REVIEW_ITEM_ALREADY_DECIDED', 'SELECTED_REVIEW_REPLACEMENT_NOT_AVAILABLE',
        'STALE_ACTIVE_RELEASE', 'SELECTED_PUBLICATION_CONFIRMATION_MISMATCH',
        'SELECTED_REVIEW_BATCH_CURSOR_INVALID',
        'ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_SOURCE_CURSOR_INVALID']
        .includes(error?.message)) {
        return reject(409, 'review_changed');
      }
      if (['SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT', 'SELECTED_REVIEW_BATCH_REQUEST_CONFLICT',
        'SELECTED_PUBLICATION_IDEMPOTENCY_CONFLICT', 'NEGATIVE_PUBLICATION_IDEMPOTENCY_CONFLICT',
        'SELECTED_CORRECTION_REPLAY_IDEMPOTENCY_CONFLICT']
        .includes(error?.message)) return reject(409, 'request_conflict');
      if (error?.message?.startsWith('SELECTED_PUBLICATION_NOT_AVAILABLE:')) {
        return reject(409, 'publication_not_ready');
      }
      if (['ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_NOT_PUBLISHABLE',
        'ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_NOT_READY']
        .includes(error?.message)) return reject(409, 'publication_not_ready');
      if (error?.message === 'SELECTED_REVIEW_BATCH_OVERLAP') return reject(409, 'selection_conflict');
      if (['SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH', 'SELECTED_REVIEW_BATCH_NOT_FOUND',
        'SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND',
        'ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_NOT_FOUND']
        .includes(error?.message)) return reject(404, 'review_not_found');
      return reject(503, 'selected_review_unavailable');
    }
  };
}

module.exports = { createOrdinarySelectedReviewHandler };
