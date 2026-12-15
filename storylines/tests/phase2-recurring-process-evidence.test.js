const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { candidateSourceAuditValuePointers, planCandidateSourceAuditBatches,
  buildCandidateSourceAuditBundle, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { candidateSourceAuditRenderedPromptByteCount }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');

const sourceUnit = {
  source_unit_id: 'source-unit:98a3d8fa9d25077b1f0cd47f92b4ae57f7f5ab53014202edf6437805a7e985bc',
  document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
  start_byte: 139290,
  end_byte: 139930,
  text_sha256: '298f77b2eb5e5f8020ac6b4e8843f35441c2dece6ab7d48cf1d8011b7e75546a',
  text: 'Members of Metsera management and the Board regularly review Metsera’s performance and prospects in light of Metsera’s business and developments in the biotechnology and pharmaceutical industries. These reviews have included consideration, from time to time, of potential partnerships, collaborations and other strategic transactions to enhance stockholder value, including potential sale transactions. Such reviews have been accompanied by periodic conversations between senior executives and Board members of Metsera and their counterparts at other companies in such industries regarding such potential transactions and opportunities.'
};

const savedCandidates = [{
  candidate_id: 'candidate:35ee20fa6fba55138b00d1cfa7b6c1a27c874c4ceebc047e24f0fa4176d7dc57',
  concept_id: 'process.material_event',
  value: { event_date: null, relative_time: 'regularly', actors: ['Metsera management', 'the Board'],
    subject: 'Review of Metsera’s performance, prospects and potential strategic transactions',
    description: 'Reviews have included consideration, from time to time, of potential partnerships, collaborations and other strategic transactions to enhance stockholder value, including potential sale transactions.',
    conditions: [], related_event_references: [] },
  evidence: {
    evidence_span_id: 'evidence-span:d54bcf9f16f6ab1e310127844336a7625060066bffc3583030959b164455c571',
    start_byte: 139290, end_byte: 139696,
    quotation: 'Members of Metsera management and the Board regularly review Metsera’s performance and prospects in light of Metsera’s business and developments in the biotechnology and pharmaceutical industries. These reviews have included consideration, from time to time, of potential partnerships, collaborations and other strategic transactions to enhance stockholder value, including potential sale transactions.',
    quotation_sha256: '357aadc9909a2f899d098e12cbfb05481c56f0a74e14e862bda3db9f1b6f3e71'
  }
}, {
  candidate_id: 'candidate:30b9a7e00c96680a04f3d84c7f3cc293fa32c0294ab813428974eaba917ac0a8',
  concept_id: 'contact.event',
  value: { contact_date: null, relative_time: 'periodic conversations accompanying such reviews',
    actors: ['senior executives and Board members of Metsera',
      'their counterparts at other companies in the biotechnology and pharmaceutical industries'],
    contact_form: 'conversations',
    subject: 'Potential partnerships, collaborations and other strategic transactions and opportunities, including potential sale transactions',
    conditions: [], related_event_references: [] },
  evidence: {
    evidence_span_id: 'evidence-span:5896eab2cbc301cce6ea74824c0c7f9af2a33e059890f04e137a97f9dff88f86',
    start_byte: 139697, end_byte: 139930,
    quotation: 'Such reviews have been accompanied by periodic conversations between senior executives and Board members of Metsera and their counterparts at other companies in such industries regarding such potential transactions and opportunities.',
    quotation_sha256: 'f63939de0be44f11396e56adef15e89b7c6a0f361a46e10882fc8a0d867fcd34'
  }
}];

function fixtureSnapshot() {
  const candidates = savedCandidates.map(saved => {
    const evidence = { ...saved.evidence, document_id: sourceUnit.document_id,
      source_unit_id: sourceUnit.source_unit_id, verification_state: 'EXACT_UNIQUE_MATCH' };
    const fieldEvidence = Object.fromEntries(Object.keys(saved.value).map(field =>
      [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    const identity = { concept_id: saved.concept_id, value: structuredClone(saved.value),
      document_id: sourceUnit.document_id, source_unit_id: sourceUnit.source_unit_id, evidence,
      producer_model_run_id: 'model-run:6e0fd3d8a588de8236fd0af90bfc26dbd4975dae0fc4665eee1f0edf74a958b5',
      extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
      extraction_profile_version: PHASE2_PROCESS_PROFILE.version, field_evidence: fieldEvidence };
    assert.equal(contentId('candidate', identity), saved.candidate_id);
    return { candidate_id: saved.candidate_id, ...identity, review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF',
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  });
  const occurrences = candidates.map((candidate, index) => ({ occurrence_id: `occurrence:fixture:${index}`,
    concept_id: candidate.concept_id, document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id, review_state: 'PROPOSED' }));
  const revisions = candidates.map((candidate, index) => ({ revision_id: `revision:fixture:${index}`,
    occurrence_id: occurrences[index].occurrence_id, candidate_id: candidate.candidate_id,
    proposed_value: structuredClone(candidate.value), evidence_span_id: candidate.evidence.evidence_span_id,
    review_state: 'PROPOSED' }));
  const body = { transaction_id: 'transaction:metsera-phase2-recurring-fixture',
    admission_set_id: 'admission:metsera-phase2-recurring-fixture', status: 'completed',
    extraction_profile: structuredClone(PHASE2_PROCESS_PROFILE), section_manifest: {
      section_manifest_id: 'section-manifest:metsera-phase2-recurring-fixture', units: [{
        source_unit_id: sourceUnit.source_unit_id, document_id: sourceUnit.document_id,
        start_byte: sourceUnit.start_byte, end_byte: sourceUnit.end_byte,
        text_sha256: sourceUnit.text_sha256, sequence_index: 0 }] },
    documents: [{ document_id: sourceUnit.document_id,
      validated_final_url: 'https://www.sec.gov/Archives/edgar/data/example' }],
    source_units: [sourceUnit], candidates, occurrences, revisions, links: [],
    unresolved_references: [], coverage_records: [], clarification_queue: [],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [sourceUnit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED' }, factual_output: [] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function adverseFinding(candidate) {
  const unsupported = candidate.concept_id === 'contact.event'
    ? new Set(['/subject']) : new Set();
  return { candidate_id: candidate.candidate_id,
    field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
      json_pointer: jsonPointer,
      origin: unsupported.has(jsonPointer) ? 'UNSUPPORTED' : 'CANDIDATE_QUOTATION',
      citations: unsupported.has(jsonPointer) ? [] : [{ source_unit_id: sourceUnit.source_unit_id,
        quotation: candidate.evidence.quotation }]
    })), source_findings: [] };
}

test('field audit retains an antecedent warning but cannot decide recurring-pattern granularity', async () => {
  const snapshot = fixtureSnapshot();
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(candidate => candidate.candidate_id),
    profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, batch }) });
  assert.equal(batches.length, 1);
  const audit = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, batch }),
    outputs: [{
      audit_batch_id: batches[0].audit_batch_id,
      target_process_profile_binding: batches[0].target_process_profile_binding,
      findings: snapshot.candidates.map(adverseFinding), audit_proposals: []
    }] });
  assert.deepEqual(audit.field_support_assessments.map(row => [row.candidate_id, row.evidence_state]), [
    [savedCandidates[0].candidate_id, 'SUPPORTED'], [savedCandidates[1].candidate_id, 'PARTIAL']
  ]);
  assert.deepEqual(audit.field_support_assessments[1].field_support
    .filter(row => row.origin === 'UNSUPPORTED').map(row => row.json_pointer).sort(),
  ['/subject']);

  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store,
    loadCandidateSourceAudit: async () => ({ status: 'ready', audit }) });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.deepEqual(workspace.accepted_items, []);
  assert.deepEqual(workspace.reviewed_snapshots, []);
  assert.deepEqual(workspace.releases, []);
  assert.deepEqual(snapshot.factual_output, []);
  const recurringReview = workspace.draft_items.find(row =>
    row.candidate_id === savedCandidates[0].candidate_id);
  assert.equal(recurringReview.current_review_state, 'PROPOSED');
  assert.equal(recurringReview.machine_source_audit.original_candidate_evidence_state, 'SUPPORTED');
  assert.deepEqual(recurringReview.machine_source_audit.original_candidate_issue_codes, []);
  const periodicContact = workspace.draft_items.find(row =>
    row.candidate_id === savedCandidates[1].candidate_id);
  assert.equal(periodicContact.current_review_state, 'PROPOSED');
  assert.equal(periodicContact.machine_source_audit.original_candidate_evidence_state, 'PARTIAL');
  assert.deepEqual(periodicContact.machine_source_audit.original_candidate_issue_codes,
    ['FIELD_SUPPORT_INCOMPLETE']);
  assert.ok(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));
  await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: 'publication:recurring-process-fixture', expected_store_version: 0,
    expected_overlay_head_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-fixture' }),
  /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});
