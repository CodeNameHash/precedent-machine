const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-historical-compensation.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('historical Goldman compensation preserves complete source-bound candidate identity', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.source_scope, 'COMPLETED_METSERA_AUDIT_BATCHES_69_71');
  assert.equal(fixture.candidates.length, 3);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  assert.equal(sources.size, fixture.source_units.length);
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
    const unit = sources.get(candidate.source_unit_id);
    assert.ok(unit);
    const evidence = candidate.evidence;
    const { evidence_span_id: evidenceId, ...evidenceIdentity } = evidence;
    assert.equal(contentId('evidence-span', evidenceIdentity), evidenceId);
    assert.equal(candidate.document_id, evidence.document_id);
    assert.equal(candidate.source_unit_id, evidence.source_unit_id);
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
});

test('historical client groups, amounts, timing and engagement remain explicit', () => {
  const byClient = new Map(fixture.candidates.map(candidate => [candidate.value.client, candidate]));
  assert.equal(byClient.get('Metsera and/or its affiliates').value.amount, '6000000');
  assert.match(byClient.get('Metsera and/or its affiliates').value.formula, /approximately \$6 million/i);
  assert.equal(byClient.get('Pfizer and/or its affiliates').value.amount, '14000000');
  assert.match(byClient.get('Pfizer and/or its affiliates').value.formula, /approximately \$14 million/i);
  assert.equal(byClient.get('ARCH and/or its affiliates and portfolio companies').value.amount, null);
  assert.match(byClient.get('ARCH and/or its affiliates and portfolio companies').value.formula, /less than \$15 million/i);
  for (const candidate of fixture.candidates) {
    assert.match(candidate.value.formula, /two-year period ended September 21, 2025/);
    assert.equal(candidate.value.adviser, 'Goldman Sachs Investment Banking');
    assert.equal(candidate.value.amount_basis, 'AGGREGATE');
    assert.equal(candidate.value.payment_timing, null);
    assert.equal(candidate.value.engagement_reference, null);
  }
});

test('observed unsupported concept-fit is kept separate from supported field evidence', () => {
  const observations = fixture.audit_records.flatMap(record => record.findings)
    .filter(finding => fixture.candidates.some(candidate => candidate.candidate_id === finding.candidate_id));
  assert.equal(observations.length, 3);
  for (const observation of observations) {
    assert.equal(observation.concept_fit.state, 'UNSUPPORTED');
    assert.ok(observation.field_support.some(row => row.origin === 'CANDIDATE_QUOTATION'));
  }
  assert.deepEqual(new Map(observations.map(finding => [finding.candidate_id,
    finding.concept_fit && finding.concept_fit.state])).get(
    'candidate:672092f67831c28254289423dc4579d5d9328d72d21ee1bc82675f24a5228532'), 'UNSUPPORTED');
  assert.deepEqual(new Map(observations.map(finding => [finding.candidate_id,
    finding.concept_fit && finding.concept_fit.state])).get(
    'candidate:1a7d4a7b846bf2fe1cd8a36b86084d9a4222c0b0840effbd1e970b7d8acd94a1'), 'UNSUPPORTED');
  for (const candidate of fixture.candidates) assert.equal(candidate.concept_id, 'adviser.fee');
});

test('raw audit citations and currency proposal remain separate from original values', () => {
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  let checked = 0;
  function verifyCitations(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.quotation === 'string' && value.source_unit_id) {
      const source = sources.get(value.source_unit_id);
      assert.ok(source);
      const bytes = Buffer.from(source.text);
      const quotation = Buffer.from(value.quotation);
      assert.ok(quotation.length > 0);
      const start = bytes.indexOf(quotation);
      assert.ok(start >= 0);
      assert.equal(bytes.lastIndexOf(quotation), start);
      checked += 1;
    }
    Object.values(value).forEach(verifyCitations);
  }
  verifyCitations(fixture.audit_records);
  assert.equal(checked, 102);
  const repairs = fixture.audit_records.flatMap(row => row.audit_proposals);
  assert.equal(repairs.length, 2);
  const original = fixture.candidates.find(row => row.value.client === 'Pfizer and/or its affiliates');
  const repair = repairs.find(row => row.candidate_id === original.candidate_id);
  assert.deepEqual(repair.proposed_value, { ...original.value, currency: null });
  assert.equal(original.value.currency, 'USD');
  assert.equal(original.review_state, 'PROPOSED');
});
