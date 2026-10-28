'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { assertRepairPlainData } = require('./extraction-response-repair');
const { validateCandidateSourceAuditOutput } = require('./phase1c-candidate-source-audit');
const VERSION = 'reviewed-empty-array-audit-row/1';
const sha = value => createHash('sha256').update(value).digest('hex');

function inspect({ modelRecord, currentRecord, sourceUnits, canonicalBytes, candidateId, jsonPointer }) {
  assertRepairPlainData({ modelRecord, currentRecord, sourceUnits, candidateId, jsonPointer });
  assert(Buffer.isBuffer(canonicalBytes), 'REVIEWED_EMPTY_ARRAY_CANONICAL_REQUIRED');
  assert.equal(modelRecord.status, 'COMPLETED');
  const request = modelRecord.request;
  assert.equal(modelRecord.request_digest, modelRequestDigest(request), 'REVIEWED_EMPTY_ARRAY_REQUEST_CHANGED');
  assert.equal(request.request_digest, modelRecord.request_digest);
  assert.equal(modelRecord.response_digest, contentId('model-response', modelRecord.raw_response),
    'REVIEWED_EMPTY_ARRAY_RESPONSE_CHANGED');
  const { purpose, source_audit_profile, prompt, base_analysis_snapshot_id,
    base_analysis_snapshot_digest, target_scope, request_digest, ...batch } = request;
  const { audit_batch_id, ...body } = batch;
  assert.equal(audit_batch_id, contentId('candidate-source-audit-batch', body), 'REVIEWED_EMPTY_ARRAY_BATCH_CHANGED');
  assert.equal(modelRecord.audit_batch_id, audit_batch_id);
  assert.deepEqual(sourceUnits, batch.source_units, 'REVIEWED_EMPTY_ARRAY_SOURCES_CHANGED');
  assert.equal(new Set(sourceUnits.map(unit => unit.source_unit_id)).size, sourceUnits.length);
  for (const unit of sourceUnits) {
    assert(Number.isSafeInteger(unit.start_byte) && Number.isSafeInteger(unit.end_byte)
      && unit.start_byte >= 0 && unit.end_byte > unit.start_byte && unit.end_byte <= canonicalBytes.length);
    const bytes = canonicalBytes.subarray(unit.start_byte, unit.end_byte);
    assert.equal(bytes.toString('utf8'), unit.text, 'REVIEWED_EMPTY_ARRAY_SOURCE_CHANGED');
    assert.equal(sha(bytes), unit.text_sha256, 'REVIEWED_EMPTY_ARRAY_SOURCE_CHANGED');
  }
  assert.equal(new Set(batch.candidates.map(candidate => candidate.candidate_id)).size, batch.candidates.length);
  const candidate = batch.candidates.find(row => row.candidate_id === candidateId);
  assert(candidate, 'REVIEWED_EMPTY_ARRAY_CANDIDATE_REQUIRED');
  assert.equal(currentRecord.record_ref.record_id, candidateId);
  assert.equal(currentRecord.record.record_id, candidateId);
  assert.equal(currentRecord.record.concept_id, candidate.concept_id);
  assert.equal(currentRecord.record_ref.concept_id, candidate.concept_id);
  assert.equal(currentRecord.record_ref.selected_revision_id, currentRecord.record.selected_revision_id);
  assert.equal(typeof currentRecord.record.selected_revision_id, 'string');
  assert.deepEqual(currentRecord.record.value, candidate.value, 'REVIEWED_EMPTY_ARRAY_CURRENT_VALUE_CHANGED');
  assert(/^\/[a-z_]+$/.test(jsonPointer), 'REVIEWED_EMPTY_ARRAY_POINTER_INVALID');
  assert.deepEqual(candidate.value[jsonPointer.slice(1)], [], 'REVIEWED_EMPTY_ARRAY_VALUE_NOT_EMPTY');
  const output = modelRecord.raw_response.output;
  assert.equal(output.audit_batch_id, audit_batch_id);
  assert.equal(new Set(output.findings.map(row => row.candidate_id)).size, output.findings.length);
  const findingIndex = output.findings.findIndex(row => row.candidate_id === candidateId);
  assert(findingIndex >= 0);
  const finding = output.findings[findingIndex];
  const rows = finding.field_support.map((row, index) => ({ row, index }))
    .filter(item => item.row.json_pointer === jsonPointer);
  assert.equal(rows.length, 1, 'REVIEWED_EMPTY_ARRAY_ROW_AMBIGUOUS');
  const { row, index: rowIndex } = rows[0];
  assert.deepEqual(Object.keys(row).sort(), ['citations', 'json_pointer', 'origin']);
  assert(['CANDIDATE_QUOTATION', 'SAME_UNIT_CONTEXT'].includes(row.origin), 'REVIEWED_EMPTY_ARRAY_ORIGIN_REFUSED');
  assert(Array.isArray(row.citations) && row.citations.length > 0);
  for (const citation of row.citations) {
    assert.deepEqual(Object.keys(citation).sort(), ['quotation', 'source_unit_id']);
    assert.equal(citation.source_unit_id, candidate.source_unit_id, 'REVIEWED_EMPTY_ARRAY_FOREIGN_CITATION');
    const source = sourceUnits.find(unit => unit.source_unit_id === citation.source_unit_id);
    assert(source && typeof citation.quotation === 'string' && citation.quotation.length > 0);
    const first = source.text.indexOf(citation.quotation);
    assert(first >= 0 && source.text.indexOf(citation.quotation, first + 1) < 0,
      'REVIEWED_EMPTY_ARRAY_CITATION_CHANGED');
    if (row.origin === 'CANDIDATE_QUOTATION') assert(candidate.evidence.quotation.includes(citation.quotation));
  }
  return { batch, output, candidate, row, findingIndex, rowIndex };
}

function prepareReviewedEmptyArrayAuditRow(input) {
  const checked = inspect(input);
  const body = { schema: VERSION, model_record_id: contentId('reviewed-audit-original-model', input.modelRecord),
    audit_batch_id: checked.batch.audit_batch_id,
    original_output_id: contentId('source-audit-original-output', checked.output),
    current_record_id: contentId('reviewed-audit-current-record', input.currentRecord),
    canonical_sha256: sha(input.canonicalBytes), source_units: structuredClone(input.sourceUnits),
    candidate_id: input.candidateId, candidate: structuredClone(checked.candidate),
    selected_revision_id: input.currentRecord.record_ref.selected_revision_id,
    json_pointer: input.jsonPointer, original_row: structuredClone(checked.row),
    row_path: `/findings/${checked.findingIndex}/field_support/${checked.rowIndex}`,
    operation: 'REMOVE_REVIEWED_CITED_EMPTY_ARRAY_SUPPORT_ROW',
    semantic_value_changes: false, source_review: 'REQUIRED', provider_calls: 0,
    fact_acceptance: false, human_acceptance: false, publication: false };
  return { review_id: contentId(VERSION, body), ...body };
}

function deriveReviewedEmptyArrayAuditRow({ reviewPacket, expectedReviewId, ...input }) {
  assert.equal(typeof expectedReviewId, 'string', 'REVIEWED_EMPTY_ARRAY_REVIEW_REQUIRED');
  const expected = prepareReviewedEmptyArrayAuditRow(input);
  assert.equal(expected.review_id, expectedReviewId, 'REVIEWED_EMPTY_ARRAY_REVIEW_CHANGED');
  assert.deepEqual(reviewPacket, expected, 'REVIEWED_EMPTY_ARRAY_REVIEW_CHANGED');
  const { batch, output, findingIndex, rowIndex } = inspect(input);
  const derived = structuredClone(output);
  derived.findings[findingIndex].field_support.splice(rowIndex, 1);
  const body = { schema: VERSION, review_id: expectedReviewId, review_packet: expected,
    original_output: structuredClone(output), output: derived,
    original_validation: validateCandidateSourceAuditOutput({ batch, output }),
    validation: validateCandidateSourceAuditOutput({ batch, output: derived }),
    provider_calls: 0, semantic_value_changes: false, source_review: 'REQUIRED',
    eligibility_changed: false, fact_acceptance: false, human_acceptance: false, publication: false };
  return { derivation_id: contentId('reviewed-empty-array-audit-derivation', body), ...body };
}

module.exports = { VERSION, prepareReviewedEmptyArrayAuditRow, deriveReviewedEmptyArrayAuditRow };
