'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-fee-qualifiers.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const candidateIds = [
  'candidate:abe9d7c2b06270a0bf02c03f55be83a67353aa1797aa0104297bbbb00f643116',
  'candidate:46e77efaf0beaf5d0337e754a49b0a737aa628026ad0869ce375bbd78c647425',
];
const sourceUnitIds = [
  'source-unit:5ce73392b293dc0f45754e14818e675f8b95a7f82709637b7151449416568ae3',
  'source-unit:f392fe3521fe134e7aaa183407a90d0f267da679adfeec1638967dfc19272bb9',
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

test('recorded fee qualifiers retain exact source and candidate identities', () => {
  assert.equal(fixture.fixture_schema, 'storylines-recorded-metsera-fee-qualifiers/1.0.0');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(fixture.candidate_source_audit_id,
    'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a');
  assert.deepEqual(fixture.source_units.map(unit => unit.sequence_index), [216, 218]);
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
  assert.equal(referencedIds.size, 11);
  assert.deepEqual(new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id)),
    referencedIds);
  for (const evidence of fixture.audit_evidence_spans) {
    verifyQuotation(evidence, units);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});

test('saved source distinguishes the estimated Goldman fee from the fixed Guggenheim fee', () => {
  const [goldmanSource, guggenheimSource] = fixture.source_units.map(unit => unit.text);
  assert.match(goldmanSource,
    /estimated, based on the information available as of the date of announcement, at approximately \$30 million/);
  assert.match(guggenheimSource,
    /cash transaction fee upon consummation of the Merger in the amount of \$30 million/);

  const [goldman, guggenheim] = fixture.candidates;
  assert.equal(goldman.value.amount, '30000000');
  assert.equal(guggenheim.value.amount, '30000000');
  assert.equal(Object.hasOwn(goldman.value, 'estimate_basis'), false);
  assert.equal(Object.hasOwn(goldman.value, 'approximation'), false);
  assert.doesNotMatch(JSON.stringify(goldman.value), /date of announcement|approximately/i);
  assert.match(fixture.field_support_assessments[0].concept_fit.reason,
    /approximate estimate based on information available at announcement\. Preserve that qualification\./);
});

test('currency inconsistency remains the saved audit finding without repair or policy', () => {
  const [goldman, guggenheim] = fixture.candidates;
  const [goldmanAssessment, guggenheimAssessment] = fixture.field_support_assessments;
  assert.equal(goldman.value.currency, 'USD');
  assert.deepEqual(goldmanAssessment.field_support.find(row => row.json_pointer === '/currency'), {
    json_pointer: '/currency', origin: 'UNSUPPORTED', evidence_span_ids: [],
  });
  assert.match(goldmanAssessment.concept_fit.reason, /uses \$, but does not establish USD/);
  assert.equal(goldmanAssessment.evidence_state, 'PARTIAL');
  assert.equal(guggenheim.value.currency, 'USD');
  assert.equal(guggenheimAssessment.field_support.find(row => row.json_pointer === '/currency').origin,
    'CANDIDATE_QUOTATION');
  assert.equal(guggenheimAssessment.evidence_state, 'SUPPORTED');
  assert.equal(fixture.preservation_constraints.includes('NO_INFERRED_LEGAL_POLICY'), true);
  assert.equal(fixture.preservation_constraints.includes('NO_REPAIRED_VALUES'), true);
  assert.equal(Object.hasOwn(fixture, 'currency_policy'), false);
  assert.equal(Object.hasOwn(fixture, 'repaired_value'), false);
});

test('recorded model identities remain exact and the fixture is not accepted', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.deepEqual(fixture.saved_audit_records, [
    {
      candidate_id: candidateIds[0],
      audit_batch_id: 'candidate-source-audit-batch:10f6361315ed836f8e38e6db42395becddd9dfae1927b0e572f2bb7be6ad3dec',
      model_run_id: 'candidate-source-audit-model-run:9dc5833c3ed553ffe5e6d7e7874273a70d48302e18a9f37b3b47ff168461a4ff',
      request_digest: 'model-request:324f77b62c85a3763644bab18f74f8bc769481734c4607ac629c25b07856c8bc',
      response_digest: 'model-response:9294e29312012a323dcbf6d424151ecb0c21228764ce96d727f0d5ed0f6dccd4',
      status: 'COMPLETED',
    },
    {
      candidate_id: candidateIds[1],
      audit_batch_id: 'candidate-source-audit-batch:c8acf88a6b07ec32610ae43fde9bce74123b278c19d7e43ee6c7643bf6b4d94b',
      model_run_id: 'candidate-source-audit-model-run:91f45c72496330bced72d7222af899cebe6a2cb3d82758177d82a92346c9cf56',
      request_digest: 'model-request:74d0bbfeb8304a990be0a4f1957f87d61a382ef7a42a13d1cae1f9b8b0d7d672',
      response_digest: 'model-response:dccb57dc466758bbcb9b0a3ae57dfe959c40f6a17e8cd1ff4558086f1daa29b6',
      status: 'COMPLETED',
    },
  ]);
  assert.equal(Object.hasOwn(fixture, 'accepted_value'), false);
  assert.equal(Object.hasOwn(fixture, 'review_decision'), false);
});
