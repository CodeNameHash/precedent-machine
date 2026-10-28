'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { SOURCE_AUDIT_CONTRACT_VERSION } = require('../lib/storylines/phase1c-candidate-source-audit');
const { compareExtractionAuditFieldOrigins } = require('../lib/storylines/extraction-audit-field-origin-comparison');
function fixture() {
  const role = 'Alice represents Buyer.', current = 'Alice proposed terms.';
  const candidate = { candidate_id: 'synthetic-candidate', source_unit_id: 'current',
    value: { bidder: 'Buyer' }, field_evidence: { bidder: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } },
    evidence: { evidence_span_id: 'primary', verification_state: 'EXACT_UNIQUE_MATCH',
      source_unit_id: 'current', document_id: 'document', start_byte: 100, end_byte: 100 + current.length, quotation: current } };
  const body = { contract_version: SOURCE_AUDIT_CONTRACT_VERSION, target_candidate_ids: [candidate.candidate_id], candidates: [candidate],
    source_units: [{ source_unit_id: 'earlier', document_id: 'document', sequence_index: 0, start_byte: 0, end_byte: role.length, text: role },
      { source_unit_id: 'current', document_id: 'document', sequence_index: 1, start_byte: 100, end_byte: 100 + current.length, text: current }] };
  const batch = { audit_batch_id: contentId('candidate-source-audit-batch', body), ...body };
  const output = { audit_batch_id: batch.audit_batch_id, findings: [{ candidate_id: candidate.candidate_id,
    field_support: [{ json_pointer: '/bidder', origin: 'OTHER_UNIT_CONTEXT', citations: [{ source_unit_id: 'earlier', quotation: role }] }], source_findings: [] }], audit_proposals: [] };
  return { batch, output };
}
function seal(x) {
  const { audit_batch_id, ...body } = x.batch;
  x.batch.audit_batch_id = contentId('candidate-source-audit-batch', body);
  x.output.audit_batch_id = x.batch.audit_batch_id;
  return x;
}
test('checked other-unit support flags current-tag conflict without changing inputs', () => {
  const input = fixture(), before = structuredClone(input);
  const result = compareExtractionAuditFieldOrigins(input);
  assert.equal(result.schema, 'extraction-audit-field-origin-comparison/1');
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].json_pointer, '/bidder');
  assert.equal(result.mismatches[0].field, 'bidder');
  assert.equal(result.mismatches[0].code, 'CURRENT_EVIDENCE_AUDITED_AS_OTHER_UNIT');
  assert.deepEqual(input, before);
  assert.deepEqual(compareExtractionAuditFieldOrigins(input), result);
});
test('extra non-target context candidates do not become comparison targets', () => {
  const x = fixture();
  x.batch.candidates.push({ ...structuredClone(x.batch.candidates[0]), candidate_id: 'reference-only' });
  const result = compareExtractionAuditFieldOrigins(seal(x));
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.skipped.length, 0);
});
test('multi-unit support flags a distinct location disagreement without claiming factual failure', () => {
  const x = fixture(), row = x.output.findings[0].field_support[0];
  row.origin = 'MULTI_UNIT_COMPOSITION';
  row.citations.push({ source_unit_id: 'current', quotation: 'Alice proposed terms.' });
  const result = compareExtractionAuditFieldOrigins(x);
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].code, 'CURRENT_EVIDENCE_AUDITED_AS_MULTI_UNIT');
  assert.deepEqual(result.mismatches[0].audit_source_unit_ids, ['current', 'earlier']);
  assert.equal(result.acceptance_effect, 'NONE');
  row.citations = [row.citations[1]];
  assert.equal(compareExtractionAuditFieldOrigins(x).mismatches.length, 0);
});
test('scalar nested pointers map only to their exact top-level field, including escaped names', () => {
  for (const [field, value, pointer] of [['terms', [{ party: 'Buyer' }], '/terms/0/party'],
    ['party/name~', { label: 'Buyer' }, '/party~1name~0/label']]) {
    const x = fixture(), candidate = x.batch.candidates[0];
    candidate.value = { [field]: value };
    candidate.field_evidence = { [field]: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } };
    x.output.findings[0].field_support[0].json_pointer = pointer;
    const result = compareExtractionAuditFieldOrigins(seal(x));
    assert.equal(result.mismatches.length, 1);
    assert.equal(result.mismatches[0].field, field);
    assert.equal(result.mismatches[0].json_pointer, pointer);
  }
});
test('absent legacy metadata, malformed tags and prior tags do not create mismatches', () => {
  for (const metadata of [undefined, null, {}, { bidder: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: ['bad'] } },
    { bidder: { origin: 'CURRENT_EVIDENCE' } }, { bidder: { origin: 'PRIOR_CONTEXT', evidence_span_ids: ['earlier'] } }]) {
    const x = fixture();
    if (metadata === undefined) delete x.batch.candidates[0].field_evidence;
    else x.batch.candidates[0].field_evidence = metadata;
    assert.equal(compareExtractionAuditFieldOrigins(seal(x)).mismatches.length, 0);
  }
});
test('same-unit and unsupported audit findings do not establish other-unit mismatch', () => {
  for (const unsupported of [false, true]) {
    const x = fixture(), row = x.output.findings[0].field_support[0];
    row.origin = unsupported ? 'UNSUPPORTED' : 'CANDIDATE_QUOTATION';
    row.citations = unsupported ? [] : [{ source_unit_id: 'current', quotation: 'Alice proposed terms.' }];
    assert.equal(compareExtractionAuditFieldOrigins(x).mismatches.length, 0);
  }
});
test('invalid audit pointers, foreign quotes and wrongly labelled locations cannot flag a mismatch', () => {
  for (const mutate of [x => { x.output.findings[0].field_support[0].json_pointer = '/bidder/unknown'; },
    x => { x.output.findings[0].field_support[0].citations[0].quotation = 'not in source'; },
    x => { x.output.findings[0].field_support[0].citations = [{ source_unit_id: 'current', quotation: 'Alice proposed terms.' }]; },
    x => { x.output.findings[0].field_support.push(structuredClone(x.output.findings[0].field_support[0])); }]) {
    const x = fixture(); mutate(x);
    const result = compareExtractionAuditFieldOrigins(x);
    assert.equal(result.mismatches.length, 0);
    assert.equal(result.skipped[0].reason, 'AUDIT_FIELD_SUPPORT_INVALID');
  }
});
test('null and composite reference values do not produce inferred leaf mismatches', () => {
  const x = fixture(), candidate = x.batch.candidates[0];
  candidate.value = { bidder: null }; x.output.findings[0].field_support = [];
  assert.equal(compareExtractionAuditFieldOrigins(seal(x)).mismatches.length, 0);
  candidate.value = { bidder: { kind: 'CANDIDATE', candidate_id: 'other' } };
  x.output.findings[0].field_support = fixture().output.findings[0].field_support;
  const result = compareExtractionAuditFieldOrigins(seal(x));
  assert.equal(result.mismatches.length, 0);
  assert.equal(result.skipped[0].reason, 'NON_SCALAR_OR_UNRESOLVED_POINTER');
});
test('stale batch and duplicate target or source identity refuse', () => {
  const stale = fixture(); stale.batch.candidates[0].value.bidder = 'Changed';
  assert.throws(() => compareExtractionAuditFieldOrigins(stale), /BATCH_CHANGED/);
  for (const mutate of [x => x.batch.candidates.push(structuredClone(x.batch.candidates[0])),
    x => x.batch.source_units.push(structuredClone(x.batch.source_units[0])),
    x => x.batch.target_candidate_ids.push(x.batch.target_candidate_ids[0])]) {
    const x = fixture(); mutate(x);
    assert.throws(() => compareExtractionAuditFieldOrigins(seal(x)), /INPUT_INVALID/);
  }
});
