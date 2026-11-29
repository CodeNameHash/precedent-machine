'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const profile = require('../lib/storylines/phase2-reported-occurrence-profile');
const api = require('../lib/storylines/reported-occurrence-candidate-disposition');
const sha = value => createHash('sha256').update(value).digest('hex');
function fixture(invalid = false) {
  const first = 'The offer represented a 22% premium to the closing price';
  const second = 'a 20.5% premium to the trailing VWAP';
  const text = `${first} and ${second} and included a dividend.`;
  const value = { calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
    result_amount: invalid ? '20.5' : '22', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
    reported_result_text: text, reported_result_clause: invalid ? second : first,
    reported_comparison_text: invalid ? 'the trailing VWAP' : 'the closing price' };
  const unit = { document_id: 'document', source_unit_id: 'unit', start_byte: 0, end_byte: Buffer.byteLength(text),
    text, text_sha256: sha(text) };
  const raw = { concept_id: 'process.consideration_calculation', value, quotation: text,
    field_evidence: Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  const body = { concept_id: raw.concept_id, value, document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    evidence: verifyQuotation(unit, text), producer_model_run_id: 'original-model',
    extraction_profile_id: profile.REPORTED_OCCURRENCE_PROCESS_PROFILE.profile_id,
    extraction_profile_version: '2.10.0', field_evidence: raw.field_evidence };
  return { version: api.VERSION, mode: 'DEVELOPMENT', raw_proposal: raw,
    candidate: { candidate_id: contentId('candidate', body), ...body, review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF' },
    source_unit: unit, canonical_bytes: Buffer.from(text), expected_source: { document_id: unit.document_id,
      source_unit_id: unit.source_unit_id, canonical_sha256: sha(text), selected_background: { start_byte: 0,
        end_byte: unit.end_byte, units: [{ source_unit_id: unit.source_unit_id, start_byte: 0,
          end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] } } };
}
test('separate processing retains mixed values and original producer, without changing strict 2.10 failure', () => {
  const valid = fixture(), invalid = fixture(true), before = structuredClone([valid.candidate, invalid.candidate]);
  const proposal = { concept_id: 'bid.proposal', value: { consideration: '$75.75 plus dividend' } };
  const original = structuredClone(proposal);
  const results = [proposal, ...[valid, invalid].map(api.prepareReportedOccurrenceDisposition)];
  assert.deepEqual(results[0], original);
  assert.equal(results[1].state, 'NUMERIC_OCCURRENCE_VERIFIED');
  assert.equal(results[1].candidate.reported_result_proof.semantic_field_audit, 'REQUIRED');
  assert.equal(results[2].state, 'PROOF_REVIEW_REQUIRED');
  assert.equal(results[2].failure, 'REPORTED_OCCURRENCE_NEXT_CLAUSE');
  assert.equal(results[2].candidate.disposition, 'review_queue');
  assert(!Object.hasOwn(results[2].candidate, 'reported_result_proof'));
  for (const [index, input] of [valid, invalid].entries()) {
    assert.deepEqual(input.candidate, before[index]);
    assert.deepEqual(results[index + 1].candidate.value, input.candidate.value);
    assert.deepEqual(results[index + 1].candidate.evidence, input.candidate.evidence);
    assert.deepEqual(results[index + 1].raw_proposal, input.raw_proposal);
    assert.equal(results[index + 1].candidate.candidate_id, input.candidate.candidate_id);
  }
  assert.throws(() => profile.verifyReportedOccurrenceSource({ ...invalid, value: invalid.candidate.value }), /NEXT_CLAUSE/);
});
test('semantic audit cannot remove a rederived numeric hold, including cold receipt replay', () => {
  const input = fixture(true), decision = api.prepareReportedOccurrenceDisposition(input);
  const cold = JSON.parse(JSON.stringify(decision));
  const hold = api.reportedOccurrenceDispositionHold({ ...input, decision: cold,
    semantic_audit: { field_support: 'SUPPORTED', concept: 'SUPPORTED' } });
  assert.equal(hold.state, 'UNRESOLVED');
  assert.equal(hold.independent_of_semantic_audit, true);
  cold.candidate.disposition = 'resolved';
  assert.throws(() => api.reportedOccurrenceDispositionHold({ ...input, decision: cold }), /DISPOSITION_CHANGED/);
});
test('source/context integrity failures win over candidate-local failures', () => {
  for (const mutate of [x => { x.canonical_bytes = Buffer.from('wrong'); },
    x => { delete x.expected_source; }, x => { x.source_unit.source_unit_id = 'foreign'; },
    x => { x.expected_source.selected_background.units = []; },
    x => { x.source_unit.start_byte++; }, x => { x.mode = 'PRODUCTION'; },
    x => { x.version = 'unknown'; }, x => { x.raw_proposal.value = { changed: true }; },
    x => { x.candidate.review_state = 'ACCEPTED'; }]) {
    const input = fixture(true); mutate(input);
    assert.throws(() => api.prepareReportedOccurrenceDisposition(input));
  }
});
test('malformed provenance is not converted into a proof review', () => {
  const input = fixture(true); input.raw_proposal.field_evidence.subject.origin = 'INVENTED';
  const { candidate_id, review_state, disposition, disposition_reason, ...body } = input.candidate;
  input.candidate.candidate_id = contentId('candidate', body);
  assert.throws(() => api.prepareReportedOccurrenceDisposition(input), /FIELD_EVIDENCE_INVALID/);
});
test('unknown and untyped errors propagate, even when their text resembles a local failure', () => {
  const original = profile.verifyReportedOccurrenceSource;
  try {
    for (const error of [new Error('REPORTED_OCCURRENCE_NEXT_CLAUSE'),
      new assert.AssertionError({ message: 'UNEXPECTED_IMPLEMENTATION_FAILURE' }),
      new assert.AssertionError({ message: 'REPORTED_OCCURRENCE_RANGE' })]) {
      profile.verifyReportedOccurrenceSource = () => { throw error; };
      assert.throws(() => api.prepareReportedOccurrenceDisposition(fixture(true)), caught => caught === error);
    }
  } finally { profile.verifyReportedOccurrenceSource = original; }
});
test('typed amount disagreement retains its stable code, not an assertion dump', () => {
  const input = fixture(); input.raw_proposal.value.result_amount = '23';
  const { candidate_id, review_state, disposition, disposition_reason, ...body } = input.candidate;
  input.candidate.candidate_id = contentId('candidate', body);
  const decision = api.prepareReportedOccurrenceDisposition(input);
  assert.equal(decision.failure, 'REPORTED_AMOUNT_MISMATCH');
  assert.equal(decision.candidate.disposition_reason, 'REPORTED_OCCURRENCE_UNVERIFIED:REPORTED_AMOUNT_MISMATCH');
  assert(!Object.hasOwn(decision.candidate, 'reported_result_proof'));
});
