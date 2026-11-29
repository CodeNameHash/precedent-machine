'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-boundary-note-pair.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');

const EXPECTED_CASES = Object.freeze([
  Object.freeze({
    batchNumber: 41,
    modelRecordHash: 'b9758874118d0b4030ab3a2df5179d6dd5f87ecd32c83d0f4a85fc76d57944a1',
    modelRunId: 'candidate-source-audit-model-run:ef465fd5eaf6868eb0adc39dbe68e33163f6873a7c9018f1dfcb53013dded35b',
    requestDigest: 'model-request:a49bdd5208c211b2c2e88a0927d9a5761689825056e004bf1d2fd7641a031eb6',
    responseDigest: 'model-response:1f105ead114cf1e7f601ae4e52a093767f4d3a63119ce4ba3fc4504e7760b53c',
    targetCandidateId: 'candidate:8a4bdfd41a72496c6f5356c9adf57b78b0200c5ba36e9b68373790457b2398e6',
    boundaryPointer: '/subject',
    literalOnlyValue: 'Improvement of the terms of the September 10 Pfizer Proposal in conversations with Pfizer.'
  }),
  Object.freeze({
    batchNumber: 43,
    modelRecordHash: 'b3da013bd6c8d18abefc7325d0ff7b0895c1f21aa644655a4d94bf502b1ee475',
    modelRunId: 'candidate-source-audit-model-run:1a2246f7a5c5549aef4e61237f3e87213854590b3db8375b79142b6383142972',
    requestDigest: 'model-request:a01e062c8c067336492263386eae1dd0bbc2079ffe60af97cd53e5dd0d1546aa',
    responseDigest: 'model-response:dd080c564696dc9dc59e08377f5ea56f7d9b050575404524af20173be50b6a24',
    targetCandidateId: 'candidate:0a4dd81bfa9c1e50eb084f2d8b307daa1100940c8081b1504da89a3bfbf3271f',
    boundaryPointer: '/description'
  })
]);

function selectedCandidate(record, candidateId) {
  return record.request.candidates.find(row => row.candidate_id === candidateId);
}

function selectedFinding(record, candidateId) {
  return record.raw_response.output.findings.find(row => row.candidate_id === candidateId);
}

function selectedProposal(record, candidateId) {
  return record.raw_response.output.audit_proposals
    .find(row => row.candidate_id === candidateId) || null;
}

function fieldSupport(finding, pointer) {
  return finding.field_support.find(row => row.json_pointer === pointer);
}

function modelRecordHash(record) {
  return crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

test('recorded Metsera boundary-note pair preserves both complete received model records', () => {
  assert.equal(fixture.fixture_schema,
    'storylines-recorded-metsera-boundary-note-pair/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_DATA_CONTROL');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.match(fixture.observation,
    /not a received model response or human adjudication/);
  assert.deepEqual(fixture.cases.map(row => row.batch_number), [41, 43]);

  for (const recorded of fixture.cases) {
    const expected = EXPECTED_CASES.find(row => row.batchNumber === recorded.batch_number);
    const record = recorded.completed_model_record;
    assert.ok(expected);
    assert.equal(recorded.target_candidate_id, expected.targetCandidateId);
    assert.equal(recorded.boundary_pointer, expected.boundaryPointer);
    assert.equal(record.status, 'COMPLETED');
    assert.equal(record.audit_batch_id, recorded.audit_batch_id);
    assert.equal(record.request.batch_index, recorded.batch_number - 1);
    assert.equal(record.request.audit_batch_id, recorded.audit_batch_id);
    assert.equal(recorded.recorded_model_record_sha256, expected.modelRecordHash);
    assert.equal(modelRecordHash(record), expected.modelRecordHash);
    const { model_run_id: modelRunId, ...modelBody } = record;
    assert.equal(modelRunId, expected.modelRunId);
    assert.equal(record.request_digest, expected.requestDigest);
    assert.equal(record.response_digest, expected.responseDigest);
    assert.equal(contentId('candidate-source-audit-model-run', modelBody), modelRunId);
    assert.equal(modelRequestDigest(record.request), record.request_digest);
    assert.equal(contentId('model-response', record.raw_response), record.response_digest);
    assert.deepEqual(record.request.source_units, recorded.complete_supplied_source_context);
    for (const unit of record.request.source_units) {
      assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
      assert.equal(crypto.createHash('sha256').update(unit.text).digest('hex'),
        unit.text_sha256);
    }
    assert.deepEqual(selectedFinding(record, recorded.target_candidate_id),
      recorded.recorded_target_finding);
    assert.deepEqual(selectedProposal(record, recorded.target_candidate_id),
      recorded.recorded_target_proposal);
  }
});

test('batch 41 repairs a source-boundary note to a literal-only negotiation subject', () => {
  const recorded = fixture.cases.find(row => row.batch_number === 41);
  const expected = EXPECTED_CASES[0];
  const record = recorded.completed_model_record;
  const candidate = selectedCandidate(record, recorded.target_candidate_id);
  const finding = selectedFinding(record, recorded.target_candidate_id);
  const proposal = selectedProposal(record, recorded.target_candidate_id);

  assert.equal(recorded.classification, 'ACTUAL_REPAIR');
  assert.ok(candidate.value.subject.includes(recorded.boundary_fragment));
  assert.equal(fieldSupport(finding, recorded.boundary_pointer).origin, 'UNSUPPORTED');
  assert.equal(finding.concept_fit.state, 'SUPPORTED');
  assert.ok(proposal);
  assert.equal(recorded.expected_literal_only_value, expected.literalOnlyValue);
  assert.equal(proposal.proposed_value.subject, expected.literalOnlyValue);
  assert.doesNotMatch(proposal.proposed_value.subject, /source|unit|ends at/i);
  assert.equal(fieldSupport(proposal, recorded.boundary_pointer).origin,
    'MULTI_UNIT_COMPOSITION');
});

test('batch 43 records the missed repair and keeps the expected correction outside model output', () => {
  const recorded = fixture.cases.find(row => row.batch_number === 43);
  const expected = EXPECTED_CASES[1];
  const record = recorded.completed_model_record;
  const candidate = selectedCandidate(record, recorded.target_candidate_id);
  const finding = selectedFinding(record, recorded.target_candidate_id);
  const correction = recorded.source_grounded_expected_correction;

  assert.equal(recorded.classification, 'ACTUAL_MISSED_REPAIR');
  assert.equal(recorded.target_candidate_id, expected.targetCandidateId);
  assert.ok(candidate.value.description.includes(recorded.boundary_fragment));
  assert.equal(fieldSupport(finding, expected.boundaryPointer).origin,
    'SAME_UNIT_CONTEXT');
  assert.equal(finding.concept_fit.state, 'SUPPORTED');
  assert.equal(selectedProposal(record, recorded.target_candidate_id), null);
  assert.equal(recorded.recorded_target_proposal, null);
  assert.equal(correction.description, 'Pfizer sent a revised non-binding proposal.');
  assert.doesNotMatch(correction.description, /source|unit|does not identify/i);

  const citedUnits = recorded.complete_supplied_source_context
    .filter(unit => unit.source_unit_id === correction.citation.source_unit_id);
  assert.equal(citedUnits.length, 1);
  const text = citedUnits[0].text;
  const first = text.indexOf(correction.citation.quotation);
  assert.ok(first >= 0);
  assert.equal(text.indexOf(correction.citation.quotation, first + 1), -1);
});
