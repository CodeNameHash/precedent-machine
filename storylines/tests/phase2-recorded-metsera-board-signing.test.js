const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-board-signing.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded Board, signing and announcement candidates preserve exact evidence', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.candidates.length, 5);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  assert.equal(sources.size, 9);
  assert.equal(sources.size, fixture.source_units.length);
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id','extraction_profile_id','extraction_profile_version','field_evidence'].map(k => [k,candidate[k]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(candidate.review_state, 'PROPOSED');
    assert.equal(candidate.source_unit_id, candidate.evidence.source_unit_id);
    for (const evidence of [candidate.evidence, ...candidate.supporting_evidence]) {
      const unit = sources.get(evidence.source_unit_id);
      assert.ok(unit);
      const { evidence_span_id: evidenceId, ...evidenceIdentity } = evidence;
      assert.equal(contentId('evidence-span', evidenceIdentity), evidenceId);
      assert.equal(candidate.document_id, evidence.document_id);
      assert.equal(evidence.document_id, unit.document_id);
      const bytes = Buffer.from(unit.text);
      const quotation = Buffer.from(evidence.quotation);
      const start = evidence.start_byte - unit.start_byte;
      assert.ok(start >= 0 && quotation.length > 0 && evidence.end_byte <= unit.end_byte);
      assert.equal(evidence.end_byte - evidence.start_byte, quotation.length);
      assert.equal(bytes.indexOf(quotation), start);
      assert.equal(bytes.lastIndexOf(quotation), start);
      assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    }
  }
});

test('recorded date and wording distinctions remain explicit', () => {
  const byConcept = Object.groupBy(fixture.candidates, c => c.concept_id);
  assert.equal(byConcept['governance.decision'].length, 2);
  assert.equal(byConcept['process.signing'].length, 2);
  for (const c of byConcept['process.signing']) {
    assert.equal(c.value.signing_date, null);
    assert.equal(c.value.relative_time, 'Following the conclusion of the September 21 Board meeting');
  }
  const agreements = new Map(byConcept['process.signing'].map(c => [c.value.agreement_name, c]));
  assert.deepEqual(agreements.get('Merger Agreement').value.parties, ['Metsera', 'Pfizer', 'Merger Sub']);
  assert.deepEqual(agreements.get('Voting and Support Agreements').value.parties,
    ['Metsera', 'Pfizer', 'the stockholder parties thereto']);
  for (const c of byConcept['governance.decision']) {
    assert.equal(c.value.decision_date, 'September 21, 2025');
    assert.equal(c.value.decision_body, 'the Board');
    assert.equal(c.value.relative_time,
      'Following further discussion with members of Metsera management and Metsera’s legal and financial advisors');
  }
  const announcement = byConcept['process.material_event'][0];
  assert.equal(announcement.value.event_date, '2025-09-22');
  assert.equal(announcement.value.relative_time, 'prior to the opening of trading on Nasdaq and the New York Stock Exchange');
  assert.match(announcement.value.description, /joint press release announcing the transaction/);
  assert.equal(announcement.value.related_event_references[0].candidate_id,
    agreements.get('Merger Agreement').candidate_id);
});

test('source-audit findings remain observed proposals with exact citations, not human approval', () => {
  assert.equal(fixture.findings.length, 5);
  assert.deepEqual(fixture.audit_proposals, []);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  const candidates = new Set(fixture.candidates.map(candidate => candidate.candidate_id));
  const observed = new Set();
  function verifyCitations(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.quotation === 'string' && value.source_unit_id) {
      const unit = sources.get(value.source_unit_id);
      assert.ok(unit);
      const bytes = Buffer.from(unit.text);
      const quote = Buffer.from(value.quotation);
      assert.ok(quote.length > 0 && bytes.indexOf(quote) >= 0);
      assert.equal(bytes.indexOf(quote), bytes.lastIndexOf(quote));
    }
    Object.values(value).forEach(verifyCitations);
  }
  for (const finding of fixture.findings) {
    assert.ok(candidates.has(finding.candidate_id));
    assert.ok(!observed.has(finding.candidate_id));
    observed.add(finding.candidate_id);
    assert.equal(finding.concept_fit.state, 'SUPPORTED');
    verifyCitations(finding);
  }
  assert.equal(observed.size, candidates.size);
});
