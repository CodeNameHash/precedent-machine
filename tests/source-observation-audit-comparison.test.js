'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createCompletedModelRunRecord } = require('../lib/storylines/phase1a-analysis');
const { SOURCE_AUDIT_CONTRACT_VERSION, CANDIDATE_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { compareSourceObservationsToAudit } = require('../lib/storylines/source-observation-audit-comparison');
const id = kind => contentId(kind, { fixture: kind });
const hash = text => createHash('sha256').update(text).digest('hex');
function fixture() {
  const source = { source_unit_id: id('source-unit'), document_id: id('document'),
    sequence_index: 0, start_byte: 0, end_byte: 21, text: 'Alice proposed terms.' };
  const candidate = { candidate_id: id('candidate'), source_unit_id: source.source_unit_id,
    producer_model_run_id: id('model-run'), value: { bidder: 'Alice' },
    evidence: { evidence_span_id: id('evidence-span'), verification_state: 'EXACT_UNIQUE_MATCH',
      source_unit_id: source.source_unit_id, document_id: source.document_id,
      start_byte: 0, end_byte: 21, quotation: source.text } };
  const snapshotBody = { analysis_run_id: id('analysis-run'), candidates: [candidate], source_units: [source],
    section_manifest: { units: [{ source_unit_id: source.source_unit_id, sequence_index: 0 }] } };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const body = { contract_version: SOURCE_AUDIT_CONTRACT_VERSION,
    profile_id: CANDIDATE_SOURCE_AUDIT_PROFILE.profile_id, profile_version: CANDIDATE_SOURCE_AUDIT_PROFILE.version,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    target_candidate_ids: [candidate.candidate_id], candidates: [candidate], source_units: [source] };
  const batch = { audit_batch_id: contentId('candidate-source-audit-batch', body), ...body };
  const output = { audit_batch_id: batch.audit_batch_id, findings: [{
    candidate_id: candidate.candidate_id, field_support: [{ json_pointer: '/bidder',
      origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: source.source_unit_id, quotation: source.text }] }],
    source_findings: [] }], audit_proposals: [] };
  return { snapshot, sourceUnits: [source], modelRuns: [], referencePointerMode: 'atomic',
    auditProfile: CANDIDATE_SOURCE_AUDIT_PROFILE,
    auditResults: [{ batch, output }],
    observations: { schema: 'independent-source-observations/1', analysis_run_id: snapshot.analysis_run_id,
      observations: [{ candidate_id: candidate.candidate_id, source_unit_id: source.source_unit_id,
        quotation_sha256: hash(source.text), field_pointer: '/bidder',
        classification: 'POSSIBLE_ERROR', observed_text: 'Alice', expected_audit_behaviour: 'Review attribution.' }] } };
}
test('exact pointer match preserves both views without claiming semantic agreement', () => {
  const input = fixture(), before = structuredClone(input), result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].pointers[0].identity_match, 'EXACT');
  assert.equal(result.rows[0].semantic_equivalence, 'NOT_ASSESSED');
  assert.equal(result.acceptance_effect, 'NONE');
  assert.deepEqual(result.rows[0].observation, input.observations.observations[0]);
  assert.deepEqual(input, before);
  assert.deepEqual(compareSourceObservationsToAudit(input), result);
});
test('missing pointers and absent candidates need review, not inferred audit errors', () => {
  const input = fixture();
  input.observations.observations[0].field_pointer = '/missing';
  let result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].pointers[0].identity_match, 'UNMATCHED');
  assert.equal(result.rows[0].review_state, 'NEEDS_REVIEW');
  input.observations.observations[0].candidate_id = contentId('candidate', 'absent');
  result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].candidate_state, 'ORPHAN_OBSERVATION');
  assert.equal(result.orphan_findings.length, 1);
});
test('multiple saved assessments remain ambiguous and preserve all original findings', () => {
  const input = fixture();
  input.auditResults.push(structuredClone(input.auditResults[0]));
  const result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].pointers[0].identity_match, 'AMBIGUOUS');
  assert.equal(result.rows[0].findings.length, 2);
  assert.equal(result.saved_results.length, 2);
});
test('invalid audit leaf is retained with its validation errors, not a successful match', () => {
  const input = fixture();
  input.auditResults[0].output.findings[0].field_support[0].citations[0].quotation = 'Foreign text';
  const result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].pointers[0].identity_match, 'UNMATCHED');
  assert.ok(result.rows[0].findings[0].finding.validation_errors.length);
  assert.equal(result.saved_results[0].original_output.findings[0].field_support[0].citations[0].quotation, 'Foreign text');
});
function independent(input) {
  const original = input.observations.observations[0];
  input.observations.schema = 'independent-pre-audit-source-observations/1';
  const model = createCompletedModelRunRecord({ analysis_run_id: input.snapshot.analysis_run_id,
    purpose: 'source-unit-extraction', request: { purpose: 'source-unit-extraction' },
    response: { provider: 'synthetic', model: 'synthetic', parameters: {}, output: {},
      usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0 } },
    prompt_template_digest: 'fixture', extraction_profile_version: 'fixture', source_unit_digest: 'fixture',
    started_at_ms: 1, completed_at_ms: 2 });
  input.modelRuns = [model];
  input.snapshot.candidates[0].producer_model_run_id = model.model_run_id;
  const { analysis_snapshot_id, ...snapshotBody } = input.snapshot;
  input.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshotBody);
  const batch = input.auditResults[0].batch;
  batch.analysis_snapshot_id = input.snapshot.analysis_snapshot_id;
  const { audit_batch_id, ...batchBody } = batch;
  batch.audit_batch_id = contentId('candidate-source-audit-batch', batchBody);
  input.auditResults[0].output.audit_batch_id = batch.audit_batch_id;
  input.observations.observations = [{ candidate_id: original.candidate_id, source_unit_id: original.source_unit_id,
    sequence_index: 0, source_sha256: hash(input.sourceUnits[0].text),
    producer_model_run_id: model.model_run_id, request_digest: model.request_digest, response_digest: model.response_digest,
    json_pointers: ['/bidder'], issue_kind: 'POSSIBLE_ERROR', observed_text: 'Alice', expected_review: 'Check attribution.' }];
  return input;
}
test('independent oracle binds source bytes, sequence and original producer records', () => {
  assert.equal(compareSourceObservationsToAudit(independent(fixture())).rows[0].pointers[0].identity_match, 'EXACT');
  for (const [key, value] of [['source_sha256', 'a'.repeat(64)], ['sequence_index', 1],
    ['request_digest', contentId('model-request', 'wrong')], ['response_digest', contentId('model-response', 'wrong')],
    ['producer_model_run_id', contentId('model-run', 'wrong')]]) {
    const input = independent(fixture());
    input.observations.observations[0][key] = value;
    assert.throws(() => compareSourceObservationsToAudit(input), /SOURCE_MISMATCH|PRODUCER_MISMATCH/);
  }
});
test('malformed identities, pointers, changed source and stale batch refuse', () => {
  for (const mutate of [
    x => { x.observations.observations[0].candidate_id = 'bad'; },
    x => { x.observations.observations[0].source_unit_id = contentId('source-unit', 'foreign'); },
    x => { x.observations.observations[0].field_pointer = '/bad~2pointer'; },
    x => { x.observations.observations[0].quotation_sha256 = 'a'.repeat(64); },
    x => { x.sourceUnits[0].text = 'Changed'; },
    x => { x.observations.analysis_run_id = id('other-run'); },
    x => { x.referencePointerMode = undefined; },
    x => { x.auditResults[0].batch.contract_version = 'unknown'; }
  ]) {
    const input = structuredClone(fixture()); mutate(input);
    assert.throws(() => compareSourceObservationsToAudit(input), /SOURCE_OBSERVATION_COMPARISON_/);
  }
});
test('resealed foreign snapshot or profile cannot bind an existing audit batch', () => {
  const input = fixture();
  input.snapshot.analysis_run_id = contentId('analysis-run', 'foreign');
  input.observations.analysis_run_id = input.snapshot.analysis_run_id;
  const { analysis_snapshot_id, ...body } = input.snapshot;
  input.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  assert.throws(() => compareSourceObservationsToAudit(input), /BATCH_BINDING_MISMATCH/);
  const missing = fixture(); delete missing.auditProfile;
  assert.throws(() => compareSourceObservationsToAudit(missing), /PROFILE_REQUIRED/);
});
test('a parent pointer and related candidate are not an exact leaf match', () => {
  const input = fixture();
  input.observations.observations[0].field_pointer = '/bidder/name';
  input.observations.observations[0].related_candidate_ids = [input.snapshot.candidates[0].candidate_id];
  const result = compareSourceObservationsToAudit(input);
  assert.equal(result.rows[0].pointers[0].identity_match, 'UNMATCHED');
  assert.equal(result.rows[0].semantic_equivalence, 'NOT_ASSESSED');
});
test('changed original producer payload cannot retain claimed request and response identities', () => {
  for (const mutate of [
    x => { x.modelRuns[0].response.output = { changed: true }; },
    x => { x.modelRuns[0].request.changed = true; },
    x => { x.modelRuns[0].status = 'FAILED'; }
  ]) {
    const input = independent(fixture()); mutate(input);
    assert.throws(() => compareSourceObservationsToAudit(input), /PRODUCER_MISMATCH/);
  }
});
