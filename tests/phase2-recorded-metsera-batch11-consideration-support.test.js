'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-batch11-consideration-support.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded Metsera batch 11 preserves exact source, candidate and model identities', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_EVIDENCE_ONLY');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  const { source_unit: source, candidate, completed_model_record: model, provenance } = fixture;
  assert.equal(source.source_unit_id,
    'source-unit:53ca5c3393d51ade9a8c03eeb971ee1b17de829b29cad1b4d3c804e7d116d49a');
  assert.equal(candidate.candidate_id,
    'candidate:af01adabcd0b08b47e438fe42eb4c9b1123818b9ac5806bfa3e389215bd12d8b');
  assert.equal(candidate.evidence.evidence_span_id,
    'evidence-span:96a0848a17385b9807951053d075d65d1fac465960aa98e87dabfbb928696282');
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
  assert.equal(candidate.evidence.quotation_sha256,
    'ccbfa212a8b9e22e9970829636a0cccce45af157bc1084418cd03dccf04cf71b');
  assert.equal(candidate.evidence.quotation, 'Party 2 proposed (the “August 11 Party 2 Proposal,” '
    + 'and together with the August 11 Pfizer Proposal, the “August 11 Proposals”) to acquire '
    + 'Metsera for up to $90.00 per share of Metsera common stock, consisting of (i) $45.00 in an '
    + 'unspecified mix of Party 2 stock and cash, plus (ii) one non-tradeable CVR representing the '
    + 'right to receive up to $45.00 in an unspecified mix of Party 2 stock and cash payable upon '
    + 'the achievement of certain clinical development milestones with no specific deadlines.');
  const quotation = Buffer.from(candidate.evidence.quotation);
  const quotationStart = candidate.evidence.start_byte - source.start_byte;
  assert.equal(Buffer.from(source.text).indexOf(quotation), quotationStart);
  assert.equal(Buffer.from(source.text).lastIndexOf(quotation), quotationStart);
  assert.equal(candidate.evidence.end_byte - candidate.evidence.start_byte, quotation.length);
  assert.deepEqual(candidate.supporting_evidence, []);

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

test('raw batch 11 support remains separate from unsupported currency and upfront leaves', () => {
  const raw = fixture.raw_recorded_finding;
  const candidateId = fixture.candidate.candidate_id;
  assert.deepEqual(fixture.completed_model_record.raw_response.output.findings
    .find(row => row.candidate_id === candidateId), raw);
  assert.equal(raw.candidate_id, candidateId);
  assert.equal(raw.concept_fit.state, 'SUPPORTED');
  assert.equal(raw.concept_fit.reason, 'The source expressly reports a maximum of $90.00 per share '
    + 'and the addition of a $45.00 component and up to $45.00 under a CVR. The candidate preserves '
    + 'the visible inputs and source-reported total. This does not verify arithmetic or assess legal value.');
  const rawPointers = raw.field_support.map(row => row.json_pointer);
  const expected = fixture.expected_semantic_support;
  assert.deepEqual(expected.unsupported_leaves, ['/inputs/0/currency', '/inputs/1/currency',
    '/result_currency', '/inputs/0/payment_timing']);
  for (const pointer of [...expected.unsupported_leaves, ...expected.supported_leaves]) {
    assert.ok(rawPointers.includes(pointer), `raw output omitted ${pointer}`);
  }
  assert.equal(new Set([...expected.unsupported_leaves, ...expected.supported_leaves]).size,
    rawPointers.length);
  assert.match(expected.reasons.currency, /does not expressly establish USD/);
  assert.match(expected.reasons.upfront_timing, /does not expressly establish UPFRONT/);
  assert.match(fixture.source_unit.text, /\$45\.00 in an unspecified mix of Party 2 stock and cash/);
  assert.match(fixture.source_unit.text, /payable upon the achievement of certain clinical development milestones/);
  assert.doesNotMatch(fixture.source_unit.text, /\bUSD\b/);
  assert.doesNotMatch(fixture.source_unit.text, /\bUPFRONT\b/i);
});
