const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-list-audit-window.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');

const party1HeaderId = 'candidate:bf131ca7256e502ca18a8af41b4026644063086d025a4d69707d84e6e73cce1c';
const pfizerCalculationId = 'candidate:dc134cd167d025195e8c022d41cf0088d682d75a0939916ac924fecf83d04020';
const party1CalculationId = 'candidate:0b2688ea465589b0ea13655369e5f7b5140fd374041c0273c2748e192e2a1a08';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyQuotation(evidence, units) {
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit);
  assert.equal(evidence.document_id, unit.document_id);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
  assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

function verifyCandidate(candidate, units) {
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
    'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
    'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), candidate.candidate_id);
  for (const evidence of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
    verifyQuotation(evidence, units);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('evidence-span', body), evidenceId);
  }
}

test('recorded list audit preserves exact source, candidates and complete model records', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.saved_model_material_scope,
    'COMPLETE_REQUEST_AND_RESPONSE_RECORDS_FOR_BATCHES_30_AND_31');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.deepEqual(fixture.source_units.map(unit => unit.sequence_index), [45, 46, 47, 48, 49]);
  assert.equal(fixture.source_units[1].text, '•');
  assert.equal(fixture.source_units[3].text, '•');
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of units.values()) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(Buffer.from(unit.text)), unit.text_sha256);
  }
  for (const candidate of [...fixture.primary_candidates, ...fixture.observation_candidates]) {
    verifyCandidate(candidate, units);
  }
  assert.deepEqual(fixture.saved_audit_model_runs.map(run => run.request.batch_index), [30, 31]);
  for (const modelRun of fixture.saved_audit_model_runs) {
    const { model_run_id: modelRunId, ...body } = modelRun;
    assert.equal(contentId('candidate-source-audit-model-run', body), modelRunId);
    assert.equal(modelRequestDigest(modelRun.request), modelRun.request_digest);
    assert.equal(contentId('model-response', modelRun.raw_response), modelRun.response_digest);
    assert.equal(modelRun.status, 'COMPLETED');
    for (const unit of modelRun.request.source_units) {
      assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
      assert.equal(sha256(unit.text), unit.text_sha256);
      const existing = units.get(unit.source_unit_id);
      if (existing) {
        for (const key of ['document_id', 'start_byte', 'end_byte', 'text_sha256', 'text']) {
          assert.equal(existing[key], unit[key]);
        }
      }
      units.set(unit.source_unit_id, unit);
    }
  }
  assert.equal(fixture.evidence_spans.length, 37);
  for (const evidence of fixture.evidence_spans) {
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
    verifyQuotation(evidence, units);
  }
  const referenced = new Set(JSON.stringify(fixture.field_support_assessments)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g));
  assert.deepEqual(new Set(fixture.evidence_spans.map(row => row.evidence_span_id)), referenced);
});

test('recorded audit distinguishes a packet omission from absence in the governed source', () => {
  const headerRun = fixture.saved_audit_model_runs.find(run => run.request.batch_index === 30);
  assert.ok(headerRun.request.target_candidate_ids.includes(party1HeaderId));
  assert.deepEqual(headerRun.request.source_units.map(unit => unit.sequence_index), [42, 43, 44, 45, 46, 47]);
  assert.equal(headerRun.request.source_units.some(unit => unit.sequence_index === 49), false);
  const party1Unit = fixture.source_units.find(unit => unit.sequence_index === 49);
  assert.match(party1Unit.text, /Party 1 proposed/);
  assert.match(party1Unit.text, /up to \$91\.00 per share/);
  const finding = headerRun.raw_response.output.findings.find(row => row.candidate_id === party1HeaderId);
  assert.equal(finding.concept_fit.state, 'UNCERTAIN');
  assert.match(finding.concept_fit.reason, /supplied units do not disclose Party 1's consideration/);
  const assessment = fixture.field_support_assessments.find(row => row.candidate_id === party1HeaderId);
  assert.equal(assessment.concept_fit.state, 'UNCERTAIN');
  const observation = fixture.observed_historical_issues.find(
    row => row.code === 'PARTY1_HEADER_PACKET_OMITS_DISCLOSED_TERMS');
  assert.equal(observation.omitted_source_unit_id, party1Unit.source_unit_id);
});

test('recorded assessments preserve cash to upfront support as an observation, not a repair', () => {
  const evidence = new Map(fixture.evidence_spans.map(row => [row.evidence_span_id, row]));
  for (const candidateId of [pfizerCalculationId, party1CalculationId]) {
    const assessment = fixture.field_support_assessments.find(row => row.candidate_id === candidateId);
    const timing = assessment.field_support.find(row => row.json_pointer === '/inputs/0/payment_timing');
    assert.equal(timing.origin, 'CANDIDATE_QUOTATION');
    assert.ok(timing.evidence_span_ids.length > 0);
    for (const evidenceId of timing.evidence_span_ids) {
      assert.doesNotMatch(evidence.get(evidenceId).quotation, /upfront/i);
    }
  }
  const observation = fixture.observed_historical_issues.find(
    row => row.code === 'CASH_FORM_RECORDED_AS_UPFRONT');
  assert.deepEqual(observation.candidate_ids, [pfizerCalculationId, party1CalculationId]);
  assert.ok(fixture.preservation_constraints.includes(
    'DO_NOT_TREAT_CASH_FORM_AS_EXACT_PROOF_OF_UPFRONT_TIMING'));
});
