const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildCandidateSourceAuditBundle,
  planCandidateSourceAuditBatches } = require('../lib/storylines/phase1c-candidate-source-audit');
const { projectCandidateSourceAuditForReview } = require('../lib/storylines/phase1c-source-audit-review');

function fixture() {
  const disputed = { candidate_id: 'candidate:d2638757f9ff54e2d13e87ec2c742a8f4f2927bc98d84d542a0e7b81fa7ad689', concept_id: 'bid.proposal',
    value: { bidder: 'Party 1' } };
  const change = { candidate_id: 'candidate:60eaac797b0858e168f081d3b4621da125b598c0f2c1c02d4be3406d43671111', concept_id: 'bid.change',
    value: { revised_bid_reference: null } };
  const snapshotBody = { candidates: [disputed, change] };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const auditBody = { schema: 'storylines-candidate-source-audit/1.0.0',
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    candidates: structuredClone(snapshot.candidates),
    field_support_assessments: [
      { candidate_id: disputed.candidate_id, evidence_state: 'PARTIAL', validation_errors: ['FIELD_SUPPORT_INCOMPLETE'],
        source_findings: [{ kind: 'ATTRIBUTED_LATER_NEGATIVE', value: 'OTHER',
          attribution: 'the Board', temporal_wording: 'Later that day',
          evidence_span_ids: ['audit-evidence:later-context'] }] },
      { candidate_id: change.candidate_id, evidence_state: 'SUPPORTED', validation_errors: [] }
    ],
    evidence_spans: [{ evidence_span_id: 'audit-evidence:later-context',
      source_unit_id: 'source-unit:later', quotation: 'The Board found the proposal insufficient.',
      verification_state: 'EXACT_UNIQUE_MATCH' }],
    audit_proposals: [{ audit_proposal_id: 'audit-proposal:one', candidate_id: disputed.candidate_id,
      proposal_state: 'MACHINE_PROPOSED', validation_errors: [] }],
    issue_projection: { candidate_issues: [{ candidate_id: disputed.candidate_id,
      issue_codes: ['NEGOTIATING_POSITION_NOT_PROPOSAL'] }], dependency_issues: [] }, batch_ids: ['batch:one'] };
  const audit = { candidate_source_audit_id: contentId('candidate-source-audit', auditBody), ...auditBody };
  return { snapshot, audit, disputed, change };
}

function rebindAuditId(audit) {
  const body = Object.fromEntries(Object.entries(audit)
    .filter(([key]) => key !== 'candidate_source_audit_id'));
  return { candidate_source_audit_id: contentId('candidate-source-audit', body), ...body };
}

function builderOrderFixture() {
  const units = ['First source passage.', 'Second source passage.'].map((text, index) => ({
    source_unit_id: `source-unit:${index + 1}`, document_id: 'document:one',
    start_byte: index * 100, end_byte: index * 100 + Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex')
  }));
  const candidate = (unit, label) => {
    const quotationSha256 = crypto.createHash('sha256').update(unit.text).digest('hex');
    const evidenceBody = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
      quotation_sha256: quotationSha256, verification_state: 'EXACT_UNIQUE_MATCH' };
    const identity = { concept_id: 'process.other', value: { label }, document_id: unit.document_id,
      source_unit_id: unit.source_unit_id,
      evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
      producer_model_run_id: `model-run:${label}`, extraction_profile_id: 'storylines-process-extraction',
      extraction_profile_version: '1.0.0', field_evidence: {
        label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
      } };
    return { candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  };
  const first = candidate(units[0], 'first');
  const second = candidate(units[1], 'second');
  const body = { section_manifest: { section_manifest_id: 'section-manifest:one',
    units: units.map((unit, sequence_index) => ({ ...unit, sequence_index, text: undefined }))
      .map(unit => Object.fromEntries(Object.entries(unit).filter(([, value]) => value !== undefined))) },
  source_units: units, candidates: [second, first] };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) });
  return { snapshot, first, audit: buildCandidateSourceAuditBundle({
    analysis_snapshot: snapshot, batches, outputs: []
  }) };
}

test('projection accepts real builder output in source order rather than snapshot order', () => {
  const { snapshot, audit, first } = builderOrderFixture();
  assert.notDeepEqual(audit.candidates.map(row => row.candidate_id),
    snapshot.candidates.map(row => row.candidate_id));
  const projection = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, selected_proposals: [{
      candidate_id: first.candidate_id, revision_id: 'revision:first-base',
      proposed_value: first.value, clarification_state: 'NONE', is_original_revision: true
    }] });
  assert.equal(projection.item_diagnostics[0].candidate_id, first.candidate_id);
});

test('projection rejects missing, duplicate or changed candidate content after audit id rebinding', () => {
  const { snapshot, audit, disputed } = fixture();
  const selection = [{ candidate_id: disputed.candidate_id, revision_id: 'revision:disputed-base',
    proposed_value: disputed.value, clarification_state: 'NONE', is_original_revision: true }];
  const changed = structuredClone(audit.candidates);
  changed[0].value.bidder = 'Changed';
  const invalidCandidates = [
    audit.candidates.slice(1),
    [structuredClone(audit.candidates[0]), structuredClone(audit.candidates[0])],
    changed
  ];
  for (const candidates of invalidCandidates) {
    const rebound = rebindAuditId({ ...audit, candidates });
    assert.throws(() => projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
      candidate_source_audit: rebound, selected_proposals: selection }),
    /SOURCE_AUDIT_REVIEW_BUNDLE_INVALID/);
  }
});

test('projection distinguishes raw audit from a later selected revision and derives only a warning', () => {
  const { snapshot, audit, disputed, change } = fixture();
  const before = JSON.stringify({ snapshot, audit });
  const projection = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, selected_proposals: [
      { candidate_id: disputed.candidate_id, revision_id: 'revision:disputed-base',
        proposed_value: disputed.value, clarification_state: 'NONE', is_original_revision: true },
      { candidate_id: change.candidate_id, revision_id: 'revision:86a437f2a2192f81b11e3ef638e00a725f2bb4848a1dcad9eec9b0db720b87d9',
        proposed_value: { revised_bid_reference: { kind: 'CANDIDATE', candidate_id: disputed.candidate_id } },
        clarification_state: 'UNIQUE', is_original_revision: false }
    ] });
  assert.deepEqual(projection.source_audit, {
    status: 'ready', candidate_source_audit_id: audit.candidate_source_audit_id,
    scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED'
  });
  const disputedDiagnostic = projection.item_diagnostics.find(row => row.candidate_id === disputed.candidate_id);
  assert.equal(disputedDiagnostic.selected_value_scope, 'ORIGINAL_AUDITED');
  assert.deepEqual(disputedDiagnostic.original_candidate_issue_codes, ['NEGOTIATING_POSITION_NOT_PROPOSAL']);
  assert.equal(disputedDiagnostic.original_normalisation_summaries[0].proposal_state, 'MACHINE_PROPOSED');
  assert.deepEqual(disputedDiagnostic.original_later_context, [{ classification: 'UNCLASSIFIED_LATER_CONTEXT',
    attribution: 'the Board', temporal_wording: 'Later that day', evidence_items: [{
      evidence_span_id: 'audit-evidence:later-context', source_unit_id: 'source-unit:later',
      quotation: 'The Board found the proposal insufficient.', verification_state: 'EXACT_UNIQUE_MATCH'
    }] }]);
  assert.equal(disputedDiagnostic.original_candidate_issue_codes.includes('ATTRIBUTED_LATER_NEGATIVE'), false);
  const changeDiagnostic = projection.item_diagnostics.find(row => row.candidate_id === change.candidate_id);
  assert.equal(changeDiagnostic.selected_value_scope, 'LATER_REVISION_NOT_AUDITED');
  assert.deepEqual(changeDiagnostic.derived_warnings, [{
    code: 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE', candidate_id: change.candidate_id,
    revision_id: 'revision:86a437f2a2192f81b11e3ef638e00a725f2bb4848a1dcad9eec9b0db720b87d9', referenced_candidate_id: disputed.candidate_id,
    referenced_issue_codes: ['NEGOTIATING_POSITION_NOT_PROPOSAL'],
    basis: 'CURRENT_PROPOSED_VALUE_REFERENCE', referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT'
  }]);
  assert.equal(audit.candidates.find(row => row.candidate_id === change.candidate_id).value.revised_bid_reference, null);
  assert.equal(JSON.stringify({ snapshot, audit }), before);
});

test('competing revisions remain unaudited and no selected repair is invented', () => {
  const { snapshot, audit, change } = fixture();
  const projection = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, selected_proposals: [{ candidate_id: change.candidate_id,
      revision_id: 'revision:change-base', proposed_value: change.value,
      clarification_state: 'AMBIGUOUS', is_original_revision: true }] });
  const diagnostic = projection.item_diagnostics[0];
  assert.equal(diagnostic.selected_value_scope, 'COMPETING_REVISIONS_NOT_AUDITED');
  assert.deepEqual(diagnostic.derived_warnings, []);
});

test('projection fails closed on a bundle bound to different snapshot content', () => {
  const { snapshot, audit, change } = fixture();
  audit.candidates[0].value.bidder = 'Changed';
  const input = { analysis_snapshot: snapshot, candidate_source_audit: audit,
    selected_proposals: [{ candidate_id: change.candidate_id, revision_id: 'revision:change-base',
      proposed_value: change.value, clarification_state: 'NONE', is_original_revision: true }] };
  assert.throws(() => projectCandidateSourceAuditForReview(input), /SOURCE_AUDIT_REVIEW_BUNDLE_INVALID/);
});
