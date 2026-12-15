'use strict';

const path = require('node:path');

const { contentId } = require('../../lib/storylines/phase0-analysis');
const { sha256 } = require('../../lib/storylines/utf8-coordinates');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../../lib/storylines/phase1c-candidate-source-audit');
const { prepareSelectedReviewBatch }
  = require('../../lib/storylines/ordinary-selected-review-batch');
const { classifyOrdinaryBackgroundRecordScope }
  = require('../../lib/storylines/ordinary-background-record-scope');
const { createMemoryPhase1BStore } = require('../../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../../lib/storylines/phase1b-review');
const { createStorylineReadScopeReader, assertStorylineReleaseEntry }
  = require('../../lib/storylines/read-scope');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../../lib/server/ordinary-analysis-result-package');
const { readSavedCandidateSourceAudit }
  = require('../../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../../lib/server/storyline-read-scope');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../../lib/storylines/phase2-disclosure-profile');
const { createOrdinaryAnalysisResultFixture }
  = require('./ordinary-analysis-result-fixture');

function batchFingerprintBody(batch) {
  return {
    schema: batch.schema,
    mode: batch.mode,
    assessment_partition: batch.assessment_partition,
    qualification_effect: batch.qualification_effect,
    request_id: batch.request_id,
    ordinary_analysis_job_id: batch.ordinary_analysis_job_id,
    result_package_receipt_id: batch.result_package_receipt_id,
    source_bundle_id: batch.source_bundle_id,
    analysis_run_id: batch.analysis_run_id,
    analysis_snapshot_id: batch.analysis_snapshot_id,
    candidate_source_audit_id: batch.candidate_source_audit_id,
    reviewer_id: batch.reviewer_id,
    items: structuredClone(batch.items)
  };
}

function bindBatchToSnapshot(batch, snapshot) {
  batch.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  batch.request_fingerprint = contentId('ordinary-selected-review-request',
    batchFingerprintBody(batch));
  const { selected_review_batch_id: omitted, ...body } = batch;
  void omitted;
  batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', body);
}

function finaliseBackgroundRange(snapshot, canonicalBytes) {
  const units = snapshot.section_manifest.units;
  const rangeBody = {
    range_key: 'BACKGROUND',
    scope_role: 'BACKGROUND',
    document_id: snapshot.section_manifest.document_id,
    start_byte: units[0].start_byte,
    end_byte: units.at(-1).end_byte,
    text_sha256: sha256(canonicalBytes.subarray(units[0].start_byte, units.at(-1).end_byte))
  };
  const range = {
    range_id: contentId('source-range', rangeBody),
    range_key: rangeBody.range_key,
    scope_role: rangeBody.scope_role,
    start_byte: rangeBody.start_byte,
    end_byte: rangeBody.end_byte,
    text_sha256: rangeBody.text_sha256
  };
  snapshot.source_scope = {
    state: 'PARTIAL',
    basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false,
    document_id: rangeBody.document_id,
    selected_source_unit_ids: units.map(row => row.source_unit_id),
    selected_ranges: [structuredClone(range)]
  };
  snapshot.section_manifest.ranges = [structuredClone(range)];
  snapshot.section_manifest.source_scope = {
    state: 'SELECTED_RANGES_ONLY',
    whole_document_complete: false,
    selected_range_ids: [range.range_id]
  };
  snapshot.section_manifest.unit_provenance = units.map(row => ({
    source_unit_id: row.source_unit_id,
    range_ref: {
      range_id: range.range_id,
      range_key: range.range_key,
      scope_role: range.scope_role
    }
  }));
  delete snapshot.section_manifest.section_manifest_id;
  snapshot.section_manifest.section_manifest_id = contentId('ordered-section-manifest',
    snapshot.section_manifest);
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  return range;
}

function decisionInput(snapshot, batch, item, overrides = {}) {
  return {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    expected_displayed_revision_id: item.selected_revision_id,
    expected_displayed_value_id: item.selected_value_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555',
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: batch.reviewer_id,
    reason: 'Checked against the selected exact evidence.',
    ...overrides
  };
}

function publicationInput(snapshot, batch, summary) {
  return {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: batch.reviewer_id
  };
}

function authoringInput(snapshot, batch, evidence, overrides = {}) {
  return {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    authoring_request_id: '88888888-8888-4888-8888-888888888888',
    effect: 'ADD_MISSING_FACT',
    source_candidate_id: null,
    expected_source_revision_id: null,
    expected_source_value_id: null,
    previous_lawyer_fact_id: null,
    expected_authored_revision_id: null,
    expected_authored_value_id: null,
    concept_id: 'meeting.occurrence',
    value: { meeting_date: null, meeting_label: 'The board met' },
    evidence_selection: {
      kind: 'EXISTING_SPANS',
      primary_evidence_span_id: evidence.evidence_span_id,
      evidence_span_ids: [evidence.evidence_span_id]
    },
    expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null,
    reviewer_id: batch.reviewer_id,
    reason: 'Add and accept the source-backed meeting fact.',
    ...overrides
  };
}

async function releaseArtifacts({ store, reader, release, snapshot, backgroundScope,
  canonicalBytes }) {
  const readScope = { storyline_release_id: release.storyline_release_id };
  const releaseEntry = await store.readByStorylineReleaseId(release.storyline_release_id);
  const resolved = assertStorylineReleaseEntry(releaseEntry, release.storyline_release_id);
  const publicReadScope = await reader.read(readScope);
  const evidenceCatalog = await reader.readAllEvidence(readScope,
    { before_bytes: 0, after_bytes: 0 });
  return {
    release: structuredClone(release),
    release_entry: releaseEntry,
    analysis_snapshot: structuredClone(resolved.snapshot),
    reviewed_snapshot: structuredClone(resolved.reviewed),
    trust_envelope: structuredClone(resolved.trust),
    public_read_scope: publicReadScope,
    canonical_bytes: Buffer.from(canonicalBytes),
    evidence_catalog: evidenceCatalog,
    combined_account_input: {
      read_scope: publicReadScope,
      snapshot: structuredClone(snapshot),
      background_scope: structuredClone(backgroundScope),
      canonical_bytes: Buffer.from(canonicalBytes),
      evidence_catalog: structuredClone(evidenceCatalog),
      review_entry: releaseEntry
    }
  };
}

async function createCombinedReviewAccountFixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const receipt = await prepareOrdinaryAnalysisResultPackage({
    job: saved.job,
    sourceDirectory: saved.sourceDirectory,
    outputDirectory: path.join(saved.root, 'combined-review-account-package'),
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
  });
  const phase1aStore = createFilePhase1AStore({
    directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true
  });
  const snapshot = phase1aStore.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({
    snapshot,
    directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
  }).audit;
  const draft = await createSavedStorylineReadScopeReader({
    directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null }
  }).read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const commonBatchInput = {
    snapshot,
    job: saved.job,
    receipt,
    audit,
    draft,
    mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT',
    reviewer_id: 'lawyer-ben'
  };
  const firstBatch = prepareSelectedReviewBatch({
    ...commonBatchInput,
    selected_candidate_ids: [snapshot.candidates[0].candidate_id],
    request_id: '22222222-2222-4222-8222-222222222222',
    created_at: '2026-09-06T14:00:00.000Z'
  });
  const secondBatch = prepareSelectedReviewBatch({
    ...commonBatchInput,
    selected_candidate_ids: [snapshot.candidates[1].candidate_id],
    request_id: '33333333-3333-4333-8333-333333333333',
    created_at: '2026-09-06T14:01:00.000Z'
  });
  const bundle = loadLocalSourceBundle({ directory: saved.sourceDirectory });
  const canonicalBytes = bundle.readCanonicalBytes();
  const backgroundRange = finaliseBackgroundRange(snapshot, canonicalBytes);
  bindBatchToSnapshot(firstBatch, snapshot);
  bindBatchToSnapshot(secondBatch, snapshot);

  const store = createMemoryPhase1BStore();
  await store.appendSelectedReviewBatch({ snapshot, batch: firstBatch });
  const timestamps = [
    '2026-09-06T14:30:00.000Z',
    '2026-09-06T14:31:00.000Z',
    '2026-09-06T14:32:00.000Z',
    '2026-09-06T14:33:00.000Z',
    '2026-09-06T14:34:00.000Z',
    '2026-09-06T14:35:00.000Z'
  ];
  const review = createReviewWorkflow({
    store,
    clock: () => timestamps.shift()
  });
  const accepted = await review.appendSelectedBatchDecision(
    decisionInput(snapshot, firstBatch, firstBatch.items[0]));
  const meetingEvidence = snapshot.candidates[1].evidence;
  const addedFact = await review.appendLawyerAuthoredFact(authoringInput(
    snapshot, firstBatch, meetingEvidence, {
      expected_overlay_head_id: accepted.review_overlay_id
    }));
  let summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: firstBatch.selected_review_batch_id,
    reviewer_id: firstBatch.reviewer_id
  });
  const earlierRelease = await review.publishSelectedReviewedVersion(
    publicationInput(snapshot, firstBatch, summary));

  await store.appendSelectedReviewBatch({ snapshot, batch: secondBatch });
  const secondAccepted = await review.appendSelectedBatchDecision(
    decisionInput(snapshot, secondBatch, secondBatch.items[0], {
      decision_request_id: '66666666-6666-4666-8666-666666666666',
      expected_overlay_head_id: accepted.review_overlay_id
    }));
  const correctedFact = await review.appendLawyerAuthoredFact(authoringInput(
    snapshot, secondBatch, meetingEvidence, {
      authoring_request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      effect: 'REVISE_AUTHORED_FACT',
      previous_lawyer_fact_id: addedFact.lawyer_fact_id,
      expected_authored_revision_id: addedFact.authored_revision_id,
      expected_authored_value_id: contentId('ordinary-draft-value', addedFact.value),
      value: { meeting_date: null, meeting_label: meetingEvidence.quotation },
      expected_overlay_head_id: secondAccepted.review_overlay_id,
      expected_lawyer_fact_head_id: addedFact.lawyer_fact_id,
      reason: 'Correct and accept the full source-backed meeting description.'
    }));
  summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: secondBatch.selected_review_batch_id,
    reviewer_id: secondBatch.reviewer_id
  });
  const laterRelease = await review.publishSelectedReviewedVersion(
    publicationInput(snapshot, secondBatch, summary));

  const document = snapshot.documents.find(row =>
    row.document_id === snapshot.section_manifest.document_id);
  const reader = createStorylineReadScopeReader({
    analysisStore: {
      async getRun() { return null; },
      async getSnapshot(analysisSnapshotId) {
        return analysisSnapshotId === snapshot.analysis_snapshot_id
          ? structuredClone(snapshot) : null;
      }
    },
    reviewStore: store,
    async loadCanonicalSource({ document_id: documentId }) {
      if (documentId !== document.document_id) return null;
      return { document: structuredClone(document), canonicalBytes: Buffer.from(canonicalBytes) };
    }
  });
  const backgroundScope = classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot });
  const earlier = await releaseArtifacts({ store, reader, release: earlierRelease, snapshot,
    backgroundScope, canonicalBytes });
  const later = await releaseArtifacts({ store, reader, release: laterRelease, snapshot,
    backgroundScope, canonicalBytes });

  return {
    saved,
    snapshot: structuredClone(snapshot),
    background_range: structuredClone(backgroundRange),
    background_scope: structuredClone(backgroundScope),
    document: structuredClone(document),
    canonical_bytes: Buffer.from(canonicalBytes),
    first_batch: structuredClone(firstBatch),
    second_batch: structuredClone(secondBatch),
    accepted_reviewed_fact: structuredClone(accepted),
    second_accepted_reviewed_fact: structuredClone(secondAccepted),
    added_lawyer_fact: structuredClone(addedFact),
    corrected_lawyer_fact: structuredClone(correctedFact),
    earlier,
    later
  };
}

module.exports = { createCombinedReviewAccountFixture };
