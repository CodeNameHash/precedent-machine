'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { validateReportedCalculationProcessValue, isReportedCalculationComplete }
  = require('./phase2-reported-calculation-profile');
const VERSION = 'reported-result-occurrence-binding/1';
const PARENTHESIS_VERSION = 'reported-result-occurrence-binding/2';
const PREMIUM_OF_VERSION = 'reported-result-occurrence-binding/3';
const sha = value => createHash('sha256').update(value).digest('hex');
const percentPattern = () => /(?<![\w.,+\-−])([-+]?[0-9]+(?:\.[0-9]+)?)\s*(?:%|percent\b|per cent\b)(?![\w%])/gi;
const decimal = value => {
  const [whole, fraction = ''] = value.split('.');
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.replace(/0+$/, '')}`;
};

function exact(value, keys) {
  assert(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(','), 'REPORTED_OCCURRENCE_SHAPE');
}

function span(text, selected) {
  exact(selected, ['start_byte', 'end_byte', 'quotation']);
  const bytes = Buffer.from(text);
  assert(Number.isSafeInteger(selected.start_byte) && Number.isSafeInteger(selected.end_byte)
    && selected.start_byte >= 0 && selected.end_byte > selected.start_byte
    && selected.end_byte <= bytes.length && typeof selected.quotation === 'string', 'REPORTED_OCCURRENCE_RANGE');
  const before = bytes.subarray(0, selected.start_byte), picked = bytes.subarray(selected.start_byte, selected.end_byte);
  assert(Buffer.from(before.toString()).equals(before) && Buffer.from(picked.toString()).equals(picked), 'REPORTED_OCCURRENCE_UTF8');
  assert.equal(picked.toString(), selected.quotation, 'REPORTED_OCCURRENCE_TEXT');
  return selected;
}

function enclosingParenthesis(bytes, clause) {
  const stack = [], pairs = new Map();
  let enclosing = null;
  for (let i = 0; i < bytes.length; i++) {
    if (i === clause.start_byte) {
      assert.equal(stack.length, 1, 'REPORTED_OCCURRENCE_PARENTHESIS_DEPTH');
      enclosing = stack[0];
    }
    if (bytes[i] === 40) stack.push(i);
    if (bytes[i] === 41) {
      assert(stack.length, 'REPORTED_OCCURRENCE_PARENTHESIS_BALANCE');
      pairs.set(stack.pop(), i);
    }
  }
  assert.equal(stack.length, 0, 'REPORTED_OCCURRENCE_PARENTHESIS_BALANCE');
  assert(enclosing !== null && pairs.get(enclosing) === clause.end_byte - 1,
    'REPORTED_OCCURRENCE_PARENTHESIS_END');
  return { start_byte: enclosing, end_byte: clause.end_byte,
    quotation: bytes.subarray(enclosing, clause.end_byte).toString() };
}

function verifyOccurrence({ value, source_text: text, binding }, version) {
  validateReportedCalculationProcessValue('process.consideration_calculation', value);
  assert(isReportedCalculationComplete(value) && value.result_origin === 'SOURCE_REPORTED'
    && value.result_unit === 'PERCENT' && value.calculation_kind === 'PREMIUM', 'REPORTED_PREMIUM_PERCENT_REQUIRED');
  exact(binding, ['version', 'value_sha256', 'sentence_sha256', 'clause', 'percent', 'comparison']);
  assert.equal(binding.version, version, 'REPORTED_OCCURRENCE_VERSION');
  assert.equal(binding.value_sha256, sha(JSON.stringify(value)), 'REPORTED_OCCURRENCE_VALUE');
  const sentence = value.reported_result_text;
  assert.equal(binding.sentence_sha256, sha(sentence), 'REPORTED_OCCURRENCE_SENTENCE_HASH');
  assert(typeof text === 'string', 'REPORTED_SOURCE_TEXT');
  const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)]
    .filter(row => row.segment.trim() === sentence);
  assert.equal(sentences.length, 1, 'REPORTED_FULL_UNIQUE_SENTENCE_REQUIRED');
  assert(/[.!?]["'”’)]*$/.test(sentence), 'REPORTED_SENTENCE_END_REQUIRED');
  const clause = span(sentence, binding.clause), percent = span(sentence, binding.percent);
  const comparison = span(sentence, binding.comparison), bytes = Buffer.from(sentence);
  assert(clause.start_byte <= percent.start_byte && percent.end_byte <= comparison.start_byte
    && comparison.end_byte <= clause.end_byte && comparison.quotation.trim().length > 0, 'REPORTED_OCCURRENCE_CONTAINMENT');
  assert.equal(sentence.split(clause.quotation).length - 1, 1, 'REPORTED_OCCURRENCE_CLAUSE_AMBIGUOUS');
  const before = bytes.subarray(0, clause.start_byte).toString(), after = bytes.subarray(clause.end_byte).toString();
  assert(clause.start_byte === 0 || /(?:;\s*|\band\s+)$/.test(before), 'REPORTED_OCCURRENCE_CLAUSE_START');
  assert(clause.end_byte === bytes.length || /^(?:\s+and\s+|;)/.test(after), 'REPORTED_OCCURRENCE_CLAUSE_END');
  let parenthesis = null;
  if (clause.end_byte !== bytes.length) {
    const next = after.replace(/^(?:\s+and\s+|;\s*)/, '');
    const nextPremium = /^(?:(?:a|an)\s+)?(?:(?:approximately|about|roughly|nearly|at least|at most|more than|less than)\s+)?[0-9]+(?:\.[0-9]+)?\s*(?:%|percent\b|per cent\b)\s+premium\s+(?:to|over|above)\s+/i.test(next);
    if (!nextPremium && [PARENTHESIS_VERSION, PREMIUM_OF_VERSION].includes(version)) parenthesis = enclosingParenthesis(bytes, clause);
    else assert(nextPremium, 'REPORTED_OCCURRENCE_NEXT_CLAUSE');
  }
  const matches = [...clause.quotation.matchAll(percentPattern())];
  assert.equal(matches.length, 1, 'REPORTED_OCCURRENCE_PERCENT_AMBIGUOUS');
  const token = matches[0];
  assert.equal(percent.start_byte, clause.start_byte + Buffer.byteLength(clause.quotation.slice(0, token.index)), 'REPORTED_OCCURRENCE_TOKEN');
  assert.equal(percent.quotation, token[0], 'REPORTED_OCCURRENCE_TOKEN');
  assert.equal(decimal(token[1]), decimal(value.result_amount), 'REPORTED_AMOUNT_MISMATCH');
  const relation = bytes.subarray(percent.end_byte, comparison.start_byte).toString();
  const premiumOf = version === PREMIUM_OF_VERSION
    && /\bpremium\s+of\s+(?:(?:approximately|about|roughly|nearly|at least|at most|more than|less than)\s+)?$/i
      .test(bytes.subarray(clause.start_byte, percent.start_byte).toString())
    && /^\s+(?:to|over|above)\s+$/i.test(relation);
  assert(/^\s+premium\s+(?:to|over|above)\s+$/i.test(relation) || premiumOf, 'REPORTED_OCCURRENCE_COMPARISON');
  assert.equal(comparison.end_byte, clause.end_byte, 'REPORTED_OCCURRENCE_COMPARISON_END');
  for (const field of ['formula', 'conversion_formula']) {
    assert(value[field] === null || sentence.includes(value[field]), 'REPORTED_FORMULA_NOT_DISCLOSED');
  }
  const sentenceStart = sentences[0].index + sentences[0].segment.indexOf(sentence);
  const body = { schema: version === PREMIUM_OF_VERSION ? 'source-reported-result-occurrence-proof/3' : version === VERSION ? 'source-reported-result-occurrence-proof/1' : 'source-reported-result-occurrence-proof/2', scope: 'RESULT_OCCURRENCE_ONLY',
    source_text_sha256: sha(text), value_sha256: binding.value_sha256,
    sentence_sha256: binding.sentence_sha256, sentence,
    sentence_start_byte: Buffer.byteLength(text.slice(0, sentenceStart)),
    clause: structuredClone(clause), percent: structuredClone(percent), comparison: structuredClone(comparison),
    result_amount: value.result_amount, result_unit: value.result_unit,
    semantic_field_audit: 'REQUIRED', human_review: 'NOT_REVIEWED',
    ...([PARENTHESIS_VERSION, PREMIUM_OF_VERSION].includes(version) ? { parenthesis } : {}) };
  return { proof_id: contentId('source-reported-result-occurrence-proof', body), ...body };
}

function verifyReportedResultOccurrence(input) { return verifyOccurrence(input, VERSION); }
function verifyParenthesisedReportedResultOccurrence(input) { return verifyOccurrence(input, PARENTHESIS_VERSION); }
function verifyPremiumOfReportedResultOccurrence(input) { return verifyOccurrence(input, PREMIUM_OF_VERSION); }
module.exports = { VERSION, PARENTHESIS_VERSION, PREMIUM_OF_VERSION, verifyReportedResultOccurrence,
  verifyParenthesisedReportedResultOccurrence, verifyPremiumOfReportedResultOccurrence };
