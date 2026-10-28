'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const api = require('../lib/storylines/reported-result-occurrence');
const sha = x => createHash('sha256').update(x).digest('hex');
const span = (text, quotation) => ({ start_byte: Buffer.byteLength(text.slice(0, text.indexOf(quotation))),
  end_byte: Buffer.byteLength(text.slice(0, text.indexOf(quotation))) + Buffer.byteLength(quotation), quotation });
function fixture(sentence = 'The offer represented (a 22% premium to the closing price and a 20.5% premium to the trailing VWAP) and included a dividend.',
  clause = 'a 20.5% premium to the trailing VWAP)', comparison = 'the trailing VWAP)') {
  const value = { calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
    result_amount: '20.5', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
    reported_result_text: sentence };
  return { value, source_text: `Éarlier activity. ${sentence}`, binding: {
    version: 'reported-result-occurrence-binding/2', value_sha256: sha(JSON.stringify(value)), sentence_sha256: sha(sentence),
    clause: span(sentence, clause), percent: span(sentence, '20.5%'), comparison: span(sentence, comparison) } };
}
test('explicit parenthesis version proves exact spans without changing legacy refusal or input', () => {
  const input = fixture(), before = structuredClone(input);
  const proof = api.verifyParenthesisedReportedResultOccurrence(input);
  assert.deepEqual(input, before);
  assert.equal(proof.schema, 'source-reported-result-occurrence-proof/2');
  assert.equal(proof.scope, 'RESULT_OCCURRENCE_ONLY'); assert.equal(proof.semantic_field_audit, 'REQUIRED');
  assert.equal(proof.sentence_start_byte, Buffer.byteLength('Éarlier activity. '));
  const bytes = Buffer.from(input.value.reported_result_text);
  assert.equal(bytes.subarray(proof.parenthesis.start_byte, proof.parenthesis.end_byte).toString(), proof.parenthesis.quotation);
  assert.equal(proof.parenthesis.quotation, '(a 22% premium to the closing price and a 20.5% premium to the trailing VWAP)');
  const legacy = structuredClone(input); legacy.binding.version = api.VERSION;
  assert.throws(() => api.verifyReportedResultOccurrence(legacy), /REPORTED_OCCURRENCE_NEXT_CLAUSE/);
  assert.throws(() => api.verifyReportedResultOccurrence(input), /REPORTED_OCCURRENCE_VERSION/);
  assert.throws(() => api.verifyParenthesisedReportedResultOccurrence(legacy), /REPORTED_OCCURRENCE_VERSION/);
});
test('internal date parentheses and compound comparisons cannot supply an enclosing endpoint', () => {
  const cases = [
    ['The offer represented 22% to one price and a 20.5% premium to the price (May 6) and May 7.', 'a 20.5% premium to the price (May 6)', 'the price (May 6)'],
    ['The offer represented (22% to one price and a 20.5% premium to the price (May 6) and the VWAP) and included cash.', 'a 20.5% premium to the price (May 6)', 'the price (May 6)'],
    ['The offer represented ((22% to one price and a 20.5% premium to the price) and the VWAP) and included cash.', 'a 20.5% premium to the price)', 'the price)'],
    ['The offer represented (22% to one price and a 20.5% premium to the price and the VWAP) and included cash.', 'a 20.5% premium to the price', 'the price'],
    ['The offer represented (22% to one price and a 20.5% premium to the price) and included cash (.', 'a 20.5% premium to the price)', 'the price)']
  ];
  for (const args of cases) assert.throws(() => api.verifyParenthesisedReportedResultOccurrence(fixture(...args)), /REPORTED_OCCURRENCE_/);
});
test('wrong token, source, amount and ambiguous sentence still refuse', () => {
  for (const mutate of [
    x => { x.binding.percent.start_byte++; },
    x => { x.source_text = x.source_text.replace('VWAP', 'price'); },
    x => { x.value.result_amount = '22'; x.binding.value_sha256 = sha(JSON.stringify(x.value)); },
    x => { x.source_text += ` ${x.value.reported_result_text}`; }
  ]) { const input = fixture(); mutate(input); assert.throws(() => api.verifyParenthesisedReportedResultOccurrence(input)); }
});
test('exact QTS parenthesis yields source spans only, without releasing the saved hold', () => {
  const sentence = 'Later that day, on May 12, 2021, representatives of Blackstone orally communicated to representatives of Jefferies and Morgan Stanley that Blackstone was prepared to increase its purchase price from $75.00 to $75.75 per share (representing a 22% premium to the $62.09 per share closing price of the Company’s Class A common stock on May 12, 2021 and a 20.5% premium to the trailing 90-day VWAP over such period) and agreed to payment of one additional quarterly dividend by the Company of $0.50 per share.';
  const input = fixture(sentence, 'a 20.5% premium to the trailing 90-day VWAP over such period)',
    'the trailing 90-day VWAP over such period)');
  const proof = api.verifyParenthesisedReportedResultOccurrence(input);
  assert.equal(proof.percent.quotation, '20.5%');
  assert.equal(proof.comparison.quotation, input.binding.comparison.quotation);
  assert.equal(proof.parenthesis.end_byte, proof.clause.end_byte);
  assert.equal(proof.semantic_field_audit, 'REQUIRED');
  assert.equal(Object.hasOwn(proof, 'disposition'), false);
  const old = structuredClone(input); old.binding.version = api.VERSION;
  assert.throws(() => api.verifyReportedResultOccurrence(old), /REPORTED_OCCURRENCE_NEXT_CLAUSE/);
});
