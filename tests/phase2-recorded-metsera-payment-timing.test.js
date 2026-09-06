const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-payment-timing.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { candidateSourceAuditValuePointers } = require('../lib/storylines/phase1c-candidate-source-audit');

test('recorded Metsera timing packet retains original request, identities and exact source bytes', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  const { request_digest: requestDigest, ...requestBody } = fixture.request;
  assert.equal(requestDigest,
    'model-request:3a6799403db45e01590a89af534d7fc491ae7a13f44273be0f67aa83481c6abf');
  assert.equal(contentId('model-request', requestBody), requestDigest);
  assert.equal(fixture.request.analysis_snapshot_id, fixture.analysis_snapshot_id);
  assert.equal(fixture.request.audit_batch_id, fixture.audit_batch_id);
  assert.deepEqual(fixture.source_units, fixture.request.source_units);
  assert.equal(fixture.source_units.length, 7);
  assert.equal(fixture.candidates.length, 2);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    assert.deepEqual(candidate, fixture.request.candidates.find(row => row.candidate_id === candidate.candidate_id));
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
      'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    const unit = sources.get(candidate.source_unit_id);
    assert.equal(candidate.document_id, unit.document_id);
    const { evidence_span_id: evidenceId, ...evidence } = candidate.evidence;
    assert.equal(contentId('evidence-span', evidence), evidenceId);
    assert.equal(evidence.source_unit_id, unit.source_unit_id);
    assert.equal(evidence.document_id, unit.document_id);
    assert.ok(evidence.start_byte >= unit.start_byte && evidence.end_byte <= unit.end_byte);
    assert.ok(evidence.end_byte > evidence.start_byte);
    assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
  }
});

test('recorded timing support remains a model observation, not human acceptance or qualification', () => {
  assert.equal(contentId('recorded-audit-findings', fixture.findings),
    'recorded-audit-findings:6a805bc668da7125b2f77290e4cba07c48b72a3b980974db4802d5dce0855b1a');
  assert.deepEqual(fixture.findings.map(row => row.candidate_id), fixture.candidates.map(row => row.candidate_id));
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const candidate of fixture.candidates) {
    assert.equal(candidate.review_state, 'PROPOSED');
    assert.equal(candidate.value.result_origin, 'SOURCE_REPORTED');
    assert.equal(candidate.value.inputs[0].payment_timing, 'UPFRONT');
    assert.equal(candidate.value.inputs[1].payment_timing, 'CONTINGENT');
    const finding = fixture.findings.find(row => row.candidate_id === candidate.candidate_id);
    assert.equal(finding.concept_fit.state, 'SUPPORTED');
    assert.deepEqual(finding.source_findings, []);
    assert.deepEqual(finding.field_support.map(row => row.json_pointer).sort(),
      candidateSourceAuditValuePointers(candidate.value).sort());
    const timing = finding.field_support.find(row => row.json_pointer === '/inputs/0/payment_timing');
    assert.equal(timing.origin, 'CANDIDATE_QUOTATION');
    assert.ok(timing.citations.length > 0);
    for (const citation of [...finding.field_support.flatMap(row => row.citations),
      ...finding.concept_fit.citations]) {
      const unit = sources.get(citation.source_unit_id);
      const source = Buffer.from(unit.text);
      const quotation = Buffer.from(citation.quotation);
      const start = source.indexOf(quotation);
      assert.ok(quotation.length > 0 && start >= 0);
      assert.equal(source.indexOf(quotation, start + 1), -1);
    }
  }
});
