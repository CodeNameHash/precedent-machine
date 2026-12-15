'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-split-negotiation.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const candidateId = 'candidate:8a4bdfd41a72496c6f5356c9adf57b78b0200c5ba36e9b68373790457b2398e6';
const sourceUnitIds = [
  'source-unit:51feecd981a8e8e08ff940f464a73e115ce7bd0d16cbafe2cdb8de661428b5d4',
  'source-unit:9c1f97df6fc0f1e47c55d152c4b6bfaf4aa0ad0afda846eefa443bc76fda0663',
];

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyQuotation(evidence, units) {
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit);
  assert.equal(evidence.document_id, unit.document_id);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
  const quotation = Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte).toString('utf8');
  assert.equal(quotation, evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

test('recorded split negotiation retains exact source and candidate identity', () => {
  assert.equal(fixture.fixture_schema, 'storylines-recorded-metsera-split-negotiation/1.0.0');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(fixture.candidate_source_audit_id,
    'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.deepEqual(fixture.source_units.map(unit => unit.source_unit_id), sourceUnitIds);
  assert.deepEqual(fixture.source_units.map(unit => unit.sequence_index), [63, 64]);
  assert.equal(fixture.source_units[0].text.endsWith('the September 10'), true);
  assert.equal(fixture.source_units[1].text.startsWith('Pfizer Proposal and'), true);

  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of units.values()) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(Buffer.from(unit.text)), unit.text_sha256);
  }
  assert.equal(fixture.candidate.candidate_id, candidateId);
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
    'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
    'field_evidence'].map(key => [key, fixture.candidate[key]]));
  assert.equal(contentId('candidate', identity), candidateId);
  verifyQuotation(fixture.candidate.evidence, units);
  const { evidence_span_id: evidenceId, ...evidenceBody } = fixture.candidate.evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
});

test('recorded assessment isolates parser commentary from the supported meaning', () => {
  const assessment = fixture.field_support_assessment;
  assert.equal(assessment.candidate_id, candidateId);
  assert.equal(assessment.evidence_state, 'PARTIAL');
  assert.equal(assessment.concept_fit.state, 'SUPPORTED');
  assert.match(fixture.candidate.value.subject, /source ends at/);
  assert.deepEqual(assessment.field_support.find(row => row.json_pointer === '/subject'), {
    json_pointer: '/subject', origin: 'UNSUPPORTED', evidence_span_ids: [],
  });
  assert.deepEqual(fixture.issue_projection, {
    candidate_id: candidateId, issue_codes: ['FIELD_SUPPORT_INCOMPLETE'],
  });
});

test('recorded normalisation is source-supported and remains unaccepted', () => {
  const proposal = fixture.audit_proposal;
  assert.equal(proposal.audit_proposal_id,
    'candidate-source-audit-proposal:48d20e5f21726b062100a6027759e8a1b8e24a4f771e87bb134ec1ce251586fe');
  assert.equal(proposal.candidate_id, candidateId);
  assert.equal(proposal.proposal_kind, 'NORMALISED_CANDIDATE_VALUE');
  assert.equal(proposal.proposal_state, 'MACHINE_PROPOSED');
  assert.deepEqual(proposal.validation_errors, []);
  assert.equal(proposal.proposed_value.subject,
    'Improvement of the terms of the September 10 Pfizer Proposal in conversations with Pfizer.');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.equal(Object.hasOwn(proposal, 'review_state'), false);

  const subject = proposal.field_support.find(row => row.json_pointer === '/subject');
  assert.equal(subject.origin, 'MULTI_UNIT_COMPOSITION');
  assert.deepEqual(subject.evidence_span_ids, [
    'candidate-source-audit-evidence:d9eb679e3aa04806b0a34335edfb5e9a414041a188fe4aae1048094fdb490d60',
    'candidate-source-audit-evidence:2f2697fec4e6b5b76e49a8a309345c136c50308741044f5d520b7e8eed7794f7',
  ]);
});

test('every referenced audit evidence row is present, exact and content-addressed', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  const referencedIds = new Set((JSON.stringify([
    fixture.field_support_assessment, fixture.audit_proposal,
  ]).match(/candidate-source-audit-evidence:[a-f0-9]{64}/g) || []));
  assert.equal(referencedIds.size, 9);
  assert.deepEqual(new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id)),
    referencedIds);
  for (const evidence of fixture.audit_evidence_spans) {
    verifyQuotation(evidence, units);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});

test('recorded provider identifiers remain exact without importing an acceptance decision', () => {
  assert.deepEqual(fixture.saved_audit_record, {
    audit_batch_id: 'candidate-source-audit-batch:5bcb71708b2a64d89031794232832173cbe60f3ddb213fc20bb4bbb290691254',
    model_run_id: 'candidate-source-audit-model-run:ef465fd5eaf6868eb0adc39dbe68e33163f6873a7c9018f1dfcb53013dded35b',
    request_digest: 'model-request:a49bdd5208c211b2c2e88a0927d9a5761689825056e004bf1d2fd7641a031eb6',
    status: 'COMPLETED',
  });
  assert.deepEqual(fixture.preservation_constraints, [
    'RECORD_SOURCE_BOUNDARY_CONTAMINATION_WITHOUT_REWRITING_SOURCE',
    'NORMALISATION_IS_MACHINE_PROPOSED_NOT_ACCEPTED',
    'NO_HUMAN_LEGAL_OR_REVIEW_DECISION',
  ]);
  assert.equal(Object.hasOwn(fixture, 'accepted_value'), false);
  assert.equal(Object.hasOwn(fixture, 'review_decision'), false);
});
