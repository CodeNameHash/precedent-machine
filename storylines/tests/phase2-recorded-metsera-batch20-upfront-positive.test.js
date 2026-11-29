'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-batch20-upfront-positive.json');
const batch10 = require('./fixtures/phase2-recorded-metsera-batch10-consideration-support.json');
const batch11 = require('./fixtures/phase2-recorded-metsera-batch11-consideration-support.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const CANDIDATE_ID = 'candidate:be74b7dc5a3eba2a7a2a014210fdff93d029db483a423c1ca7e6d594f040821a';

test('recorded Metsera batch 20 preserves the complete model record and derivation', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_DATA_CONTROL');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.match(fixture.observation, /does not implement or claim a general semantic validator/);
  const { candidate, completed_model_record: model, derivation_receipt: derivation,
    provenance } = fixture;
  assert.equal(candidate.candidate_id, CANDIDATE_ID);
  const candidateIdentity = Object.fromEntries(['concept_id', 'value', 'document_id',
    'source_unit_id', 'evidence', 'producer_model_run_id', 'extraction_profile_id',
    'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', candidateIdentity), candidate.candidate_id);
  const source = fixture.required_source_units
    .find(unit => unit.source_unit_id === candidate.source_unit_id);
  assert.ok(source);
  const { evidence_span_id: evidenceId, ...evidenceBody } = candidate.evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
  assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
  const sourceBytes = Buffer.from(source.text);
  const quotationBytes = Buffer.from(candidate.evidence.quotation);
  const quotationOffset = candidate.evidence.start_byte - source.start_byte;
  assert.equal(sourceBytes.subarray(quotationOffset,
    candidate.evidence.end_byte - source.start_byte).toString('utf8'),
  candidate.evidence.quotation);
  assert.equal(sourceBytes.indexOf(quotationBytes), quotationOffset);
  assert.equal(sourceBytes.indexOf(quotationBytes, quotationOffset + 1), -1);
  assert.equal(model.request.batch_index, 19);
  assert.equal(model.request.audit_batch_id, provenance.audit_batch_id);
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
  const { derivation_id: derivationId, ...derivationBody } = derivation;
  assert.equal(contentId('candidate-source-audit-output-derivation', derivationBody), derivationId);
  assert.equal(derivationId,
    `candidate-source-audit-output-derivation:${provenance.derivation_digest}`);
  assert.equal(derivation.mode, 'PASSTHROUGH');
  assert.equal(derivation.raw_output_digest.split(':')[1],
    derivation.derived_output_digest.split(':')[1]);
  assert.deepEqual(derivation.reference_normalisations, []);
  assert.deepEqual(model.raw_response.output.findings.find(row => row.candidate_id === CANDIDATE_ID),
    fixture.raw_recorded_finding);
  assert.deepEqual(model.request.candidates.find(row => row.candidate_id === CANDIDATE_ID), candidate);
});

test('recorded packet contains the exact three-citation support chain for upfront timing', () => {
  const expected = fixture.expected_development_distinction;
  const sources = new Map(fixture.required_source_units.map(unit => [unit.source_unit_id, unit]));
  assert.deepEqual(fixture.required_source_units,
    fixture.completed_model_record.request.source_units);
  for (const unit of fixture.required_source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  const timing = fixture.raw_recorded_finding.field_support
    .find(row => row.json_pointer === expected.supported_timing_pointer);
  assert.equal(fixture.candidate.value.inputs[0].payment_timing, 'UPFRONT');
  assert.equal(expected.supported_timing_value, 'UPFRONT');
  assert.equal(timing.origin, 'MULTI_UNIT_COMPOSITION');
  assert.equal(expected.supported_timing_origin, 'MULTI_UNIT_COMPOSITION');
  assert.equal(timing.citations.length, 3);
  assert.deepEqual(timing.citations, expected.exact_timing_citations);
  for (const citation of timing.citations) {
    const source = Buffer.from(sources.get(citation.source_unit_id).text);
    const quotation = Buffer.from(citation.quotation);
    const offset = source.indexOf(quotation);
    assert.ok(offset >= 0 && quotation.length > 0);
    assert.equal(source.indexOf(quotation, offset + 1), -1);
  }
  assert.match(sources.get(timing.citations[1].source_unit_id).text,
    /the same consideration as in the August 15 Party 2 Proposal/);
  assert.match(sources.get(timing.citations[2].source_unit_id).text,
    /upfront consideration to be paid at closing/);
});

test('development expectation keeps stock currency defects separate from timing support', () => {
  const expected = fixture.expected_development_distinction;
  assert.deepEqual(expected.unsupported_currency_pointers,
    ['/inputs/0/currency', '/inputs/1/currency', '/result_currency']);
  assert.equal(fixture.candidate.value.inputs[0].currency, 'USD');
  assert.equal(fixture.candidate.value.inputs[1].currency, 'USD');
  assert.equal(fixture.candidate.value.result_currency, 'USD');
  assert.equal(fixture.required_source_units
    .some(unit => /\bUSD\b/.test(unit.text)), false);
  for (const pointer of expected.unsupported_currency_pointers) {
    assert.ok(fixture.raw_recorded_finding.field_support
      .some(row => row.json_pointer === pointer));
  }
});

test('existing batch 10 and 11 controls lack the later timing bridge', () => {
  assert.deepEqual(fixture.expected_development_distinction.negative_context_fixture_paths,
    ['phase2-recorded-metsera-batch10-consideration-support.json',
      'phase2-recorded-metsera-batch11-consideration-support.json']);
  for (const negative of [batch10, batch11]) {
    assert.ok(negative.expected_semantic_support.unsupported_leaves
      .includes('/inputs/0/payment_timing'));
    for (const unit of negative.completed_model_record.request.source_units) {
      assert.doesNotMatch(unit.text, /upfront consideration to be paid at closing/i);
    }
  }
});
