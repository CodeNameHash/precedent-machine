const test = require('node:test');
const assert = require('node:assert/strict');

const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { requestedWorkspaceKey } = require('../lib/server/phase1b-review-route');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, buildCandidateSourceAuditBundle,
  planCandidateSourceAuditBatches, projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { analysisSnapshot } = require('./helpers/phase1b-fixture');
const { isSerializableProps } = require('next/dist/lib/is-serializable-props');

const DOCUMENT_ID = 'document:process';

function evidence(unit, evidenceSpanId, startDelta = 0) {
  return {
    evidence_span_id: evidenceSpanId,
    document_id: DOCUMENT_ID,
    source_unit_id: unit.source_unit_id,
    verification_state: 'EXACT_UNIQUE_MATCH',
    quotation: unit.text,
    start_byte: unit.start_byte + startDelta,
    end_byte: unit.start_byte + Buffer.byteLength(unit.text, 'utf8')
  };
}

function processSnapshot({ competing = false, corruptReferencedEvidence = false } = {}) {
  const units = [
    { source_unit_id: 'unit:meeting', document_id: DOCUMENT_ID, start_byte: 0,
      text: 'The Board met with Party 2.', text_sha256: 'a' },
    { source_unit_id: 'unit:attendance', document_id: DOCUMENT_ID, start_byte: 100,
      text: 'Metsera management attended the meeting.', text_sha256: 'b' },
    { source_unit_id: 'unit:clarification', document_id: DOCUMENT_ID, start_byte: 200,
      text: 'The meeting was the earlier Board meeting.', text_sha256: 'c' }
  ].map(unit => ({ ...unit, end_byte: unit.start_byte + Buffer.byteLength(unit.text, 'utf8') }));
  const meetingEvidence = evidence(units[0], 'evidence:meeting', corruptReferencedEvidence ? 1 : 0);
  const attendanceEvidence = evidence(units[1], 'evidence:attendance');
  const clarificationEvidence = evidence(units[2], 'evidence:clarification');
  const meetingValue = { meeting_date: '2025-08-16', meeting_label: 'Board meeting' };
  const originalAttendance = { meeting_reference: null, attendee_name: 'Metsera management', attendee_role: null };
  const clarifiedAttendance = { ...originalAttendance, meeting_reference: {
    kind: 'CANDIDATE', candidate_id: 'candidate:meeting', concept_id: 'meeting.occurrence',
    evidence_span_id: meetingEvidence.evidence_span_id
  } };
  const candidates = [
    { candidate_id: 'candidate:meeting', concept_id: 'meeting.occurrence', value: meetingValue,
      document_id: DOCUMENT_ID, source_unit_id: units[0].source_unit_id, evidence: meetingEvidence,
      supporting_evidence: [], review_state: 'PROPOSED', disposition: 'resolved' },
    { candidate_id: 'candidate:attendance', concept_id: 'meeting.attendance', value: originalAttendance,
      document_id: DOCUMENT_ID, source_unit_id: units[1].source_unit_id, evidence: attendanceEvidence,
      supporting_evidence: [meetingEvidence], review_state: 'PROPOSED', disposition: 'review_queue' }
  ];
  const occurrences = candidates.map(candidate => ({ occurrence_id: `occurrence:${candidate.candidate_id}`,
    concept_id: candidate.concept_id, document_id: DOCUMENT_ID, source_unit_id: candidate.source_unit_id,
    review_state: 'PROPOSED' }));
  const revisions = [
    { revision_id: 'revision:meeting', occurrence_id: occurrences[0].occurrence_id,
      candidate_id: candidates[0].candidate_id, proposed_value: meetingValue,
      evidence_span_id: meetingEvidence.evidence_span_id, review_state: 'PROPOSED' },
    { revision_id: 'revision:attendance-base', occurrence_id: occurrences[1].occurrence_id,
      candidate_id: candidates[1].candidate_id, proposed_value: originalAttendance,
      evidence_span_id: attendanceEvidence.evidence_span_id, review_state: 'PROPOSED' },
    { revision_id: 'revision:attendance-clarified', occurrence_id: occurrences[1].occurrence_id,
      candidate_id: candidates[1].candidate_id, prior_revision_id: 'revision:attendance-base',
      proposed_value: clarifiedAttendance, evidence_span_id: attendanceEvidence.evidence_span_id,
      evidence_span_ids: [attendanceEvidence.evidence_span_id, meetingEvidence.evidence_span_id,
        clarificationEvidence.evidence_span_id], review_state: 'PROPOSED' }
  ];
  if (competing) revisions.push({ ...revisions.at(-1), revision_id: 'revision:attendance-competing',
    proposed_value: { ...clarifiedAttendance, attendee_role: 'management team' } });
  return {
    analysis_snapshot_id: `analysis-snapshot:process-${competing ? 'competing' : corruptReferencedEvidence ? 'corrupt' : 'one'}`,
    transaction_id: 'transaction:metsera', admission_set_id: 'admission:process', status: 'completed',
    extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE),
    documents: [{ document_id: DOCUMENT_ID, validated_final_url: 'https://www.sec.gov/example' }],
    source_units: units, candidates, occurrences, revisions, links: [],
    unresolved_references: [{ unresolved_reference_id: 'unresolved:attendance', evidence: clarificationEvidence }],
    coverage_records: [], execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: units.map(unit => unit.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    admission_scope: { source_roles: ['MERGER_PROXY_DEFINITIVE'], sec_cutoff: '2026-09-05T00:00:00.000Z',
      governed_source_unit_ids: units.map(unit => unit.source_unit_id) },
    trust_envelope: { legal_meaning_state: 'PROPOSED' }, factual_output: []
  };
}

async function workflowFor(snapshot, loadCandidateSourceAudit) {
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  return { store, review: createReviewWorkflow({ store, ...(loadCandidateSourceAudit
    ? { loadCandidateSourceAudit } : {}) }) };
}

function auditFor(snapshot) {
  const body = { schema: 'storylines-candidate-source-audit/1.0.0',
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    candidates: structuredClone(snapshot.candidates),
    field_support_assessments: snapshot.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      evidence_state: candidate.candidate_id === 'candidate:meeting' ? 'PARTIAL' : 'SUPPORTED',
      validation_errors: [] })), audit_proposals: [],
    issue_projection: { candidate_issues: [{ candidate_id: 'candidate:meeting',
      issue_codes: ['FIELD_SUPPORT_INCOMPLETE'] }], dependency_issues: [] }, batch_ids: ['batch:one'] };
  return { candidate_source_audit_id: contentId('candidate-source-audit', body), ...body };
}

function calculationDependencyFixture() {
  const units = [
    { source_unit_id: 'source-unit:willingness', document_id: DOCUMENT_ID, start_byte: 0,
      text: 'Party 1 stated that it would only be willing to transact with Metsera at US$65 per share.' },
    { source_unit_id: 'source-unit:calculation', document_id: DOCUMENT_ID, start_byte: 100,
      text: 'The disclosed total was US$65 per share, payable in cash at signing.' }
  ].map(unit => ({ ...unit, end_byte: unit.start_byte + Buffer.byteLength(unit.text, 'utf8'),
    text_sha256: sha256(unit.text) }));
  const exactEvidence = (unit, quotation) => {
    const relative = unit.text.indexOf(quotation);
    const body = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte + Buffer.byteLength(unit.text.slice(0, relative), 'utf8'),
      end_byte: unit.start_byte + Buffer.byteLength(unit.text.slice(0, relative) + quotation, 'utf8'),
      quotation, quotation_sha256: sha256(quotation), verification_state: 'EXACT_UNIQUE_MATCH' };
    return { evidence_span_id: contentId('evidence-span', body), ...body };
  };
  const bidEvidence = exactEvidence(units[0], units[0].text);
  const calculationEvidence = exactEvidence(units[1], units[1].text);
  const bidValue = { bidder: 'Party 1', target: 'Metsera', proposal_date: null,
    consideration: 'US$65 per share', proposal_label: null, source_binding_characterisation: null };
  const calculationBase = { calculation_kind: 'CONSIDERATION', subject: 'reported total consideration',
    inputs: [{ label: '$65 per share', input_role: 'CONSIDERATION_COMPONENT', amount: '65',
      currency: 'USD', amount_basis: 'PER_SHARE', payment_timing: 'UPFRONT' }],
    formula: null, result_amount: '65', result_unit: 'MONEY', result_currency: 'USD',
    result_basis: 'PER_SHARE', conversion_inputs: [], conversion_formula: null,
    result_origin: 'SOURCE_REPORTED', related_event_references: [] };
  const candidate = ({ concept_id, value, unit, evidence: primary, model }) => {
    const identity = { concept_id, value, document_id: unit.document_id,
      source_unit_id: unit.source_unit_id, evidence: primary, producer_model_run_id: model,
      extraction_profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
      extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version,
      field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
        { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [primary.evidence_span_id] }])) };
    return { candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [],
      route_provenance: { model_run_id: model }, review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: null };
  };
  const bid = candidate({ concept_id: 'bid.proposal', value: bidValue,
    unit: units[0], evidence: bidEvidence, model: 'model-run:willingness' });
  const calculation = candidate({ concept_id: 'process.consideration_calculation', value: calculationBase,
    unit: units[1], evidence: calculationEvidence, model: 'model-run:calculation' });
  calculation.disposition = 'review_queue';
  calculation.supporting_evidence = [bidEvidence];
  calculation.supporting_evidence_span_ids = [bidEvidence.evidence_span_id];
  const calculationIdentity = Object.fromEntries(Object.entries(calculation)
    .filter(([key]) => !['candidate_id', 'supporting_evidence', 'supporting_evidence_span_ids',
      'route_provenance', 'review_state', 'disposition', 'disposition_reason'].includes(key)));
  calculation.candidate_id = contentId('candidate', calculationIdentity);
  const reference = { kind: 'CANDIDATE', candidate_id: bid.candidate_id,
    concept_id: bid.concept_id, evidence_span_id: bidEvidence.evidence_span_id };
  const calculationLater = { ...calculationBase, related_event_references: [reference] };
  const candidates = [
    { ...bid,
      document_id: DOCUMENT_ID, source_unit_id: units[0].source_unit_id, evidence: bidEvidence,
      supporting_evidence: [], review_state: 'PROPOSED', disposition: 'resolved' },
    calculation
  ];
  const occurrences = candidates.map(candidate => ({ occurrence_id: `occurrence:${candidate.candidate_id}`,
    concept_id: candidate.concept_id, document_id: DOCUMENT_ID,
    source_unit_id: candidate.source_unit_id, review_state: 'PROPOSED' }));
  const revisions = [
    { revision_id: createRevisionId(candidates[0], occurrences[0].occurrence_id),
      occurrence_id: occurrences[0].occurrence_id, candidate_id: candidates[0].candidate_id, proposed_value: bidValue,
      evidence_span_id: bidEvidence.evidence_span_id, producer_model_run_id: 'model-run:willingness',
      disposition: 'resolved', disposition_reason: null, review_state: 'PROPOSED' },
    { revision_id: createRevisionId(candidates[1], occurrences[1].occurrence_id), occurrence_id: occurrences[1].occurrence_id,
      candidate_id: candidates[1].candidate_id, proposed_value: calculationBase,
      evidence_span_id: calculationEvidence.evidence_span_id, producer_model_run_id: 'model-run:calculation',
      disposition: 'review_queue', disposition_reason: null, review_state: 'PROPOSED' },
  ];
  const laterBody = { occurrence_id: occurrences[1].occurrence_id,
    prior_revision_id: revisions[1].revision_id, proposed_value: calculationLater,
    evidence_span_id: calculationEvidence.evidence_span_id,
    evidence_span_ids: [calculationEvidence.evidence_span_id, bidEvidence.evidence_span_id],
    review_state: 'PROPOSED' };
  revisions.push({ revision_id: contentId('revision', laterBody), candidate_id: candidates[1].candidate_id,
      occurrence_id: occurrences[1].occurrence_id, prior_revision_id: revisions[1].revision_id,
      proposed_value: calculationLater, evidence_span_id: calculationEvidence.evidence_span_id,
      evidence_span_ids: [calculationEvidence.evidence_span_id, bidEvidence.evidence_span_id],
      review_state: 'PROPOSED' });
  const snapshotBody = {
    transaction_id: 'transaction:metsera', admission_set_id: 'admission:process', status: 'completed',
    extraction_profile: structuredClone(DISCLOSURE_PROCESS_PROFILE),
    documents: [{ document_id: DOCUMENT_ID, validated_final_url: 'https://www.sec.gov/example' }],
    section_manifest: { section_manifest_id: 'section-manifest:calculation-dependency',
      units: units.map((unit, sequence_index) => ({ source_unit_id: unit.source_unit_id,
        document_id: unit.document_id, start_byte: unit.start_byte, end_byte: unit.end_byte,
        sequence_index, text_sha256: unit.text_sha256 })) },
    source_units: units, candidates, occurrences, revisions, links: [], unresolved_references: [],
    coverage_records: [], execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: units.map(unit => unit.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    admission_scope: { source_roles: ['MERGER_PROXY_DEFINITIVE'],
      sec_cutoff: '2026-09-05T00:00:00.000Z',
      governed_source_unit_ids: units.map(unit => unit.source_unit_id) },
    trust_envelope: { legal_meaning_state: 'PROPOSED' }, factual_output: []
  };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: candidates.map(row => row.candidate_id),
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  const citations = primary => [{ source_unit_id: primary.source_unit_id, quotation: primary.quotation }];
  const pointers = (value, prefix = '') => {
    if (value == null) return [];
    if (Array.isArray(value)) return value.flatMap((item, index) => pointers(item, `${prefix}/${index}`));
    if (typeof value !== 'object') return [prefix || '/'];
    if (value.kind && (value.candidate_id || value.evidence_span_id)) return [prefix || '/'];
    return Object.entries(value).flatMap(([field, child]) => pointers(child, `${prefix}/${field}`));
  };
  const support = row => pointers(row.value)
    .map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION',
      citations: citations(row.evidence) }));
  const outputs = batches.map(batch => ({ audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: structuredClone(batch.target_process_profile_binding),
    findings: batch.candidates.map(row => ({ candidate_id: row.candidate_id,
      field_support: support(row), source_findings: row.concept_id === 'bid.proposal' ? [
        { kind: 'PROPOSAL_BASIS', value: 'NONE', citations: citations(row.evidence) },
        { kind: 'DOCUMENT_ORIGIN', value: 'TARGET_SIDE', citations: citations(row.evidence) },
        { kind: 'COMMUNICATION_FORM', value: 'NEGOTIATING_POSITION', citations: citations(row.evidence) },
        { kind: 'COMPOSITION', value: 'UNKNOWN', citations: citations(row.evidence) }
      ] : [], concept_fit: { state: row.concept_id === 'bid.proposal' ? 'UNSUPPORTED' : 'SUPPORTED',
        reason: row.concept_id === 'bid.proposal'
          ? 'The wording states willingness and does not establish a concrete proposal.'
          : 'The passage states the calculation and its payment terms.', citations: citations(row.evidence) } })),
    audit_proposals: [] }));
  const audit = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  assert.deepEqual(audit.issue_projection, projectCandidateSourceAuditIssues(audit));
  assert.match(audit.candidate_source_audit_id, /^candidate-source-audit:[a-f0-9]{64}$/);
  assert.ok(candidates.every(row => /^candidate:[a-f0-9]{64}$/.test(row.candidate_id)));
  assert.ok(audit.field_support_assessments.every(row => row.evidence_state === 'SUPPORTED'
    && row.validation_errors.length === 0 && row.concept_fit_validation_errors.length === 0));
  assert.equal(audit.field_support_assessments.find(row => row.candidate_id === bid.candidate_id)
    .concept_fit.state, 'UNSUPPORTED');
  return { snapshot, audit, calculationCandidateId: calculation.candidate_id,
    bidCandidateId: bid.candidate_id, laterRevisionId: revisions[2].revision_id };
}

test('review evidence preserves repeated-reference context without changing the primary evidence', async () => {
  const snapshot = processSnapshot();
  Object.assign(snapshot.unresolved_references[0], {
    evidence_role: 'CONTEXT_ONLY', reported_quotation: 'meeting', reported_quotation_match_count: 2,
    evidence_normalization: 'AMBIGUOUS_QUOTATION_WIDENED_TO_SOURCE_UNIT', evidence_normalization_version: '1.0.0'
  });
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const attendance = workspace.draft_items.find(item => item.candidate_id === 'candidate:attendance');
  const context = attendance.evidence_items.find(item => item.evidence_span_id === 'evidence:clarification');
  assert.deepEqual(context.reference_contexts, [{ unresolved_reference_id: 'unresolved:attendance',
    reported_quotation: 'meeting', reported_quotation_match_count: 2, evidence_role: 'CONTEXT_ONLY' }]);
  assert.equal(context.quotation, 'The meeting was the earlier Board meeting.');
  assert.equal(attendance.evidence_items.find(item => item.evidence_span_id === 'evidence:attendance').reference_contexts, undefined);
});

test('process review uses one clarification leaf while preserving original uncertainty and evidence', async () => {
  const snapshot = processSnapshot();
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const attendance = workspace.review_queue.find(item => item.candidate_id === 'candidate:attendance');
  assert.equal(attendance.proposal.value.meeting_reference, null);
  assert.equal(attendance.current_value.meeting_reference.evidence_span_id, 'evidence:meeting');
  assert.equal(attendance.clarification_state, 'UNIQUE');
  assert.deepEqual(attendance.evidence_span_ids,
    ['evidence:attendance', 'evidence:clarification', 'evidence:meeting']);
  assert.deepEqual(attendance.review_blockers, []);
  assert.deepEqual(attendance.checked_references, [{ field: 'meeting_reference', index: 0,
    concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:meeting' }]);
  assert.deepEqual(workspace.draft_items.map(item => item.candidate_id),
    ['candidate:meeting', 'candidate:attendance']);
  assert.deepEqual(workspace.unverified_draft_items, []);
  assert.equal(workspace.workspace_mode, 'process_draft');
  assert.equal(workspace.publication_summary.status, 'BLOCKED');
  assert.ok(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));
  await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: 'publication:blocked', expected_store_version: 0,
    expected_overlay_head_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-ben' }),
  /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});

test('process review attaches raw-only audit diagnostics without auditing or changing the clarification', async () => {
  const snapshot = processSnapshot();
  const audit = auditFor(snapshot);
  const loader = async () => ({ status: 'ready', audit });
  const { review } = await workflowFor(snapshot, loader);
  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.deepEqual(workspace.source_audit, { status: 'ready',
    candidate_source_audit_id: audit.candidate_source_audit_id,
    scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED' });
  let attendance = workspace.draft_items.find(item => item.candidate_id === 'candidate:attendance');
  assert.equal(attendance.machine_source_audit.selected_value_scope, 'LATER_REVISION_NOT_AUDITED');
  assert.deepEqual(attendance.machine_source_audit.derived_warnings[0].referenced_issue_codes,
    ['FIELD_SUPPORT_INCOMPLETE']);
  assert.equal(attendance.proposal.value.meeting_reference, null);
  assert.equal(attendance.current_value.meeting_reference.candidate_id, 'candidate:meeting');

  await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: attendance.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben', reason: 'Calibration remains independent.' });
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  attendance = workspace.draft_items.find(item => item.candidate_id === 'candidate:attendance');
  assert.equal(attendance.machine_source_audit.selected_revision_id, 'revision:attendance-clarified');
  assert.equal(attendance.machine_source_audit.selected_value_scope, 'LATER_REVISION_NOT_AUDITED');
  assert.equal(attendance.current_review_state, 'ACCEPTED');
});

test('later calculation keeps its unsupported proposal endpoint warning without gaining publication trust',
  async () => {
    const { snapshot, audit, calculationCandidateId, bidCandidateId, laterRevisionId }
      = calculationDependencyFixture();
    const { review } = await workflowFor(snapshot, async () => ({ status: 'ready', audit }));
    let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
    let calculation = workspace.draft_items.find(item => item.candidate_id === calculationCandidateId);
    assert.equal(calculation.machine_source_audit.selected_revision_id, laterRevisionId);
    assert.equal(calculation.machine_source_audit.selected_value_scope, 'LATER_REVISION_NOT_AUDITED');
    assert.deepEqual(calculation.machine_source_audit.derived_warnings, [{
      code: 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE',
      candidate_id: calculationCandidateId, revision_id: laterRevisionId,
      referenced_candidate_id: bidCandidateId,
      referenced_issue_codes: ['CONCEPT_FIT_UNSUPPORTED', 'NEGOTIATING_POSITION_NOT_PROPOSAL',
        'PROPOSAL_BASIS_NOT_ESTABLISHED'],
      basis: 'CURRENT_PROPOSED_VALUE_REFERENCE', referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT'
    }]);
    assert.equal(workspace.publication_summary.status, 'BLOCKED');
    assert.ok(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));

    await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
      candidate_id: calculation.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null,
      reviewer_id: 'lawyer-ben', reason: 'Calibration does not grant publication trust.' });
    workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
    calculation = workspace.accepted_items.find(item => item.candidate_id === calculationCandidateId);
    assert.equal(calculation.machine_source_audit.selected_value_scope, 'LATER_REVISION_NOT_AUDITED');
    assert.ok(calculation.machine_source_audit.derived_warnings[0].referenced_issue_codes
      .includes('CONCEPT_FIT_UNSUPPORTED'));
    assert.deepEqual(workspace.proposed_trust_envelope.confirmed_coverage, []);
    assert.deepEqual(workspace.proposed_trust_envelope.coverage_confirmation_ids, []);
    assert.deepEqual(workspace.releases, []);
    await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
      publication_confirmation_id: 'publication:calculation-blocked', expected_store_version: 1,
      expected_overlay_head_id: workspace.overlay_head_id, expected_active_release_id: null,
      reviewer_id: 'lawyer-ben' }), /PROCESS_DRAFT_PUBLICATION_DISABLED/);
  });

test('incomplete audit status stays visible and non-blocking without audit data', async () => {
  const snapshot = processSnapshot();
  const { review } = await workflowFor(snapshot, async () => ({ status: 'partial', audit: null,
    candidate_source_audit_id: 'audit:partial', completed_batches: 2, total_batches: 4,
    pause_reason: 'MODEL_CALL_BUDGET_REACHED' }));
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.deepEqual(workspace.source_audit, { status: 'partial', candidate_source_audit_id: 'audit:partial',
    scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED',
    completed_batches: 2, total_batches: 4, pause_reason: 'MODEL_CALL_BUDGET_REACHED', failure: null });
  assert.equal(workspace.draft_items.some(item => item.machine_source_audit), false);
  assert.deepEqual(workspace.review_queue[0].review_blockers, []);

  const invalid = await workflowFor(snapshot, async () => ({ status: 'ready', audit: null }));
  await assert.rejects(invalid.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id }),
    /PROCESS_SOURCE_AUDIT_LOADER_INVALID/);
});

test('normal partial process workspace is serializable without a governed source scope', async () => {
  const snapshot = processSnapshot();
  delete snapshot.admission_scope;
  snapshot.status = 'partial';
  snapshot.execution_coverage = {
    status: 'PARTIAL',
    processed_source_unit_ids: [snapshot.source_units[0].source_unit_id],
    failed_source_unit_ids: [snapshot.source_units[1].source_unit_id],
    source_gaps: [{ source_unit_id: snapshot.source_units[2].source_unit_id }]
  };
  snapshot.context_delivery = { state: 'BOUNDED', checkpoint_ids: [] };
  snapshot.context_overflow_records = [{ source_unit_id: snapshot.source_units[2].source_unit_id }];
  snapshot.trust_envelope.failure = { stage: 'source-unit-extraction',
    source_unit_id: snapshot.source_units[1].source_unit_id,
    message: 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' };
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.source_scope, null);
  assert.deepEqual(workspace.process_status, {
    reading_status: 'PARTIAL', processed_source_unit_count: 1, total_source_unit_count: 3,
    failed_source_unit_count: 1, source_gap_count: 1, unresolved_reference_count: 1,
    context_delivery_state: 'BOUNDED', context_limit_count: 1,
    run_paused_before_next_source_unit: true, reference_repair_status: 'PENDING',
    reconciliation_issue_count: 0, reconciliation_issues: []
  });
  assert.equal(isSerializableProps('/storylines/admin/storyline-review', 'getServerSideProps', { workspace }), true);
});

test('process status separates completed source reading from unresolved repair issues', async () => {
  const snapshot = processSnapshot();
  snapshot.status = 'partial';
  snapshot.execution_coverage = { status: 'COMPLETE',
    processed_source_unit_ids: snapshot.source_units.map(unit => unit.source_unit_id),
    failed_source_unit_ids: [], source_gaps: [] };
  snapshot.unresolved_references = [
    { unresolved_reference_id: 'reference:resolved', state: 'RESOLVED' },
    { unresolved_reference_id: 'reference:pending', state: 'UNRESOLVED', reference_text: 'the proposal',
      evidence: { quotation: 'The Board discussed the proposal.' } }
  ];
  snapshot.reconciliation_issues = [{ reconciliation_issue_id: 'issue:wrong-primary',
    unresolved_reference_id: 'reference:pending', code: 'CURRENT_EVIDENCE_NOT_CANDIDATE_PRIMARY',
    state: 'UNRESOLVED', declared_field_evidence: { bidder: { kind: 'CURRENT_EVIDENCE', evidence_span_id: 'other-span' } } }];
  snapshot.trust_envelope.failure = { stage: 'section-reconciliation', message: 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' };
  const before = structuredClone(snapshot);
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.process_status.reading_status, 'COMPLETE');
  assert.equal(workspace.process_status.unresolved_reference_count, 1);
  assert.equal(workspace.process_status.run_paused_before_next_source_unit, false);
  assert.equal(workspace.process_status.reference_repair_status, 'PAUSED');
  assert.equal(workspace.process_status.reconciliation_issue_count, 1);
  assert.equal(workspace.process_status.reconciliation_issues[0].reference_text, 'the proposal');
  assert.equal(workspace.process_status.reconciliation_issues[0].quotation, 'The Board discussed the proposal.');
  assert.deepEqual(workspace.process_status.reconciliation_issues[0].declared_field_evidence,
    snapshot.reconciliation_issues[0].declared_field_evidence);
  assert.deepEqual(snapshot, before);
});

test('competing clarification leaves stay visible and cannot be accepted', async () => {
  const snapshot = processSnapshot({ competing: true });
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const attendance = workspace.review_queue.find(item => item.candidate_id === 'candidate:attendance');
  assert.equal(attendance.clarification_state, 'AMBIGUOUS');
  assert.equal(attendance.clarification_options.length, 2);
  assert.equal(attendance.current_value.meeting_reference, null);
  assert.ok(attendance.review_blockers.includes('COMPETING_CLARIFICATIONS'));
  await assert.rejects(review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: attendance.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben', reason: 'Unsupported.' }), /COMPETING_CLARIFICATIONS/);
});

test('process scalar edits preserve references and acceptance verifies every supporting span', async () => {
  const snapshot = processSnapshot();
  const { review } = await workflowFor(snapshot);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const attendance = workspace.review_queue.find(item => item.candidate_id === 'candidate:attendance');
  await assert.rejects(review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: attendance.candidate_id, decision: 'EDIT', expected_overlay_head_id: null,
    edited_value: { ...attendance.current_value, meeting_reference: { ...attendance.current_value.meeting_reference,
      evidence_span_id: 'evidence:other' } }, reviewer_id: 'lawyer-ben', reason: 'Retarget.' }),
  /PROCESS_REFERENCE_EDIT_REFUSED/);
  const accepted = await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: attendance.candidate_id, decision: 'EDIT', expected_overlay_head_id: null,
    edited_value: { ...attendance.current_value, attendee_role: 'management team' },
    reviewer_id: 'lawyer-ben', reason: 'Calibrated.' });
  assert.deepEqual(accepted.evidence_span_ids,
    ['evidence:attendance', 'evidence:clarification', 'evidence:meeting']);

  const corrupt = processSnapshot({ corruptReferencedEvidence: true });
  const { review: corruptReview } = await workflowFor(corrupt);
  await assert.rejects(corruptReview.appendReviewDecision({ analysis_snapshot_id: corrupt.analysis_snapshot_id,
    candidate_id: 'candidate:attendance', decision: 'ACCEPT', expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben', reason: 'Should fail.' }), /ACCEPTED_EVIDENCE_COORDINATES_CHANGED/);
});

test('process workspace key is accepted by the authenticated route selector', () => {
  assert.equal(requestedWorkspaceKey({ query: { workspace: 'metsera-phase1c-process' } }),
    'metsera-phase1c-process');
});

test('accepted parent corrections cannot replay into the separate process draft', async () => {
  const parent = analysisSnapshot();
  const child = processSnapshot();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [parent, child] });
  const review = createReviewWorkflow({ store });
  const accepted = await review.appendReviewDecision({ analysis_snapshot_id: parent.analysis_snapshot_id,
    candidate_id: 'candidate-bid', decision: 'ACCEPT', expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben', reason: 'Parent review.' });
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: parent.analysis_snapshot_id,
    target_analysis_snapshot_id: child.analysis_snapshot_id,
    review_overlay_id: accepted.review_overlay_id, expected_target_overlay_head_id: null }),
  /PROCESS_DRAFT_REPLAY_DISABLED/);
});

test('process calibration decisions cannot replay back into a legacy parent', async () => {
  const parent = analysisSnapshot();
  const child = processSnapshot();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [parent, child] });
  const review = createReviewWorkflow({ store });
  const calibration = await review.appendReviewDecision({ analysis_snapshot_id: child.analysis_snapshot_id,
    candidate_id: 'candidate:attendance', decision: 'ACCEPT', expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben', reason: 'Calibration only.' });
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: child.analysis_snapshot_id,
    target_analysis_snapshot_id: parent.analysis_snapshot_id,
    review_overlay_id: calibration.review_overlay_id, expected_target_overlay_head_id: null }),
  /PROCESS_DRAFT_REPLAY_DISABLED/);
  assert.equal((await store.readVersioned(parent.analysis_snapshot_id)).version, 0);
});

test('child draft reads one digest-pinned parent release without merging its facts', async () => {
  const parentSnapshot = processSnapshot();
  parentSnapshot.analysis_snapshot_id = 'analysis-snapshot:parent';
  const childSnapshot = processSnapshot();
  childSnapshot.analysis_snapshot_id = 'analysis-snapshot:child';
  const store = createMemoryPhase1BStore({ analysisSnapshots: [parentSnapshot, childSnapshot] });
  const parentEntry = await store.readVersioned(parentSnapshot.analysis_snapshot_id);
  const trustBody = { analysis_snapshot_id: parentSnapshot.analysis_snapshot_id,
    admission_set_id: parentSnapshot.admission_set_id, confirmed_coverage: [], excluded_items: [] };
  const trust = { trust_envelope_id: contentId('trust-envelope', trustBody), ...trustBody };
  const reviewedBody = { analysis_snapshot_id: parentSnapshot.analysis_snapshot_id,
    admission_set_id: parentSnapshot.admission_set_id, review_head_id: 'overlay:parent',
    coverage_confirmation_ids: [], trust_envelope_id: trust.trust_envelope_id,
    narrative_revision_id: null, accepted_revisions: [{ occurrence_id: 'occurrence:candidate:meeting',
      revision_id: 'reviewed:meeting', candidate_id: 'candidate:meeting', concept_id: 'meeting.occurrence',
      value: parentSnapshot.candidates[0].value, evidence_span_id: 'evidence:meeting' }],
    sealed_by: 'lawyer-ben', sealed_at: '2026-09-05T18:00:00.000Z' };
  const reviewed = { reviewed_snapshot_id: contentId('reviewed-snapshot', reviewedBody), ...reviewedBody };
  const releaseBody = { transaction_id: parentSnapshot.transaction_id,
    analysis_snapshot_id: parentSnapshot.analysis_snapshot_id, reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    parent_release_id: null, release_state: 'REVIEWED', published_by: 'lawyer-ben',
    published_at: '2026-09-05T18:01:00.000Z' };
  const release = { storyline_release_id: contentId('storyline-release', releaseBody), ...releaseBody };
  const parentState = parentEntry.state;
  parentState.overlay_head_id = reviewed.review_head_id;
  parentState.trust_envelopes[trust.trust_envelope_id] = trust;
  parentState.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  parentState.releases[release.storyline_release_id] = release;
  parentState.release_pointer.active_release_id = release.storyline_release_id;
  await store.compareAndSwap(parentSnapshot.analysis_snapshot_id, 0, parentState);

  const childEntry = await store.readVersioned(childSnapshot.analysis_snapshot_id);
  const ref = { schema: 'storylines-base-release-ref/1.0.0', parent_workspace_key: 'metsera-phase1b',
    analysis_snapshot_id: parentSnapshot.analysis_snapshot_id, storyline_release_id: release.storyline_release_id,
    release_digest: contentId('release-content', release), reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    reviewed_snapshot_digest: contentId('reviewed-snapshot-content', reviewed),
    trust_envelope_id: trust.trust_envelope_id,
    trust_envelope_digest: contentId('trust-envelope-content', trust) };
  const checkpointBody = { schema: 'storylines-parent-install-checkpoint/1.0.0',
    parent_workspace_key: ref.parent_workspace_key, analysis_snapshot_id: ref.analysis_snapshot_id,
    version: 1, overlay_head_id: reviewed.review_head_id, active_release_id: release.storyline_release_id,
    base_release_ref_digest: contentId('base-release-ref-content', ref) };
  childEntry.state.base_release_ref = ref;
  childEntry.state.parent_install_checkpoint = {
    parent_install_checkpoint_id: contentId('parent-install-checkpoint', checkpointBody), ...checkpointBody };
  await store.compareAndSwap(childSnapshot.analysis_snapshot_id, 0, childEntry.state);

  const review = createReviewWorkflow({ store });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: childSnapshot.analysis_snapshot_id });
  assert.equal(workspace.base_release_view.storyline_release_id, release.storyline_release_id);
  assert.equal(workspace.base_release_view.accepted_facts[0].concept_id, 'meeting.occurrence');
  assert.deepEqual(workspace.accepted_items, []);
  assert.ok(workspace.draft_items.length > 0);
  assert.equal(workspace.release_pointer.active_release_id, null);
});
