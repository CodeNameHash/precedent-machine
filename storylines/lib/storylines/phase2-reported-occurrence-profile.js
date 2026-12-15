'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE } = require('./phase2-proposal-origin-profile');
const legacy = require('./phase2-reported-calculation-profile');
const occurrence = require('./reported-result-occurrence');
const CONCEPT = 'process.consideration_calculation';
const FIELDS = ['reported_result_clause', 'reported_comparison_text'];
const sha = value => createHash('sha256').update(value).digest('hex');
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const profile = structuredClone(PROPOSAL_ORIGIN_PROCESS_PROFILE);
profile.version = '2.10.0';
profile.process_contract_version = 'storylines-process-extraction/2.10.0';
profile.reported_result_occurrence_version = '1.0.0';
for (const key of FIELDS) profile.concepts[CONCEPT].value_schema[key] = {
  type: 'string', required: false, nullable: true, required_for_completeness: false
};
profile.concepts[CONCEPT].semantics += ' For a SOURCE_REPORTED PREMIUM PERCENT result, also supply reported_result_clause and reported_comparison_text as exact source strings. Keep reported_result_text as the complete sentence. Select one complete clause containing exactly one percentage and its full comparison basis, date and approximation. A clause starts at the sentence start or after an explicit and/semicolon separator and ends before the next separator or at sentence end. reported_comparison_text is the exact comparison after premium to, premium over or premium above, through clause end, including final punctuation when present. Do not crop approximation, infer a comparison, compute offsets or hashes, or pick a percentage only because its number matches. If this exact form is not supplied by the source, leave the result incomplete rather than inventing text. Omit these two fields for other calculation kinds or units. Numeric occurrence verification is not semantic support for subject, basis, inputs, ownership or acceptance; each still requires independent source audit.';
profile.concepts[CONCEPT].completeness_rules = [{ type: 'SOURCE_REPORTED_PREMIUM_PERCENT_WITH_EXACT_OCCURRENCE_OR_LEGACY_CALCULATION',
  reported_required_fields: ['reported_result_text', ...FIELDS], otherwise: structuredClone(PROPOSAL_ORIGIN_PROCESS_PROFILE.concepts[CONCEPT].completeness_rules) }];
const REPORTED_OCCURRENCE_PROCESS_PROFILE = freeze(profile);
const applies = value => value?.result_origin === 'SOURCE_REPORTED' && value.result_unit === 'PERCENT' && value.calculation_kind === 'PREMIUM';
function baseValue(value) { return Object.fromEntries(Object.entries(value).filter(([key]) => !FIELDS.includes(key))); }

function validateReportedOccurrenceValue(concept, value) {
  if (concept !== CONCEPT) return legacy.validateReportedCalculationProcessValue(concept, value);
  legacy.validateReportedCalculationProcessValue(concept, baseValue(value));
  for (const key of FIELDS) {
    if (!applies(value)) assert(!Object.hasOwn(value, key), 'REPORTED_OCCURRENCE_NOT_APPLICABLE');
    else if (Object.hasOwn(value, key)) assert(value[key] === null
      || (typeof value[key] === 'string' && value[key].trim().length > 0), 'REPORTED_OCCURRENCE_FIELD_INVALID');
  }
  return structuredClone(value);
}

function isReportedOccurrenceComplete(value) {
  try {
    validateReportedOccurrenceValue(CONCEPT, value);
    return legacy.isReportedCalculationComplete(baseValue(value))
      && (!applies(value) || FIELDS.every(key => typeof value[key] === 'string' && value[key].trim().length > 0));
  } catch { return false; }
}

function deriveReportedOccurrenceBinding(value, contract = profile.process_contract_version) {
  assert([profile.process_contract_version, 'storylines-process-extraction/2.11.0', 'storylines-process-extraction/2.12.0','storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0', 'storylines-process-extraction/2.16.0'].includes(contract), 'REPORTED_OCCURRENCE_PROFILE_UNSUPPORTED');
  validateReportedOccurrenceValue(CONCEPT, value);
  assert(applies(value) && isReportedOccurrenceComplete(value), 'REPORTED_OCCURRENCE_REQUIRED');
  const sentence = value.reported_result_text, clause = value.reported_result_clause;
  assert.equal(sentence.split(clause).length - 1, 1, 'REPORTED_OCCURRENCE_CLAUSE_AMBIGUOUS');
  assert.equal(clause.split(value.reported_comparison_text).length - 1, 1, 'REPORTED_OCCURRENCE_COMPARISON_AMBIGUOUS');
  const clauseStart = sentence.indexOf(clause);
  const matches = [...clause.matchAll(/(?<![\w.,+\-−])([-+]?[0-9]+(?:\.[0-9]+)?)\s*(?:%|percent\b|per cent\b)(?![\w%])/gi)];
  assert.equal(matches.length, 1, 'REPORTED_OCCURRENCE_PERCENT_AMBIGUOUS');
  const span = (start, quotation) => ({ start_byte: Buffer.byteLength(sentence.slice(0, start)),
    end_byte: Buffer.byteLength(sentence.slice(0, start)) + Buffer.byteLength(quotation), quotation });
  return { version: contract === 'storylines-process-extraction/2.16.0' ? occurrence.PREMIUM_OF_VERSION : ['storylines-process-extraction/2.12.0', 'storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0', 'storylines-process-extraction/2.16.0'].includes(contract) ? occurrence.PARENTHESIS_VERSION : occurrence.VERSION, value_sha256: sha(JSON.stringify(baseValue(value))),
    sentence_sha256: sha(sentence), clause: span(clauseStart, clause),
    percent: span(clauseStart + matches[0].index, matches[0][0]),
    comparison: span(clauseStart + clause.indexOf(value.reported_comparison_text), value.reported_comparison_text) };
}

function verifyReportedOccurrenceSource({ value, source_unit: unit, canonical_bytes: bytes, expected_source: expected,
  process_contract_version: contract = profile.process_contract_version }) {
  assert([profile.process_contract_version, 'storylines-process-extraction/2.11.0', 'storylines-process-extraction/2.12.0','storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0', 'storylines-process-extraction/2.16.0'].includes(contract),
    'REPORTED_OCCURRENCE_PROFILE_UNSUPPORTED');
  const binding = deriveReportedOccurrenceBinding(value, contract);
  assert(Buffer.isBuffer(bytes) && expected && sha(bytes) === expected.canonical_sha256, 'REPORTED_CANONICAL_SOURCE_CHANGED');
  assert(unit.document_id === expected.document_id && unit.source_unit_id === expected.source_unit_id, 'REPORTED_SOURCE_ID_CHANGED');
  const background = expected.selected_background;
  assert(background && Number.isSafeInteger(background.start_byte) && Number.isSafeInteger(background.end_byte)
    && background.start_byte >= 0 && background.end_byte > background.start_byte
    && background.end_byte <= bytes.length && Array.isArray(background.units), 'REPORTED_SELECTED_BACKGROUND_REQUIRED');
  const selected = background.units.filter(row => row.source_unit_id === unit.source_unit_id);
  assert.equal(selected.length, 1, 'REPORTED_SELECTED_UNIT_REQUIRED');
  assert.deepEqual(selected[0], { source_unit_id: unit.source_unit_id, start_byte: unit.start_byte,
    end_byte: unit.end_byte, text_sha256: unit.text_sha256 }, 'REPORTED_SELECTED_UNIT_CHANGED');
  assert(Number.isSafeInteger(unit.start_byte) && Number.isSafeInteger(unit.end_byte)
    && unit.start_byte >= background.start_byte && unit.end_byte <= background.end_byte
    && unit.end_byte > unit.start_byte, 'REPORTED_OUTSIDE_BACKGROUND');
  const textBytes = bytes.subarray(unit.start_byte, unit.end_byte);
  assert.equal(sha(textBytes), unit.text_sha256, 'REPORTED_SOURCE_HASH');
  assert.equal(textBytes.toString(), unit.text, 'REPORTED_SOURCE_TEXT');
  const parenthesised = ['storylines-process-extraction/2.12.0', 'storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0', 'storylines-process-extraction/2.16.0'].includes(contract);
  const premiumOf = contract === 'storylines-process-extraction/2.16.0';
  const checked = (premiumOf ? occurrence.verifyPremiumOfReportedResultOccurrence : parenthesised ? occurrence.verifyParenthesisedReportedResultOccurrence : occurrence.verifyReportedResultOccurrence)({ value: baseValue(value), source_text: unit.text, binding });
  const body = { schema: premiumOf ? 'canonical-reported-result-occurrence-proof/3' : parenthesised ? 'canonical-reported-result-occurrence-proof/2' : 'canonical-reported-result-occurrence-proof/1', scope: 'RESULT_OCCURRENCE_ONLY',
    process_contract_version: contract, document_id: unit.document_id,
    source_unit_id: unit.source_unit_id, canonical_sha256: expected.canonical_sha256,
    selected_background_sha256: sha(JSON.stringify(background)), value_sha256: sha(JSON.stringify(value)),
    sentence_start_byte: unit.start_byte + checked.sentence_start_byte, occurrence: checked,
    semantic_field_audit: 'REQUIRED', human_review: 'NOT_REVIEWED' };
  return { proof_id: contentId('canonical-reported-result-occurrence-proof', body), ...body };
}

module.exports = { REPORTED_OCCURRENCE_PROCESS_PROFILE,
  REPORTED_OCCURRENCE_PROCESS_CONTRACT_VERSION: profile.process_contract_version,
  validateReportedOccurrenceValue, isReportedOccurrenceComplete,
  deriveReportedOccurrenceBinding, verifyReportedOccurrenceSource };
