'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { prepareReviewedEmptyArrayAuditRow: prepare, deriveReviewedEmptyArrayAuditRow: derive } =
  require('../lib/storylines/reviewed-empty-array-audit-row');
function fixture() {
  const text = 'The parties held a conversation.';
  const source = { source_unit_id: 'source:test', document_id: 'document:test', start_byte: 0,
    end_byte: Buffer.byteLength(text), text, text_sha256: createHash('sha256').update(text).digest('hex') };
  const candidate = { candidate_id: 'candidate:test', concept_id: 'contact.event', source_unit_id: source.source_unit_id,
    value: { subject: 'conversation', conditions: [] }, evidence: { quotation: text } };
  const body = { contract_version: 'storylines-candidate-source-audit/1.0.0', target_candidate_ids: [candidate.candidate_id],
    candidates: [candidate], source_units: [source] };
  const batch = { audit_batch_id: contentId('candidate-source-audit-batch', body), ...body };
  const request = { purpose: 'candidate-source-audit', ...batch }; request.request_digest = modelRequestDigest(request);
  const output = { audit_batch_id: batch.audit_batch_id, findings: [{ candidate_id: candidate.candidate_id,
    field_support: [{ json_pointer: '/subject', origin: 'UNSUPPORTED', citations: [] },
      { json_pointer: '/conditions', origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: source.source_unit_id, quotation: text }] }],
    source_findings: [] }], audit_proposals: [] };
  const raw_response = { output };
  return { modelRecord: { status: 'COMPLETED', audit_batch_id: batch.audit_batch_id, request,
    request_digest: request.request_digest, raw_response, response_digest: contentId('model-response', raw_response) },
    currentRecord: { record_ref: { record_id: candidate.candidate_id, concept_id: candidate.concept_id, selected_revision_id: 'revision:test' },
      record: { record_id: candidate.candidate_id, concept_id: candidate.concept_id, selected_revision_id: 'revision:test', value: candidate.value } },
    sourceUnits: [source], canonicalBytes: Buffer.from(text), candidateId: candidate.candidate_id, jsonPointer: '/conditions' };
}
function apply(input, review = prepare(input)) { return derive({ ...input, reviewPacket: review, expectedReviewId: review.review_id }); }
test('separate reviewed derivation preserves original data and substantive failures', () => {
  const input = fixture(), before = JSON.stringify(input), receipt = apply(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(receipt.output.findings[0].field_support.length, 1);
  assert.equal(receipt.output.findings[0].field_support[0].origin, 'UNSUPPORTED');
  assert.equal(receipt.validation.findings[0].evidence_state, 'PARTIAL');
  assert.equal(receipt.original_output.findings[0].field_support.length, 2);
  assert.equal(receipt.eligibility_changed, false); assert.equal(receipt.fact_acceptance, false);
  assert.equal(receipt.provider_calls, 0);
});
test('review binding refuses changed source, output, candidate, revision and re-sealed packet', () => {
  for (const mutate of [x => { x.canonicalBytes[0] = 88; },
    x => { x.canonicalBytes = Buffer.concat([x.canonicalBytes, Buffer.from('Outside cited passage')]); },
    x => { x.modelRecord.raw_response.output.findings[0].field_support[0].origin = 'OTHER_UNIT'; },
    x => { x.currentRecord.record.value.subject = 'Changed'; },
    x => { x.currentRecord.record_ref.selected_revision_id = 'revision:other'; x.currentRecord.record.selected_revision_id = 'revision:other'; },
    x => { x.sourceUnits[0].text += 'Changed'; }]) {
    const input = fixture(), review = prepare(input); mutate(input); assert.throws(() => apply(input, review));
  }
  const input = fixture(), review = prepare(input);
  assert.throws(() => derive({ ...input, reviewPacket: review }));
  review.original_row.citations[0].quotation = 'Changed';
  const { review_id, ...body } = review; review.review_id = contentId(review.schema, body);
  assert.throws(() => apply(input, review));
});
test('repeated exact quotation refuses even with consistent source and request hashes', () => {
  const input = fixture(), source = input.sourceUnits[0];
  source.text += source.text;
  source.end_byte = Buffer.byteLength(source.text);
  source.text_sha256 = createHash('sha256').update(source.text).digest('hex');
  input.canonicalBytes = Buffer.from(source.text);
  const request = input.modelRecord.request;
  const { purpose, request_digest, audit_batch_id, ...body } = request;
  request.audit_batch_id = contentId('candidate-source-audit-batch', body);
  delete request.request_digest;
  request.request_digest = modelRequestDigest(request);
  input.modelRecord.request_digest = request.request_digest;
  input.modelRecord.audit_batch_id = request.audit_batch_id;
  input.modelRecord.raw_response.output.audit_batch_id = request.audit_batch_id;
  input.modelRecord.response_digest = contentId('model-response', input.modelRecord.raw_response);
  assert.throws(() => prepare(input), /CITATION_CHANGED/);
});
test('non-empty values, ambiguous rows and foreign or changed citations refuse', () => {
  for (const mutate of [x => { x.modelRecord.request.candidates[0].value.conditions.push('Real condition'); },
    x => x.modelRecord.raw_response.output.findings[0].field_support.push(structuredClone(x.modelRecord.raw_response.output.findings[0].field_support[1])),
    x => { x.modelRecord.raw_response.output.findings[0].field_support[1].citations[0].source_unit_id = 'foreign'; },
    x => { x.modelRecord.raw_response.output.findings[0].field_support[1].citations[0].quotation = 'Not present'; }]) {
    const input = fixture(); mutate(input);
    input.modelRecord.response_digest = contentId('model-response', input.modelRecord.raw_response);
    assert.throws(() => prepare(input));
  }
});
const packetPath = path.resolve(__dirname, '../.extract-runs/kcs-source10-contact-reviewed-format-case-20261019.json');
test('saved source10 derivation clears only its format row and preserves four other failures', { skip: !fs.existsSync(packetPath) }, () => {
  const packet = JSON.parse(fs.readFileSync(packetPath));
  const saved = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    '../.extract-runs/kcs-candidate-source-review-attempt2-20261019/analysis/candidate-source-audit.json')));
  const modelRecord = Object.values(saved.model_runs).find(row => row.model_run_id === packet.original_audit.model_run_id);
  const canonicalBytes = fs.readFileSync(path.resolve(__dirname,
    '../.extract-runs/continuation-profile210-prompt14-preparation-20261019/kcs-may21/canonical.bin'));
  assert.equal(createHash('sha256').update(canonicalBytes).digest('hex'), packet.canonical_sha256);
  const input = { modelRecord, currentRecord: packet.current_record, sourceUnits: modelRecord.request.source_units,
    canonicalBytes, candidateId: packet.original_candidate.candidate_id, jsonPointer: '/conditions' };
  const receipt = apply(input), id = input.candidateId;
  assert.equal(receipt.validation.findings.find(row => row.candidate_id === id).evidence_state, 'SUPPORTED');
  assert.deepEqual(receipt.validation.findings.filter(row => row.candidate_id !== id),
    receipt.original_validation.findings.filter(row => row.candidate_id !== id));
  assert.equal(receipt.validation.findings.filter(row => row.validation_errors.length).length, 4);
  const snapshot = JSON.parse(fs.readFileSync(path.resolve(__dirname,
    '../.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json')));
  const prior_audit = Object.values(saved.audits).find(row => row.base_analysis_snapshot_id === snapshot.analysis_snapshot_id
    && row.batch_ids.includes(modelRecord.audit_batch_id));
  const reviewPacket = prepare(input);
  const correction = require('../lib/storylines/retained-audit-format-correction').prepareRetainedReviewedEmptyFieldAuditCorrection({
    snapshot, prior_audit, model_run: modelRecord, candidate_id: id,
    revision_id: packet.current_record.record_ref.selected_revision_id,
    reviewed_context: { currentRecord: input.currentRecord, canonicalBytes, jsonPointer: input.jsonPointer,
      reviewPacket, expectedReviewId: reviewPacket.review_id } });
  assert.deepEqual(correction.original_value, correction.proposed_value);
  assert.equal(correction.application, false);
  assert.equal(correction.derivation.validation.findings.filter(row => row.validation_errors.length).length, 4);
});
