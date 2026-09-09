const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { analyseRevisionLineage, revisionParents } = require('./revision-lineage');
const { createRevisionId } = require('./phase1a-analysis');
const { PROCESS_EXTRACTION_PROFILE } = require('./phase1c-process-profile');
const {
  getProcessProfileDefinition,
  isProcessProfileFamily: isProcessProfile,
  isKnownProcessConceptForProfile,
  validateProcessValueForProfile
} = require('./process-profile-runtime');
const { projectCandidateSourceAuditForReview } = require('./phase1c-source-audit-review');
const { assertSelectedReviewBatch } = require('./ordinary-selected-review-batch');
const { assertStorylineReleaseEntry } = require('./read-scope');
const { projectReferenceFollowupForPublic, verifyReferenceFollowupResult }
  = require('./phase1c-child-workspace');
const REVIEWABLE_CONCEPTS = new Set([
  'bid.proposal',
  'bid.announcement_basis',
  'bid.post_date_willingness',
  'bid.relative_order',
  ...Object.keys(PROCESS_EXTRACTION_PROFILE.concepts)
]);
const SELECTED_DECISION_REQUEST_SCHEMA = 'storylines-ordinary-selected-review-decision-request/1.0.0';
const SELECTED_DECISION_OPERATION_SCHEMA = 'storylines-ordinary-selected-review-decision-operation/1.0.0';
const SELECTED_REPLACEMENT_REQUEST_SCHEMA = 'storylines-ordinary-selected-review-decision-request/2.0.0';
const SELECTED_REPLACEMENT_OPERATION_SCHEMA = 'storylines-ordinary-selected-review-decision-operation/2.0.0';
const SELECTED_REPLAY_OPERATION_SCHEMA = 'storylines-ordinary-selected-review-correction-replay-operation/1.0.0';
const SELECTED_REPLACEMENT_REASON = 'Replaced by a later explicit selected-review decision.';
const SELECTED_PUBLICATION_SUMMARY_SCHEMA = 'storylines-selected-review-publication-summary/1.0.0';
const SELECTED_PUBLICATION_OPERATION_SCHEMA = 'storylines-selected-review-publication-operation/1.0.0';
const SELECTED_REVIEW_PROVENANCE_SCHEMA = 'storylines-selected-review-provenance/1.0.0';
const SELECTED_HUMAN_REVIEW_SCOPE_SCHEMA = 'storylines-selected-human-review-scope/1.0.0';
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SELECTED_REPLAY_IDS = Object.freeze({
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  batch: /^ordinary-selected-review-batch:[a-f0-9]{64}$/,
  overlay: /^review-overlay:[a-f0-9]{64}$/,
  candidate: /^candidate:[a-f0-9]{64}$/,
  occurrence: /^occurrence:[a-f0-9]{64}$/,
  evidence: /^evidence-span:[a-f0-9]{64}$/
});

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function isReviewableConcept(snapshot, conceptId) {
  return isProcessProfile(snapshot.extraction_profile)
    ? isKnownProcessConceptForProfile(snapshot.extraction_profile, conceptId)
    : REVIEWABLE_CONCEPTS.has(conceptId);
}

function requiredString(value, name) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(`${name} is required`);
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertPlainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
    return;
  }
  if (typeof value !== 'object' || seen.has(value)) {
    throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) {
    throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
  }
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== 'string'
    || descriptors[key].get || descriptors[key].set
    || (descriptors[key].enumerable !== true && !(Array.isArray(value) && key === 'length')))) {
    throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
  }
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
      throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
    }
  }
  for (const descriptor of Object.values(descriptors)) {
    if (descriptor.enumerable) assertPlainData(descriptor.value, seen);
  }
  seen.delete(value);
}

function closedSelectedDecisionInput(input) {
  assertPlainData(input);
  const replacement = input?.revision_intent === 'REPLACE_TERMINAL';
  const keys = ['analysis_snapshot_id', 'selected_review_batch_id', 'candidate_id',
    'decision_request_id', 'expected_displayed_revision_id', 'expected_displayed_value_id',
    'decision', 'expected_overlay_head_id', 'reviewer_id', 'reason',
    ...(replacement ? ['revision_intent'] : []),
    ...(input?.decision === 'EDIT' ? ['edited_value'] : [])];
  if (!exactKeys(input, keys) || !UUID_V4.test(input.decision_request_id || '')
    || (input.expected_overlay_head_id !== null
      && (typeof input.expected_overlay_head_id !== 'string'
        || input.expected_overlay_head_id.length === 0))
    || (input.decision === 'EDIT' && (input.edited_value == null
      || typeof input.edited_value !== 'object' || Array.isArray(input.edited_value)))) {
    throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
  }
  for (const field of ['analysis_snapshot_id', 'selected_review_batch_id', 'candidate_id',
    'expected_displayed_revision_id', 'expected_displayed_value_id', 'decision', 'reviewer_id', 'reason']) {
    try { requiredString(input[field], field); } catch { throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID'); }
  }
  if (!['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(input.decision)) {
    throw new Error('SELECTED_REVIEW_DECISION_INPUT_INVALID');
  }
  return clone(input);
}

function closedSelectedBatchReadInput(input) {
  assertPlainData(input);
  const keys = ['analysis_snapshot_id', 'selected_review_batch_id', 'reviewer_id'];
  if (!exactKeys(input, keys)) throw new Error('SELECTED_REVIEW_BATCH_READ_INPUT_INVALID');
  for (const field of keys) {
    try { requiredString(input[field], field); } catch { throw new Error('SELECTED_REVIEW_BATCH_READ_INPUT_INVALID'); }
  }
  return clone(input);
}

function closedSelectedBatchListInput(input) {
  assertPlainData(input);
  const keys = ['analysis_snapshot_id', 'reviewer_id', 'after_selected_review_batch_id', 'limit'];
  if (!exactKeys(input, keys) || !Number.isSafeInteger(input.limit)
    || input.limit < 1 || input.limit > 10
    || (input.after_selected_review_batch_id !== null
      && (typeof input.after_selected_review_batch_id !== 'string'
        || input.after_selected_review_batch_id.length === 0))) {
    throw new Error('SELECTED_REVIEW_BATCH_LIST_INPUT_INVALID');
  }
  for (const field of ['analysis_snapshot_id', 'reviewer_id']) {
    try { requiredString(input[field], field); } catch {
      throw new Error('SELECTED_REVIEW_BATCH_LIST_INPUT_INVALID');
    }
  }
  return clone(input);
}

function closedSelectedReplayInput(input) {
  assertPlainData(input);
  const keys = ['source_analysis_snapshot_id', 'target_analysis_snapshot_id',
    'source_selected_review_batch_id', 'target_selected_review_batch_id',
    'source_review_overlay_id', 'replay_request_id', 'expected_source_overlay_head_id',
    'expected_target_overlay_head_id'];
  if (!exactKeys(input, keys) || !UUID_V4.test(input.replay_request_id || '')) {
    throw new Error('SELECTED_CORRECTION_REPLAY_INPUT_INVALID');
  }
  if (!SELECTED_REPLAY_IDS.snapshot.test(input.source_analysis_snapshot_id)
    || !SELECTED_REPLAY_IDS.snapshot.test(input.target_analysis_snapshot_id)
    || !SELECTED_REPLAY_IDS.batch.test(input.source_selected_review_batch_id)
    || !SELECTED_REPLAY_IDS.batch.test(input.target_selected_review_batch_id)
    || !SELECTED_REPLAY_IDS.overlay.test(input.source_review_overlay_id)
    || (input.expected_source_overlay_head_id !== null
      && !SELECTED_REPLAY_IDS.overlay.test(input.expected_source_overlay_head_id))
    || (input.expected_target_overlay_head_id !== null
      && !SELECTED_REPLAY_IDS.overlay.test(input.expected_target_overlay_head_id))) {
    throw new Error('SELECTED_CORRECTION_REPLAY_INPUT_INVALID');
  }
  for (const field of keys.slice(0, 6)) {
    try { requiredString(input[field], field); } catch {
      throw new Error('SELECTED_CORRECTION_REPLAY_INPUT_INVALID');
    }
  }
  for (const field of ['expected_source_overlay_head_id', 'expected_target_overlay_head_id']) {
    if (input[field] !== null && (typeof input[field] !== 'string' || input[field].length === 0)) {
      throw new Error('SELECTED_CORRECTION_REPLAY_INPUT_INVALID');
    }
  }
  if (input.source_analysis_snapshot_id === input.target_analysis_snapshot_id) {
    throw new Error('SELECTED_CORRECTION_REPLAY_DISTINCT_WORKSPACES_REQUIRED');
  }
  return clone(input);
}

function assertSelectedReplayIssue(issue, requestFingerprint) {
  const keys = ['replay_issue_id', 'source_review_overlay_id', 'source_candidate_id',
    'source_occurrence_id', 'source_evidence_span_id', 'target_analysis_snapshot_id',
    'match_count', 'admission_lineage_match', 'reason', 'disposition', 'replay_request_id',
    'request_fingerprint', 'source_selected_review_batch_id', 'target_selected_review_batch_id'];
  const { replay_issue_id: issueId, ...body } = issue || {};
  if (!exactKeys(issue, keys) || !UUID_V4.test(issue.replay_request_id || '')
    || ['source_review_overlay_id', 'source_candidate_id', 'source_occurrence_id',
      'source_evidence_span_id', 'target_analysis_snapshot_id',
      'source_selected_review_batch_id', 'target_selected_review_batch_id']
      .some(field => typeof issue[field] !== 'string' || issue[field].length === 0)
    || !SELECTED_REPLAY_IDS.overlay.test(issue.source_review_overlay_id)
    || !SELECTED_REPLAY_IDS.candidate.test(issue.source_candidate_id)
    || !SELECTED_REPLAY_IDS.occurrence.test(issue.source_occurrence_id)
    || !SELECTED_REPLAY_IDS.evidence.test(issue.source_evidence_span_id)
    || !SELECTED_REPLAY_IDS.snapshot.test(issue.target_analysis_snapshot_id)
    || !SELECTED_REPLAY_IDS.batch.test(issue.source_selected_review_batch_id)
    || !SELECTED_REPLAY_IDS.batch.test(issue.target_selected_review_batch_id)
    || !Number.isSafeInteger(issue.match_count) || issue.match_count < 0
    || typeof issue.admission_lineage_match !== 'boolean'
    || !['NO_EXACT_MATCH', 'AMBIGUOUS_MATCH', 'MATCH_OUTSIDE_SELECTED_BATCH'].includes(issue.reason)
    || issue.reason !== (issue.match_count === 0 ? 'NO_EXACT_MATCH'
      : issue.match_count > 1 ? 'AMBIGUOUS_MATCH' : 'MATCH_OUTSIDE_SELECTED_BATCH')
    || issue.disposition !== 'review_queue'
    || issue.request_fingerprint !== requestFingerprint
    || issueId !== contentId('correction-replay-issue', body)) {
    throw new Error('SELECTED_CORRECTION_REPLAY_IDEMPOTENCY_CONFLICT');
  }
  return issue;
}

function candidateRecords(snapshot, candidateId) {
  const candidate = snapshot.candidates.find((row) => row.candidate_id === candidateId);
  if (!candidate) throw new Error('REVIEW_CANDIDATE_NOT_FOUND');
  const revisions = snapshot.revisions.filter((row) => row.candidate_id === candidateId);
  let lineage;
  try { lineage = analyseRevisionLineage(revisions, candidateId); } catch {
    throw new Error('REVIEW_CANDIDATE_LINEAGE_MISSING');
  }
  const { leaves } = lineage;
  const base = lineage.bases[0];
  const clarificationState = leaves.length > 1 ? 'AMBIGUOUS'
    : revisionParents(leaves[0]).length ? 'UNIQUE' : 'NONE';
  const revision = leaves.length === 1 ? leaves[0] : base;
  const occurrence = revision && snapshot.occurrences.find((row) => row.occurrence_id === revision.occurrence_id);
  if (!revision || !occurrence) throw new Error('REVIEW_CANDIDATE_LINEAGE_MISSING');
  return { candidate, occurrence, revision, clarificationState,
    clarificationOptions: clarificationState === 'AMBIGUOUS' ? leaves.map(clone) : [] };
}

function currentOverlay(state, candidateId) {
  return [...state.review_overlays].reverse().find((row) => row.candidate_id === candidateId) || null;
}

function currentFinding(state, candidateId) {
  const records = candidateRecords(state.analysis_snapshot, candidateId);
  const overlay = currentOverlay(state, candidateId);
  const proposedValue = records.revision.proposed_value || records.candidate.value;
  const evidenceSpanIds = [...new Set([
    ...(records.revision.evidence_span_ids
      || [records.revision.evidence_span_id || records.candidate.evidence.evidence_span_id]),
    records.candidate.evidence.evidence_span_id,
    ...(records.candidate.supporting_evidence || []).map((evidence) => evidence.evidence_span_id)
  ].filter(Boolean))].sort();
  return {
    ...records,
    overlay,
    reviewState: overlay?.review_state || records.candidate.review_state,
    value: clone(overlay?.reviewed_value || proposedValue),
    revisionId: overlay?.reviewed_revision_id || records.revision.revision_id,
    evidenceSpanIds: clone(overlay?.evidence_span_ids || evidenceSpanIds),
    reviewBlockers: records.clarificationState === 'AMBIGUOUS' ? ['COMPETING_CLARIFICATIONS'] : []
  };
}

function selectedReviewBatchIndex(state) {
  const batches = state.selected_review_batches;
  if (!Array.isArray(batches)) throw new Error('SELECTED_REVIEW_BATCH_NOT_FOUND');
  const owners = new Map();
  const batchesById = new Map();
  for (const saved of batches) {
    const batch = assertSelectedReviewBatch(saved, state.analysis_snapshot);
    if (batchesById.has(batch.selected_review_batch_id)) {
      throw new Error('SELECTED_REVIEW_BATCH_ID_DUPLICATE');
    }
    batchesById.set(batch.selected_review_batch_id, batch);
    for (const item of batch.items) {
      if (owners.has(item.candidate_id)) {
        throw new Error('SELECTED_REVIEW_BATCH_CANDIDATE_OWNERSHIP_CONFLICT');
      }
      owners.set(item.candidate_id, { batch, item });
    }
  }
  return { batchesById, owners };
}

function selectedBatchContext(state, selectedBatchId, reviewerId, index = selectedReviewBatchIndex(state)) {
  const selectedBatch = index.batchesById.get(selectedBatchId);
  if (!selectedBatch) throw new Error('SELECTED_REVIEW_BATCH_NOT_FOUND');
  if (selectedBatch.reviewer_id !== reviewerId) {
    throw new Error('SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH');
  }
  return { batch: selectedBatch, index };
}

function assertSelectedReconsiderationOverlay(state, selectedBatch, item, candidate, occurrence, overlay) {
  const keys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id', 'occurrence_id',
    'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id', 'admission_set_id',
    'previous_overlay_head_id', 'decision', 'review_state', 'reviewed_value', 'reviewer_id',
    'reviewed_at', 'reason', 'reconsidered_review_overlay_id', 'replay_key'];
  const matches = state.review_overlays.filter(row => row.review_overlay_id === overlay?.review_overlay_id);
  const overlayIndex = state.review_overlays.indexOf(overlay);
  const immediatePrior = state.review_overlays.slice(0, overlayIndex).reverse()
    .find(row => row.candidate_id === item.candidate_id) || null;
  const target = state.review_overlays.find(row => row.review_overlay_id
    === overlay?.reconsidered_review_overlay_id);
  const following = state.review_overlays[overlayIndex + 1] || null;
  const replacementOperation = Object.values(state.selected_review_decision_operations || {})
    .find(operation => operation?.schema === SELECTED_REPLACEMENT_OPERATION_SCHEMA
      && operation.reconsideration_overlay_id === overlay?.review_overlay_id);
  const acceptedReplacement = target?.review_state === 'ACCEPTED'
    && replacementOperation?.selected_review_batch_id === selectedBatch.selected_review_batch_id
    && replacementOperation.candidate_id === item.candidate_id
    && replacementOperation.review_overlay_id === following?.review_overlay_id
    && following?.previous_overlay_head_id === overlay?.review_overlay_id;
  const expectedPreviousHead = overlayIndex > 0
    ? state.review_overlays[overlayIndex - 1].review_overlay_id : null;
  const expectedReplayKey = {
    evidence_span_id: candidate.evidence.evidence_span_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    occurrence_context: occurrenceContext(occurrence)
  };
  const { review_overlay_id: overlayId, ...body } = overlay || {};
  if (!exactKeys(overlay, keys) || matches.length !== 1 || overlayIndex < 0
    || overlayId !== contentId('review-overlay', body)
    || overlay.decision !== 'RECONSIDER' || overlay.review_state !== 'PROPOSED'
    || typeof overlay.reviewed_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(overlay.reviewed_at)
    || typeof overlay.reason !== 'string' || overlay.reason.length === 0
    || target !== immediatePrior || !target
    || (!['REJECTED', 'DEFERRED'].includes(target.review_state) && !acceptedReplacement)
    || overlay.analysis_snapshot_id !== state.analysis_snapshot.analysis_snapshot_id
    || overlay.candidate_id !== item.candidate_id || target.candidate_id !== item.candidate_id
    || overlay.occurrence_id !== occurrence.occurrence_id || target.occurrence_id !== occurrence.occurrence_id
    || overlay.prior_revision_id !== target.reviewed_revision_id
    || overlay.reviewed_revision_id !== target.reviewed_revision_id
    || !isDeepStrictEqual(overlay.reviewed_value, target.reviewed_value)
    || overlay.evidence_span_id !== candidate.evidence.evidence_span_id
    || overlay.admission_set_id !== state.analysis_snapshot.admission_set_id
    || (overlay.previous_overlay_head_id ?? null) !== expectedPreviousHead
    || overlay.reviewer_id !== selectedBatch.reviewer_id
    || !isDeepStrictEqual(overlay.replay_key, expectedReplayKey)) {
    throw new Error('SELECTED_REVIEW_BATCH_OVERLAY_CHAIN_INVALID');
  }
}

function selectedItemFinding(state, selectedBatch, item, overlay = currentOverlay(state, item.candidate_id)) {
  const owned = selectedBatch.items.find(row => row.candidate_id === item.candidate_id);
  if (!owned || !isDeepStrictEqual(owned, item)) {
    throw new Error('SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND');
  }
  const candidate = state.analysis_snapshot.candidates
    .find(row => row.candidate_id === item.candidate_id);
  let lineage;
  try { lineage = analyseRevisionLineage(state.analysis_snapshot.revisions, item.candidate_id); } catch {
    throw new Error('SELECTED_REVIEW_BATCH_BASE_MISMATCH');
  }
  const revision = lineage.bases[0];
  if (!candidate || !revision
    || revision.revision_id !== item.selected_revision_id
    || revision.revision_id !== createRevisionId(candidate, revision.occurrence_id)
    || contentId('ordinary-draft-value', candidate.value) !== item.selected_value_id) {
    throw new Error('SELECTED_REVIEW_BATCH_BASE_MISMATCH');
  }
  const occurrence = state.analysis_snapshot.occurrences
    .find(row => row.occurrence_id === revision.occurrence_id);
  if (!occurrence) throw new Error('SELECTED_REVIEW_BATCH_BASE_MISMATCH');
  if (overlay && overlay.occurrence_id !== occurrence.occurrence_id) {
    throw new Error('SELECTED_REVIEW_BATCH_OVERLAY_CHAIN_INVALID');
  }
  if (overlay?.review_state === 'PROPOSED') {
    assertSelectedReconsiderationOverlay(state, selectedBatch, item, candidate, occurrence, overlay);
  }
  const value = clone(overlay?.reviewed_value || revision.proposed_value);
  const revisionId = overlay?.reviewed_revision_id || revision.revision_id;
  return {
    candidate,
    occurrence,
    revision,
    clarificationState: 'SELECTED_BASE',
    clarificationOptions: [],
    overlay,
    reviewState: overlay?.review_state || candidate.review_state,
    value,
    revisionId,
    evidenceSpanIds: clone(overlay?.evidence_span_ids || item.evidence_span_ids),
    reviewBlockers: []
  };
}

function selectedBatchFinding(state, input) {
  const { batch, index } = selectedBatchContext(state, input.selected_review_batch_id, input.reviewer_id);
  const owned = index.owners.get(input.candidate_id);
  if (!owned || owned.batch.selected_review_batch_id !== batch.selected_review_batch_id) {
    throw new Error('SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND');
  }
  const finding = selectedItemFinding(state, batch, owned.item);
  if (input.expected_displayed_revision_id !== finding.revisionId
    || input.expected_displayed_value_id !== contentId('ordinary-draft-value', finding.value)) {
    throw new Error('SELECTED_REVIEW_DISPLAY_MISMATCH');
  }
  return finding;
}

function assertOverlayIdentity(overlay) {
  if (!overlay || typeof overlay !== 'object' || Array.isArray(overlay)) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  const { review_overlay_id: overlayId, review_state: omittedState, ...body } = overlay;
  void omittedState;
  if (typeof overlayId !== 'string' || overlayId !== contentId('review-overlay', body)) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
}

function selectedDecisionRequestBody(input, batch) {
  return {
    schema: input.revision_intent === 'REPLACE_TERMINAL'
      ? SELECTED_REPLACEMENT_REQUEST_SCHEMA : SELECTED_DECISION_REQUEST_SCHEMA,
    ordinary_analysis_job_id: batch.ordinary_analysis_job_id,
    analysis_snapshot_id: input.analysis_snapshot_id,
    selected_review_batch_id: input.selected_review_batch_id,
    candidate_id: input.candidate_id,
    expected_displayed_revision_id: input.expected_displayed_revision_id,
    expected_displayed_value_id: input.expected_displayed_value_id,
    expected_overlay_head_id: input.expected_overlay_head_id,
    ...(input.revision_intent === 'REPLACE_TERMINAL'
      ? { revision_intent: input.revision_intent } : {}),
    decision: input.decision,
    reason: input.reason,
    edited_value: input.decision === 'EDIT' ? clone(input.edited_value) : null,
    reviewer_id: input.reviewer_id
  };
}

function selectedDecisionRequestFingerprint(input, batch) {
  return contentId('ordinary-selected-review-decision-request',
    selectedDecisionRequestBody(input, batch));
}

function buildSelectedDecisionOperation(input, batch, overlay, requestFingerprint,
  reconsiderationOverlay = null) {
  const body = {
    schema: reconsiderationOverlay
      ? SELECTED_REPLACEMENT_OPERATION_SCHEMA : SELECTED_DECISION_OPERATION_SCHEMA,
    decision_request_id: input.decision_request_id,
    request_fingerprint: requestFingerprint,
    selected_review_batch_id: batch.selected_review_batch_id,
    candidate_id: input.candidate_id,
    ...(reconsiderationOverlay
      ? { reconsideration_overlay_id: reconsiderationOverlay.review_overlay_id } : {}),
    review_overlay_id: overlay.review_overlay_id
  };
  return {
    operation_id: contentId('ordinary-selected-review-decision-operation', body),
    ...body
  };
}

function selectedDecisionOperations(state, index = selectedReviewBatchIndex(state)) {
  const saved = state.selected_review_decision_operations;
  if (saved === undefined) return { operations: {}, index };
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  const overlayIds = new Set();
  for (const [requestId, operation] of Object.entries(saved)) {
    if (operation?.schema === SELECTED_REPLAY_OPERATION_SCHEMA) {
      const keys = ['operation_id', 'schema', 'replay_request_id', 'request_fingerprint',
        'selected_review_batch_id', 'candidate_id', 'review_overlay_id',
        'source_analysis_snapshot_id', 'target_analysis_snapshot_id',
        'source_selected_review_batch_id', 'target_selected_review_batch_id',
        'source_candidate_id', 'target_candidate_id',
        'source_review_overlay_id', 'expected_source_overlay_head_id',
        'expected_target_overlay_head_id', 'replayed_at'];
      const { operation_id: operationId, ...body } = operation || {};
      const owner = index.owners.get(operation?.candidate_id);
      const overlays = state.review_overlays.filter(row => row.review_overlay_id
        === operation?.review_overlay_id);
      const fingerprintBody = {
        source_analysis_snapshot_id: operation?.source_analysis_snapshot_id,
        target_analysis_snapshot_id: operation?.target_analysis_snapshot_id,
        source_selected_review_batch_id: operation?.source_selected_review_batch_id,
        target_selected_review_batch_id: operation?.target_selected_review_batch_id,
        source_review_overlay_id: operation?.source_review_overlay_id,
        replay_request_id: operation?.replay_request_id,
        expected_source_overlay_head_id: operation?.expected_source_overlay_head_id,
        expected_target_overlay_head_id: operation?.expected_target_overlay_head_id
      };
      if (!UUID_V4.test(requestId) || !exactKeys(operation, keys)
        || operation.replay_request_id !== requestId
        || operationId !== contentId('ordinary-selected-review-decision-operation', body)
        || operation.request_fingerprint !== contentId('ordinary-selected-correction-replay-request',
          fingerprintBody)
        || !owner || owner.batch.selected_review_batch_id !== operation.selected_review_batch_id
        || operation.target_selected_review_batch_id !== operation.selected_review_batch_id
        || operation.target_candidate_id !== operation.candidate_id
        || operation.target_analysis_snapshot_id !== state.analysis_snapshot.analysis_snapshot_id
        || !SELECTED_REPLAY_IDS.snapshot.test(operation.source_analysis_snapshot_id)
        || !SELECTED_REPLAY_IDS.snapshot.test(operation.target_analysis_snapshot_id)
        || !SELECTED_REPLAY_IDS.batch.test(operation.source_selected_review_batch_id)
        || !SELECTED_REPLAY_IDS.batch.test(operation.target_selected_review_batch_id)
        || !SELECTED_REPLAY_IDS.candidate.test(operation.source_candidate_id)
        || !SELECTED_REPLAY_IDS.candidate.test(operation.target_candidate_id)
        || !SELECTED_REPLAY_IDS.overlay.test(operation.source_review_overlay_id)
        || !SELECTED_REPLAY_IDS.overlay.test(operation.review_overlay_id)
        || (operation.expected_source_overlay_head_id !== null
          && !SELECTED_REPLAY_IDS.overlay.test(operation.expected_source_overlay_head_id))
        || (operation.expected_target_overlay_head_id !== null
          && !SELECTED_REPLAY_IDS.overlay.test(operation.expected_target_overlay_head_id))
        || typeof operation.replayed_at !== 'string'
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(operation.replayed_at)
        || overlays.length !== 1 || overlayIds.has(operation.review_overlay_id)
        || overlays[0].candidate_id !== operation.candidate_id
        || overlays[0].reviewer_id !== owner.batch.reviewer_id) {
        throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
      }
      assertSelectedDecisionOverlay(state, owner.batch, owner.item, overlays[0]);
      overlayIds.add(operation.review_overlay_id);
      continue;
    }
    const replacement = operation?.schema === SELECTED_REPLACEMENT_OPERATION_SCHEMA;
    const keys = ['operation_id', 'schema', 'decision_request_id', 'request_fingerprint',
      'selected_review_batch_id', 'candidate_id',
      ...(replacement ? ['reconsideration_overlay_id'] : []), 'review_overlay_id'];
    const { operation_id: operationId, ...body } = operation || {};
    const owner = index.owners.get(operation?.candidate_id);
    const overlays = state.review_overlays.filter(row => row.review_overlay_id
      === operation?.review_overlay_id);
    const reconsiderations = replacement ? state.review_overlays.filter(row => row.review_overlay_id
      === operation?.reconsideration_overlay_id) : [];
    if (!UUID_V4.test(requestId) || !exactKeys(operation, keys)
      || ![SELECTED_DECISION_OPERATION_SCHEMA, SELECTED_REPLACEMENT_OPERATION_SCHEMA]
        .includes(operation.schema)
      || operation.decision_request_id !== requestId
      || !/^ordinary-selected-review-decision-request:[a-f0-9]{64}$/.test(operation.request_fingerprint || '')
      || operationId !== contentId('ordinary-selected-review-decision-operation', body)
      || !owner || owner.batch.selected_review_batch_id !== operation.selected_review_batch_id
      || overlays.length !== 1 || overlayIds.has(operation.review_overlay_id)
      || (replacement && (reconsiderations.length !== 1
        || overlayIds.has(operation.reconsideration_overlay_id)
        || reconsiderations[0].candidate_id !== operation.candidate_id
        || reconsiderations[0].reviewer_id !== owner.batch.reviewer_id
        || overlays[0].previous_overlay_head_id !== reconsiderations[0].review_overlay_id))
      || overlays[0].candidate_id !== operation.candidate_id
      || overlays[0].reviewer_id !== owner.batch.reviewer_id) {
      throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
    }
    const prior = assertSelectedDecisionOverlay(state, owner.batch, owner.item, overlays[0]);
    const displayed = replacement
      ? selectedFindingBeforeOverlay(state, owner.batch, owner.item, reconsiderations[0]) : prior;
    if (replacement && (prior.overlay?.review_overlay_id !== reconsiderations[0].review_overlay_id
      || reconsiderations[0].decision !== 'RECONSIDER'
      || reconsiderations[0].review_state !== 'PROPOSED'
      || reconsiderations[0].reason !== SELECTED_REPLACEMENT_REASON
      || reconsiderations[0].reviewed_at !== overlays[0].reviewed_at
      || reconsiderations[0].reconsidered_review_overlay_id
        !== displayed.overlay?.review_overlay_id)) {
      throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
    }
    const reconstructedInput = {
      analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
      selected_review_batch_id: owner.batch.selected_review_batch_id,
      candidate_id: owner.item.candidate_id,
      expected_displayed_revision_id: displayed.revisionId,
      expected_displayed_value_id: contentId('ordinary-draft-value', displayed.value),
      expected_overlay_head_id: replacement
        ? reconsiderations[0].previous_overlay_head_id ?? null
        : overlays[0].previous_overlay_head_id ?? null,
      ...(replacement ? { revision_intent: 'REPLACE_TERMINAL' } : {}),
      decision: overlays[0].decision,
      reason: overlays[0].reason,
      reviewer_id: overlays[0].reviewer_id,
      ...(overlays[0].decision === 'EDIT' ? { edited_value: clone(overlays[0].reviewed_value) } : {})
    };
    if (operation.request_fingerprint
      !== selectedDecisionRequestFingerprint(reconstructedInput, owner.batch)) {
      throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
    }
    if (replacement) overlayIds.add(operation.reconsideration_overlay_id);
    overlayIds.add(operation.review_overlay_id);
  }
  return { operations: saved, index };
}

function selectedFindingBeforeOverlay(state, batch, item, overlay) {
  const overlayIndex = state.review_overlays.findIndex(row => row.review_overlay_id
    === overlay.review_overlay_id);
  if (overlayIndex < 0) throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  let head = null;
  for (let index = 0; index < overlayIndex; index++) {
    const row = state.review_overlays[index];
    if ((row.previous_overlay_head_id ?? null) !== head) {
      throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
    }
    head = row.review_overlay_id;
  }
  if ((overlay.previous_overlay_head_id ?? null) !== head) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  const prior = state.review_overlays.slice(0, overlayIndex).reverse()
    .find(row => row.candidate_id === item.candidate_id) || null;
  return selectedItemFinding(state, batch, item, prior);
}

function assertSelectedDecisionOverlay(state, batch, item, overlay) {
  const keys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id', 'occurrence_id',
    'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id', 'evidence_span_ids',
    'admission_set_id', 'previous_overlay_head_id', 'decision', 'reviewed_value', 'reviewer_id',
    'reviewed_at', 'reason', 'replay_key', 'review_state'];
  if (!exactKeys(overlay, keys)
    || typeof overlay.reviewed_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(overlay.reviewed_at)
    || typeof overlay.reason !== 'string' || overlay.reason.length === 0) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  assertOverlayIdentity(overlay);
  const prior = selectedFindingBeforeOverlay(state, batch, item, overlay);
  const reviewState = overlay.decision === 'REJECT'
    ? 'REJECTED' : overlay.decision === 'DEFER' ? 'DEFERRED'
      : ['ACCEPT', 'EDIT'].includes(overlay.decision) ? 'ACCEPTED' : null;
  const reviewedValue = overlay.decision === 'EDIT' ? overlay.reviewed_value : prior.value;
  const revisionBody = {
    occurrence_id: prior.occurrence.occurrence_id,
    prior_revision_id: prior.revisionId,
    value: reviewedValue,
    evidence_span_id: prior.candidate.evidence.evidence_span_id,
    evidence_span_ids: prior.evidenceSpanIds,
    review_state: reviewState,
    reviewer_id: overlay.reviewer_id,
    reviewed_at: overlay.reviewed_at,
    reason: overlay.reason
  };
  const replayKey = {
    evidence_span_id: prior.candidate.evidence.evidence_span_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    occurrence_context: occurrenceContext(prior.occurrence)
  };
  if (!reviewState
    || overlay.analysis_snapshot_id !== state.analysis_snapshot.analysis_snapshot_id
    || overlay.candidate_id !== item.candidate_id
    || overlay.occurrence_id !== prior.occurrence.occurrence_id
    || overlay.prior_revision_id !== prior.revisionId
    || overlay.reviewed_revision_id !== contentId('reviewed-revision', revisionBody)
    || overlay.evidence_span_id !== prior.candidate.evidence.evidence_span_id
    || !isDeepStrictEqual(overlay.evidence_span_ids, prior.evidenceSpanIds)
    || overlay.admission_set_id !== state.analysis_snapshot.admission_set_id
    || overlay.review_state !== reviewState
    || overlay.reviewer_id !== batch.reviewer_id
    || !isDeepStrictEqual(overlay.reviewed_value, reviewedValue)
    || !isDeepStrictEqual(overlay.replay_key, replayKey)) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  if (['ACCEPT', 'EDIT'].includes(overlay.decision)) {
    try {
      assertReviewedValue(state.analysis_snapshot, prior, reviewedValue);
      assertConditionBidLink(state.analysis_snapshot, prior.candidate, reviewedValue);
      assertRelativeOrderEvidence(state.analysis_snapshot, prior.candidate, reviewedValue);
    } catch {
      throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
    }
  }
  return prior;
}

function completedSelectedDecision(state, input, batch, item, operation, requestFingerprint) {
  if (operation.request_fingerprint !== requestFingerprint) {
    throw new Error('SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT');
  }
  const overlay = state.review_overlays.find(row => row.review_overlay_id === operation.review_overlay_id);
  const prior = assertSelectedDecisionOverlay(state, batch, item, overlay);
  const replacement = operation.schema === SELECTED_REPLACEMENT_OPERATION_SCHEMA;
  const reconsideration = replacement && state.review_overlays.find(row => row.review_overlay_id
    === operation.reconsideration_overlay_id);
  const displayed = replacement
    ? selectedFindingBeforeOverlay(state, batch, item, reconsideration) : prior;
  const reviewedValue = input.decision === 'EDIT' ? input.edited_value : prior.value;
  const reviewState = input.decision === 'REJECT'
    ? 'REJECTED' : input.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED';
  if (input.expected_displayed_revision_id !== displayed.revisionId
    || input.expected_displayed_value_id !== contentId('ordinary-draft-value', displayed.value)
    || overlay.analysis_snapshot_id !== input.analysis_snapshot_id
    || overlay.candidate_id !== input.candidate_id
    || overlay.occurrence_id !== prior.occurrence.occurrence_id
    || overlay.prior_revision_id !== input.expected_displayed_revision_id
    || (replacement
      ? (reconsideration?.previous_overlay_head_id ?? null) !== input.expected_overlay_head_id
        || overlay.previous_overlay_head_id !== reconsideration?.review_overlay_id
        || reconsideration?.reconsidered_review_overlay_id !== displayed.overlay?.review_overlay_id
      : (overlay.previous_overlay_head_id ?? null) !== input.expected_overlay_head_id)
    || overlay.decision !== input.decision || overlay.review_state !== reviewState
    || overlay.reviewer_id !== input.reviewer_id || overlay.reason !== input.reason
    || !isDeepStrictEqual(overlay.reviewed_value, reviewedValue)
    || !isDeepStrictEqual(overlay.evidence_span_ids, prior.evidenceSpanIds)) {
    throw new Error('SELECTED_REVIEW_DECISION_OPERATION_INVALID');
  }
  return replacement
    ? { reconsideration_overlay: clone(reconsideration), overlay: clone(overlay) }
    : clone(overlay);
}

function selectedDecisionContext(state, input) {
  const index = selectedReviewBatchIndex(state);
  const { batch } = selectedBatchContext(state, input.selected_review_batch_id,
    input.reviewer_id, index);
  const owner = index.owners.get(input.candidate_id);
  if (!owner || owner.batch.selected_review_batch_id !== batch.selected_review_batch_id) {
    throw new Error('SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND');
  }
  const { operations } = selectedDecisionOperations(state, index);
  const requestFingerprint = selectedDecisionRequestFingerprint(input, batch);
  const operation = operations[input.decision_request_id] || null;
  return { batch, item: owner.item, operation, requestFingerprint };
}

function occurrenceContext(occurrence) {
  return {
    concept_id: occurrence.concept_id,
    relevant_actors: clone(occurrence.relevant_actors || {}),
    event_anchor: occurrence.event_anchor || null,
    document_context: {
      document_id: occurrence.document_id,
      source_unit_id: occurrence.source_unit_id
    }
  };
}

function assertEvidenceRecordStillExact(snapshot, evidence, fallbackSourceUnitId = null) {
  const unit = snapshot.source_units.find((row) => row.source_unit_id === (evidence?.source_unit_id || fallbackSourceUnitId));
  if (!unit || evidence?.verification_state !== 'EXACT_UNIQUE_MATCH' || !evidence.evidence_span_id) {
    throw new Error('ACCEPTED_EVIDENCE_NOT_EXACT');
  }
  const quotation = evidence.quotation;
  const first = Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation || '', 'utf8'));
  if (!quotation || first < 0 || Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'), first + 1) >= 0) {
    throw new Error('ACCEPTED_EVIDENCE_BYTES_CHANGED');
  }
  if (unit.start_byte + first !== evidence.start_byte
    || unit.start_byte + first + Buffer.byteLength(quotation, 'utf8') !== evidence.end_byte) {
    throw new Error('ACCEPTED_EVIDENCE_COORDINATES_CHANGED');
  }
}

function evidenceRecords(snapshot, evidenceSpanId) {
  const records = snapshot.candidates.flatMap((candidate) => [candidate.evidence, ...(candidate.supporting_evidence || [])])
    .concat((snapshot.unresolved_references || []).map((reference) => reference.evidence))
    .filter((evidence) => evidence?.evidence_span_id === evidenceSpanId);
  return [...new Map(records.map((evidence) => [JSON.stringify(evidence), evidence])).values()];
}

function assertEvidenceStillExact(snapshot, finding) {
  for (const evidenceSpanId of finding.evidenceSpanIds) {
    const records = evidenceRecords(snapshot, evidenceSpanId);
    if (records.length !== 1) throw new Error('ACCEPTED_EVIDENCE_NOT_EXACT');
    assertEvidenceRecordStillExact(snapshot, records[0],
      evidenceSpanId === finding.candidate.evidence.evidence_span_id ? finding.candidate.source_unit_id : null);
  }
}

function assertBidValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EDITED_VALUE_REQUIRED');
  for (const field of ['bidder', 'target', 'proposal_date', 'consideration']) {
    if (typeof value[field] !== 'string' || value[field].trim().length === 0) throw new Error(`BID_VALUE_INVALID:${field}`);
  }
}

function assertConditionValue(conceptId, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EDITED_VALUE_REQUIRED');
  const required = conceptId === 'bid.announcement_basis'
    ? ['bidder', 'target', 'announcement_date', 'date_qualifier', 'basis', 'related_bid_evidence_sha256']
    : conceptId === 'bid.post_date_willingness'
      ? ['bidder', 'target', 'timing_reference', 'modality', 'willingness', 'related_bid_evidence_sha256']
      : ['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256', 'relationship', 'sequence_language'];
  for (const field of required) {
    if (typeof value[field] !== 'string' || value[field].trim().length === 0) throw new Error(`CONDITION_VALUE_INVALID:${field}`);
  }
  if (conceptId === 'bid.announcement_basis'
    && (value.date_qualifier !== 'ON_OR_AROUND' || value.basis !== 'PROPOSAL_BASIS' || Object.hasOwn(value, 'expiry'))) {
    throw new Error('ANNOUNCEMENT_BASIS_VALUE_INVALID');
  }
  if (conceptId === 'bid.post_date_willingness'
    && (value.modality !== 'MAY_NOT' || value.willingness !== 'ENTER_TRANSACTION'
      || value.timing_reference !== 'THEREAFTER' || Object.hasOwn(value, 'after_date') || Object.hasOwn(value, 'expiry'))) {
    throw new Error('POST_DATE_WILLINGNESS_VALUE_INVALID');
  }
  if (conceptId === 'bid.relative_order'
    && (value.relationship !== 'BEFORE' || value.earlier_bid_evidence_sha256 === value.later_bid_evidence_sha256)) {
    throw new Error('RELATIVE_ORDER_VALUE_INVALID');
  }
}

function processReferenceFields(profile, conceptId) {
  return Object.entries(getProcessProfileDefinition(profile).concepts[conceptId]?.value_schema || {})
    .filter(([, schema]) => ['reference', 'reference_array'].includes(schema.type))
    .map(([field]) => field);
}

function checkedProcessReferences(snapshot, finding) {
  if (!isProcessProfile(snapshot.extraction_profile)) return [];
  const schema = getProcessProfileDefinition(snapshot.extraction_profile)
    .concepts[finding.candidate.concept_id]?.value_schema;
  if (!schema) return [];
  return Object.entries(schema).flatMap(([field, fieldSchema]) => {
    if (!['reference', 'reference_array'].includes(fieldSchema.type)) return [];
    const references = Array.isArray(finding.value[field]) ? finding.value[field]
      : finding.value[field] ? [finding.value[field]] : [];
    return references.flatMap((reference, index) => {
      const allowedConcepts = fieldSchema.reference_concepts || [fieldSchema.reference_concept];
      if (!allowedConcepts.includes(reference.concept_id)
        || !finding.evidenceSpanIds.includes(reference.evidence_span_id)) return [];
      const targets = snapshot.candidates.filter((candidate) => candidate.concept_id === reference.concept_id
        && candidate.evidence?.evidence_span_id === reference.evidence_span_id
        && (reference.kind !== 'CANDIDATE' || candidate.candidate_id === reference.candidate_id));
      const records = evidenceRecords(snapshot, reference.evidence_span_id);
      if (targets.length !== 1 || records.length !== 1) return [];
      try {
        assertEvidenceRecordStillExact(snapshot, records[0], targets[0].source_unit_id);
      } catch {
        return [];
      }
      return [{ field, index, concept_id: reference.concept_id,
        evidence_span_id: reference.evidence_span_id }];
    });
  });
}

function assertReviewedValue(snapshot, finding, value) {
  const conceptId = finding.candidate.concept_id;
  if (isProcessProfile(snapshot.extraction_profile)) {
    validateProcessValueForProfile(snapshot.extraction_profile, conceptId, value);
    for (const field of processReferenceFields(snapshot.extraction_profile, conceptId)) {
      if (JSON.stringify(value[field]) !== JSON.stringify(finding.value[field])) {
        throw new Error('PROCESS_REFERENCE_EDIT_REFUSED');
      }
    }
    const referenceCount = processReferenceFields(snapshot.extraction_profile, conceptId).reduce((total, field) => total
      + (Array.isArray(value[field]) ? value[field].length : value[field] ? 1 : 0), 0);
    if (checkedProcessReferences(snapshot, { ...finding, value }).length !== referenceCount) {
      throw new Error('PROCESS_REFERENCE_NOT_EXACT');
    }
    return;
  }
  if (conceptId === 'bid.proposal') assertBidValue(value);
  else assertConditionValue(conceptId, value);
}

function assertConditionBidLink(snapshot, candidate, value) {
  if (!['bid.announcement_basis', 'bid.post_date_willingness'].includes(candidate.concept_id)) return;
  if (value.related_bid_evidence_sha256 !== candidate.value.related_bid_evidence_sha256) {
    throw new Error('BID_CONDITION_IDENTITY_MISMATCH');
  }
  const matches = snapshot.candidates.filter((candidate) => candidate.concept_id === 'bid.proposal'
    && candidate.evidence?.quotation_sha256 === value.related_bid_evidence_sha256);
  if (matches.length !== 1) throw new Error('BID_CONDITION_LINK_INVALID');
}

function assertRelativeOrderEvidence(snapshot, candidate, value) {
  if (candidate.concept_id !== 'bid.relative_order') return;
  if (!candidate.evidence?.quotation?.includes(value.sequence_language)) throw new Error('RELATIVE_ORDER_SEQUENCE_INVALID');
  const endpoints = ['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256'].map((field) => snapshot.candidates.filter((row) => (
    row.concept_id === 'bid.proposal'
    && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
    && row.evidence.quotation_sha256 === value[field]
  )));
  if (endpoints.some((matches) => matches.length !== 1) || endpoints[0][0].candidate_id === endpoints[1][0].candidate_id) {
    throw new Error('RELATIVE_ORDER_ENDPOINTS_INVALID');
  }
}

function reviewItem(state, candidate) {
  const snapshot = state.analysis_snapshot;
  const sourceUnit = snapshot.source_units.find((row) => row.source_unit_id === candidate.source_unit_id);
  const document = snapshot.documents.find((row) => row.document_id === candidate.document_id);
  if (!sourceUnit || !document) throw new Error('REVIEW_EVIDENCE_CONTEXT_MISSING');
  const relatedContext = snapshot.links
    .filter((link) => link.candidate_id === candidate.candidate_id || link.related_candidate_id === candidate.candidate_id)
    .map((link) => {
      const id = link.candidate_id === candidate.candidate_id ? link.related_candidate_id : link.candidate_id;
      const related = snapshot.candidates.find((row) => row.candidate_id === id);
      const unit = related && snapshot.source_units.find((row) => row.source_unit_id === related.source_unit_id);
      if (!related || !unit) return null;
      return {
        candidate_id: id,
        concept_id: related.concept_id,
        source_unit_id: unit.source_unit_id,
        relationship: link.relationship,
        link_review_state: link.review_state,
        current_review_state: currentFinding(state, id).reviewState,
        exact_passage: unit.text
      };
    })
    .filter(Boolean);
  const finding = currentFinding(state, candidate.candidate_id);
  const checkedReferences = checkedProcessReferences(snapshot, finding);
  const evidenceItems = finding.evidenceSpanIds.map((evidenceSpanId) => {
    const [evidence] = evidenceRecords(snapshot, evidenceSpanId);
    const unit = evidence && snapshot.source_units.find((row) => row.source_unit_id === evidence.source_unit_id);
    const referenceContexts = (snapshot.unresolved_references || [])
      .filter(reference => reference.evidence_role === 'CONTEXT_ONLY'
        && reference.evidence?.evidence_span_id === evidenceSpanId)
      .map(reference => ({ unresolved_reference_id: reference.unresolved_reference_id,
        reported_quotation: reference.reported_quotation,
        reported_quotation_match_count: reference.reported_quotation_match_count,
        evidence_role: 'CONTEXT_ONLY' }));
    return evidence ? { evidence_span_id: evidenceSpanId, quotation: evidence.quotation,
      source_unit_id: evidence.source_unit_id || unit?.source_unit_id || null,
      exact_passage: unit?.text || evidence.quotation,
      ...(referenceContexts.length > 0 ? { reference_contexts: referenceContexts } : {}) }
      : { evidence_span_id: evidenceSpanId };
  });
  return {
    candidate_id: candidate.candidate_id,
    occurrence_id: finding.occurrence.occurrence_id,
    proposal: {
      concept_id: candidate.concept_id,
      value: clone(candidate.value),
      review_state: candidate.review_state,
      disposition: candidate.disposition,
      evidence: {
        quotation: candidate.evidence.quotation,
        verification_state: candidate.evidence.verification_state
      }
    },
    current_review_state: finding.reviewState,
    current_value: finding.value,
    clarification_state: finding.clarificationState,
    clarification_options: finding.clarificationOptions.map((revision) => ({
      revision_id: revision.revision_id,
      proposed_value: clone(revision.proposed_value),
      evidence_span_ids: clone(revision.evidence_span_ids || [revision.evidence_span_id].filter(Boolean))
    })),
    review_blockers: finding.reviewBlockers,
    evidence_span_ids: finding.evidenceSpanIds,
    evidence_items: evidenceItems,
    checked_references: checkedReferences,
    exact_paragraph: sourceUnit.text,
    governing_context: relatedContext.map((row) => row.exact_passage).join('\n\n') || sourceUnit.text,
    related_context: relatedContext,
    source_unit_id: sourceUnit.source_unit_id,
    wider_filing_url: document.validated_final_url,
    evidence_span_id: candidate.evidence.evidence_span_id
  };
}

function admissionDescendsFrom(snapshot, priorAdmissionSetId) {
  if (snapshot.admission_set_id === priorAdmissionSetId) return true;
  const lineage = snapshot.admission_lineage;
  return Array.isArray(lineage?.prior_admission_set_ids)
    && lineage.prior_admission_set_ids.includes(priorAdmissionSetId);
}

function buildTrustEnvelope(state, coverageConfirmationIds) {
  const acceptedCoverage = state.coverage_confirmations
    .filter((row) => coverageConfirmationIds.includes(row.coverage_confirmation_id));
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  const excludedItems = current
    .filter((row) => row.reviewState !== 'ACCEPTED')
    .map((row) => ({
      candidate_id: row.candidate.candidate_id,
      occurrence_id: row.occurrence.occurrence_id,
      concept_id: row.candidate.concept_id,
      review_state: row.reviewState,
      disposition: row.candidate.disposition,
      disposition_reason: row.candidate.disposition_reason || null
    }));
  const body = {
    analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    execution_coverage: clone(state.analysis_snapshot.execution_coverage),
    coverage_confirmation_ids: [...coverageConfirmationIds].sort(),
    confirmed_coverage: acceptedCoverage.map((row) => ({
      concept_id: row.concept_id,
      coverage_state: row.coverage_state,
      source_roles: row.source_roles,
      sec_cutoff: row.sec_cutoff,
      governed_source_unit_ids: row.governed_source_unit_ids
    })),
    source_gaps: clone(state.analysis_snapshot.execution_coverage?.source_gaps || []),
    failed_source_unit_ids: clone(state.analysis_snapshot.execution_coverage?.failed_source_unit_ids || []),
    excluded_items: excludedItems
  };
  return { trust_envelope_id: contentId('trust-envelope', body), ...body };
}

function buildCoverageConfirmation(state, input, confirmedAt) {
  for (const field of ['analysis_snapshot_id', 'concept_id', 'coverage_state', 'sec_cutoff', 'reviewer_id', 'reason']) {
    requiredString(input[field], field);
  }
  if (!['PARTIAL', 'COMPLETE'].includes(input.coverage_state)) throw new Error('COVERAGE_CONFIRMATION_STATE_INVALID');
  if (!Array.isArray(input.source_roles) || input.source_roles.length === 0) throw new Error('COVERAGE_SOURCE_ROLES_REQUIRED');
  if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
  const governed = state.analysis_snapshot.admission_scope;
  if (!governed || !Array.isArray(governed.source_roles) || governed.source_roles.length === 0) {
    throw new Error('GOVERNED_SOURCE_SCOPE_MISSING');
  }
  const roles = [...new Set(input.source_roles)].sort();
  if (!Array.isArray(input.governed_source_unit_ids) || input.governed_source_unit_ids.length === 0) {
    throw new Error('COVERAGE_SOURCE_UNITS_REQUIRED');
  }
  const governedUnitIds = [...new Set(input.governed_source_unit_ids)].sort();
  if (JSON.stringify(roles) !== JSON.stringify([...governed.source_roles].sort())
    || JSON.stringify(governedUnitIds) !== JSON.stringify([...governed.governed_source_unit_ids].sort())
    || input.sec_cutoff !== governed.sec_cutoff) {
    throw new Error('COVERAGE_SCOPE_MISMATCH');
  }
  const execution = state.analysis_snapshot.execution_coverage;
  if (input.coverage_state === 'COMPLETE' && (execution?.status !== 'COMPLETE'
    || (execution.failed_source_unit_ids || []).length > 0
    || (execution.source_gaps || []).length > 0
    || governedUnitIds.some((id) => !(execution.processed_source_unit_ids || []).includes(id)))) {
    throw new Error('COMPLETE_COVERAGE_BLOCKED');
  }
  const body = {
    analysis_snapshot_id: input.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    concept_id: input.concept_id,
    coverage_state: input.coverage_state,
    source_roles: roles,
    governed_source_unit_ids: governedUnitIds,
    sec_cutoff: input.sec_cutoff,
    reviewer_id: input.reviewer_id,
    confirmed_at: confirmedAt,
    reason: input.reason,
    overlay_head_id: state.overlay_head_id
  };
  return { coverage_confirmation_id: contentId('coverage-confirmation', body), ...body };
}

function buildReviewedSnapshot(state, input, sealedAt) {
  for (const field of ['analysis_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
  if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  if (current.some((finding) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState))) {
    throw new Error('REVIEW_DECISIONS_INCOMPLETE');
  }
  const accepted = current.filter((finding) => finding.reviewState === 'ACCEPTED');
  if (accepted.length === 0) throw new Error('NO_ACCEPTED_REVISIONS');
  for (const finding of accepted) assertEvidenceStillExact(state.analysis_snapshot, finding);
  const ids = [...new Set(input.coverage_confirmation_ids || [])].sort();
  const confirmations = ids.map((id) => state.coverage_confirmations.find((row) => row.coverage_confirmation_id === id));
  if (confirmations.some((row) => !row) || !confirmations.some((row) => row.concept_id === 'bid.proposal')) {
    throw new Error('ACCEPTED_BID_COVERAGE_CONFIRMATION_REQUIRED');
  }
  if (confirmations.some((row) => row.overlay_head_id !== state.overlay_head_id)) {
    throw new Error('STALE_COVERAGE_CONFIRMATION');
  }
  const trustEnvelope = buildTrustEnvelope(state, ids);
  if (input.trust_envelope_id && input.trust_envelope_id !== trustEnvelope.trust_envelope_id) {
    throw new Error('TRUST_ENVELOPE_MISMATCH');
  }
  const body = {
    analysis_snapshot_id: input.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    review_head_id: state.overlay_head_id,
    coverage_confirmation_ids: ids,
    trust_envelope_id: trustEnvelope.trust_envelope_id,
    narrative_revision_id: input.narrative_revision_id || null,
    accepted_revisions: accepted.map((finding) => ({
      occurrence_id: finding.occurrence.occurrence_id,
      revision_id: finding.revisionId,
      candidate_id: finding.candidate.candidate_id,
      concept_id: finding.candidate.concept_id,
      value: finding.value,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      evidence_span_ids: finding.evidenceSpanIds
    })),
    sealed_by: input.reviewer_id,
    sealed_at: sealedAt
  };
  return {
    trustEnvelope,
    reviewedSnapshot: { reviewed_snapshot_id: contentId('reviewed-snapshot', body), ...body }
  };
}

function buildStorylineRelease(state, input, publishedAt) {
  for (const field of ['analysis_snapshot_id', 'reviewed_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
  const reviewed = state.reviewed_snapshots[input.reviewed_snapshot_id];
  if (!reviewed) throw new Error('REVIEWED_SNAPSHOT_NOT_FOUND');
  if (reviewed.review_head_id !== state.overlay_head_id) throw new Error('REVIEWED_SNAPSHOT_STALE');
  if (Object.values(state.releases).some((row) => row.reviewed_snapshot_id === input.reviewed_snapshot_id)) {
    throw new Error('REVIEWED_SNAPSHOT_ALREADY_PUBLISHED');
  }
  if ((input.expected_active_release_id ?? null) !== state.release_pointer.active_release_id) {
    throw new Error('STALE_ACTIVE_RELEASE');
  }
  if ((input.parent_release_id ?? null) !== (state.release_pointer.active_release_id ?? null)) {
    throw new Error('RELEASE_PARENT_MISMATCH');
  }
  const body = {
    transaction_id: state.analysis_snapshot.transaction_id,
    analysis_snapshot_id: input.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    parent_release_id: input.parent_release_id || null,
    release_state: 'REVIEWED',
    published_by: input.reviewer_id,
    published_at: publishedAt
  };
  return { storyline_release_id: contentId('storyline-release', body), ...body };
}

function buildActiveReleasePointer(state, input, activatedAt) {
  for (const field of ['analysis_snapshot_id', 'storyline_release_id', 'reviewer_id']) requiredString(input[field], field);
  const release = state.releases[input.storyline_release_id];
  if (!release || release.release_state !== 'REVIEWED') throw new Error('REVIEWED_RELEASE_NOT_FOUND');
  const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
  if (!reviewed || reviewed.review_head_id !== state.overlay_head_id) throw new Error('RELEASE_REVIEW_HEAD_STALE');
  if ((input.expected_active_release_id ?? null) !== state.release_pointer.active_release_id) {
    throw new Error('STALE_ACTIVE_RELEASE');
  }
  if ((release.parent_release_id ?? null) !== (state.release_pointer.active_release_id ?? null)) {
    throw new Error('ACTIVATION_LINEAGE_MISMATCH');
  }
  return {
    active_release_id: release.storyline_release_id,
    former_release_id: state.release_pointer.active_release_id,
    activated_by: input.reviewer_id,
    activated_at: activatedAt
  };
}

function buildPublicationSummary(state, storeVersion) {
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  const acceptedItems = current
    .filter((finding) => finding.reviewState === 'ACCEPTED')
    .map((finding) => ({
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      concept_id: finding.candidate.concept_id,
      revision_id: finding.revisionId,
      current_value: clone(finding.value),
      evidence_span_id: finding.candidate.evidence.evidence_span_id
    }));
  const excludedItems = current
    .filter((finding) => finding.reviewState !== 'ACCEPTED')
    .map((finding) => ({
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      concept_id: finding.candidate.concept_id,
      revision_id: finding.revisionId,
      review_state: finding.reviewState,
      disposition: finding.candidate.disposition,
      disposition_reason: finding.candidate.disposition_reason || null
    }));
  const governed = state.analysis_snapshot.admission_scope;
  const blockers = [];
  if (isProcessProfile(state.analysis_snapshot.extraction_profile)) {
    blockers.push('PROCESS_DRAFT_PUBLICATION_DISABLED');
  }
  if (current.some((finding) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState))) {
    blockers.push('REVIEW_DECISIONS_INCOMPLETE');
  }
  if (acceptedItems.length === 0) blockers.push('NO_ACCEPTED_REVISIONS');
  if (!governed || !Array.isArray(governed.source_roles) || governed.source_roles.length === 0
    || !Array.isArray(governed.governed_source_unit_ids) || governed.governed_source_unit_ids.length === 0
    || typeof governed.sec_cutoff !== 'string' || governed.sec_cutoff.length === 0
    || Number.isNaN(Date.parse(governed.sec_cutoff))) {
    blockers.push('GOVERNED_SOURCE_SCOPE_MISSING');
  }
  const governedSources = [...new Set(governed?.governed_source_unit_ids || [])].sort().map((sourceUnitId) => {
    const sourceUnit = state.analysis_snapshot.source_units.find((row) => row.source_unit_id === sourceUnitId);
    const document = sourceUnit && state.analysis_snapshot.documents.find((row) => row.document_id === sourceUnit.document_id);
    return {
      source_unit_id: sourceUnitId,
      document_id: sourceUnit?.document_id || null,
      exact_passage: sourceUnit?.text || null,
      wider_filing_url: document?.validated_final_url || null
    };
  });
  if (governedSources.some((source) => !source.document_id || !source.exact_passage || !source.wider_filing_url)) {
    blockers.push('GOVERNED_SOURCE_CONTEXT_MISSING');
  }
  for (const finding of current.filter((row) => row.reviewState === 'ACCEPTED')) {
    try {
      assertEvidenceStillExact(state.analysis_snapshot, finding);
    } catch (error) {
      if (!blockers.includes(error.message)) blockers.push(error.message);
    }
  }
  const activeRelease = state.releases[state.release_pointer.active_release_id];
  const activeReviewed = activeRelease && state.reviewed_snapshots[activeRelease.reviewed_snapshot_id];
  const alreadyCurrent = Boolean(activeReviewed && activeReviewed.review_head_id === state.overlay_head_id);
  const body = {
    analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    expected_store_version: storeVersion,
    expected_overlay_head_id: state.overlay_head_id,
    expected_active_release_id: state.release_pointer.active_release_id,
    accepted_items: acceptedItems,
    excluded_items: excludedItems,
    coverage: governed ? {
      concept_id: 'bid.proposal',
      coverage_state: 'PARTIAL',
      source_roles: [...new Set(governed.source_roles || [])].sort(),
      governed_source_unit_ids: [...new Set(governed.governed_source_unit_ids || [])].sort(),
      governed_sources: governedSources,
      sec_cutoff: governed.sec_cutoff || null
    } : null,
    blockers: [...new Set(blockers)].sort(),
    status: alreadyCurrent ? 'CURRENT' : blockers.length === 0 ? 'READY' : 'BLOCKED'
  };
  return { ...body, publication_confirmation_id: contentId('publication-confirmation', body) };
}

function publicationRequestFingerprint(input) {
  return contentId('publication-request', {
    analysis_snapshot_id: input.analysis_snapshot_id,
    publication_confirmation_id: input.publication_confirmation_id,
    expected_store_version: input.expected_store_version,
    expected_overlay_head_id: input.expected_overlay_head_id ?? null,
    expected_active_release_id: input.expected_active_release_id ?? null,
    reviewer_id: input.reviewer_id
  });
}

function selectedAcceptedRevision(finding) {
  return {
    occurrence_id: finding.occurrence.occurrence_id,
    revision_id: finding.revisionId,
    candidate_id: finding.candidate.candidate_id,
    concept_id: finding.candidate.concept_id,
    value: clone(finding.value),
    evidence_span_id: finding.candidate.evidence.evidence_span_id,
    evidence_span_ids: clone(finding.evidenceSpanIds)
  };
}

function selectedExcludedItem(finding) {
  return {
    candidate_id: finding.candidate.candidate_id,
    occurrence_id: finding.occurrence.occurrence_id,
    concept_id: finding.candidate.concept_id,
    revision_id: finding.revisionId,
    review_state: finding.reviewState,
    disposition: finding.candidate.disposition,
    disposition_reason: finding.candidate.disposition_reason || null
  };
}

function referenceCandidateIds(value, result = new Set(), seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return result;
  seen.add(value);
  if (!Array.isArray(value) && typeof value.candidate_id === 'string'
    && typeof value.concept_id === 'string' && typeof value.evidence_span_id === 'string') {
    result.add(value.candidate_id);
  }
  for (const child of Object.values(value)) referenceCandidateIds(child, result, seen);
  seen.delete(value);
  return result;
}

function validateSelectedRelease(state, releaseId) {
  try {
    assertStorylineReleaseEntry({ state,
      analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id }, releaseId);
  } catch {
    throw new Error('SELECTED_PUBLICATION_PARENT_INVALID');
  }
  const release = state.releases?.[releaseId];
  const reviewed = release && state.reviewed_snapshots?.[release.reviewed_snapshot_id];
  const trust = reviewed && state.trust_envelopes?.[reviewed.trust_envelope_id];
  const releaseBody = release && Object.fromEntries(Object.entries(release)
    .filter(([key]) => key !== 'storyline_release_id'));
  const reviewedBody = reviewed && Object.fromEntries(Object.entries(reviewed)
    .filter(([key]) => key !== 'reviewed_snapshot_id'));
  const trustBody = trust && Object.fromEntries(Object.entries(trust)
    .filter(([key]) => key !== 'trust_envelope_id'));
  const provenance = reviewed?.selected_review_provenance;
  const human = trust?.human_review_scope;
  if (!release || !reviewed || !trust
    || release.storyline_release_id !== contentId('storyline-release', releaseBody)
    || reviewed.reviewed_snapshot_id !== contentId('reviewed-snapshot', reviewedBody)
    || trust.trust_envelope_id !== contentId('trust-envelope', trustBody)
    || release.release_state !== 'REVIEWED'
    || release.reviewed_snapshot_id !== reviewed.reviewed_snapshot_id
    || reviewed.trust_envelope_id !== trust.trust_envelope_id
    || release.analysis_snapshot_id !== state.analysis_snapshot.analysis_snapshot_id
    || reviewed.analysis_snapshot_id !== state.analysis_snapshot.analysis_snapshot_id
    || !provenance || provenance.schema !== SELECTED_REVIEW_PROVENANCE_SCHEMA
    || !Array.isArray(provenance.selected_review_batch_ids)
    || new Set(provenance.selected_review_batch_ids).size !== provenance.selected_review_batch_ids.length
    || !Array.isArray(provenance.items) || !Array.isArray(reviewed.accepted_revisions)
    || provenance.items.length !== reviewed.accepted_revisions.length
    || !human || human.schema !== SELECTED_HUMAN_REVIEW_SCOPE_SCHEMA
    || human.coverage_state !== 'PARTIAL' || human.qualification_effect !== 'NONE'
    || human.legal_coverage_confirmed !== false || human.absence_confirmed !== false
    || !provenance.selected_review_batch_ids.includes(human.selected_review_batch_id)
    || reviewed.coverage_confirmation_ids?.length !== 0
    || trust.coverage_confirmation_ids?.length !== 0 || trust.confirmed_coverage?.length !== 0) {
    throw new Error('SELECTED_PUBLICATION_PARENT_INVALID');
  }
  const byCandidate = new Map();
  for (const item of provenance.items) {
    const fact = reviewed.accepted_revisions.find(row => row.candidate_id === item?.candidate_id);
    const candidate = state.analysis_snapshot.candidates.find(row => row.candidate_id === item?.candidate_id);
    const occurrence = state.analysis_snapshot.occurrences.find(row => row.occurrence_id === fact?.occurrence_id);
    const overlays = state.review_overlays.filter(row => row.review_overlay_id === item?.review_overlay_id);
    const overlay = overlays[0];
    try { assertOverlayIdentity(overlay); } catch {
      throw new Error('SELECTED_PUBLICATION_PARENT_INVALID');
    }
    if (!exactKeys(item, ['candidate_id', 'revision_id', 'review_overlay_id'])
      || !fact || fact.revision_id !== item.revision_id || byCandidate.has(item.candidate_id)
      || !candidate || !occurrence || overlays.length !== 1
      || fact.concept_id !== candidate.concept_id || occurrence.concept_id !== candidate.concept_id
      || overlay.candidate_id !== item.candidate_id || overlay.occurrence_id !== fact.occurrence_id
      || overlay.reviewed_revision_id !== item.revision_id || overlay.review_state !== 'ACCEPTED'
      || !isDeepStrictEqual(overlay.reviewed_value, fact.value)
      || overlay.evidence_span_id !== fact.evidence_span_id
      || !isDeepStrictEqual(overlay.evidence_span_ids,
        fact.evidence_span_ids || [fact.evidence_span_id])) {
      throw new Error('SELECTED_PUBLICATION_PARENT_INVALID');
    }
    byCandidate.set(item.candidate_id, item);
  }
  return { release, reviewed, trust, provenance, byCandidate };
}

function validateSelectedParent(state) {
  const releaseId = state.release_pointer?.active_release_id || null;
  return releaseId ? validateSelectedRelease(state, releaseId) : null;
}

function selectedPublicationRelations(state, includedCandidateIds) {
  const included = new Set(includedCandidateIds);
  const rows = [];
  for (const link of state.analysis_snapshot.links || []) {
    if (!included.has(link.candidate_id) && !included.has(link.related_candidate_id)) continue;
    rows.push({ relationship: link.relationship, candidate_id: link.candidate_id,
      related_candidate_id: link.related_candidate_id,
      candidate_included: included.has(link.candidate_id),
      related_candidate_included: included.has(link.related_candidate_id),
      link_review_state: link.review_state || 'PROPOSED' });
  }
  for (const finding of state.analysis_snapshot.candidates
    .filter(candidate => included.has(candidate.candidate_id)).map(candidate => currentFinding(state,
      candidate.candidate_id))) {
    for (const targetId of referenceCandidateIds(finding.value)) {
      rows.push({ relationship: 'VALUE_REFERENCE', candidate_id: finding.candidate.candidate_id,
        related_candidate_id: targetId, candidate_included: true,
        related_candidate_included: included.has(targetId), link_review_state: 'PROPOSED' });
    }
  }
  return rows.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

function buildSelectedPublicationSummary(state, storeVersion, selectedBatchId, reviewerId) {
  const index = selectedReviewBatchIndex(state);
  const { batch } = selectedBatchContext(state, selectedBatchId, reviewerId, index);
  const { operations } = selectedDecisionOperations(state, index);
  const operationRows = Object.values(operations);
  const selectedFindings = batch.items.map(item => selectedItemFinding(state, batch, item));
  const blockers = [];
  const selectedProvenance = new Map();
  for (const finding of selectedFindings) {
    const matches = operationRows.filter(operation => operation.selected_review_batch_id === selectedBatchId
      && operation.candidate_id === finding.candidate.candidate_id
      && operation.review_overlay_id === finding.overlay?.review_overlay_id);
    if (['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState)) {
      if (matches.length !== 1) blockers.push('SELECTED_REVIEW_DECISION_PROVENANCE_MISSING');
      else selectedProvenance.set(finding.candidate.candidate_id, matches[0].review_overlay_id);
    }
  }
  if (selectedFindings.some(finding => !['ACCEPTED', 'REJECTED', 'DEFERRED']
    .includes(finding.reviewState))) blockers.push('SELECTED_REVIEW_DECISIONS_INCOMPLETE');
  const selectedAccepted = selectedFindings.filter(finding => finding.reviewState === 'ACCEPTED');
  for (const finding of selectedAccepted) {
    try { assertEvidenceStillExact(state.analysis_snapshot, finding); }
    catch (error) { blockers.push(error.message); }
  }

  let parent = null;
  try { parent = validateSelectedParent(state); }
  catch (error) { blockers.push(error.message); }
  const selectedIds = new Set(batch.items.map(item => item.candidate_id));
  const priorOutcomes = [];
  const carried = [];
  const carriedProvenance = [];
  if (parent) {
    for (const fact of parent.reviewed.accepted_revisions) {
      const finding = currentFinding(state, fact.candidate_id);
      const same = finding.reviewState === 'ACCEPTED' && finding.revisionId === fact.revision_id
        && isDeepStrictEqual(finding.value, fact.value)
        && isDeepStrictEqual(finding.evidenceSpanIds, fact.evidence_span_ids || [fact.evidence_span_id]);
      if (selectedIds.has(fact.candidate_id)) {
        priorOutcomes.push({ candidate_id: fact.candidate_id, prior_revision_id: fact.revision_id,
          current_revision_id: finding.revisionId, current_review_state: finding.reviewState,
          outcome: same ? 'RECONFIRMED_BY_CURRENT_SELECTION'
            : ['REJECTED', 'DEFERRED', 'PROPOSED'].includes(finding.reviewState)
              ? 'EXCLUDED_BY_CURRENT_DECISION' : 'REPLACED_BY_CURRENT_REVIEW' });
      } else if (same) {
        try {
          assertEvidenceStillExact(state.analysis_snapshot, finding);
          carried.push(clone(fact));
          carriedProvenance.push(clone(parent.byCandidate.get(fact.candidate_id)));
          priorOutcomes.push({ candidate_id: fact.candidate_id, prior_revision_id: fact.revision_id,
            current_revision_id: finding.revisionId, current_review_state: finding.reviewState,
            outcome: 'CARRIED_CURRENT_ACCEPTED_REVISION' });
        } catch (error) { blockers.push(error.message); }
      } else {
        priorOutcomes.push({ candidate_id: fact.candidate_id, prior_revision_id: fact.revision_id,
          current_revision_id: finding.revisionId, current_review_state: finding.reviewState,
          outcome: ['REJECTED', 'DEFERRED', 'PROPOSED'].includes(finding.reviewState)
            ? 'EXCLUDED_BY_CURRENT_DECISION' : 'NEEDS_REVIEW_CHANGED_REVISION' });
      }
    }
  }
  const selectedFacts = selectedAccepted.map(selectedAcceptedRevision);
  const includedByCandidate = new Map(carried.map(fact => [fact.candidate_id, fact]));
  selectedFacts.forEach(fact => includedByCandidate.set(fact.candidate_id, fact));
  const candidateOrder = new Map(state.analysis_snapshot.candidates
    .map((candidate, indexValue) => [candidate.candidate_id, indexValue]));
  const includedRevisions = [...includedByCandidate.values()]
    .sort((left, right) => candidateOrder.get(left.candidate_id) - candidateOrder.get(right.candidate_id));
  if (includedRevisions.length === 0 && !parent) blockers.push('NO_ACCEPTED_SELECTED_REVISIONS');
  const selectedExclusions = selectedFindings.filter(finding => finding.reviewState !== 'ACCEPTED')
    .map(selectedExcludedItem);
  const unselectedCandidates = state.analysis_snapshot.candidates
    .filter(candidate => !selectedIds.has(candidate.candidate_id))
    .map(candidate => selectedExcludedItem(currentFinding(state, candidate.candidate_id)));
  const relationshipOutcomes = selectedPublicationRelations(state,
    includedRevisions.map(fact => fact.candidate_id));
  if (relationshipOutcomes.some(row => row.relationship === 'VALUE_REFERENCE'
    && !row.related_candidate_included)) blockers.push('SELECTED_PUBLICATION_REFERENCE_NOT_INCLUDED');
  if (relationshipOutcomes.some(row => row.relationship !== 'CONTEXT_FOR'
    && row.relationship !== 'VALUE_REFERENCE'
    && row.candidate_included !== row.related_candidate_included)) {
    blockers.push('SELECTED_PUBLICATION_LINKED_FINDING_NOT_INCLUDED');
  }
  const execution = state.analysis_snapshot.execution_coverage;
  if (!execution || !Array.isArray(execution.failed_source_unit_ids)
    || !Array.isArray(execution.source_gaps)) blockers.push('SELECTED_PUBLICATION_EXECUTION_SCOPE_INVALID');
  const selectedReviewProvenance = [
    ...carriedProvenance,
    ...selectedAccepted.map(finding => ({ candidate_id: finding.candidate.candidate_id,
      revision_id: finding.revisionId,
      review_overlay_id: selectedProvenance.get(finding.candidate.candidate_id) || null }))
  ].sort((left, right) => candidateOrder.get(left.candidate_id) - candidateOrder.get(right.candidate_id));
  if (selectedReviewProvenance.some(item => !item.review_overlay_id)) {
    blockers.push('SELECTED_REVIEW_DECISION_PROVENANCE_MISSING');
  }
  const activeReviewed = parent?.reviewed || null;
  const alreadyCurrent = Boolean(activeReviewed
    && activeReviewed.review_head_id === state.overlay_head_id
    && activeReviewed.selected_review_provenance?.selected_review_batch_ids?.includes(selectedBatchId)
    && isDeepStrictEqual(activeReviewed.accepted_revisions, includedRevisions));
  const body = {
    schema: SELECTED_PUBLICATION_SUMMARY_SCHEMA,
    analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
    selected_review_batch_id: selectedBatchId,
    review_scope: 'SELECTED_REVIEW_BATCH',
    qualification_effect: 'NONE',
    coverage_state: 'PARTIAL',
    legal_coverage_confirmation: 'NONE',
    absence_confirmation: 'NONE',
    expected_store_version: storeVersion,
    expected_overlay_head_id: state.overlay_head_id,
    expected_active_release_id: state.release_pointer.active_release_id,
    included_revisions: includedRevisions,
    included_review_provenance: selectedReviewProvenance,
    selected_exclusions: selectedExclusions,
    unselected_candidates: unselectedCandidates,
    relationship_outcomes: relationshipOutcomes,
    source_scope: clone(state.analysis_snapshot.source_scope
      ?? state.analysis_snapshot.trust_envelope?.source_scope ?? null),
    source_gaps: clone(execution?.source_gaps || []),
    failed_source_unit_ids: clone(execution?.failed_source_unit_ids || []),
    prior_version: parent ? {
      storyline_release_id: parent.release.storyline_release_id,
      reviewed_snapshot_id: parent.reviewed.reviewed_snapshot_id,
      outcomes: priorOutcomes
    } : null,
    blockers: [...new Set(blockers)].sort(),
    status: blockers.length > 0 ? 'BLOCKED' : alreadyCurrent ? 'CURRENT' : 'READY'
  };
  return { ...body, publication_confirmation_id:
    contentId('selected-publication-confirmation', body) };
}

function closedSelectedPublicationInput(input) {
  assertPlainData(input);
  const keys = ['analysis_snapshot_id', 'selected_review_batch_id',
    'publication_confirmation_id', 'expected_store_version', 'expected_overlay_head_id',
    'expected_active_release_id', 'reviewer_id'];
  if (!exactKeys(input, keys)
    || !/^analysis-snapshot:[a-f0-9]{64}$/.test(input.analysis_snapshot_id || '')
    || !/^ordinary-selected-review-batch:[a-f0-9]{64}$/.test(input.selected_review_batch_id || '')
    || !/^selected-publication-confirmation:[a-f0-9]{64}$/
      .test(input.publication_confirmation_id || '')
    || !Number.isSafeInteger(input.expected_store_version) || input.expected_store_version < 0
    || (input.expected_overlay_head_id !== null
      && !/^review-overlay:[a-f0-9]{64}$/.test(input.expected_overlay_head_id || ''))
    || (input.expected_active_release_id !== null
      && !/^storyline-release:[a-f0-9]{64}$/.test(input.expected_active_release_id || ''))
    || typeof input.reviewer_id !== 'string' || !input.reviewer_id.trim()) {
    throw new Error('SELECTED_PUBLICATION_INPUT_INVALID');
  }
  return clone(input);
}

function selectedPublicationFingerprint(input) {
  return contentId('selected-publication-request', input);
}

function assertSelectedPublicationOperation(state, operation, input, requestFingerprint) {
  const { operation_id: operationId, ...body } = operation || {};
  const result = operation?.result;
  const resultKeys = ['active_release_id', 'former_release_id', 'parent_release_id',
    'publication_confirmation_id', 'published_at', 'reviewed_snapshot_id',
    'storyline_release_id', 'trust_envelope_id'];
  let active;
  try { active = validateSelectedRelease(state, result?.storyline_release_id); } catch {
    throw new Error('SELECTED_PUBLICATION_IDEMPOTENCY_CONFLICT');
  }
  const release = active?.release;
  const reviewed = active?.reviewed;
  const trust = active?.trust;
  if (!exactKeys(operation, ['operation_id', 'schema', 'publication_confirmation_id',
    'request_fingerprint', 'completed_at', 'result'])
    || operation.schema !== SELECTED_PUBLICATION_OPERATION_SCHEMA
    || operationId !== contentId('selected-publication-operation', body)
    || operation.publication_confirmation_id !== input.publication_confirmation_id
    || operation.request_fingerprint !== requestFingerprint
    || typeof operation.completed_at !== 'string' || Number.isNaN(Date.parse(operation.completed_at))
    || !exactKeys(result, resultKeys)
    || result.publication_confirmation_id !== input.publication_confirmation_id
    || result.published_at !== operation.completed_at
    || result.active_release_id !== result.storyline_release_id
    || result.former_release_id !== result.parent_release_id
    || !release || !reviewed || !trust
    || release.storyline_release_id !== result.storyline_release_id
    || release.reviewed_snapshot_id !== result.reviewed_snapshot_id
    || reviewed.trust_envelope_id !== result.trust_envelope_id
    || release.parent_release_id !== result.parent_release_id
    || release.published_at !== result.published_at
    ) {
    throw new Error('SELECTED_PUBLICATION_IDEMPOTENCY_CONFLICT');
  }
  return clone(result);
}

function createReviewWorkflow({ store, clock = () => new Date().toISOString(),
  loadCandidateSourceAudit = async () => ({ status: 'not_run', audit: null }) }) {
  if (!store || typeof store.readVersioned !== 'function' || typeof store.compareAndSwap !== 'function') {
    throw new TypeError('PHASE1B_STORE_REQUIRED');
  }

  async function load(analysisSnapshotId) {
    requiredString(analysisSnapshotId, 'analysis_snapshot_id');
    const entry = await store.readVersioned(analysisSnapshotId);
    if (!entry || entry.state?.schema !== 'storylines-phase1b-review-store/1.0.0') {
      throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
    }
    return entry;
  }

  async function getReviewWorkspace({ analysis_snapshot_id }) {
    const { state, version } = await load(analysis_snapshot_id);
    try { verifyReferenceFollowupResult(state.analysis_snapshot); } catch {
      throw new Error('PROCESS_REFERENCE_FOLLOWUP_INVALID');
    }
    const candidates = state.analysis_snapshot.candidates;
    const processDraft = isProcessProfile(state.analysis_snapshot.extraction_profile);
    let sourceAudit = null;
    let auditDiagnostics = new Map();
    if (processDraft) {
      const loadedAudit = await loadCandidateSourceAudit(clone(state.analysis_snapshot));
      if (!loadedAudit || !['not_run', 'partial', 'failed', 'ready'].includes(loadedAudit.status)
        || (loadedAudit.status === 'ready') !== Boolean(loadedAudit.audit)) {
        throw new Error('PROCESS_SOURCE_AUDIT_LOADER_INVALID');
      }
      if (loadedAudit.status === 'ready') {
        const selectedProposals = candidates.map(candidate => {
          const records = candidateRecords(state.analysis_snapshot, candidate.candidate_id);
          return { candidate_id: candidate.candidate_id, revision_id: records.revision.revision_id,
            proposed_value: clone(records.revision.proposed_value || candidate.value),
            clarification_state: records.clarificationState,
            is_original_revision: revisionParents(records.revision).length === 0 };
        });
        const projection = projectCandidateSourceAuditForReview({ analysis_snapshot: state.analysis_snapshot,
          candidate_source_audit: loadedAudit.audit, selected_proposals: selectedProposals });
        sourceAudit = projection.source_audit;
        auditDiagnostics = new Map(projection.item_diagnostics.map(row => [row.candidate_id, row]));
      } else {
        if (![loadedAudit.completed_batches, loadedAudit.total_batches]
          .filter(value => value != null).every(value => Number.isSafeInteger(value) && value >= 0)
          || (loadedAudit.pause_reason != null && !/^[A-Z0-9_:]+$/.test(loadedAudit.pause_reason))
          || (loadedAudit.failure != null && (!loadedAudit.failure
            || !/^[A-Z0-9_:]+$/.test(loadedAudit.failure.code || '')))) {
          throw new Error('PROCESS_SOURCE_AUDIT_LOADER_INVALID');
        }
        sourceAudit = { status: loadedAudit.status, candidate_source_audit_id:
          loadedAudit.candidate_source_audit_id || null, scope: 'ORIGINAL_CANDIDATE_PROPOSALS',
          clarification_revision_scope: 'NOT_AUDITED',
          completed_batches: loadedAudit.completed_batches || 0,
          total_batches: loadedAudit.total_batches || 0,
          pause_reason: loadedAudit.pause_reason || null,
          failure: loadedAudit.failure ? { code: loadedAudit.failure.code } : null };
      }
    }
    const itemFor = candidate => ({ ...reviewItem(state, candidate),
      ...(auditDiagnostics.has(candidate.candidate_id)
        ? { machine_source_audit: clone(auditDiagnostics.get(candidate.candidate_id)) } : {}) });
    const reviewQueue = candidates
      .filter((candidate) => isReviewableConcept(state.analysis_snapshot, candidate.concept_id))
      .filter((candidate) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(currentFinding(state, candidate.candidate_id).reviewState))
      .map(itemFor);
    const excluded = candidates
      .filter((candidate) => candidate.disposition === 'open_world'
        || ['REJECTED', 'DEFERRED'].includes(currentFinding(state, candidate.candidate_id).reviewState))
      .map((candidate) => {
        const finding = currentFinding(state, candidate.candidate_id);
        return {
          candidate_id: candidate.candidate_id,
          concept_id: candidate.concept_id,
          review_state: finding.reviewState,
          reason: ['REJECTED', 'DEFERRED'].includes(finding.reviewState) ? finding.reviewState : 'OPEN_WORLD',
          exact_paragraph: itemFor(candidate).exact_paragraph
        };
      });
    const proposedTrustEnvelope = buildTrustEnvelope(
      state,
      state.coverage_confirmations.map((row) => row.coverage_confirmation_id)
    );
    const releaseViews = Object.values(state.releases).map((release) => {
      const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
      const trust = state.trust_envelopes[reviewed.trust_envelope_id];
      return {
        storyline_release_id: release.storyline_release_id,
        parent_release_id: release.parent_release_id,
        published_at: release.published_at,
        accepted_facts: reviewed.accepted_revisions.map((revision) => {
          const candidate = state.analysis_snapshot.candidates.find((row) => row.candidate_id === revision.candidate_id);
          const context = itemFor(candidate);
          return {
            concept_id: revision.concept_id,
            value: clone(revision.value),
            exact_paragraph: context.exact_paragraph,
            governing_context: context.governing_context,
            wider_filing_url: context.wider_filing_url
          };
        }),
        trust_envelope: clone(trust)
      };
    });
    let inheritedReview = null;
    if (state.parent_workspace_ref?.analysis_snapshot_id) {
      const parent = await store.readVersioned(state.parent_workspace_ref.analysis_snapshot_id);
      if (parent) inheritedReview = {
        ...clone(state.parent_workspace_ref),
        review_comments: clone(parent.state.review_comments || []),
        review_overlays: clone(parent.state.review_overlays || [])
      };
    }
    let baseReleaseView = null;
    if (state.base_release_ref) {
      const ref = state.base_release_ref;
      const checkpoint = state.parent_install_checkpoint;
      const parent = await store.readVersioned(ref.analysis_snapshot_id);
      const release = parent?.state?.releases?.[ref.storyline_release_id];
      const reviewed = parent?.state?.reviewed_snapshots?.[ref.reviewed_snapshot_id];
      const trust = parent?.state?.trust_envelopes?.[ref.trust_envelope_id];
      const valid = ref.schema === 'storylines-base-release-ref/1.0.0'
        && checkpoint?.schema === 'storylines-parent-install-checkpoint/1.0.0'
        && checkpoint.analysis_snapshot_id === ref.analysis_snapshot_id
        && checkpoint.parent_workspace_key === ref.parent_workspace_key
        && checkpoint.active_release_id === ref.storyline_release_id
        && contentId('base-release-ref-content', ref) === checkpoint.base_release_ref_digest
        && contentId('parent-install-checkpoint', Object.fromEntries(Object.entries(checkpoint)
          .filter(([field]) => field !== 'parent_install_checkpoint_id')))
          === checkpoint.parent_install_checkpoint_id
        && release?.reviewed_snapshot_id === reviewed?.reviewed_snapshot_id
        && reviewed?.trust_envelope_id === trust?.trust_envelope_id
        && contentId('release-content', release) === ref.release_digest
        && contentId('reviewed-snapshot-content', reviewed) === ref.reviewed_snapshot_digest
        && contentId('trust-envelope-content', trust) === ref.trust_envelope_digest;
      if (!valid) throw new Error('BASE_RELEASE_REF_MISMATCH');
      baseReleaseView = {
        storyline_release_id: release.storyline_release_id,
        reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
        trust_envelope_id: trust.trust_envelope_id,
        published_at: release.published_at,
        accepted_facts: reviewed.accepted_revisions.map((revision) => ({
          candidate_id: revision.candidate_id,
          concept_id: revision.concept_id,
          value: clone(revision.value),
          evidence_span_id: revision.evidence_span_id
        })),
        trust_envelope: clone(trust)
      };
    }
    const executionCoverage = state.analysis_snapshot.execution_coverage || null;
    const runFailure = state.analysis_snapshot.trust_envelope?.failure;
    const repairIssues = processDraft ? (state.analysis_snapshot.reconciliation_issues || []).map(issue => {
      const reference = state.analysis_snapshot.unresolved_references?.find(row =>
        row.unresolved_reference_id === issue.unresolved_reference_id);
      return { ...clone(issue), reference_text: reference?.reference_text || null,
        quotation: reference?.evidence?.quotation || null };
    }) : [];
    const processStatus = processDraft ? {
      reading_status: executionCoverage?.status || state.analysis_snapshot.status || null,
      processed_source_unit_count: executionCoverage?.processed_source_unit_ids?.length || 0,
      total_source_unit_count: state.analysis_snapshot.source_units?.length || 0,
      failed_source_unit_count: executionCoverage?.failed_source_unit_ids?.length || 0,
      source_gap_count: executionCoverage?.source_gaps?.length || 0,
      unresolved_reference_count: state.analysis_snapshot.unresolved_references
        ?.filter(reference => reference.state !== 'RESOLVED').length || 0,
      context_delivery_state: state.analysis_snapshot.context_delivery?.state || null,
      context_limit_count: state.analysis_snapshot.context_overflow_records?.length || 0,
      run_paused_before_next_source_unit:
        runFailure?.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' && runFailure.stage !== 'section-reconciliation',
      reference_repair_status: runFailure?.stage === 'section-reconciliation'
        ? runFailure.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' ? 'PAUSED' : 'FAILED'
        : state.analysis_snapshot.status === 'completed' ? 'COMPLETED' : 'PENDING',
      reconciliation_issue_count: repairIssues.length,
      reconciliation_issues: repairIssues
    } : null;
    return {
      analysis_snapshot_id,
      transaction_id: state.analysis_snapshot.transaction_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      source_scope: state.analysis_snapshot.admission_scope === undefined
        ? null : clone(state.analysis_snapshot.admission_scope),
      ...(state.analysis_snapshot.source_scope === undefined ? {} : {
        selected_source_scope: clone(state.analysis_snapshot.source_scope)
      }),
      store_version: version,
      overlay_head_id: state.overlay_head_id,
      review_comments: clone(state.review_comments || []),
      review_queue: reviewQueue,
      workspace_mode: processDraft ? 'process_draft' : 'legacy_review',
      ...(processDraft && state.analysis_snapshot.extraction_profile.version === '2.0.0'
        ? { process_profile: Object.fromEntries(['profile_id', 'version', 'process_contract_version',
          'occurrence_identity_version'].map(field => [field, state.analysis_snapshot.extraction_profile[field]])) }
        : {}),
      draft_items: processDraft ? candidates.filter((candidate) => isReviewableConcept(state.analysis_snapshot, candidate.concept_id))
        .map(itemFor) : [],
      unverified_draft_items: processDraft ? candidates
        .filter((candidate) => !isReviewableConcept(state.analysis_snapshot, candidate.concept_id))
        .map(itemFor) : [],
      accepted_items: candidates
        .filter((candidate) => currentFinding(state, candidate.candidate_id).reviewState === 'ACCEPTED')
        .map(itemFor),
      excluded_items: excluded,
      coverage_confirmations: clone(state.coverage_confirmations),
      current_coverage_confirmations: clone(state.coverage_confirmations.filter((row) => row.overlay_head_id === state.overlay_head_id)),
      proposed_trust_envelope: proposedTrustEnvelope,
      reviewed_snapshots: Object.values(state.reviewed_snapshots).map(clone),
      releases: Object.values(state.releases).map(clone),
      release_views: releaseViews,
      release_pointer: clone(state.release_pointer),
      replay_issues: clone(state.replay_issues),
      parent_workspace_ref: clone(state.parent_workspace_ref),
      inherited_review: inheritedReview,
      base_release_view: baseReleaseView,
      process_status: processStatus,
      reference_followup: projectReferenceFollowupForPublic(state.analysis_snapshot),
      source_audit: sourceAudit,
      publication_summary: buildPublicationSummary(state, version)
    };
  }

  async function appendReviewComment(input) {
    for (const field of ['analysis_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
    if (typeof input.text !== 'string' || input.text.trim().length === 0) {
      throw new Error('REVIEW_COMMENT_TEXT_REQUIRED');
    }
    const text = input.text.trim();
    if (text.length > 5000) throw new Error('REVIEW_COMMENT_TEXT_TOO_LONG');
    if (!Number.isInteger(input.expected_store_version) || input.expected_store_version < 0) {
      throw new Error('REVIEW_COMMENT_STORE_VERSION_REQUIRED');
    }
    const entry = await load(input.analysis_snapshot_id);
    if (input.expected_store_version !== entry.version) throw new Error('PHASE1B_STORE_STALE_VERSION');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      text,
      reviewer_id: input.reviewer_id,
      created_at: clock(),
      previous_store_version: entry.version
    };
    const comment = { review_comment_id: contentId('review-comment', body), ...body };
    const next = clone(entry.state);
    next.review_comments = [...(next.review_comments || []), comment];
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(comment);
  }

  function assertReviewDecisionInput(input) {
    for (const field of ['analysis_snapshot_id', 'candidate_id', 'decision', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    if (!['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(input.decision)) throw new Error('REVIEW_DECISION_INVALID');
  }

  function buildDecisionOverlay(state, input, finding, reviewedAt, previousOverlayHeadId) {
    if (!isReviewableConcept(state.analysis_snapshot, finding.candidate.concept_id) && input.decision !== 'DEFER') {
      throw new Error('PHASE1B_REVIEW_SCOPE_EXCEEDED');
    }
    if (['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState)) {
      throw new Error('REVIEW_ITEM_ALREADY_DECIDED');
    }
    const reviewedValue = input.decision === 'EDIT' ? clone(input.edited_value) : finding.value;
    if (['ACCEPT', 'EDIT'].includes(input.decision)) {
      if (finding.reviewBlockers.length > 0) throw new Error(finding.reviewBlockers[0]);
      assertEvidenceStillExact(state.analysis_snapshot, finding);
      assertReviewedValue(state.analysis_snapshot, finding, reviewedValue);
      assertConditionBidLink(state.analysis_snapshot, finding.candidate, reviewedValue);
      assertRelativeOrderEvidence(state.analysis_snapshot, finding.candidate, reviewedValue);
    }
    const reviewState = input.decision === 'REJECT'
      ? 'REJECTED'
      : input.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED';
    const revisionBody = {
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      value: reviewedValue,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      evidence_span_ids: finding.evidenceSpanIds,
      review_state: reviewState,
      reviewer_id: input.reviewer_id,
      reviewed_at: reviewedAt,
      reason: input.reason
    };
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: contentId('reviewed-revision', revisionBody),
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      evidence_span_ids: finding.evidenceSpanIds,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: previousOverlayHeadId,
      decision: input.decision,
      reviewed_value: reviewedValue,
      reviewer_id: input.reviewer_id,
      reviewed_at: reviewedAt,
      reason: input.reason,
      replay_key: {
        evidence_span_id: finding.candidate.evidence.evidence_span_id,
        admission_set_id: state.analysis_snapshot.admission_set_id,
        occurrence_context: occurrenceContext(finding.occurrence)
      }
    };
    return {
      review_overlay_id: contentId('review-overlay', body),
      ...body,
      review_state: reviewState
    };
  }

  async function writeDecisionAgainstFinding(input, entry, finding, selectedOperation = null) {
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    const overlay = buildDecisionOverlay(state, input, finding, clock(), state.overlay_head_id);
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    if (selectedOperation) {
      const operation = buildSelectedDecisionOperation(input, selectedOperation.batch,
        overlay, selectedOperation.requestFingerprint);
      next.selected_review_decision_operations = {
        ...(next.selected_review_decision_operations || {}),
        [input.decision_request_id]: operation
      };
    }
    try {
      await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    } catch (error) {
      if (!selectedOperation) throw error;
      let current;
      try { current = await load(input.analysis_snapshot_id); } catch { throw error; }
      const recovered = selectedDecisionContext(current.state, input);
      if (!recovered.operation) throw error;
      return completedSelectedDecision(current.state, input, recovered.batch, recovered.item,
        recovered.operation, recovered.requestFingerprint);
    }
    return clone(overlay);
  }

  async function writeSelectedReplacement(input, entry, finding, selectedOperation) {
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) {
      throw new Error('STALE_OVERLAY_HEAD');
    }
    if (!['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState) || !finding.overlay) {
      throw new Error('SELECTED_REVIEW_REPLACEMENT_NOT_AVAILABLE');
    }
    const reviewedAt = clock();
    const reconsiderationBody = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: finding.revisionId,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: 'RECONSIDER',
      review_state: 'PROPOSED',
      reviewed_value: clone(finding.value),
      reviewer_id: input.reviewer_id,
      reviewed_at: reviewedAt,
      reason: SELECTED_REPLACEMENT_REASON,
      reconsidered_review_overlay_id: finding.overlay.review_overlay_id,
      replay_key: clone(finding.overlay.replay_key)
    };
    const reconsideration = {
      review_overlay_id: contentId('review-overlay', reconsiderationBody),
      ...reconsiderationBody
    };
    const reconsideredFinding = {
      ...finding,
      overlay: reconsideration,
      reviewState: 'PROPOSED',
      value: clone(reconsideration.reviewed_value),
      revisionId: reconsideration.reviewed_revision_id
    };
    const overlay = buildDecisionOverlay(state, input, reconsideredFinding, reviewedAt,
      reconsideration.review_overlay_id);
    const operation = buildSelectedDecisionOperation(input, selectedOperation.batch, overlay,
      selectedOperation.requestFingerprint, reconsideration);
    const next = clone(state);
    next.review_overlays.push(reconsideration, overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    next.selected_review_decision_operations = {
      ...(next.selected_review_decision_operations || {}),
      [input.decision_request_id]: operation
    };
    try {
      await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    } catch (error) {
      let current;
      try { current = await load(input.analysis_snapshot_id); } catch { throw error; }
      const recovered = selectedDecisionContext(current.state, input);
      if (!recovered.operation) throw error;
      return completedSelectedDecision(current.state, input, recovered.batch, recovered.item,
        recovered.operation, recovered.requestFingerprint);
    }
    return { reconsideration_overlay: clone(reconsideration), overlay: clone(overlay) };
  }

  async function appendDecisionAgainstFinding(input, resolveFinding) {
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    return writeDecisionAgainstFinding(input, entry, resolveFinding(state));
  }

  async function appendReviewDecision(input) {
    assertReviewDecisionInput(input);
    return appendDecisionAgainstFinding(input, state => currentFinding(state, input.candidate_id));
  }

  async function appendSelectedBatchDecision(input) {
    const selected = closedSelectedDecisionInput(input);
    const entry = await load(selected.analysis_snapshot_id);
    const context = selectedDecisionContext(entry.state, selected);
    if (context.operation) {
      return completedSelectedDecision(entry.state, selected, context.batch, context.item,
        context.operation, context.requestFingerprint);
    }
    const finding = selectedBatchFinding(entry.state, selected);
    if (selected.revision_intent === 'REPLACE_TERMINAL') {
      return writeSelectedReplacement(selected, entry, finding, context);
    }
    return writeDecisionAgainstFinding(selected, entry, finding, context);
  }

  async function getSelectedReviewBatch(input) {
    const selected = closedSelectedBatchReadInput(input);
    const entry = await load(selected.analysis_snapshot_id);
    const index = selectedReviewBatchIndex(entry.state);
    const { batch } = selectedBatchContext(entry.state, selected.selected_review_batch_id,
      selected.reviewer_id, index);
    const { operations } = selectedDecisionOperations(entry.state, index);
    const replayIssues = entry.state.replay_issues.filter(issue =>
      issue.target_selected_review_batch_id === batch.selected_review_batch_id).map(issue => {
      assertSelectedReplayIssue(issue, issue.request_fingerprint);
      return { replay_issue_id: issue.replay_issue_id, source_review_overlay_id: issue.source_review_overlay_id,
        source_candidate_id: issue.source_candidate_id, source_evidence_span_id: issue.source_evidence_span_id,
        match_count: issue.match_count, admission_lineage_match: issue.admission_lineage_match,
        reason: issue.reason, disposition: issue.disposition,
        source_selected_review_batch_id: issue.source_selected_review_batch_id,
        target_selected_review_batch_id: issue.target_selected_review_batch_id };
    });
    return {
      batch: clone(batch),
      store_version: entry.version,
      overlay_head_id: entry.state.overlay_head_id,
      replay_issues: replayIssues,
      items: batch.items.map(item => {
        const finding = selectedItemFinding(entry.state, batch, item);
        const operation = Object.values(operations).find(row =>
          row.selected_review_batch_id === batch.selected_review_batch_id
          && row.candidate_id === item.candidate_id
          && row.review_overlay_id === finding.overlay?.review_overlay_id);
        const currentDecision = operation && ['ACCEPTED', 'REJECTED', 'DEFERRED']
          .includes(finding.reviewState) ? {
            review_overlay_id: finding.overlay.review_overlay_id,
            decision: finding.overlay.decision,
            reason: finding.overlay.reason,
            reviewed_at: finding.overlay.reviewed_at
          } : null;
        return {
          candidate_id: item.candidate_id,
          concept_id: finding.candidate.concept_id,
          original_selected_revision_id: item.selected_revision_id,
          original_selected_value_id: item.selected_value_id,
          current_displayed_revision_id: finding.revisionId,
          current_displayed_value_id: contentId('ordinary-draft-value', finding.value),
          current_value: clone(finding.value),
          current_evidence_span_ids: clone(finding.evidenceSpanIds),
          checked_references: checkedProcessReferences(entry.state.analysis_snapshot, finding),
          current_review_state: finding.reviewState,
          current_decision: currentDecision
        };
      })
    };
  }

  async function listSelectedReviewGroups(input) {
    const selected = closedSelectedBatchListInput(input);
    const entry = await load(selected.analysis_snapshot_id);
    const index = selectedReviewBatchIndex(entry.state);
    selectedDecisionOperations(entry.state, index);
    const groups = [...index.batchesById.values()]
      .filter(batch => batch.reviewer_id === selected.reviewer_id)
      .sort((left, right) => right.created_at.localeCompare(left.created_at)
        || left.selected_review_batch_id.localeCompare(right.selected_review_batch_id));
    let start = 0;
    if (selected.after_selected_review_batch_id !== null) {
      const cursor = groups.findIndex(batch => batch.selected_review_batch_id
        === selected.after_selected_review_batch_id);
      if (cursor < 0) throw new Error('SELECTED_REVIEW_BATCH_CURSOR_INVALID');
      start = cursor + 1;
    }
    const page = groups.slice(start, start + selected.limit).map(batch => {
      const states = batch.items.map(item => selectedItemFinding(entry.state, batch, item).reviewState);
      return {
        selected_review_batch_id: batch.selected_review_batch_id,
        mode: batch.mode,
        created_at: batch.created_at,
        request_id: batch.request_id,
        selected_candidate_ids: batch.items.map(item => item.candidate_id),
        counts: {
          selected: states.length,
          proposed: states.filter(value => value === 'PROPOSED').length,
          accepted: states.filter(value => value === 'ACCEPTED').length,
          rejected: states.filter(value => value === 'REJECTED').length,
          deferred: states.filter(value => value === 'DEFERRED').length
        }
      };
    });
    return {
      total_group_count: groups.length,
      groups: clone(page),
      next_cursor: start + page.length < groups.length
        ? page.at(-1).selected_review_batch_id : null
    };
  }

  async function getSelectedPublicationSummary(input) {
    const selected = closedSelectedBatchReadInput(input);
    const entry = await load(selected.analysis_snapshot_id);
    return clone(buildSelectedPublicationSummary(entry.state, entry.version,
      selected.selected_review_batch_id, selected.reviewer_id));
  }

  async function confirmCoverage(input) {
    const entry = await load(input.analysis_snapshot_id);
    const confirmation = buildCoverageConfirmation(entry.state, input, clock());
    const next = clone(entry.state);
    if (!next.coverage_confirmations.some((row) => row.coverage_confirmation_id === confirmation.coverage_confirmation_id)) {
      next.coverage_confirmations.push(confirmation);
    }
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(confirmation);
  }

  async function sealReviewedStoryline(input) {
    const entry = await load(input.analysis_snapshot_id);
    if (isProcessProfile(entry.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_PUBLICATION_DISABLED');
    }
    const { trustEnvelope, reviewedSnapshot } = buildReviewedSnapshot(entry.state, input, clock());
    const next = clone(entry.state);
    next.trust_envelopes[trustEnvelope.trust_envelope_id] = trustEnvelope;
    next.reviewed_snapshots[reviewedSnapshot.reviewed_snapshot_id] = reviewedSnapshot;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(reviewedSnapshot);
  }

  async function publishReviewedStoryline(input) {
    assertPlainData(input);
    if (input && Object.hasOwn(input, 'selected_review_batch_id')) {
      return publishSelectedReviewedVersion(input);
    }
    const entry = await load(input.analysis_snapshot_id);
    if (isProcessProfile(entry.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_PUBLICATION_DISABLED');
    }
    const release = buildStorylineRelease(entry.state, input, clock());
    const next = clone(entry.state);
    next.releases[release.storyline_release_id] = release;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(release);
  }

  async function activateStorylineRelease(input) {
    const entry = await load(input.analysis_snapshot_id);
    if (isProcessProfile(entry.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_PUBLICATION_DISABLED');
    }
    const next = clone(entry.state);
    next.release_pointer = buildActiveReleasePointer(entry.state, input, clock());
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(next.release_pointer);
  }

  async function publishReviewedVersion(input) {
    for (const field of ['analysis_snapshot_id', 'publication_confirmation_id', 'reviewer_id']) {
      requiredString(input[field], field);
    }
    if (!Number.isInteger(input.expected_store_version) || input.expected_store_version < 0) {
      throw new Error('PUBLICATION_STORE_VERSION_REQUIRED');
    }
    const requestFingerprint = publicationRequestFingerprint(input);
    const entry = await load(input.analysis_snapshot_id);
    if (isProcessProfile(entry.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_PUBLICATION_DISABLED');
    }
    const priorOperation = entry.state.publication_operations?.[input.publication_confirmation_id];
    if (priorOperation) {
      if (priorOperation.request_fingerprint !== requestFingerprint) {
        throw new Error('PUBLICATION_IDEMPOTENCY_CONFLICT');
      }
      return clone(priorOperation.result);
    }
    if (input.expected_store_version !== entry.version) throw new Error('PHASE1B_STORE_STALE_VERSION');
    if ((input.expected_overlay_head_id ?? null) !== entry.state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    if ((input.expected_active_release_id ?? null) !== entry.state.release_pointer.active_release_id) {
      throw new Error('STALE_ACTIVE_RELEASE');
    }
    const summary = buildPublicationSummary(entry.state, entry.version);
    if (summary.publication_confirmation_id !== input.publication_confirmation_id) {
      throw new Error('PUBLICATION_CONFIRMATION_MISMATCH');
    }
    if (summary.status !== 'READY') {
      throw new Error(`PUBLICATION_NOT_AVAILABLE:${summary.status}:${summary.blockers.join(',')}`);
    }

    const completedAt = clock();
    const next = clone(entry.state);
    const confirmation = buildCoverageConfirmation(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      ...summary.coverage,
      expected_overlay_head_id: input.expected_overlay_head_id,
      reviewer_id: input.reviewer_id,
      reason: 'Confirmed the displayed governed source scope. Source context outside this scope is not confirmed.'
    }, completedAt);
    if (!next.coverage_confirmations.some((row) => row.coverage_confirmation_id === confirmation.coverage_confirmation_id)) {
      next.coverage_confirmations.push(confirmation);
    }
    const { trustEnvelope, reviewedSnapshot } = buildReviewedSnapshot(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      expected_overlay_head_id: input.expected_overlay_head_id,
      coverage_confirmation_ids: [confirmation.coverage_confirmation_id],
      reviewer_id: input.reviewer_id
    }, completedAt);
    next.trust_envelopes[trustEnvelope.trust_envelope_id] = trustEnvelope;
    next.reviewed_snapshots[reviewedSnapshot.reviewed_snapshot_id] = reviewedSnapshot;
    const release = buildStorylineRelease(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      parent_release_id: input.expected_active_release_id ?? null,
      expected_active_release_id: input.expected_active_release_id ?? null,
      reviewer_id: input.reviewer_id
    }, completedAt);
    next.releases[release.storyline_release_id] = release;
    next.release_pointer = buildActiveReleasePointer(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      expected_active_release_id: input.expected_active_release_id ?? null,
      reviewer_id: input.reviewer_id
    }, completedAt);
    const result = {
      publication_confirmation_id: input.publication_confirmation_id,
      coverage_confirmation_id: confirmation.coverage_confirmation_id,
      trust_envelope_id: trustEnvelope.trust_envelope_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      parent_release_id: release.parent_release_id,
      active_release_id: next.release_pointer.active_release_id,
      former_release_id: next.release_pointer.former_release_id,
      published_at: completedAt
    };
    next.publication_operations = {
      ...(next.publication_operations || {}),
      [input.publication_confirmation_id]: {
        publication_confirmation_id: input.publication_confirmation_id,
        request_fingerprint: requestFingerprint,
        completed_at: completedAt,
        result: clone(result)
      }
    };
    try {
      await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    } catch (error) {
      const current = await load(input.analysis_snapshot_id);
      const completed = current.state.publication_operations?.[input.publication_confirmation_id];
      if (completed?.request_fingerprint === requestFingerprint) return clone(completed.result);
      throw error;
    }
    return clone(result);
  }

  async function publishSelectedReviewedVersion(input) {
    const selected = closedSelectedPublicationInput(input);
    const requestFingerprint = selectedPublicationFingerprint(selected);
    const entry = await load(selected.analysis_snapshot_id);
    const priorOperation = entry.state.publication_operations?.[selected.publication_confirmation_id];
    if (priorOperation) {
      return assertSelectedPublicationOperation(entry.state, priorOperation, selected, requestFingerprint);
    }
    if (selected.expected_store_version !== entry.version) {
      throw new Error('PHASE1B_STORE_STALE_VERSION');
    }
    if (selected.expected_overlay_head_id !== entry.state.overlay_head_id) {
      throw new Error('STALE_OVERLAY_HEAD');
    }
    if (selected.expected_active_release_id !== entry.state.release_pointer.active_release_id) {
      throw new Error('STALE_ACTIVE_RELEASE');
    }
    const summary = buildSelectedPublicationSummary(entry.state, entry.version,
      selected.selected_review_batch_id, selected.reviewer_id);
    if (summary.publication_confirmation_id !== selected.publication_confirmation_id) {
      throw new Error('SELECTED_PUBLICATION_CONFIRMATION_MISMATCH');
    }
    if (summary.status !== 'READY') {
      throw new Error(`SELECTED_PUBLICATION_NOT_AVAILABLE:${summary.status}:${summary.blockers.join(',')}`);
    }
    const completedAt = clock();
    const next = clone(entry.state);
    const includedIds = new Set(summary.included_revisions.map(row => row.candidate_id));
    const excludedItems = next.analysis_snapshot.candidates
      .filter(candidate => !includedIds.has(candidate.candidate_id))
      .map(candidate => {
        const finding = currentFinding(next, candidate.candidate_id);
        return {
          candidate_id: candidate.candidate_id,
          occurrence_id: finding.occurrence.occurrence_id,
          concept_id: candidate.concept_id,
          review_state: finding.reviewState,
          disposition: candidate.disposition,
          disposition_reason: candidate.disposition_reason || null
        };
      });
    const parent = validateSelectedParent(next);
    const selectedReviewBatchIds = [...new Set([
      ...(parent?.provenance.selected_review_batch_ids || []),
      selected.selected_review_batch_id
    ])].sort();
    const selectedBatchCandidateIds = new Set(next.selected_review_batches
      .find(saved => saved.selected_review_batch_id === selected.selected_review_batch_id).items
      .map(item => item.candidate_id));
    const humanReviewScope = {
      schema: SELECTED_HUMAN_REVIEW_SCOPE_SCHEMA,
      selected_review_batch_id: selected.selected_review_batch_id,
      qualification_effect: 'NONE',
      coverage_state: 'PARTIAL',
      legal_coverage_confirmed: false,
      absence_confirmed: false,
      included_revision_ids: summary.included_revisions.map(row => row.revision_id),
      selected_included_candidate_ids: summary.included_review_provenance
        .filter(row => selectedBatchCandidateIds.has(row.candidate_id))
        .map(row => row.candidate_id),
      carried_candidate_ids: summary.included_revisions
        .filter(row => !selectedBatchCandidateIds.has(row.candidate_id))
        .map(row => row.candidate_id),
      selected_excluded_candidate_ids: summary.selected_exclusions.map(row => row.candidate_id),
      unselected_candidate_ids: summary.unselected_candidates
        .filter(row => !includedIds.has(row.candidate_id))
        .map(row => row.candidate_id),
      prior_outcomes: clone(summary.prior_version?.outcomes || []),
      relationship_outcomes: clone(summary.relationship_outcomes)
    };
    const trustBody = {
      analysis_snapshot_id: selected.analysis_snapshot_id,
      admission_set_id: next.analysis_snapshot.admission_set_id,
      execution_coverage: clone(next.analysis_snapshot.execution_coverage),
      coverage_confirmation_ids: [],
      confirmed_coverage: [],
      source_gaps: clone(summary.source_gaps),
      failed_source_unit_ids: clone(summary.failed_source_unit_ids),
      excluded_items: excludedItems,
      source_scope: clone(summary.source_scope),
      human_review_scope: humanReviewScope
    };
    const trustEnvelope = {
      trust_envelope_id: contentId('trust-envelope', trustBody), ...trustBody
    };
    const provenance = {
      schema: SELECTED_REVIEW_PROVENANCE_SCHEMA,
      selected_review_batch_ids: selectedReviewBatchIds,
      items: clone(summary.included_review_provenance)
    };
    const reviewedBody = {
      analysis_snapshot_id: selected.analysis_snapshot_id,
      admission_set_id: next.analysis_snapshot.admission_set_id,
      review_head_id: next.overlay_head_id,
      coverage_confirmation_ids: [],
      trust_envelope_id: trustEnvelope.trust_envelope_id,
      narrative_revision_id: null,
      accepted_revisions: clone(summary.included_revisions),
      selected_review_provenance: provenance,
      sealed_by: selected.reviewer_id,
      sealed_at: completedAt
    };
    const reviewedSnapshot = {
      reviewed_snapshot_id: contentId('reviewed-snapshot', reviewedBody), ...reviewedBody
    };
    next.trust_envelopes[trustEnvelope.trust_envelope_id] = trustEnvelope;
    next.reviewed_snapshots[reviewedSnapshot.reviewed_snapshot_id] = reviewedSnapshot;
    const release = buildStorylineRelease(next, {
      analysis_snapshot_id: selected.analysis_snapshot_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      parent_release_id: selected.expected_active_release_id,
      expected_active_release_id: selected.expected_active_release_id,
      reviewer_id: selected.reviewer_id
    }, completedAt);
    next.releases[release.storyline_release_id] = release;
    next.release_pointer = buildActiveReleasePointer(next, {
      analysis_snapshot_id: selected.analysis_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      expected_active_release_id: selected.expected_active_release_id,
      reviewer_id: selected.reviewer_id
    }, completedAt);
    const result = {
      publication_confirmation_id: selected.publication_confirmation_id,
      trust_envelope_id: trustEnvelope.trust_envelope_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      parent_release_id: release.parent_release_id,
      active_release_id: next.release_pointer.active_release_id,
      former_release_id: next.release_pointer.former_release_id,
      published_at: completedAt
    };
    const operationBody = {
      schema: SELECTED_PUBLICATION_OPERATION_SCHEMA,
      publication_confirmation_id: selected.publication_confirmation_id,
      request_fingerprint: requestFingerprint,
      completed_at: completedAt,
      result: clone(result)
    };
    next.publication_operations = {
      ...(next.publication_operations || {}),
      [selected.publication_confirmation_id]: {
        operation_id: contentId('selected-publication-operation', operationBody),
        ...operationBody
      }
    };
    try {
      await store.compareAndSwap(selected.analysis_snapshot_id, entry.version, next);
    } catch (error) {
      const current = await load(selected.analysis_snapshot_id);
      const completed = current.state.publication_operations?.[selected.publication_confirmation_id];
      if (completed) return assertSelectedPublicationOperation(current.state, completed,
        selected, requestFingerprint);
      throw error;
    }
    return clone(result);
  }

  async function reconsiderReviewDecision(input) {
    for (const field of ['analysis_snapshot_id', 'candidate_id', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    const finding = currentFinding(state, input.candidate_id);
    if (!isReviewableConcept(state.analysis_snapshot, finding.candidate.concept_id)) throw new Error('PHASE1B_REVIEW_SCOPE_EXCEEDED');
    if (!['REJECTED', 'DEFERRED'].includes(finding.reviewState)) throw new Error('RECONSIDERATION_NOT_AVAILABLE');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: input.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: finding.revisionId,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: 'RECONSIDER',
      review_state: 'PROPOSED',
      reviewed_value: finding.value,
      reviewer_id: input.reviewer_id,
      reviewed_at: clock(),
      reason: input.reason,
      reconsidered_review_overlay_id: finding.overlay.review_overlay_id,
      replay_key: clone(finding.overlay.replay_key)
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(overlay);
  }

  async function reopenStorylineRelease(input) {
    for (const field of ['analysis_snapshot_id', 'storyline_release_id', 'candidate_id', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    if (state.release_pointer.active_release_id !== input.storyline_release_id || !state.releases[input.storyline_release_id]) {
      throw new Error('ACTIVE_RELEASE_REQUIRED');
    }
    const finding = currentFinding(state, input.candidate_id);
    if (finding.reviewState !== 'ACCEPTED') throw new Error('ONLY_ACCEPTED_FINDING_CAN_REOPEN');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: input.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: finding.revisionId,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: 'REOPEN',
      review_state: 'PROPOSED',
      reviewed_value: finding.value,
      reviewer_id: input.reviewer_id,
      reviewed_at: clock(),
      reason: input.reason,
      reopened_release_id: input.storyline_release_id,
      replay_key: clone(finding.overlay?.replay_key || {
        evidence_span_id: finding.candidate.evidence.evidence_span_id,
        admission_set_id: state.analysis_snapshot.admission_set_id,
        occurrence_context: occurrenceContext(finding.occurrence)
      })
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(overlay);
  }

  async function replaySelectedCorrection(rawInput) {
    const input = closedSelectedReplayInput(rawInput);
    if (typeof store.compareAndSwapPair !== 'function') throw new Error('ATOMIC_REPLAY_STORE_REQUIRED');
    const requestFingerprint = contentId('ordinary-selected-correction-replay-request', input);
    const source = await load(input.source_analysis_snapshot_id);
    const target = await load(input.target_analysis_snapshot_id);
    if (!isProcessProfile(source.state.analysis_snapshot.extraction_profile)
      || !isProcessProfile(target.state.analysis_snapshot.extraction_profile)) {
      throw new Error('SELECTED_CORRECTION_REPLAY_PROCESS_PROFILE_REQUIRED');
    }
    if (source.state.analysis_snapshot.transaction_id !== target.state.analysis_snapshot.transaction_id) {
      throw new Error('SELECTED_CORRECTION_REPLAY_TRANSACTION_MISMATCH');
    }
    if (!isDeepStrictEqual(source.state.analysis_snapshot.extraction_profile,
      target.state.analysis_snapshot.extraction_profile)) {
      throw new Error('SELECTED_CORRECTION_REPLAY_PROFILE_MISMATCH');
    }
    const targetIndex = selectedReviewBatchIndex(target.state);
    const existingOperations = selectedDecisionOperations(target.state, targetIndex).operations;
    const existing = existingOperations[input.replay_request_id];
    if (existing) {
      if (existing.schema !== SELECTED_REPLAY_OPERATION_SCHEMA
        || existing.request_fingerprint !== requestFingerprint) {
        throw new Error('SELECTED_CORRECTION_REPLAY_IDEMPOTENCY_CONFLICT');
      }
      const overlay = target.state.review_overlays.find(row => row.review_overlay_id
        === existing.review_overlay_id);
      return { disposition: 'REPLAYED', overlay: clone(overlay) };
    }
    const existingIssue = target.state.replay_issues.find(row => row.replay_request_id
      === input.replay_request_id);
    if (existingIssue) {
      return clone(assertSelectedReplayIssue(existingIssue, requestFingerprint));
    }
    const targetBatch = targetIndex.batchesById.get(input.target_selected_review_batch_id);
    if (!targetBatch) throw new Error('SELECTED_REVIEW_BATCH_NOT_FOUND');
    if ((input.expected_source_overlay_head_id ?? null) !== source.state.overlay_head_id
      || (input.expected_target_overlay_head_id ?? null) !== target.state.overlay_head_id) {
      throw new Error('STALE_OVERLAY_HEAD');
    }
    const sourceIndex = selectedReviewBatchIndex(source.state);
    const sourceBatch = sourceIndex.batchesById.get(input.source_selected_review_batch_id);
    if (!sourceBatch) throw new Error('SELECTED_REVIEW_BATCH_NOT_FOUND');
    const correction = source.state.review_overlays.find(row => row.review_overlay_id
      === input.source_review_overlay_id);
    const sourceOperation = Object.values(selectedDecisionOperations(source.state, sourceIndex).operations)
      .find(row => row.review_overlay_id === correction?.review_overlay_id
        && row.selected_review_batch_id === sourceBatch.selected_review_batch_id);
    if (!correction || !sourceOperation
      || !['EDIT', 'ACCEPT', 'REJECT', 'DEFER'].includes(correction.decision)
      || currentOverlay(source.state, correction.candidate_id)?.review_overlay_id
        !== correction.review_overlay_id) {
      throw new Error('REPLAYABLE_SELECTED_REVIEW_OVERLAY_NOT_FOUND');
    }
    if (sourceBatch.reviewer_id !== targetBatch.reviewer_id
      || correction.reviewer_id !== sourceBatch.reviewer_id) {
      throw new Error('SELECTED_CORRECTION_REPLAY_REVIEWER_MISMATCH');
    }
    const sourceOwned = sourceIndex.owners.get(correction.candidate_id);
    if (!sourceOwned || sourceOwned.batch.selected_review_batch_id !== sourceBatch.selected_review_batch_id) {
      throw new Error('REPLAYABLE_SELECTED_REVIEW_OVERLAY_NOT_FOUND');
    }
    const sourceBase = selectedItemFinding(source.state, sourceBatch, sourceOwned.item, null);
    const lineageMatches = admissionDescendsFrom(target.state.analysis_snapshot,
      correction.replay_key.admission_set_id);
    const sourceOccurrence = source.state.analysis_snapshot.occurrences.find(row =>
      row.occurrence_id === correction.occurrence_id);
    const matches = lineageMatches && sourceOccurrence
      ? target.state.analysis_snapshot.candidates.filter(candidate => {
        const records = candidateRecords(target.state.analysis_snapshot, candidate.candidate_id);
        const finding = currentFinding(target.state, candidate.candidate_id);
        return candidate.evidence.evidence_span_id === correction.replay_key.evidence_span_id
          && contentId('occurrence-context', occurrenceContext(records.occurrence))
            === contentId('occurrence-context', occurrenceContext(sourceOccurrence))
          && (isDeepStrictEqual(finding.value, correction.reviewed_value)
            || (correction.decision === 'EDIT'
              && isDeepStrictEqual(finding.value, sourceBase.value)))
          && isDeepStrictEqual(finding.evidenceSpanIds, correction.evidence_span_ids);
      }) : [];
    const owner = matches.length === 1 ? targetIndex.owners.get(matches[0].candidate_id) : null;
    if (matches.length !== 1 || owner?.batch.selected_review_batch_id
      !== targetBatch.selected_review_batch_id) {
      const issueBody = {
        source_review_overlay_id: correction.review_overlay_id,
        source_candidate_id: correction.candidate_id,
        source_occurrence_id: correction.occurrence_id,
        source_evidence_span_id: correction.evidence_span_id,
        target_analysis_snapshot_id: input.target_analysis_snapshot_id,
        match_count: matches.length,
        admission_lineage_match: lineageMatches,
        reason: matches.length === 0 ? 'NO_EXACT_MATCH'
          : matches.length > 1 ? 'AMBIGUOUS_MATCH' : 'MATCH_OUTSIDE_SELECTED_BATCH',
        disposition: 'review_queue',
        replay_request_id: input.replay_request_id,
        request_fingerprint: requestFingerprint,
        source_selected_review_batch_id: sourceBatch.selected_review_batch_id,
        target_selected_review_batch_id: targetBatch.selected_review_batch_id
      };
      const issue = { replay_issue_id: contentId('correction-replay-issue', issueBody), ...issueBody };
      const next = clone(target.state);
      next.replay_issues.push(issue);
      try {
        await store.compareAndSwapPair({ sourceKey: input.source_analysis_snapshot_id,
          expectedSourceVersion: source.version, targetKey: input.target_analysis_snapshot_id,
          expectedTargetVersion: target.version, nextTargetState: next });
      } catch (error) {
        const recovered = await load(input.target_analysis_snapshot_id);
        const saved = recovered.state.replay_issues.find(row => row.replay_request_id
          === input.replay_request_id);
        if (!saved) throw error;
        try { return clone(assertSelectedReplayIssue(saved, requestFingerprint)); }
        catch { throw error; }
      }
      return clone(issue);
    }
    const finding = currentFinding(target.state, matches[0].candidate_id);
    if (finding.reviewState !== 'PROPOSED') throw new Error('TARGET_REVIEW_DECISION_EXISTS');
    const decisionInput = {
      analysis_snapshot_id: input.target_analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      decision: correction.decision,
      reviewer_id: correction.reviewer_id,
      reason: correction.reason,
      ...(correction.decision === 'EDIT' ? { edited_value: clone(correction.reviewed_value) } : {})
    };
    const overlay = buildDecisionOverlay(target.state, decisionInput, finding,
      correction.reviewed_at, target.state.overlay_head_id);
    const operationBody = {
      schema: SELECTED_REPLAY_OPERATION_SCHEMA,
      replay_request_id: input.replay_request_id,
      request_fingerprint: requestFingerprint,
      selected_review_batch_id: targetBatch.selected_review_batch_id,
      candidate_id: finding.candidate.candidate_id,
      review_overlay_id: overlay.review_overlay_id,
      source_analysis_snapshot_id: input.source_analysis_snapshot_id,
      target_analysis_snapshot_id: input.target_analysis_snapshot_id,
      source_selected_review_batch_id: sourceBatch.selected_review_batch_id,
      target_selected_review_batch_id: targetBatch.selected_review_batch_id,
      source_candidate_id: correction.candidate_id,
      target_candidate_id: finding.candidate.candidate_id,
      source_review_overlay_id: correction.review_overlay_id,
      expected_source_overlay_head_id: input.expected_source_overlay_head_id,
      expected_target_overlay_head_id: input.expected_target_overlay_head_id,
      replayed_at: clock()
    };
    const operation = {
      operation_id: contentId('ordinary-selected-review-decision-operation', operationBody),
      ...operationBody
    };
    const next = clone(target.state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    next.selected_review_decision_operations = {
      ...(next.selected_review_decision_operations || {}),
      [input.replay_request_id]: operation
    };
    try {
      await store.compareAndSwapPair({ sourceKey: input.source_analysis_snapshot_id,
        expectedSourceVersion: source.version, targetKey: input.target_analysis_snapshot_id,
        expectedTargetVersion: target.version, nextTargetState: next });
    } catch (error) {
      const recovered = await load(input.target_analysis_snapshot_id);
      const saved = selectedDecisionOperations(recovered.state).operations[input.replay_request_id];
      if (!saved || saved.schema !== SELECTED_REPLAY_OPERATION_SCHEMA
        || saved.request_fingerprint !== requestFingerprint) throw error;
      const savedOverlay = recovered.state.review_overlays.find(row => row.review_overlay_id
        === saved.review_overlay_id);
      return { disposition: 'REPLAYED', overlay: clone(savedOverlay) };
    }
    return { disposition: 'REPLAYED', overlay: clone(overlay) };
  }

  async function replayCorrection(input) {
    for (const field of ['source_analysis_snapshot_id', 'target_analysis_snapshot_id', 'review_overlay_id']) {
      requiredString(input[field], field);
    }
    if (input.source_analysis_snapshot_id === input.target_analysis_snapshot_id) {
      throw new Error('PHASE1B_REPLAY_DISTINCT_WORKSPACES_REQUIRED');
    }
    if (typeof store.compareAndSwapPair !== 'function') throw new Error('ATOMIC_REPLAY_STORE_REQUIRED');
    const source = await load(input.source_analysis_snapshot_id);
    if (isProcessProfile(source.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_REPLAY_DISABLED');
    }
    const correction = source.state.review_overlays.find((row) => row.review_overlay_id === input.review_overlay_id);
    if (!correction || !['EDIT', 'ACCEPT', 'REJECT', 'DEFER'].includes(correction.decision)) {
      throw new Error('REPLAYABLE_REVIEW_OVERLAY_NOT_FOUND');
    }
    if (currentOverlay(source.state, correction.candidate_id)?.review_overlay_id !== correction.review_overlay_id) {
      throw new Error('OBSOLETE_REVIEW_OVERLAY');
    }
    const target = await load(input.target_analysis_snapshot_id);
    if (isProcessProfile(target.state.analysis_snapshot.extraction_profile)) {
      throw new Error('PROCESS_DRAFT_REPLAY_DISABLED');
    }
    if ((input.expected_target_overlay_head_id ?? null) !== target.state.overlay_head_id) {
      throw new Error('STALE_TARGET_OVERLAY_HEAD');
    }
    const priorReplay = target.state.review_overlays.find((row) => row.replayed_from_review_overlay_id === correction.review_overlay_id);
    if (priorReplay) return clone(priorReplay);
    const lineageMatches = admissionDescendsFrom(target.state.analysis_snapshot, correction.replay_key.admission_set_id);
    const matches = lineageMatches ? target.state.analysis_snapshot.candidates.filter((candidate) => {
      const records = candidateRecords(target.state.analysis_snapshot, candidate.candidate_id);
      return candidate.evidence.evidence_span_id === correction.replay_key.evidence_span_id
        && contentId('occurrence-context', occurrenceContext(records.occurrence)) === contentId('occurrence-context', correction.replay_key.occurrence_context);
    }) : [];
    if (matches.length !== 1) {
      const issue = {
        replay_issue_id: contentId('correction-replay-issue', {
          source_review_overlay_id: correction.review_overlay_id,
          target_analysis_snapshot_id: input.target_analysis_snapshot_id,
          match_count: matches.length,
          admission_lineage_match: lineageMatches
        }),
        source_review_overlay_id: correction.review_overlay_id,
        target_analysis_snapshot_id: input.target_analysis_snapshot_id,
        match_count: matches.length,
        admission_lineage_match: lineageMatches,
        disposition: 'review_queue'
      };
      const next = clone(target.state);
      next.replay_issues.push(issue);
      await store.compareAndSwapPair({
        sourceKey: input.source_analysis_snapshot_id,
        expectedSourceVersion: source.version,
        targetKey: input.target_analysis_snapshot_id,
        expectedTargetVersion: target.version,
        nextTargetState: next
      });
      return clone(issue);
    }
    const finding = currentFinding(target.state, matches[0].candidate_id);
    if (finding.reviewState !== 'PROPOSED') throw new Error('TARGET_REVIEW_DECISION_EXISTS');
    const body = {
      analysis_snapshot_id: input.target_analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: correction.reviewed_revision_id,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: target.state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: target.state.overlay_head_id,
      decision: correction.decision,
      review_state: correction.review_state,
      reviewed_value: clone(correction.reviewed_value),
      reviewer_id: correction.reviewer_id,
      reviewed_at: clock(),
      reason: correction.reason,
      replayed_from_review_overlay_id: correction.review_overlay_id,
      replay_key: {
        ...clone(correction.replay_key),
        admission_set_id: target.state.analysis_snapshot.admission_set_id
      }
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(target.state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwapPair({
      sourceKey: input.source_analysis_snapshot_id,
      expectedSourceVersion: source.version,
      targetKey: input.target_analysis_snapshot_id,
      expectedTargetVersion: target.version,
      nextTargetState: next
    });
    return clone(overlay);
  }

  async function getStorylineRelease({ analysis_snapshot_id, storyline_release_id }) {
    const { state } = await load(analysis_snapshot_id);
    const release = state.releases[storyline_release_id];
    if (!release) throw new Error('STORYLINE_RELEASE_NOT_FOUND');
    const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
    return {
      ...clone(release),
      reviewed_snapshot: clone(reviewed),
      trust_envelope: clone(state.trust_envelopes[reviewed.trust_envelope_id])
    };
  }

  return {
    activateStorylineRelease,
    appendReviewComment,
    appendReviewDecision,
    appendSelectedBatchDecision,
    confirmCoverage,
    getReviewWorkspace,
    getSelectedReviewBatch,
    listSelectedReviewGroups,
    getSelectedPublicationSummary,
    getStorylineRelease,
    publishReviewedVersion,
    publishSelectedReviewedVersion,
    publishReviewedStoryline,
    reconsiderReviewDecision,
    reopenStorylineRelease,
    replaySelectedCorrection,
    replayCorrection,
    sealReviewedStoryline
  };
}

module.exports = { createReviewWorkflow };
