'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { assertSelectedReviewBatch } = require('../lib/storylines/ordinary-selected-review-batch');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const recorded = require('./fixtures/phase2-recorded-secureworks-party-a-seller-note.json');

const priorCssLoader = require.extensions['.css'];
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { LawyerAuthoredFactPanel } = require('../components/storylines/LawyerAuthoredFactPanel');
const { ProcessValue, processConceptTitle } = require('../components/storylines/ReadScopeView');
if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
else delete require.extensions['.css'];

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

function createSnapshot() {
  const startByte = Math.min(...recorded.source_units.map(row => row.start_byte));
  const endByte = Math.max(...recorded.source_units.map(row => row.end_byte));
  const range = { range_id: `structural-range:${'a'.repeat(64)}`, range_key: 'BACKGROUND',
    scope_role: 'BACKGROUND', start_byte: startByte, end_byte: endByte,
    text_sha256: 'b'.repeat(64) };
  const body = {
    contract_version: 'storylines-analysis-snapshot/1.0.0',
    occurrence_identity_version: DISCLOSURE_PROCESS_PROFILE.occurrence_identity_version,
    analysis_run_id: recorded.analysis_run_id,
    transaction_id: 'secureworks-sophos',
    admission_set_id: `admission-set:${'c'.repeat(64)}`,
    extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    status: 'ready',
    documents: [{ document_id: recorded.document_id }],
    source_units: structuredClone(recorded.source_units),
    candidates: [structuredClone(recorded.reference_candidate_projection),
      structuredClone(recorded.model_candidate)],
    candidate_exclusions: null,
    occurrences: structuredClone(recorded.occurrences),
    revisions: structuredClone(recorded.revisions),
    unresolved_references: [],
    section_manifest: {
      section_manifest_id: `background-section:${'d'.repeat(64)}`,
      admission_set_id: `admission-set:${'c'.repeat(64)}`,
      document_id: recorded.document_id,
      ranges: [structuredClone(range)],
      units: recorded.source_units.map((row, sequence_index) => ({
        source_unit_id: row.source_unit_id,
        document_id: row.document_id,
        start_byte: row.start_byte,
        end_byte: row.end_byte,
        text_sha256: row.text_sha256,
        sequence_index
      }))
    },
    source_scope: {
      state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
      document_id: recorded.document_id,
      selected_source_unit_ids: recorded.source_units.map(row => row.source_unit_id),
      selected_ranges: [structuredClone(range)], excluded_ranges: []
    }
  };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function createBatch(snapshot) {
  const candidate = recorded.model_candidate;
  const revision = recorded.revisions.find(row => row.candidate_id === candidate.candidate_id);
  const item = {
    candidate_id: candidate.candidate_id,
    selected_revision_id: revision.revision_id,
    selected_value_id: contentId('ordinary-draft-value', candidate.value),
    evidence_span_ids: [candidate.evidence.evidence_span_id,
      ...candidate.supporting_evidence_span_ids].sort()
  };
  const body = {
    schema: 'storylines-ordinary-selected-review-batch/1.0.0',
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    request_id: '22222222-2222-4222-8222-222222222222', request_fingerprint: null,
    ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
    result_package_receipt_id: `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`,
    source_bundle_id: `local-source-bundle:${'3'.repeat(64)}`,
    analysis_run_id: snapshot.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: `candidate-source-audit:${'4'.repeat(64)}`,
    reviewer_id: recorded.human_confirmation.reviewer_id,
    created_at: '2026-09-09T16:00:00.000Z', items: [item]
  };
  body.request_fingerprint = contentId('ordinary-selected-review-request',
    batchFingerprintBody(body));
  return assertSelectedReviewBatch({
    selected_review_batch_id: contentId('ordinary-selected-review-batch', body), ...body
  }, snapshot);
}

test('SecureWorks Party A seller note remains a model material event and is human-reclassified as important', async () => {
  const snapshot = createSnapshot();
  assert.equal(recorded.fixture_use,
    'RECORDED_CANDIDATE_AND_HUMAN_CONFIRMATION_WITH_SYNTHETIC_REVIEW_HARNESS');
  assert.notEqual(snapshot.analysis_snapshot_id, recorded.recorded_analysis_snapshot_id);
  const batch = createBatch(snapshot);
  const store = createMemoryPhase1BStore();
  await store.appendSelectedReviewBatch({ snapshot, batch });
  const review = createReviewWorkflow({ store, clock: () => '2026-09-09T16:30:00.000Z' });
  const confirmation = recorded.human_confirmation;
  const command = {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    authoring_request_id: confirmation.authoring_request_id,
    effect: confirmation.effect,
    source_candidate_id: recorded.model_candidate.candidate_id,
    expected_source_revision_id: batch.items[0].selected_revision_id,
    expected_source_value_id: batch.items[0].selected_value_id,
    previous_lawyer_fact_id: null,
    expected_authored_revision_id: null,
    expected_authored_value_id: null,
    concept_id: confirmation.concept_id,
    value: structuredClone(confirmation.value),
    evidence_selection: {
      kind: 'EXISTING_SPANS',
      primary_evidence_span_id: recorded.model_candidate.evidence.evidence_span_id,
      evidence_span_ids: structuredClone(batch.items[0].evidence_span_ids)
    },
    expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null,
    reviewer_id: confirmation.reviewer_id,
    reason: confirmation.reason
  };
  const fact = await review.appendLawyerAuthoredFact(command);
  assert.notEqual(fact.lawyer_fact_id, recorded.confirmed_record.lawyer_fact_id);
  const firstSave = await store.readVersioned(snapshot.analysis_snapshot_id);
  assert.deepEqual(await review.appendLawyerAuthoredFact(command), fact);
  assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), firstSave);

  assert.equal(recorded.model_candidate.concept_id, 'process.material_event');
  assert.equal(Object.hasOwn(recorded.model_candidate.value, 'importance_reason'), false);
  assert.equal(fact.effect, 'RECLASSIFY_FINDING');
  assert.equal(fact.concept_id, 'process.important_event');
  assert.equal(fact.reviewer_id, confirmation.reviewer_id);
  assert.deepEqual(fact.reclassified_source, {
    candidate_id: recorded.model_candidate.candidate_id,
    revision_id: batch.items[0].selected_revision_id,
    value_id: batch.items[0].selected_value_id,
    concept_id: 'process.material_event'
  });
  assert.deepEqual(fact.value, confirmation.value);
  const { importance_reason: importanceReason, ...preservedValue } = fact.value;
  assert.deepEqual(preservedValue, recorded.model_candidate.value);
  assert.equal(importanceReason,
    'The newly identified seller note was potentially important because the filing says it could significantly and negatively affect the value of Party A’s proposed preferred equity shares.');
  assert.equal(Object.hasOwn(fact.value, 'actual_loss'), false);
  assert.equal(Object.hasOwn(fact.value, 'unusual'), false);
  assert.match(recorded.confirmed_record.lawyer_fact_id, /^lawyer-authored-fact:[a-f0-9]{64}$/);
  assert.match(recorded.confirmed_record.authored_revision_id,
    /^lawyer-authored-revision:[a-f0-9]{64}$/);

  const state = await store.read(snapshot.analysis_snapshot_id);
  const savedModelCandidate = state.analysis_snapshot.candidates.find(row =>
    row.candidate_id === recorded.model_candidate.candidate_id);
  assert.deepEqual(savedModelCandidate, recorded.model_candidate);
  assert.deepEqual(state.lawyer_authored_facts, [fact]);
  assert.equal(state.release_pointer.active_release_id, null);

  const workspace = await review.getLawyerFactAuthoringWorkspace({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    reviewer_id: confirmation.reviewer_id
  });
  const markup = renderToStaticMarkup(React.createElement(LawyerAuthoredFactPanel, {
    readOnly: true,
    controller: { state: 'READY', workspace, drafts: [], busy: false, message: null,
      onLoadSourceUnit: async () => null },
    conceptTitle: processConceptTitle,
    renderValue: (conceptId, value) => React.createElement(ProcessValue,
      { conceptId, value, readableObjects: true })
  }));
  assert.match(markup, /Important process event/);
  assert.match(markup, /importance reason/);
  assert.match(markup, /The newly identified seller note was potentially important because the filing says it could significantly and negatively affect the value of Party A’s proposed preferred equity shares\./);
  assert.match(markup, /These source-backed facts were accepted by a lawyer\./);
});
