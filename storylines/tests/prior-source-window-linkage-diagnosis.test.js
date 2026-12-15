const test = require('node:test');
const assert = require('node:assert/strict');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { validateProcessValueForProfile, isProcessValueCompleteForProfile }
  = require('../lib/storylines/process-profile-runtime');
const { assertCandidateProposalProvenance } = require('../lib/storylines/phase1a-candidate-exclusion');

test('existing completeness checks cannot prove that a contextual meeting link was retained', () => {
  const value = { decision_date: '2025-01-01', relative_time: null, decision_body: 'Board',
    decision_action: 'approved the agreement', subject: 'Agreement', conditions: [], related_event_references: [] };
  assert.doesNotThrow(() => validateProcessValueForProfile(PHASE2_PROCESS_PROFILE, 'governance.decision', value));
  assert.equal(isProcessValueCompleteForProfile(PHASE2_PROCESS_PROFILE, 'governance.decision', value), true);
  assert(PHASE2_PROCESS_PROFILE.concepts['governance.decision'].value_schema.related_event_references.reference_concepts.includes('meeting.occurrence'));
  assert.equal(PHASE2_PROCESS_PROFILE.concepts['governance.decision'].value_schema.related_event_references.required_for_completeness, false);
});

test('valid prior field evidence does not itself establish an event relationship', () => {
  const evidence = { evidence_span_id: 'span:later', source_unit_id: 'unit:prior', document_id: 'document:one',
    verification_state: 'EXACT_UNIQUE_MATCH', quotation: 'Later that day the Board met and approved' };
  const context = { candidates: [
    { candidate_id: 'meeting:morning', concept_id: 'meeting.occurrence', value: { meeting_date: '2025-01-01', meeting_label: 'Morning' } },
    { candidate_id: 'meeting:later', concept_id: 'meeting.occurrence', value: { meeting_date: '2025-01-01', meeting_label: 'Later' } }
  ], adjacent_source_evidence: { sources: [{ source_unit_id: evidence.source_unit_id, document_id: evidence.document_id, evidence }] } };
  const proposal = { concept_id: 'governance.decision', value: { decision_date: '2025-01-01', related_event_references: [] },
    field_evidence: { decision_date: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] },
      related_event_references: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } };
  assert.doesNotThrow(() => assertCandidateProposalProvenance({ proposal, context_packet: context }));
  assert.deepEqual(proposal.value.related_event_references, []);
  context.adjacent_source_evidence.sources[0].document_id = 'document:foreign';
  assert.throws(() => assertCandidateProposalProvenance({ proposal, context_packet: context }), /CONTEXT_FIELD_SUPPORT_INVALID/);
});
