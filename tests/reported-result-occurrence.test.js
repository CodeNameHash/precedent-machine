'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const api = require('../lib/storylines/reported-result-occurrence');
const old = require('../lib/storylines/phase2-reported-calculation-profile');
const sha = x => createHash('sha256').update(x).digest('hex');
const span = (text, quote, index = text.indexOf(quote)) => ({ start_byte: Buffer.byteLength(text.slice(0, index)),
  end_byte: Buffer.byteLength(text.slice(0, index)) + Buffer.byteLength(quote), quotation: quote });
function fixture(second = false, amounts = ['19', '19']) {
  const first = `The company’s proposal represented approximately ${amounts[0]}% premium to the closing price on May 6, 2021`;
  const last = `a ${amounts[1]}% premium to the trailing 90-day VWAP over such period.`;
  const sentence = `${first} and ${last}`, clause = second ? last : first;
  const comparison = second ? 'the trailing 90-day VWAP over such period.' : 'the closing price on May 6, 2021';
  const amount = amounts[second ? 1 : 0], start = sentence.indexOf(clause);
  const value = { calculation_kind: 'PREMIUM', subject: comparison, inputs: [], formula: null,
    result_amount: amount, result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [], reported_result_text: sentence };
  return { value, source_text: `Éarlier discussion occurred. ${sentence} Later work continued.`,
    binding: { version: api.VERSION, value_sha256: sha(JSON.stringify(value)), sentence_sha256: sha(sentence),
      clause: span(sentence, clause), percent: span(sentence, `${amount}%`, start + clause.indexOf(`${amount}%`)),
      comparison: span(sentence, comparison) } };
}
test('equal or different percentages retain separate exact clauses and the whole sentence', () => {
  for (const amounts of [['19', '19'], ['19', '21']]) for (const second of [false, true]) {
    const x = fixture(second, amounts), before = structuredClone(x);
    const proof = api.verifyReportedResultOccurrence(x);
    assert.equal(proof.scope, 'RESULT_OCCURRENCE_ONLY');
    assert.equal(proof.semantic_field_audit, 'REQUIRED');
    assert.equal(proof.sentence, x.value.reported_result_text);
    assert.equal(proof.sentence_start_byte, Buffer.byteLength('Éarlier discussion occurred. '));
    assert.deepEqual(x, before);
    assert.throws(() => old.verifyReportedResultQuotation(x.value, x.source_text), /REPORTED_PERCENT_AMBIGUOUS/);
  }
});
test('swapped token, clause, value and comparison, missing approximation and wrong hashes refuse', () => {
  const mutations = [
    x => { x.binding.percent = fixture(true).binding.percent; },
    x => { x.binding.clause = fixture(true).binding.clause; },
    x => { x.value.result_amount = '21'; },
    x => { x.binding.value_sha256 = '0'.repeat(64); },
    x => { x.binding.sentence_sha256 = '0'.repeat(64); },
    x => { x.binding.comparison = fixture(true).binding.comparison; },
    x => { x.binding.comparison.end_byte--; },
    x => { x.binding.clause = span(x.value.reported_result_text, '19% premium to the closing price on May 6, 2021'); },
    x => { x.value.reported_result_text = x.value.reported_result_text.replace('approximately ', ''); x.binding.sentence_sha256 = sha(x.value.reported_result_text); x.binding.value_sha256 = sha(JSON.stringify(x.value)); },
    x => { x.binding.clause.start_byte = Buffer.byteLength('The company') + 1; },
    x => { x.binding.version = 'unknown'; },
    x => { x.binding.extra = true; }
  ];
  for (const mutate of mutations) { const x = fixture(); mutate(x); assert.throws(() => api.verifyReportedResultOccurrence(x)); }
  const mismatch = fixture(false, ['19','21']); mismatch.value.result_amount = '21';
  mismatch.binding.value_sha256 = sha(JSON.stringify(mismatch.value));
  assert.throws(() => api.verifyReportedResultOccurrence(mismatch), /REPORTED_AMOUNT_MISMATCH/);
});
test('repeated identical clause or full sentence remains ambiguous', () => {
  const x = fixture(true), repeated = 'a 19% premium to the closing price';
  x.value.reported_result_text = `The report cited ${repeated} and ${repeated}.`;
  x.source_text = x.value.reported_result_text;
  x.binding.clause = span(x.source_text, repeated);
  x.binding.percent = span(x.source_text, '19%');
  x.binding.comparison = span(x.source_text, 'the closing price');
  x.binding.sentence_sha256 = sha(x.source_text); x.binding.value_sha256 = sha(JSON.stringify(x.value));
  assert.throws(() => api.verifyReportedResultOccurrence(x), /REPORTED_OCCURRENCE_CLAUSE_AMBIGUOUS/);
  const y = fixture(); y.source_text += ' ' + y.value.reported_result_text;
  assert.throws(() => api.verifyReportedResultOccurrence(y), /REPORTED_FULL_UNIQUE_SENTENCE_REQUIRED/);
});

test('numeric occurrence never verifies a candidate subject or comparison interpretation', () => {
  const x = fixture();
  x.value.subject = 'Premium to the trailing VWAP';
  x.binding.value_sha256 = sha(JSON.stringify(x.value));
  const proof = api.verifyReportedResultOccurrence(x);
  assert.equal(proof.scope, 'RESULT_OCCURRENCE_ONLY');
  assert.equal(proof.semantic_field_audit, 'REQUIRED');
  assert.equal(proof.human_review, 'NOT_REVIEWED');
  assert.equal(Object.hasOwn(proof, 'subject_verified'), false);
  assert.equal(Object.hasOwn(proof, 'field_support'), false);
  assert.ok(proof.sentence.includes('approximately 19%'));
  assert.ok(proof.clause.quotation.includes('approximately 19%'));
  assert.ok(proof.comparison.quotation.includes('closing price'));
});

test('separator cannot crop a comparison date or compound comparison basis', () => {
  for (const continuation of ['May 7, 2021', 'the trailing 90-day VWAP']) {
    const x = fixture(), full = `The price represented approximately 19% premium to prices on May 6, 2021 and ${continuation}.`;
    const clause = full.slice(0, full.indexOf(' and '));
    x.value.reported_result_text = full; x.source_text = full;
    x.binding.value_sha256 = sha(JSON.stringify(x.value)); x.binding.sentence_sha256 = sha(full);
    x.binding.clause = span(full, clause); x.binding.percent = span(full, '19%');
    x.binding.comparison = span(full, 'prices on May 6, 2021');
    assert.throws(() => api.verifyReportedResultOccurrence(x), /REPORTED_OCCURRENCE_NEXT_CLAUSE/);
  }
});

test('a following explicit premium can retain its article and approximation', () => {
  const x = fixture();
  const previous = x.value.reported_result_text;
  x.value.reported_result_text = previous.replace('and a 19%', 'and an approximately 19%');
  x.source_text = x.source_text.replace(previous, x.value.reported_result_text);
  x.binding.value_sha256 = sha(JSON.stringify(x.value));
  x.binding.sentence_sha256 = sha(x.value.reported_result_text);
  const proof = api.verifyReportedResultOccurrence(x);
  assert.ok(proof.sentence.includes('and an approximately 19%'));
});
