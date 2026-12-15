const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-reported-calculations.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded Metsera reported calculations retain exact candidate identities and source bytes', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.candidates.length, 6);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id',
      'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(candidate.review_state, 'PROPOSED');
    assert.equal(candidate.disposition, 'review_queue');
    assert.equal(candidate.value.result_origin, 'SOURCE_REPORTED');
    const unit = sources.get(candidate.source_unit_id);
    assert.ok(unit);
    const { evidence_span_id: evidenceId, ...evidence } = candidate.evidence;
    assert.equal(contentId('evidence-span', evidence), evidenceId);
    assert.equal(evidence.document_id, candidate.document_id);
    assert.equal(evidence.source_unit_id, candidate.source_unit_id);
    assert.equal(evidence.document_id, unit.document_id);
    const source = Buffer.from(unit.text);
    const quotation = Buffer.from(evidence.quotation);
    const start = evidence.start_byte - unit.start_byte;
    assert.ok(start >= 0 && evidence.end_byte > evidence.start_byte);
    assert.ok(evidence.end_byte <= unit.end_byte);
    assert.equal(evidence.end_byte - evidence.start_byte, quotation.length);
    assert.equal(source.indexOf(quotation), start);
    assert.equal(source.lastIndexOf(quotation), start);
    assert.equal(source.subarray(start, start + quotation.length).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    for (const supporting of candidate.supporting_evidence || []) {
      const supportingUnit = sources.get(supporting.source_unit_id);
      assert.ok(supportingUnit);
      const supportingBytes = Buffer.from(supporting.quotation);
      const supportingStart = supporting.start_byte - supportingUnit.start_byte;
      const { evidence_span_id: supportingId, ...supportingIdentity } = supporting;
      assert.equal(contentId('evidence-span', supportingIdentity), supportingId);
      assert.equal(sha256(supporting.quotation), supporting.quotation_sha256);
      assert.equal(supporting.document_id, supportingUnit.document_id);
      assert.equal(supporting.source_unit_id, supportingUnit.source_unit_id);
      assert.ok(supportingStart >= 0 && supporting.end_byte > supporting.start_byte);
      assert.ok(supporting.end_byte <= supportingUnit.end_byte);
      assert.equal(supporting.end_byte - supporting.start_byte, supportingBytes.length);
      assert.equal(Buffer.from(supportingUnit.text).indexOf(supportingBytes), supportingStart);
      assert.equal(Buffer.from(supportingUnit.text).lastIndexOf(supportingBytes), supportingStart);
    }
  }
});

test('reported values keep source attribution and unknown inputs explicit', () => {
  const reported = fixture.candidates.filter(candidate => candidate.value.calculation_kind === 'CONSIDERATION');
  assert.deepEqual(reported.map(candidate => candidate.value.result_amount), ['51.64', '51.73', '59.46', '59.62']);
  const expectedAdvisers = new Map([
    ['51.64', 'Goldman Sachs'], ['51.73', 'Guggenheim Securities'],
    ['59.46', 'Goldman Sachs'], ['59.62', 'Guggenheim Securities']
  ]);
  for (const candidate of reported) {
    assert.match(candidate.value.subject, new RegExp(expectedAdvisers.get(candidate.value.result_amount)));
    assert.equal(candidate.value.result_unit, 'MONEY');
    assert.equal(candidate.value.result_currency, 'USD');
  }
  assert.equal(reported.length, 4);
  for (const candidate of reported) {
    assert.deepEqual(candidate.value.inputs, []);
    assert.equal(candidate.value.formula, null);
  }
  const premiums = fixture.candidates.filter(candidate => candidate.value.calculation_kind === 'PREMIUM');
  assert.equal(premiums.length, 2);
  for (const candidate of premiums) {
    assert.equal(candidate.value.result_amount, '64');
    assert.equal(candidate.value.result_unit, 'PERCENT');
    assert.equal(candidate.value.result_currency, null);
    assert.equal(candidate.value.formula, null);
    const comparison = candidate.value.inputs.find(input => input.input_role === 'COMPARISON_PRICE');
    assert.ok(comparison);
    assert.equal(comparison.amount, null);
    assert.equal(comparison.currency, null);
  }
});
