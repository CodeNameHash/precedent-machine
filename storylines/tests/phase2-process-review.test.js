const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOccurrenceId } = require('../lib/storylines/phase1a-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');

function fixture() {
  const text = 'On June 1, 2025, Target management called Party Alpha to discuss a possible transaction.';
  const documentId = 'document:phase2';
  const length = Buffer.byteLength(text);
  const sourceUnitId = `source-unit:${sha256(Buffer.from(`${documentId}:0:${length}`))}`;
  const sourceUnit = { source_unit_id: sourceUnitId, document_id: documentId, start_byte: 0, end_byte: length, text, text_sha256: sha256(Buffer.from(text)) };
  const evidenceBody = { document_id: documentId, source_unit_id: sourceUnitId, start_byte: 0, end_byte: length, quotation: text, quotation_sha256: sourceUnit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const value = { contact_date: '2025-06-01', relative_time: null, actors: ['Target management', 'Party Alpha'], contact_form: 'telephone call', subject: 'possible transaction', conditions: [], related_event_references: [] };
  const candidateBody = { concept_id: 'contact.event', value, document_id: documentId, source_unit_id: sourceUnitId, evidence, producer_model_run_id: 'model-run:phase2', extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id, extraction_profile_version: PHASE2_PROCESS_PROFILE.version };
  const candidate = { candidate_id: contentId('candidate', candidateBody), ...candidateBody, supporting_evidence: [], supporting_evidence_span_ids: [], review_state: 'PROPOSED', disposition: 'review_queue' };
  const occurrence = { occurrence_id: createOccurrenceId(candidate, PHASE2_PROCESS_PROFILE.occurrence_identity_version), concept_id: candidate.concept_id, document_id: documentId, source_unit_id: sourceUnitId, review_state: 'PROPOSED' };
  const revisionBody = { occurrence_id: occurrence.occurrence_id, candidate_id: candidate.candidate_id, proposed_value: value, evidence_span_id: evidence.evidence_span_id };
  const revision = { revision_id: contentId('revision', revisionBody), ...revisionBody, review_state: 'PROPOSED' };
  const body = { transaction_id: 'transaction:phase2', admission_set_id: 'admission:phase2', status: 'completed', extraction_profile: structuredClone(PHASE2_PROCESS_PROFILE), section_manifest: { section_manifest_id: 'section-manifest:phase2', units: [{ ...sourceUnit, sequence_index: 0 }] }, documents: [{ document_id: documentId, validated_final_url: 'https://www.sec.gov/example' }], source_units: [sourceUnit], candidates: [candidate], occurrences: [occurrence], revisions: [revision], links: [], unresolved_references: [], coverage_records: [], clarification_queue: [], execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [sourceUnitId], failed_source_unit_ids: [], source_gaps: [] }, admission_scope: { source_roles: ['MERGER_PROXY_DEFINITIVE'], governed_source_unit_ids: [sourceUnitId] }, trust_envelope: { legal_meaning_state: 'PROPOSED' }, factual_output: [] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

async function workflow() {
  const analysisSnapshot = fixture();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot] });
  const review = createReviewWorkflow({ store });
  return { analysisSnapshot, review };
}

test('Phase 2 proposals expose the typed review item', async () => {
  const { analysisSnapshot, review } = await workflow();
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id });
  const item = workspace.draft_items.find(row => row.candidate_id === analysisSnapshot.candidates[0].candidate_id);
  assert.equal(item?.proposal?.concept_id, 'contact.event');
  assert.deepEqual(item?.proposal?.value, analysisSnapshot.candidates[0].value);
});

test('Phase 2 source audit starts not_run', async () => {
  const { analysisSnapshot, review } = await workflow();
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id });
  assert.equal(workspace.source_audit?.status, 'not_run');
});

test('selected ranges remain distinct from legally confirmed admission scope in calibration', async () => {
  const base = fixture();
  const body = structuredClone(base);
  delete body.analysis_snapshot_id;
  delete body.admission_scope;
  body.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false, document_id: base.documents[0].document_id,
    selected_source_unit_ids: base.source_units.map(unit => unit.source_unit_id),
    selected_ranges: [{ range_id: 'range:background', range_key: 'BACKGROUND',
      scope_role: 'BACKGROUND', start_byte: 0, end_byte: 86, text_sha256: 'a'.repeat(64) }],
    excluded_ranges: [{ exclusion_id: 'exclusion:opinion', start_byte: 86, end_byte: 100,
      text_sha256: 'b'.repeat(64), classification: 'SUBSTANTIVE_NOT_SELECTED',
      opening_heading: 'Opinion analysis' }] };
  body.trust_envelope.source_scope = structuredClone(body.source_scope);
  const analysisSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
  const store = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot] });
  const review = createReviewWorkflow({ store });
  const before = await store.readVersioned(analysisSnapshot.analysis_snapshot_id);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id });
  assert.deepEqual(workspace.selected_source_scope, body.source_scope);
  assert.equal(workspace.source_scope, null);
  workspace.selected_source_scope.selected_ranges[0].range_key = 'changed';
  assert.deepEqual(await store.readVersioned(analysisSnapshot.analysis_snapshot_id), before);
  await assert.rejects(review.confirmCoverage({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
    expected_store_version: 0, expected_overlay_head_id: null, concept_id: 'contact.event',
    coverage_state: 'COMPLETE', source_roles: ['MERGER_PROXY_DEFINITIVE'],
    governed_source_unit_ids: base.source_units.map(unit => unit.source_unit_id),
    sec_cutoff: '2026-09-06T00:00:00.000Z', reviewer_id: 'reviewer', reason: 'synthetic test' }),
  /GOVERNED_SOURCE_SCOPE_MISSING/);
});

test('Phase 2 seal remains disabled', async () => {
  const { analysisSnapshot, review } = await workflow();
  await assert.rejects(review.sealReviewedStoryline({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
    expected_store_version: 0, reviewer_id: 'reviewer', coverage_confirmation_ids: [] }), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});

test('Phase 2 publish remains disabled', async () => {
  const { analysisSnapshot, review } = await workflow();
  await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id, publication_confirmation_id: 'publication:phase2', expected_store_version: 0, expected_overlay_head_id: null, expected_active_release_id: null, reviewer_id: 'reviewer' }), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});

test('Phase 2 replay remains process-draft disabled', async () => {
  const analysisSnapshot = fixture();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot] });
  const review = createReviewWorkflow({ store });
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id, target_analysis_snapshot_id: 'analysis-snapshot:other', review_overlay_id: 'overlay:missing', expected_target_overlay_head_id: null }), /PROCESS_DRAFT_REPLAY_DISABLED/);
});

test('unknown process contract cannot use publication or replay paths', async () => {
  const base = fixture();
  const body = { ...base, analysis_snapshot_id: undefined,
    extraction_profile: { ...base.extraction_profile, process_contract_version: 'storylines-process-extraction/3.0.0' } };
  delete body.analysis_snapshot_id;
  const analysisSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
  const store = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot] });
  const review = createReviewWorkflow({ store });
  const before = await store.readVersioned(analysisSnapshot.analysis_snapshot_id);
  const input = { analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id, expected_store_version: before.version, reviewer_id: 'reviewer', coverage_confirmation_ids: [] };
  await assert.rejects(review.sealReviewedStoryline(input), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
  await assert.rejects(review.publishReviewedStoryline({ ...input, reviewed_snapshot_id: 'missing' }), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
  await assert.rejects(review.activateStorylineRelease({ ...input, storyline_release_id: 'missing', expected_active_release_id: null }), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
    target_analysis_snapshot_id: 'analysis-snapshot:other', review_overlay_id: 'missing' }), /PROCESS_DRAFT_REPLAY_DISABLED/);
  const after = await store.readVersioned(analysisSnapshot.analysis_snapshot_id);
  assert.deepEqual(after, before);
});
