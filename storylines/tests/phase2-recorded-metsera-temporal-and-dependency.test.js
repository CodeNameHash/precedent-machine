'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-temporal-and-dependency.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const adviserId = 'candidate:2f0204586a38605c0518e8cf71d00ab19706ed19602e321612d7ddc8ebc23f04';
const calculationId = 'candidate:11066cf1fe55b78d3949394e689c7b2a9cef12996052b0973ee2b9e4b43a90a1';
const rejectedProposalId = 'candidate:83a85f2d35b5136d9aa1c5c5e9e6a995fedbf8580949c3c3e5b952980b451717';
const revisionId = 'revision:3513cf2e4ab2d53ea1903f51bb30347c1b92b19cb749d25ebd2bb5381d95e971';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyQuotation(evidence, units) {
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit);
  assert.equal(evidence.document_id, unit.document_id);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
  const quotation = Buffer.from(evidence.quotation);
  const start = evidence.start_byte - unit.start_byte;
  assert.equal(evidence.end_byte - evidence.start_byte, quotation.length);
  assert.equal(Buffer.from(unit.text).subarray(start, start + quotation.length).toString('utf8'),
    evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

test('recorded fixture preserves exact development evidence and identities', () => {
  assert.equal(fixture.fixture_schema,
    'storylines-recorded-metsera-temporal-and-dependency/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_EVIDENCE_ONLY');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.equal(fixture.legal_adjudication, 'NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.recording_rule, 'EXACT_RECORDED_DEFECTS_NO_REPAIRED_VALUES');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(fixture.candidate_source_audit_id,
    'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a');
  assert.deepEqual(fixture.source_units.map(row => row.sequence_index), [67, 78, 79]);

  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of units.values()) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(unit.text), unit.text_sha256);
  }
  assert.deepEqual(fixture.candidates.map(row => row.candidate_id),
    [adviserId, calculationId, rejectedProposalId]);
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id',
      'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    verifyQuotation(candidate.evidence, units);
    const { evidence_span_id: evidenceId, ...evidenceBody } = candidate.evidence;
    assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
  }
  for (const evidence of fixture.audit_evidence_spans) {
    verifyQuotation(evidence, units);
    const { evidence_span_id: evidenceId, ...evidenceBody } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', evidenceBody), evidenceId);
  }
  const referencedEvidence = new Set(JSON.stringify(fixture.field_support_assessments)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g));
  assert.deepEqual(new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id)),
    referencedEvidence);

  const { revision_id: ignoredRevisionId, ...revisionBody } = fixture.revision;
  assert.equal(contentId('revision', revisionBody), revisionId);
  assert.equal(fixture.revision.revision_id, revisionId);
  assert.equal(fixture.revision.review_state, 'PROPOSED');
  assert.equal(fixture.revision.disposition, 'review_queue');
  assert.equal(fixture.revision.disposition_reason, 'LATER_CONTEXT_CLARIFICATION_PROPOSED');
});

test('records the adviser temporal overstatement without inventing a repair', () => {
  const candidate = fixture.candidates.find(row => row.candidate_id === adviserId);
  const assessment = fixture.field_support_assessments
    .find(row => row.candidate_id === adviserId);
  const observation = fixture.observed_defects
    .find(row => row.code === 'ADVISER_TEMPORAL_OVERSTATEMENT');

  assert.equal(candidate.value.relative_time,
    'Before the Board meeting later on September 14, 2025');
  assert.equal(candidate.evidence.quotation,
    'Party 1’s antitrust legal counsel had provided initial positive feedback to the proposed alternative transaction structure.');
  assert.doesNotMatch(candidate.evidence.quotation, /before the Board meeting/i);
  assert.equal(assessment.evidence_state, 'PARTIAL');
  assert.equal(assessment.validation_errors.includes('FIELD_SUPPORT_INVALID'), true);
  assert.match(assessment.concept_fit.reason,
    /later Board report does not establish that the original feedback was delivered at that meeting/);
  assert.equal(observation.candidate_id, adviserId);
  assert.equal(observation.recorded_value, candidate.value.relative_time);
  assert.equal(observation.repaired_value, undefined);
});

test('records the calculation revision dependency on an audit-rejected proposal', () => {
  const calculationAssessment = fixture.field_support_assessments
    .find(row => row.candidate_id === calculationId);
  const proposalAssessment = fixture.field_support_assessments
    .find(row => row.candidate_id === rejectedProposalId);
  const reference = fixture.revision.proposed_value.related_event_references[0];
  const observation = fixture.observed_defects
    .find(row => row.code === 'CALCULATION_DEPENDS_ON_REJECTED_PROPOSAL');

  assert.equal(fixture.revision.candidate_id, calculationId);
  assert.equal(reference.candidate_id, rejectedProposalId);
  assert.equal(reference.concept_id, 'bid.proposal');
  assert.equal(calculationAssessment.evidence_state, 'PARTIAL');
  assert.equal(calculationAssessment.concept_fit.state, 'SUPPORTED');
  assert.match(calculationAssessment.concept_fit.reason, /source-reported calculation/);
  assert.equal(proposalAssessment.evidence_state, 'SUPPORTED');
  assert.equal(proposalAssessment.concept_fit.state, 'UNSUPPORTED');
  assert.match(proposalAssessment.concept_fit.reason, /negotiating position, not a September 20 offer/);
  assert.deepEqual(observation, {
    code: 'CALCULATION_DEPENDS_ON_REJECTED_PROPOSAL',
    calculation_candidate_id: calculationId,
    revision_id: revisionId,
    referenced_candidate_id: rejectedProposalId,
    referenced_candidate_concept_fit: 'UNSUPPORTED'
  });
});
