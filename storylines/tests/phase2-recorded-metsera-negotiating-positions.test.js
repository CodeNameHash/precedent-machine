const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-negotiating-positions.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const expectedConcepts = new Map([
  ['candidate:22cbdb81267473d39f42e8c8e48d61b284b50fdce7c06ba025dcd15dd27a7524', 'contact.event'],
  ['candidate:2ef1d88caa381d03b6e266dd93c70851dc98b864332ff5dbfcdbf117079a5ef6', 'negotiation.event'],
  ['candidate:5316b4b171ff36b877e2f6901a1752291267d1bfb19036bd30696877f071237e', 'bid.change'],
  ['candidate:86a8c1ebfa9d157827f764393cee52806395fc5713b39fac1f4878b4ce67df68', 'negotiation.event'],
  ['candidate:a58a9b7431d30deefd2ab9019809b4b436103e3e9aedacc63e68923dc9014138', 'negotiation.event'],
  ['candidate:d10372e63ec125d0c5c231628d6ae628391207c800618aed41e12de32054ba8f', 'bid.proposal']
]);

test('recorded Metsera negotiating positions preserve exact candidates and source bytes', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.candidates.length, 6);
  assert.equal(fixture.findings.length, 6);
  assert.deepEqual(fixture.audit_proposals, []);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    assert.equal(candidate.concept_id, expectedConcepts.get(candidate.candidate_id));
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id',
      'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(candidate.review_state, 'PROPOSED');
    const unit = sources.get(candidate.source_unit_id);
    assert.ok(unit);
    const { evidence_span_id: evidenceId, ...evidence } = candidate.evidence;
    assert.equal(contentId('evidence-span', evidence), evidenceId);
    assert.equal(evidence.document_id, unit.document_id);
    assert.equal(evidence.source_unit_id, unit.source_unit_id);
    const source = Buffer.from(unit.text);
    const quotation = Buffer.from(evidence.quotation);
    const start = evidence.start_byte - unit.start_byte;
    assert.equal(evidence.end_byte - evidence.start_byte, quotation.length);
    assert.equal(source.indexOf(quotation), start);
    assert.equal(source.lastIndexOf(quotation), start);
  }
});

test('saved audit findings retain the six recorded states and exact citation bytes', () => {
  const states = Object.fromEntries(fixture.findings.map(row => [row.candidate_id, row.concept_fit.state]));
  assert.deepEqual(states, {
    'candidate:22cbdb81267473d39f42e8c8e48d61b284b50fdce7c06ba025dcd15dd27a7524': 'UNCERTAIN',
    'candidate:2ef1d88caa381d03b6e266dd93c70851dc98b864332ff5dbfcdbf117079a5ef6': 'SUPPORTED',
    'candidate:5316b4b171ff36b877e2f6901a1752291267d1bfb19036bd30696877f071237e': 'UNSUPPORTED',
    'candidate:86a8c1ebfa9d157827f764393cee52806395fc5713b39fac1f4878b4ce67df68': 'SUPPORTED',
    'candidate:a58a9b7431d30deefd2ab9019809b4b436103e3e9aedacc63e68923dc9014138': 'SUPPORTED',
    'candidate:d10372e63ec125d0c5c231628d6ae628391207c800618aed41e12de32054ba8f': 'UNSUPPORTED'
  });
  const citations = [];
  const collect = value => {
    if (Array.isArray(value)) return value.forEach(collect);
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value.citations)) citations.push(...value.citations);
    Object.values(value).forEach(collect);
  };
  fixture.findings.forEach(collect);
  for (const citation of citations) {
    const unit = fixture.source_units.find(row => row.source_unit_id === citation.source_unit_id);
    assert.ok(unit);
    const source = Buffer.from(unit.text);
    const quotation = Buffer.from(citation.quotation);
    const start = source.indexOf(quotation);
    assert.ok(start >= 0);
    assert.equal(source.lastIndexOf(quotation), start);
  }
});
