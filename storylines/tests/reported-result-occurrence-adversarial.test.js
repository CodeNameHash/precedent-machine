'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const api = require('../lib/storylines/phase2-reported-occurrence-profile');
const occurrence = require('../lib/storylines/reported-result-occurrence');
const sha = value => createHash('sha256').update(value).digest('hex');
test('2.9 profile retains the exact identity captured in the pre-2.10 Tiffany diagnostic', () => {
  const old = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
  assert.equal(sha(JSON.stringify(old)), 'c2ad39e1f364681709396773dd23d670adb542b0cae59476c2dfbb586b7ae510');
});
function fixture() {
  const clause = 'The proposal represented approximately 19% premium to the closing price on May 6, 2021';
  const text = `${clause} and a 19% premium to the trailing 90-day VWAP.`;
  const value = { calculation_kind: 'PREMIUM', subject: 'Premium to closing price', inputs: [], formula: null,
    result_amount: '19', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
    reported_result_text: text, reported_result_clause: clause,
    reported_comparison_text: 'the closing price on May 6, 2021' };
  const unit = { document_id: 'document', source_unit_id: 'unit', start_byte: 0,
    end_byte: Buffer.byteLength(text), text, text_sha256: sha(text) };
  const expected = { document_id: 'document', source_unit_id: 'unit', canonical_sha256: sha(text),
    selected_background: { start_byte: 0, end_byte: unit.end_byte, units: [{ source_unit_id: 'unit',
      start_byte: 0, end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] } };
  return { value, source_unit: unit, canonical_bytes: Buffer.from(text), expected_source: expected };
}
test('wrong semantic subject and basis cannot gain semantic support from rederived numeric proof', () => {
  const x = fixture(), original = api.verifyReportedOccurrenceSource(x);
  x.value.subject = 'Premium to another company, based on its September 21 closing price';
  const proof = api.verifyReportedOccurrenceSource(x);
  assert.notEqual(proof.proof_id, original.proof_id);
  assert.equal(proof.scope, 'RESULT_OCCURRENCE_ONLY');
  assert.equal(proof.semantic_field_audit, 'REQUIRED');
  assert.equal(proof.human_review, 'NOT_REVIEWED');
  for (const key of ['supported', 'subject_verified', 'basis_verified', 'accepted']) assert.equal(Object.hasOwn(proof, key), false);
  assert.match(proof.occurrence.clause.quotation, /approximately/);
});
test('complete clause rebinding selects the other repeated number but never preserves the old proof identity', () => {
  const x = fixture(), first = api.verifyReportedOccurrenceSource(x), oldBinding = api.deriveReportedOccurrenceBinding(x.value);
  x.value.reported_result_clause = 'a 19% premium to the trailing 90-day VWAP.';
  x.value.reported_comparison_text = 'the trailing 90-day VWAP.';
  const second = api.verifyReportedOccurrenceSource(x);
  assert.notEqual(second.proof_id, first.proof_id);
  assert.notDeepEqual(second.occurrence.percent, first.occurrence.percent);
  const { reported_result_clause, reported_comparison_text, ...base } = x.value;
  base.result_amount = '20';
  assert.throws(() => occurrence.verifyReportedResultOccurrence({ value: base, source_text: x.source_unit.text,
    binding: oldBinding }), /REPORTED_OCCURRENCE_VALUE/);
});
test('cropped approximation, comparison date, foreign unit and changed canonical bytes refuse', () => {
  for (const mutate of [
    x => { x.value.reported_result_clause = x.value.reported_result_clause.replace(/^.*approximately /, ''); },
    x => { x.value.reported_comparison_text = 'the closing price'; },
    x => { x.value.reported_result_clause = x.value.reported_result_clause.replace(' on May 6, 2021', ''); },
    x => { x.source_unit.source_unit_id = 'foreign'; },
    x => { x.expected_source.selected_background.units = []; },
    x => { x.canonical_bytes = Buffer.from(x.source_unit.text.replace('approximately ', '')); }
  ]) { const x = fixture(); mutate(x); assert.throws(() => api.verifyReportedOccurrenceSource(x)); }
});
test('conjunction cannot crop the rest of a comparison date', () => {
  const x = fixture();
  x.value.reported_result_text = 'The proposal represented approximately 19% premium to the closing price on May 6 and May 7.';
  x.value.reported_result_clause = x.value.reported_result_text.split(' and ')[0];
  x.value.reported_comparison_text = 'the closing price on May 6';
  const binding = api.deriveReportedOccurrenceBinding(x.value);
  const { reported_result_clause, reported_comparison_text, ...base } = x.value;
  assert.throws(() => occurrence.verifyReportedResultOccurrence({ value: base, source_text: base.reported_result_text, binding }),
    /REPORTED_OCCURRENCE_NEXT_CLAUSE/);
});

function auditFixture() {
  const audit = require('../lib/storylines/phase1c-candidate-source-audit');
  const { contentId } = require('../lib/storylines/phase0-analysis');
  const { value, source_unit } = fixture(), profile = api.REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object'
    ? Object.fromEntries(Object.keys(x).sort().map(key => [key, stable(x[key])])) : x;
  const binding = { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version, occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: sha(JSON.stringify(stable(profile.concepts))) };
  const candidate = { candidate_id: 'synthetic-premium', concept_id: 'process.consideration_calculation',
    source_unit_id: source_unit.source_unit_id, value, evidence: { evidence_span_id: 'primary',
      verification_state: 'EXACT_UNIQUE_MATCH', ...source_unit, quotation: source_unit.text } };
  const body = { contract_version: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,
    target_process_profile_binding: binding, candidates: [candidate], target_candidate_ids: [candidate.candidate_id],
    source_units: [{ ...source_unit, sequence_index: 0 }] };
  const batch = { audit_batch_id: contentId('candidate-source-audit-batch', body), ...body };
  const citations = [{ source_unit_id: source_unit.source_unit_id, quotation: source_unit.text }];
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: binding,
    findings: [{ candidate_id: candidate.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(value).map(json_pointer => ({ json_pointer,
        origin: 'CANDIDATE_QUOTATION', citations: structuredClone(citations) })), source_findings: [],
      concept_fit: { state: 'SUPPORTED', reason: 'Synthetic schema test, not a source review.', citations } }], audit_proposals: [] };
  return { audit, batch, output };
}
test('2.10 audit requires exact clause, comparison and subject support rows, independently of numeric proof', () => {
  for (const pointer of ['/reported_result_clause', '/reported_comparison_text', '/subject']) {
    const { audit, batch, output } = auditFixture();
    assert(audit.candidateSourceAuditValuePointers(batch.candidates[0].value).includes(pointer));
    assert.equal(audit.validateCandidateSourceAuditOutput({ batch, output }).findings[0].evidence_state, 'SUPPORTED');
    output.findings[0].field_support = output.findings[0].field_support.filter(row => row.json_pointer !== pointer);
    const checked = audit.validateCandidateSourceAuditOutput({ batch, output }).findings[0];
    assert(checked.validation_errors.includes('FIELD_SUPPORT_INCOMPLETE'));
    assert.notEqual(checked.evidence_state, 'SUPPORTED');
  }
});
test('wrong comparison pointer cannot replace the required row, and unsupported comparison remains partial', () => {
  const { audit, batch, output } = auditFixture();
  const row = output.findings[0].field_support.find(row => row.json_pointer === '/reported_comparison_text');
  row.json_pointer = '/reported_comparison_basis';
  const wrong = audit.validateCandidateSourceAuditOutput({ batch, output }).findings[0];
  assert(wrong.validation_errors.includes('FIELD_SUPPORT_INVALID'));
  assert(wrong.validation_errors.includes('FIELD_SUPPORT_INCOMPLETE'));
  assert.notEqual(wrong.evidence_state, 'SUPPORTED');
  row.json_pointer = '/reported_comparison_text'; row.origin = 'UNSUPPORTED'; row.citations = [];
  const unsupported = audit.validateCandidateSourceAuditOutput({ batch, output }).findings[0];
  assert.equal(unsupported.evidence_state, 'PARTIAL');
  assert.equal(unsupported.field_support.find(item => item.json_pointer === row.json_pointer).origin, 'UNSUPPORTED');
});
