const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fixture = require('./fixtures/phase2-recorded-metsera-batch5-recurring-activity.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { getProcessProfileDefinition } = require('../lib/storylines/process-profile-runtime');
const { assertPhase2BatchBinding, projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const CANDIDATE_ID = 'candidate:34503b5db0b29a99b9b4c75fa7fd2576aee819b45408af2a4b62194e7939f3e8';
const MODEL_RUN_ID
  = 'candidate-source-audit-model-run:2b76e38043a7a0904cd7e1d2d000dc9c023b839fa2f02e96e458a4f2827f7757';
const FINDING_ID
  = 'recorded-audit-finding:45b388363094868930d668cb0c21f0660303dbd0a2de665bf1a6cd0dacda3ad2';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function boundDefinition() {
  const binding = fixture.target_process_profile_binding;
  assert.doesNotThrow(() => assertPhase2BatchBinding(binding));
  const definition = getProcessProfileDefinition(DISCLOSURE_PROCESS_PROFILE);
  assert.equal(definition.process_contract_version, binding.process_contract_version);
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(stable(definition.concepts)))
    .digest('hex'), binding.concepts_digest);
  return definition;
}

function projectIssue(state) {
  const finding = fixture.audit_findings[0];
  return projectCandidateSourceAuditIssues({
    schema: 'storylines-candidate-source-audit/2.1.0', candidates: fixture.candidates,
    field_support_assessments: [{ candidate_id: CANDIDATE_ID, evidence_state: 'SUPPORTED',
      source_findings: [], validation_errors: [], concept_fit: { state,
        reason: finding.concept_fit.reason, evidence_span_ids: [] },
      concept_fit_validation_errors: [] }], audit_proposals: [],
  }).candidate_issues;
}

test('Batch 5 fixture binds every saved request, model, candidate and source identity', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  const record = fixture.audit_model_record;
  const { model_run_id: modelRunId, ...modelBody } = record;
  assert.equal(modelRunId, MODEL_RUN_ID);
  assert.equal(contentId('candidate-source-audit-model-run', modelBody), modelRunId);
  assert.equal(modelRequestDigest(record.request), record.request_digest);
  assert.equal(contentId('model-response', record.raw_response), record.response_digest);
  assert.equal(record.request.analysis_snapshot_id, fixture.analysis_snapshot_id);
  assert.equal(record.request.analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(record.request.audit_batch_id, fixture.audit_batch_id);
  assert.equal(record.request.batch_index, 4);
  assert.deepEqual(record.request.target_process_profile_binding,
    fixture.target_process_profile_binding);
  assert.deepEqual(record.request.source_units, fixture.source_units);

  const candidate = fixture.candidates[0];
  assert.deepEqual(candidate, record.request.candidates
    .find(row => row.candidate_id === CANDIDATE_ID));
  const identity = Object.fromEntries([
    'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
    'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
  ].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), CANDIDATE_ID);
  const { evidence_span_id: evidenceId, ...evidenceBody } = candidate.evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceId);

  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  const source = sources.get(candidate.source_unit_id);
  assert.ok(source);
  assert.equal(Buffer.from(source.text).subarray(candidate.evidence.start_byte - source.start_byte,
    candidate.evidence.end_byte - source.start_byte).toString('utf8'), candidate.evidence.quotation);
});

test('saved Batch 5 support stays separate from the expected unsupported result', () => {
  const recordFinding = fixture.audit_model_record.raw_response.output.findings
    .find(row => row.candidate_id === CANDIDATE_ID);
  const finding = fixture.audit_findings[0];
  assert.deepEqual(finding, recordFinding);
  assert.equal(contentId('recorded-audit-finding', finding), FINDING_ID);
  assert.equal(finding.concept_fit.state, 'SUPPORTED');
  assert.match(finding.concept_fit.reason, /defined period/);
  const sources = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const citation of [...finding.field_support.flatMap(row => row.citations),
    ...finding.concept_fit.citations]) {
    const source = sources.get(citation.source_unit_id);
    assert.ok(source);
    const first = source.text.indexOf(citation.quotation);
    assert.ok(first >= 0);
    assert.equal(source.text.indexOf(citation.quotation, first + 1), -1);
  }
  assert.equal(fixture.expected_semantic_regression.state, 'UNSUPPORTED');
  assert.equal(fixture.expected_semantic_regression.reason_code,
    'CONTINUING_SERIES_NOT_ONE_MATERIAL_EVENT');
  assert.equal(boundDefinition().concepts[fixture.candidates[0].concept_id].semantics,
    'One other source-disclosed material process event, without classifying it as unusual.');
  assert.match(fixture.candidates[0].evidence.quotation, /numerous due diligence requests/);
  assert.deepEqual(projectIssue('SUPPORTED'), []);
  assert.deepEqual(projectIssue('UNSUPPORTED'), [{ candidate_id: CANDIDATE_ID,
    issue_codes: ['CONCEPT_FIT_UNSUPPORTED'] }]);
});
