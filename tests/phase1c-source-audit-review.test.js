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

function sourceAnchorFixture(anchorValue, { duplicateTarget = false } = {}) {
  const text = 'Party 1 indicated it was interested in acquiring Metsera for up to $10.5 billion, and would agree to a fee.';
  const unit = { source_unit_id: 'source-unit:anchor', document_id: 'document:anchor',
    start_byte: 100, end_byte: 100 + Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  function evidence(quotation) {
    const offset = Buffer.from(text).indexOf(Buffer.from(quotation));
    const body = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte + offset, end_byte: unit.start_byte + offset + Buffer.byteLength(quotation),
      quotation, quotation_sha256: crypto.createHash('sha256').update(quotation).digest('hex'),
      verification_state: 'EXACT_UNIQUE_MATCH' };
    return { evidence_span_id: contentId('evidence-span', body), ...body };
  }
  function candidate(conceptId, value, quotation, label) {
    const identity = { concept_id: conceptId, value, document_id: unit.document_id,
      source_unit_id: unit.source_unit_id, evidence: evidence(quotation),
      producer_model_run_id: `model-run:${label}`, extraction_profile_id: 'storylines-process-extraction',
      extraction_profile_version: '1.0.0', field_evidence: {} };
    return { candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  }
  const targetQuotation = 'Party 1 indicated it was interested in acquiring Metsera for up to $10.5 billion';
  const target = candidate('bid.proposal', { bidder: 'Party 1' }, targetQuotation, 'target');
  const duplicates = duplicateTarget
    ? [candidate('bid.proposal', { bidder: 'Party 1', label: 'other' }, targetQuotation, 'duplicate')]
    : [];
  const owner = candidate('bid.regulatory_reverse_termination_fee_term',
    { proposal_reference: anchorValue(target, targetQuotation), fee_amount: '$500 million' }, text, 'owner');
  const snapshotBody = { source_units: [unit], candidates: [target, ...duplicates, owner] };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const auditBody = { schema: 'storylines-candidate-source-audit/1.0.0',
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    candidates: structuredClone(snapshot.candidates),
    field_support_assessments: snapshot.candidates.map(row => ({ candidate_id: row.candidate_id,
      evidence_state: 'SUPPORTED', validation_errors: [] })), evidence_spans: [], audit_proposals: [],
    issue_projection: { candidate_issues: [{ candidate_id: target.candidate_id,
      issue_codes: ['NEGOTIATING_POSITION_NOT_PROPOSAL'] }], dependency_issues: [] }, batch_ids: ['batch:anchor'] };
  return { snapshot, audit: { candidate_source_audit_id: contentId('candidate-source-audit', auditBody),
    ...auditBody }, target, owner };
}

function projectAnchorFixture(fixture) {
  return projectCandidateSourceAuditForReview({ analysis_snapshot: fixture.snapshot,
    candidate_source_audit: fixture.audit, selected_proposals: [{ candidate_id: fixture.owner.candidate_id,
      revision_id: 'revision:anchor', proposed_value: fixture.owner.value,
      clarification_state: 'NONE', is_original_revision: true }] })
    .item_diagnostics[0].derived_warnings;
}

function rebindAnchorFixture(fixture) {
  const snapshotBody = Object.fromEntries(Object.entries(fixture.snapshot)
    .filter(([key]) => key !== 'analysis_snapshot_id'));
  fixture.snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const auditBody = { ...fixture.audit,
    base_analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', fixture.snapshot),
    candidates: structuredClone(fixture.snapshot.candidates) };
  delete auditBody.candidate_source_audit_id;
  fixture.audit = { candidate_source_audit_id: contentId('candidate-source-audit', auditBody), ...auditBody };
  return fixture;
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
  assert.deepEqual(disputedDiagnostic.original_concept_fit,
    { state: 'NOT_CHECKED', reason: null, evidence_items: [] });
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

test('historical audit content cannot opt itself into concept-fit display', () => {
  const { snapshot, audit, disputed } = fixture();
  audit.field_support_assessments[0].concept_fit = { state: 'SUPPORTED', reason: 'Injected.',
    evidence_span_ids: ['audit-evidence:later-context'] };
  const rebound = rebindAuditId(audit);
  const projection = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: rebound, selected_proposals: [{ candidate_id: disputed.candidate_id,
      revision_id: 'revision:base', proposed_value: disputed.value,
      clarification_state: 'NONE', is_original_revision: true }] });
  assert.deepEqual(projection.item_diagnostics[0].original_concept_fit,
    { state: 'NOT_CHECKED', reason: null, evidence_items: [] });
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

test('quotation source anchor derives only a unique same-unit evidence-overlap warning', () => {
  const fixture = sourceAnchorFixture((target, quotation) => ({ kind: 'SOURCE_ANCHOR',
    concept_id: target.concept_id, quotation: quotation.slice(0, quotation.indexOf(', and')) }));
  const before = JSON.stringify({ snapshot: fixture.snapshot, audit: fixture.audit });
  assert.deepEqual(projectAnchorFixture(fixture), [{
    code: 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE',
    candidate_id: fixture.owner.candidate_id, revision_id: 'revision:anchor',
    json_pointer: '/proposal_reference',
    overlapping_candidate_id: fixture.target.candidate_id,
    overlapping_issue_codes: ['NEGOTIATING_POSITION_NOT_PROPOSAL'],
    basis: 'SOURCE_SPAN_OVERLAP_NOT_EVENT_IDENTITY',
    referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT',
    reference_source_unit_id: 'source-unit:anchor',
    reference_start_byte: 100,
    reference_end_byte: 179
  }]);
  assert.equal(JSON.stringify({ snapshot: fixture.snapshot, audit: fixture.audit }), before);
});

test('canonical source anchor requires exact evidence identity and same source scope', () => {
  const exact = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
    document_id: target.document_id, source_unit_id: target.source_unit_id,
    evidence_span_id: target.evidence.evidence_span_id }));
  assert.deepEqual(projectAnchorFixture(exact)[0], {
    code: 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE',
    candidate_id: exact.owner.candidate_id, revision_id: 'revision:anchor',
    json_pointer: '/proposal_reference', overlapping_candidate_id: exact.target.candidate_id,
    overlapping_issue_codes: ['NEGOTIATING_POSITION_NOT_PROPOSAL'],
    basis: 'SOURCE_SPAN_OVERLAP_NOT_EVENT_IDENTITY', referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT',
    reference_source_unit_id: 'source-unit:anchor', reference_start_byte: 100,
    reference_end_byte: 180
  });
  for (const field of ['document_id', 'source_unit_id', 'evidence_span_id']) {
    const wrong = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
      document_id: target.document_id, source_unit_id: target.source_unit_id,
      evidence_span_id: target.evidence.evidence_span_id, [field]: 'wrong' }));
    assert.deepEqual(projectAnchorFixture(wrong), []);
  }
  const wrongConcept = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
    document_id: target.document_id, source_unit_id: target.source_unit_id,
    evidence_span_id: target.evidence.evidence_span_id }));
  assert.deepEqual(projectAnchorFixture(wrongConcept), []);
  const extra = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
    document_id: target.document_id, source_unit_id: target.source_unit_id,
    evidence_span_id: target.evidence.evidence_span_id, quotation: target.evidence.quotation }));
  assert.deepEqual(projectAnchorFixture(extra), []);
});

test('canonical source anchor can identify exact earlier-unit evidence but refuses a mismatched unit', () => {
  const fixture = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
    document_id: target.document_id, source_unit_id: target.source_unit_id,
    evidence_span_id: target.evidence.evidence_span_id }));
  const laterUnit = { ...structuredClone(fixture.snapshot.source_units[0]),
    source_unit_id: 'source-unit:later', start_byte: 300 };
  laterUnit.end_byte = laterUnit.start_byte + Buffer.byteLength(laterUnit.text);
  fixture.owner.source_unit_id = laterUnit.source_unit_id;
  fixture.owner.evidence.source_unit_id = laterUnit.source_unit_id;
  fixture.owner.evidence.start_byte = laterUnit.start_byte;
  fixture.owner.evidence.end_byte = laterUnit.end_byte;
  const { evidence_span_id: omitted, ...evidenceBody } = fixture.owner.evidence;
  fixture.owner.evidence.evidence_span_id = contentId('evidence-span', evidenceBody);
  fixture.snapshot.source_units.push(laterUnit);
  rebindAnchorFixture(fixture);
  assert.equal(projectAnchorFixture(fixture)[0].reference_source_unit_id, 'source-unit:anchor');

  fixture.owner.value.proposal_reference.source_unit_id = laterUnit.source_unit_id;
  rebindAnchorFixture(fixture);
  assert.deepEqual(projectAnchorFixture(fixture), []);
});

test('ambiguous quotation overlap does not select a flagged candidate endpoint', () => {
  const fixture = sourceAnchorFixture((target, quotation) => ({ kind: 'SOURCE_ANCHOR',
    concept_id: target.concept_id, quotation }), { duplicateTarget: true });
  assert.deepEqual(projectAnchorFixture(fixture), []);
});

test('changed target evidence identity, hash or source slice cannot produce an overlap warning', () => {
  for (const change of [
    fixture => { fixture.target.evidence.evidence_span_id = 'evidence-span:changed'; },
    fixture => { fixture.target.evidence.quotation_sha256 = '0'.repeat(64); },
    fixture => { fixture.target.evidence.start_byte += 1; }
  ]) {
    const fixture = sourceAnchorFixture((target, quotation) => ({ kind: 'SOURCE_ANCHOR',
      concept_id: target.concept_id, quotation }));
    change(fixture);
    assert.deepEqual(projectAnchorFixture(rebindAnchorFixture(fixture)), []);
  }
});

test('self anchors are refused and distinct JSON pointers remain distinct warnings', () => {
  const fixture = sourceAnchorFixture(target => ({ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
    document_id: target.document_id, source_unit_id: target.source_unit_id,
    evidence_span_id: target.evidence.evidence_span_id }));
  const anchor = structuredClone(fixture.owner.value.proposal_reference);
  fixture.owner.value = { first: anchor, nested: [structuredClone(anchor), structuredClone(anchor)] };
  rebindAnchorFixture(fixture);
  assert.deepEqual(projectAnchorFixture(fixture).map(row => row.json_pointer),
    ['/first', '/nested/0', '/nested/1']);

  fixture.owner.concept_id = fixture.target.concept_id;
  fixture.owner.value = { self: { kind: 'SOURCE_ANCHOR', concept_id: fixture.owner.concept_id,
    document_id: fixture.owner.document_id, source_unit_id: fixture.owner.source_unit_id,
    evidence_span_id: fixture.owner.evidence.evidence_span_id } };
  fixture.audit.issue_projection.candidate_issues.push({ candidate_id: fixture.owner.candidate_id,
    issue_codes: ['SELF_ISSUE'] });
  rebindAnchorFixture(fixture);
  assert.deepEqual(projectAnchorFixture(fixture), []);
});
