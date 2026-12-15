'use strict';
const assert = require('node:assert/strict');
const { contentId } = require('./phase0-analysis');
const { AGGREGATE_PROCESS_PROFILE } = require('./phase2-aggregate-process-profile');
const VERSION = '1.0.0';
const CHECKED_PROPOSAL_RESPONSE_CONTRACT_VERSION = 'storylines-process-extraction/2.6.0';
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const profile = structuredClone(AGGREGATE_PROCESS_PROFILE);
profile.version = '2.6.0';
profile.process_contract_version = CHECKED_PROPOSAL_RESPONSE_CONTRACT_VERSION;
profile.proposal_response_reference_version = VERSION;
for (const id of ['governance.decision', 'process.material_event']) {
  profile.concepts[id].semantics = profile.concepts[id].semantics.replace(
    'A non-null category requires an exact candidate or checked source-evidence reference to the identified bid.proposal; a prior-context or unresolved mention is insufficient.',
    'A non-null category requires an exact identified bid.proposal reference. An input PRIOR_CONTEXT reference may qualify only when the supplied candidate has an ELIGIBLE reference_eligibility record, with matching candidate, source-unit and evidence IDs. The runtime must verify that record and convert the reference to CANDIDATE before category validation. Missing, held, foreign, ambiguous or unresolved references are insufficient. A verified reference is not semantic proof: determine the category from complete relevant source evidence, retaining every condition. A page fragment cannot establish unconditional rejection or absence of refusal; use null when a continuation or relevant scope is missing.');
}
const CHECKED_PROPOSAL_RESPONSE_PROFILE = freeze(profile);
function referenceContent(candidate) {
  return { value: candidate.value, evidence: candidate.evidence,
    field_evidence: candidate.field_evidence || {}, supporting_evidence: candidate.supporting_evidence || [] };
}
function createProposalReferenceEligibility(candidate) {
  assert.equal(candidate.extraction_profile_id, profile.profile_id, 'PROPOSAL_REFERENCE_PROFILE_INVALID');
  assert.equal(candidate.extraction_profile_version, profile.version, 'PROPOSAL_REFERENCE_PROFILE_INVALID');
  assert.equal(candidate.evidence?.document_id, candidate.document_id, 'PROPOSAL_REFERENCE_DOCUMENT_INVALID');
  assert.equal(candidate.evidence?.source_unit_id, candidate.source_unit_id, 'PROPOSAL_REFERENCE_SOURCE_INVALID');
  const fields = ['concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
    'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence'];
  assert.equal(candidate.candidate_id, contentId('candidate', Object.fromEntries(fields.map(k => [k, candidate[k]]))), 'PROPOSAL_REFERENCE_CANDIDATE_CHANGED');
  const body = { version: VERSION, candidate_id: candidate.candidate_id,
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id,
    evidence_span_id: candidate.evidence.evidence_span_id,
    extraction_profile_version: candidate.extraction_profile_version,
    reference_content_id: contentId('proposal-reference-content', referenceContent(candidate)),
    review_state: candidate.review_state, disposition: candidate.disposition,
    status: candidate.concept_id === 'bid.proposal' && candidate.review_state === 'PROPOSED'
      && candidate.disposition === 'resolved' && candidate.evidence.verification_state === 'EXACT_UNIQUE_MATCH'
      ? 'ELIGIBLE' : 'INELIGIBLE' };
  return { eligibility_id: contentId('proposal-reference-eligibility', body), ...body };
}
function normaliseCheckedProposalResponseInput({ proposal, contextPacket, unit }) {
  const value = structuredClone(proposal.value);
  if (!['governance.decision', 'process.material_event'].includes(proposal.concept_id)
    || value.proposal_response_category == null) return value;
  assert(Array.isArray(value.related_event_references), 'PROPOSAL_REFERENCE_MISSING');
  const refs = value.related_event_references.filter(r => r?.concept_id === 'bid.proposal');
  assert.equal(refs.length, 1, 'PROPOSAL_REFERENCE_AMBIGUOUS');
  const reference = refs[0];
  if (reference.kind === 'SOURCE_ANCHOR') return value;
  assert(['PRIOR_CONTEXT', 'CANDIDATE'].includes(reference.kind), 'PROPOSAL_REFERENCE_UNCHECKED');
  assert.deepEqual(Object.keys(reference).sort(), ['candidate_id', 'concept_id', 'evidence_span_id', 'kind'],
    'PROPOSAL_REFERENCE_SHAPE_INVALID');
  const matches = (contextPacket?.candidates || []).filter(c => c.candidate_id === reference.candidate_id);
  assert.equal(matches.length, 1, 'PROPOSAL_REFERENCE_UNAVAILABLE');
  const candidate = matches[0], evidence = candidate.evidence, eligibility = candidate.reference_eligibility;
  assert(candidate.concept_id === 'bid.proposal' && evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
    && evidence.evidence_span_id === reference.evidence_span_id, 'PROPOSAL_REFERENCE_EVIDENCE');
  assert.equal((contextPacket?.candidates || []).filter(c => c.concept_id === 'bid.proposal'
    && c.evidence?.evidence_span_id === evidence.evidence_span_id).length, 1, 'PROPOSAL_REFERENCE_AMBIGUOUS');
  assert(eligibility && unit && eligibility.status === 'ELIGIBLE'
    && eligibility.review_state === 'PROPOSED' && eligibility.disposition === 'resolved'
    && eligibility.version === VERSION && eligibility.extraction_profile_version === '2.6.0', 'PROPOSAL_REFERENCE_HELD');
  const { eligibility_id, ...body } = eligibility;
  assert.equal(eligibility_id, contentId('proposal-reference-eligibility', body), 'PROPOSAL_REFERENCE_TOKEN_CHANGED');
  assert.equal(eligibility.candidate_id, candidate.candidate_id);
  assert.equal(eligibility.reference_content_id,
    contentId('proposal-reference-content', referenceContent(candidate)), 'PROPOSAL_REFERENCE_CONTENT_CHANGED');
  assert.equal(eligibility.source_unit_id, candidate.source_unit_id);
  assert.equal(eligibility.evidence_span_id, evidence.evidence_span_id);
  assert.equal(eligibility.document_id, evidence.document_id);
  assert.equal(evidence.document_id, unit.document_id, 'PROPOSAL_REFERENCE_FOREIGN_DOCUMENT');
  assert.equal(evidence.source_unit_id, candidate.source_unit_id);
  const { evidence_span_id, ...evidenceBody } = evidence;
  assert.equal(evidence_span_id, contentId('evidence-span', evidenceBody), 'PROPOSAL_REFERENCE_EVIDENCE_CHANGED');
  reference.kind = 'CANDIDATE';
  return value;
}
module.exports = { CHECKED_PROPOSAL_RESPONSE_PROFILE, CHECKED_PROPOSAL_RESPONSE_CONTRACT_VERSION,
  createProposalReferenceEligibility, normaliseCheckedProposalResponseInput };
