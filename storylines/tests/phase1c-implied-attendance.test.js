const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { planCandidateSourceAuditBatches,
  buildCandidateSourceAuditBundle } = require('../lib/storylines/phase1c-candidate-source-audit');
const excerpts = require('./fixtures/metsera-phase1c-process-excerpts.json');

function impliedAttendanceSnapshot() {
  const excerpt = excerpts.excerpts.find(row => row.example_labels.includes('following_pfizer_contact'));
  assert(excerpt);
  const sourceUnit = {
    source_unit_id: excerpt.source_unit_id,
    document_id: excerpt.document_id,
    start_byte: excerpt.start_byte,
    end_byte: excerpt.end_byte,
    text_sha256: excerpt.text_sha256,
    text: excerpt.text
  };
  const evidenceBody = {
    document_id: excerpt.document_id,
    source_unit_id: excerpt.source_unit_id,
    start_byte: excerpt.start_byte,
    end_byte: excerpt.end_byte,
    quotation: excerpt.text,
    quotation_sha256: excerpt.text_sha256,
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const value = { meeting_reference: null, attendee_name: 'Pfizer', attendee_role: 'counterparty' };
  const candidateBody = {
    concept_id: 'meeting.attendance', value, document_id: excerpt.document_id,
    source_unit_id: excerpt.source_unit_id, evidence,
    producer_model_run_id: 'model-run:implied-attendance-fixture',
    extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
    extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version
  };
  const candidate = { candidate_id: contentId('candidate', candidateBody), ...candidateBody,
    supporting_evidence: [], supporting_evidence_span_ids: [], review_state: 'PROPOSED',
    disposition: 'review_queue' };
  const occurrence = { occurrence_id: 'occurrence:implied-attendance', concept_id: candidate.concept_id,
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id, review_state: 'PROPOSED' };
  const revision = { revision_id: 'revision:implied-attendance', occurrence_id: occurrence.occurrence_id,
    candidate_id: candidate.candidate_id, proposed_value: value,
    evidence_span_id: evidence.evidence_span_id, review_state: 'PROPOSED' };
  const snapshotBody = {
    transaction_id: 'transaction:metsera-implied-attendance', admission_set_id: 'admission:metsera',
    status: 'completed', extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE),
    section_manifest: { section_manifest_id: 'section-manifest:metsera-implied-attendance', units: [{
      source_unit_id: sourceUnit.source_unit_id, document_id: sourceUnit.document_id,
      start_byte: sourceUnit.start_byte, end_byte: sourceUnit.end_byte,
      text_sha256: sourceUnit.text_sha256, sequence_index: 0
    }] },
    documents: [{ document_id: excerpt.document_id, validated_final_url: 'https://www.sec.gov/Archives/example' }],
    source_units: [sourceUnit], candidates: [candidate], occurrences: [occurrence], revisions: [revision],
    links: [], unresolved_references: [], coverage_records: [], clarification_queue: [],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [sourceUnit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED' }, factual_output: []
  };
  return { snapshot: { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody },
    candidate };
}

test('an unsupported-attendance assessment keeps the injected Pfizer proposal warned and unpublished', async () => {
  const { snapshot, candidate } = impliedAttendanceSnapshot();
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [candidate.candidate_id] });
  const audit = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: [{
    audit_batch_id: batches[0].audit_batch_id,
    findings: [{ candidate_id: candidate.candidate_id, field_support: [
      { json_pointer: '/attendee_name', origin: 'UNSUPPORTED', citations: [] },
      { json_pointer: '/attendee_role', origin: 'UNSUPPORTED', citations: [] }
    ], source_findings: [] }], audit_proposals: []
  }] });
  const assessment = audit.field_support_assessments[0];
  assert.equal(assessment.evidence_state, 'PARTIAL');
  assert.deepEqual(assessment.field_support.map(row => [row.json_pointer, row.origin]), [
    ['/attendee_name', 'UNSUPPORTED'], ['/attendee_role', 'UNSUPPORTED']
  ]);
  assert.deepEqual(audit.issue_projection.candidate_issues, [{ candidate_id: candidate.candidate_id,
    issue_codes: ['FIELD_SUPPORT_INCOMPLETE'] }]);

  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store, loadCandidateSourceAudit: async () => ({ status: 'ready', audit }) });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const proposed = workspace.draft_items.find(row => row.candidate_id === candidate.candidate_id);
  assert.equal(proposed.current_review_state, 'PROPOSED');
  assert.equal(proposed.machine_source_audit.original_candidate_evidence_state, 'PARTIAL');
  assert.deepEqual(proposed.machine_source_audit.original_candidate_issue_codes,
    ['FIELD_SUPPORT_INCOMPLETE']);
  assert.deepEqual(workspace.accepted_items, []);
  assert.deepEqual(workspace.reviewed_snapshots, []);
  assert.deepEqual(workspace.releases, []);
  assert.deepEqual(snapshot.factual_output, []);
  assert.ok(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));
  await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: 'publication:implied-attendance-fixture', expected_store_version: 0,
    expected_overlay_head_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-fixture' }),
  /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});
