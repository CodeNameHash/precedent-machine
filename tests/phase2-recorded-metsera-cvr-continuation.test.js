'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-cvr-continuation.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const candidateIds = [
  'candidate:9105448a3f739f4aabd5380ed16bb144f2809dd28bd41d3aa54a244cfbbe47a0',
  'candidate:3e40339aeba942b83c843f20911f84a658fb7fc93edfd0010d2b9ce0050a89cf',
];
const sourceUnitIds = [
  'source-unit:217ef2f958469d51702a6084f8e305c629b2f94c413582541ef9aed5896ee6c0',
  'source-unit:ca4da5d466aa06330a7f8fbd4a124ad6d10b35acaf17dbc5fa6d3ea62e3d3ab9',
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
  const quotation = Buffer.from(unit.text).subarray(
    evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte,
  ).toString('utf8');
  assert.equal(quotation, evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

test('recorded CVR continuation retains exact source and candidate identities', () => {
  assert.equal(fixture.fixture_schema, 'storylines-recorded-metsera-cvr-continuation/1.0.0');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(fixture.candidate_source_audit_id,
    'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a');
  assert.deepEqual(fixture.source_units.map(unit => unit.sequence_index), [110, 111]);
  assert.deepEqual(fixture.source_units.map(unit => unit.source_unit_id), sourceUnitIds);
  assert.deepEqual(fixture.candidates.map(candidate => candidate.candidate_id), candidateIds);

  for (const unit of fixture.source_units) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(Buffer.from(unit.text)), unit.text_sha256);
  }

  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
      'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
  }
});

test('all candidate and audit quotations are exact UTF-8 slices with full evidence closure', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const candidate of fixture.candidates) {
    verifyQuotation(candidate.evidence, units);
    for (const evidence of candidate.supporting_evidence) verifyQuotation(evidence, units);
  }

  const referencedIds = new Set((JSON.stringify(fixture.field_support_assessments)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g) || []));
  assert.equal(referencedIds.size, 4);
  assert.deepEqual(new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id)),
    referencedIds);
  for (const evidence of fixture.audit_evidence_spans) {
    verifyQuotation(evidence, units);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});

test('complete saved assessments expressly preserve the repeated relationship', () => {
  assert.deepEqual(fixture.field_support_assessments.map(row => row.candidate_id), candidateIds);
  for (const assessment of fixture.field_support_assessments) {
    assert.equal(assessment.evidence_state, 'SUPPORTED');
    assert.equal(assessment.concept_fit.state, 'SUPPORTED');
    assert.deepEqual(assessment.concept_fit_validation_errors, []);
    assert.deepEqual(assessment.validation_errors, []);
  }
  assert.match(fixture.field_support_assessments[0].concept_fit.reason,
    /same relationship described by the other CVR change candidate/);
  assert.match(fixture.field_support_assessments[1].concept_fit.reason,
    /repeats the relationship identified by the preceding CVR change candidate/);
  assert.equal(fixture.candidates[0].value.change_date, null);
  assert.equal(fixture.candidates[1].value.change_date, null);
  assert.equal(fixture.preservation_constraints.includes('NO_INFERRED_MERGE_DECISION'), true);
  assert.equal(Object.hasOwn(fixture, 'merge_decision'), false);
  assert.equal(Object.hasOwn(fixture, 'accepted_value'), false);
});

test('recorded data remains development-only, unaccepted and ineligible', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.deepEqual(fixture.saved_audit_record, {
    audit_batch_id: 'candidate-source-audit-batch:9f43e111d806d58f450c289807bf3d04b5359921f82a66b9d3580c6d10ef69e7',
    model_run_id: 'candidate-source-audit-model-run:2c20e0e93fc7d8127c549850e9b2d05a03849ce372e3433353711632ab9853ee',
    request_digest: 'model-request:28e5d633300e007d31e77eb89e89c668f57bb4a6a4316b75319bfc786619eaf2',
    response_digest: 'model-response:fbc9463943a92976c7eea9c54099b91d1d37a907fa04fc8031529139718b54e0',
    status: 'COMPLETED',
  });
});
