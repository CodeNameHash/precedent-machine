'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-batch13-governance-observations.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const OBSERVATIONS = [
  ['candidate:0e45f0d167fedfc68f4522664bc711f006021a321062d7e2646e66e8da248a09',
    'evidence-span:f302fef0495174d4109fdfdc2157f9896acc5554003c7299712f6cc4c45ecd26'],
  ['candidate:6bf97567a47a1f93c4cdeb54546d521cc7166fd190e3d57feaec591c5e53e59b',
    'evidence-span:dc717b3f073489ead0f937987d614b59a3b2a1dbdbf77a42c6a34db55502736b'],
  ['candidate:0179aec424baee6f3d7300ce0048e8ea9bd36cbaa6b360fe6633b9a955736017',
    'evidence-span:4a2c5f93ae37e7e21cd629e32938dc2467996b8f67437da370f89c14adfc0268']
];
const DETERMINATION = ['candidate:69036d818f5b18c4305d77701eaf5452d7a5de88be7024a41bbd183a00193996',
  'evidence-span:9a0ebf3e813600191bfba743d44cfb8c90afc1a2adfafc3d49b4ff7f4eb86b35'];
const EXCLUSIVITY_OBSERVATION = [
  'candidate:98b8eccda32f5d6602807ab286a68d1e65de9b4a80701e3c21ec95b9ea6b0839',
  'evidence-span:485fd4bb86f0b83620659e9da77a61a643018ded64867edc7bbb6c2cd248c0a9'];

function assertRecordedBatch(record, batchIndex) {
  const { completed_model_record: model, provenance } = record;
  assert.equal(model.audit_run_id, provenance.audit_run_id);
  assert.equal(model.audit_batch_id, provenance.audit_batch_id);
  assert.equal(model.request.batch_index, batchIndex);
  assert.equal(model.request.batch_index, provenance.batch_index);
  assert.equal(model.request.analysis_snapshot_id, provenance.analysis_snapshot_id);
  assert.equal(modelRequestDigest(model.request), provenance.request_digest);
  assert.equal(model.request_digest, provenance.request_digest);
  assert.equal(contentId('model-response', model.raw_response), provenance.response_digest);
  assert.equal(model.response_digest, provenance.response_digest);
  const { model_run_id: modelId, ...modelBody } = model;
  assert.equal(contentId('candidate-source-audit-model-run', modelBody), modelId);
  assert.equal(modelId, provenance.completed_model_run_id);
  assert.equal(contentId('candidate-source-audit-raw-output', model.raw_response.output),
    `candidate-source-audit-raw-output:${provenance.raw_output_digest}`);
  const { derivation_id: derivationId, ...derivationBody } = record.derivation_receipt;
  assert.equal(contentId('candidate-source-audit-output-derivation', derivationBody), derivationId);
  assert.equal(derivationId,
    `candidate-source-audit-output-derivation:${provenance.derivation_digest}`);
  for (const candidateId of record.selected_candidate_ids) {
    assert.deepEqual(record.raw_recorded_findings.find(row => row.candidate_id === candidateId),
      model.raw_response.output.findings.find(row => row.candidate_id === candidateId));
  }
}

test('recorded Metsera batches 13 and 14 preserve exact model and evidence identities', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_EVIDENCE_ONLY');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.recorded_batches.length, 2);
  assertRecordedBatch(fixture.recorded_batches[0], 12);
  assertRecordedBatch(fixture.recorded_batches[1], 13);

  for (const source of fixture.source_units) {
    assert.equal(sha256(source.text), source.text_sha256);
    assert.equal(Buffer.byteLength(source.text), source.end_byte - source.start_byte);
    const supplied = fixture.recorded_batches.flatMap(record =>
      record.completed_model_record.request.source_units)
      .find(row => row.source_unit_id === source.source_unit_id);
    assert.deepEqual(supplied, source);
  }
  for (const [candidateId, evidenceId] of [...OBSERVATIONS, DETERMINATION,
    EXCLUSIVITY_OBSERVATION]) {
    const candidate = fixture.candidates.find(row => row.candidate_id === candidateId);
    assert.equal(candidate.concept_id, 'governance.decision');
    assert.equal(candidate.evidence.evidence_span_id, evidenceId);
    const record = fixture.recorded_batches
      .find(row => row.selected_candidate_ids.includes(candidateId));
    assert.deepEqual(record.completed_model_record.request.candidates
      .find(row => row.candidate_id === candidateId), candidate);
    const candidateIdentity = Object.fromEntries(['concept_id', 'value', 'document_id',
      'source_unit_id', 'evidence', 'producer_model_run_id', 'extraction_profile_id',
      'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', candidateIdentity), candidateId);
    const { evidence_span_id: ignored, ...evidenceBody } = candidate.evidence;
    assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
    assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
    const source = fixture.source_units.find(row => row.source_unit_id === candidate.source_unit_id);
    const quotation = Buffer.from(candidate.evidence.quotation);
    const quotationStart = candidate.evidence.start_byte - source.start_byte;
    assert.equal(Buffer.from(source.text).indexOf(quotation), quotationStart);
    assert.equal(Buffer.from(source.text).lastIndexOf(quotation), quotationStart);
    assert.equal(candidate.evidence.end_byte - candidate.evidence.start_byte, quotation.length);
  }
});

test('literal observations remain unsupported while the express determination is supported', () => {
  const [observations, control] = fixture.recorded_batches;
  assert.deepEqual(observations.selected_candidate_ids, OBSERVATIONS.map(([id]) => id));
  for (const finding of observations.raw_recorded_findings) {
    assert.equal(finding.concept_fit.state, 'UNSUPPORTED');
    assert.ok(finding.field_support.length > 0);
    assert.ok(finding.field_support.every(row => row.origin !== 'UNSUPPORTED'
      && row.citations.length > 0));
  }
  assert.match(observations.raw_recorded_findings[0].concept_fit.reason,
    /does not expressly disclose a decision or an action adopted by the Board/);
  assert.match(observations.raw_recorded_findings[1].concept_fit.reason,
    /Literal support for the observation does not establish the required decision event/);
  assert.match(observations.raw_recorded_findings[2].concept_fit.reason,
    /That separate decision cannot establish this candidate's concept fit/);

  const determination = control.raw_recorded_findings
    .find(row => row.candidate_id === DETERMINATION[0]);
  const exclusivity = control.raw_recorded_findings
    .find(row => row.candidate_id === EXCLUSIVITY_OBSERVATION[0]);
  assert.equal(determination.concept_fit.state, 'SUPPORTED');
  assert.equal(determination.concept_fit.reason, 'The source expressly records one Board decision: '
    + "to direct its financial advisors to provide preliminary financial analyses at the next day's meeting.");
  assert.equal(exclusivity.concept_fit.state, 'UNSUPPORTED');
  assert.match(exclusivity.concept_fit.reason,
    /records this as an observation and leaves agreement to exclusivity open/);

  const actual = fixture.expected_semantic_distinction.actual_determination;
  assert.equal(actual.quotation, '(iv) determined to direct its financial advisors to provide '
    + 'their preliminary financial analyses relating to Metsera and the August 11 Proposals at a '
    + 'meeting of the Board the next day, following which the Board would determine next steps.');
  const source = fixture.source_units.find(row => row.source_unit_id === actual.source_unit_id);
  assert.ok(source.text.includes(actual.quotation));
  assert.ok(determination.concept_fit.citations.some(row => row.quotation === actual.quotation));
  assert.ok(exclusivity.concept_fit.citations
    .some(row => /month long period of exclusivity/.test(row.quotation)));
});
