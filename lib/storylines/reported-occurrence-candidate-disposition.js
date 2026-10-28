'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const occurrence = require('./phase2-reported-occurrence-profile');
const VERSION = 'reported-occurrence-candidate-disposition/1';
const LOCAL_FAILURES = Object.freeze([
  'REPORTED_OCCURRENCE_CLAUSE_AMBIGUOUS', 'REPORTED_OCCURRENCE_COMPARISON_AMBIGUOUS',
  'REPORTED_OCCURRENCE_PERCENT_AMBIGUOUS', 'REPORTED_FULL_UNIQUE_SENTENCE_REQUIRED',
  'REPORTED_SENTENCE_END_REQUIRED', 'REPORTED_OCCURRENCE_CLAUSE_START',
  'REPORTED_OCCURRENCE_CLAUSE_END', 'REPORTED_OCCURRENCE_NEXT_CLAUSE',
  'REPORTED_OCCURRENCE_CONTAINMENT', 'REPORTED_AMOUNT_MISMATCH',
  'REPORTED_OCCURRENCE_COMPARISON', 'REPORTED_OCCURRENCE_COMPARISON_END',
  'REPORTED_FORMULA_NOT_DISCLOSED'
]);
const sha = value => createHash('sha256').update(value).digest('hex');

function prepareReportedOccurrenceDisposition(input) {
  const { version, mode, candidate, raw_proposal: raw, source_unit: unit,
    canonical_bytes: bytes, expected_source: expected } = input;
  assert.equal(version, VERSION); assert.equal(mode, 'DEVELOPMENT');
  assert(Buffer.isBuffer(bytes) && expected, 'REPORTED_DISPOSITION_CONTEXT_REQUIRED');
  assert.equal(sha(bytes), expected.canonical_sha256, 'REPORTED_CANONICAL_SOURCE_CHANGED');
  assert.equal(unit.document_id, expected.document_id); assert.equal(unit.source_unit_id, expected.source_unit_id);
  const background = expected.selected_background;
  assert(background && Number.isSafeInteger(background.start_byte) && Number.isSafeInteger(background.end_byte)
    && background.start_byte >= 0 && background.end_byte <= bytes.length
    && background.end_byte > background.start_byte && Array.isArray(background.units));
  assert(Number.isSafeInteger(unit.start_byte) && Number.isSafeInteger(unit.end_byte)
    && unit.start_byte >= background.start_byte && unit.end_byte <= background.end_byte && unit.end_byte > unit.start_byte);
  assert.deepEqual(background.units.filter(row => row.source_unit_id === unit.source_unit_id),
    [Object.fromEntries(['source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, unit[key]]))]);
  const selected = bytes.subarray(unit.start_byte, unit.end_byte);
  assert.equal(sha(selected), unit.text_sha256); assert.equal(selected.toString(), unit.text);
  assert.equal(candidate.review_state, 'PROPOSED');
  assert(['resolved', 'review_queue'].includes(candidate.disposition));
  assert(!Object.hasOwn(candidate, 'reported_result_proof'));
  assert.equal(candidate.extraction_profile_id, occurrence.REPORTED_OCCURRENCE_PROCESS_PROFILE.profile_id);
  assert(['2.10.0', '2.11.0', '2.12.0', '2.13.0', '2.14.0', '2.16.0'].includes(candidate.extraction_profile_version));
  assert.equal(raw.concept_id, candidate.concept_id); assert.deepEqual(raw.value, candidate.value);
  assert.deepEqual(raw.field_evidence, candidate.field_evidence);
  require('./phase1a-candidate-exclusion').assertCandidateProposalProvenance({ proposal: raw,
    context_packet: input.context_packet || null });
  assert.equal(candidate.document_id, unit.document_id); assert.equal(candidate.source_unit_id, unit.source_unit_id);
  assert.deepEqual(candidate.evidence, verifyQuotation(unit, raw.quotation));
  assert.equal(candidate.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
    'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence']
    .map(key => [key, candidate[key]]));
  assert.equal(candidate.candidate_id, contentId('candidate', identity));
  assert.equal(candidate.concept_id, 'process.consideration_calculation');
  assert(occurrence.isReportedOccurrenceComplete(candidate.value), 'REPORTED_OCCURRENCE_REQUIRED');
  const result = structuredClone(candidate);
  let failure = null;
  try {
    result.reported_result_proof = occurrence.verifyReportedOccurrenceSource({ value: candidate.value,
      source_unit: unit, canonical_bytes: bytes, expected_source: expected,
      process_contract_version: 'storylines-process-extraction/' + candidate.extraction_profile_version });
  } catch (error) {
    const code = error instanceof assert.AssertionError ? error.message.split('\n\n')[0] : null;
    const parenthesisFailure = ['2.12.0', '2.13.0', '2.14.0', '2.16.0'].includes(candidate.extraction_profile_version)
      && ['REPORTED_OCCURRENCE_PARENTHESIS_DEPTH', 'REPORTED_OCCURRENCE_PARENTHESIS_BALANCE',
        'REPORTED_OCCURRENCE_PARENTHESIS_END'].includes(code);
    if (!LOCAL_FAILURES.includes(code) && !parenthesisFailure) throw error;
    failure = code;
    result.disposition = 'review_queue';
    result.disposition_reason = `REPORTED_OCCURRENCE_UNVERIFIED:${failure}`;
  }
  const body = { version: VERSION, mode: 'DEVELOPMENT', original_candidate: structuredClone(candidate),
    raw_proposal: structuredClone(raw), candidate: result, canonical_sha256: sha(bytes),
    source_unit_id: unit.source_unit_id, source_unit_text_sha256: unit.text_sha256,
    state: failure ? 'PROOF_REVIEW_REQUIRED' : 'NUMERIC_OCCURRENCE_VERIFIED', failure,
    semantic_field_audit: 'REQUIRED', human_review: 'NOT_REVIEWED', acceptance: false };
  return { decision_id: contentId('reported-occurrence-candidate-disposition', body), ...body };
}

function reportedOccurrenceDispositionHold({ decision, ...input }) {
  const rebuilt = prepareReportedOccurrenceDisposition(input);
  assert.deepEqual(decision, rebuilt, 'REPORTED_DISPOSITION_CHANGED');
  return rebuilt.state === 'PROOF_REVIEW_REQUIRED'
    ? { code: rebuilt.candidate.disposition_reason, candidate_id: rebuilt.candidate.candidate_id,
      state: 'UNRESOLVED', independent_of_semantic_audit: true } : null;
}

module.exports = { VERSION, LOCAL_FAILURES, prepareReportedOccurrenceDisposition, reportedOccurrenceDispositionHold };
