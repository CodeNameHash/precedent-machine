'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-batch10-consideration-support.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded Metsera batch 10 preserves exact source, candidate and model identities', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_EVIDENCE_ONLY');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  const { source_unit: source, candidate, completed_model_record: model, provenance } = fixture;
  assert.equal(source.source_unit_id,
    'source-unit:e4286c353b582d111445c8eef5ed303f97187d8d47ac0e1b31467dd38ce09499');
  assert.equal(sha256(source.text), source.text_sha256);
  assert.equal(Buffer.byteLength(source.text), source.end_byte - source.start_byte);
  assert.deepEqual(model.request.source_units.find(row => row.source_unit_id === source.source_unit_id),
    source);
  assert.deepEqual(model.request.candidates.find(row => row.candidate_id === candidate.candidate_id),
    candidate);
  const candidateIdentity = Object.fromEntries(['concept_id', 'value', 'document_id',
    'source_unit_id', 'evidence', 'producer_model_run_id', 'extraction_profile_id',
    'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', candidateIdentity), candidate.candidate_id);
  const { evidence_span_id: evidenceId, ...evidenceBody } = candidate.evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
  assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
  const quotation = Buffer.from(candidate.evidence.quotation);
  const quotationStart = candidate.evidence.start_byte - source.start_byte;
  assert.equal(Buffer.from(source.text).indexOf(quotation), quotationStart);
  assert.equal(Buffer.from(source.text).lastIndexOf(quotation), quotationStart);
  assert.equal(candidate.evidence.end_byte - candidate.evidence.start_byte, quotation.length);

  assert.equal(model.audit_run_id, provenance.audit_run_id);
  assert.equal(model.audit_batch_id, provenance.audit_batch_id);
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
  const { derivation_id: derivationId, ...derivationBody } = fixture.derivation_receipt;
  assert.equal(contentId('candidate-source-audit-output-derivation', derivationBody), derivationId);
  assert.equal(derivationId,
    `candidate-source-audit-output-derivation:${provenance.derivation_digest}`);
});

test('raw model support remains distinct from the corrected semantic leaf expectation', () => {
  const raw = fixture.raw_recorded_finding;
  const candidateId = fixture.candidate.candidate_id;
  assert.deepEqual(fixture.completed_model_record.raw_response.output.findings
    .find(row => row.candidate_id === candidateId), raw);
  assert.equal(raw.candidate_id, candidateId);
  assert.equal(raw.concept_fit.state, 'SUPPORTED');
  const rawSupported = raw.field_support.map(row => row.json_pointer);
  const expected = fixture.expected_semantic_support;
  assert.deepEqual(expected.unsupported_leaves, ['/inputs/0/currency', '/inputs/1/currency',
    '/result_currency', '/inputs/0/payment_timing']);
  assert.deepEqual(expected.supported_leaves, ['/calculation_kind', '/formula',
    '/inputs/0/amount', '/inputs/0/amount_basis', '/inputs/0/input_role', '/inputs/0/label',
    '/inputs/1/amount', '/inputs/1/amount_basis', '/inputs/1/input_role', '/inputs/1/label',
    '/inputs/1/payment_timing', '/related_event_references/0', '/result_amount',
    '/result_basis', '/result_origin', '/result_unit', '/subject']);
  for (const pointer of [...expected.unsupported_leaves, ...expected.supported_leaves]) {
    assert.ok(rawSupported.includes(pointer), `raw output omitted ${pointer}`);
  }
  assert.equal(new Set([...expected.unsupported_leaves, ...expected.supported_leaves]).size,
    rawSupported.length);
  assert.match(expected.reasons.currency, /does not expressly establish USD/);
  assert.match(expected.reasons.upfront_timing, /does not expressly establish UPFRONT/);
  assert.match(fixture.source_unit.text, /\$34\.00 in cash/);
  assert.match(fixture.source_unit.text, /up to \$5\.00 in cash upon the achievement/);
  assert.doesNotMatch(fixture.source_unit.text, /\bUSD\b/);
  assert.doesNotMatch(fixture.source_unit.text, /\bUPFRONT\b/i);
});
