'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-omission-audit-negative.json');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { validateCandidateSourceAuditOutput }
  = require('../lib/storylines/phase1c-candidate-source-audit');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
function digest(value) {
  return crypto.createHash('sha256').update(typeof value === 'string'
    ? value : JSON.stringify(stable(value))).digest('hex');
}

test('freezes the exact one-call request and durable received response', () => {
  assert.equal(fixture.schema, 'storylines-recorded-negative-model-result/1.0.0');
  assert.equal(fixture.classification, 'SCHEMA_VALID_SUBSTANTIVE_FALSE_NEGATIVE');
  const source = fs.readFileSync(path.resolve(__dirname, '..', fixture.source_fixture.path));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), fixture.source_fixture.sha256);
  assert.equal(modelRequestDigest(fixture.request), fixture.request.request_digest);
  assert.equal(fixture.request.request_digest,
    'model-request:4eb693651d3512693e6165868bb7fb41a8fbceaa5603f99384b7adf3f8f59754');
  assert.equal(fixture.journal_record.request_digest,
    'db82a4f7734842b61e1edf5a4f9239a9fe9c7cf229c5e5f29f339378b6f88d89');
  const recordedInvocation = fixture.journal_record.provider_invocation;
  assert.equal(recordedInvocation.requested_model, 'gpt-6-astra');
  assert.equal(recordedInvocation.reasoning_effort, 'medium');
  assert.equal(recordedInvocation.permission_profile_version, 'storylines-extraction/1.0.0');
  assert.equal(recordedInvocation.native_final_required, true);
  assert.equal(recordedInvocation.output_contract_version,
    'storylines-codex-cli-candidate-source-audit-output/1.5.0');
  assert.equal(digest(recordedInvocation), fixture.journal_record.provider_invocation_digest);
  const { record_sha256: recordedDigest, ...journalBody } = fixture.journal_record;
  assert.equal(digest(journalBody), recordedDigest);
  assert.equal(fixture.journal_record.state, 'RECEIVED');
  assert.equal(fixture.journal_record.response.exit_code, 0);
  assert.equal(fixture.journal_record.response.final_response_state, 'PRESENT');
  assert.equal(digest(fixture.journal_record.response.final_response),
    fixture.journal_record.response.final_response_sha256);
  assert.deepEqual(fixture.journal_record.validations, [{
    parser_version: 'storylines-codex-cli-jsonl/1.1.0', state: 'ACCEPTED', result_code: 'ACCEPTED'
  }]);
});

test('reproduces the rendered request without the historical binary or authentication', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'recorded-omission-identity-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const binary = path.join(directory, 'never-executed');
  fs.writeFileSync(binary, 'not an executable', { mode: 0o600, flag: 'wx' });
  const provider = createCodexCliModelProvider({ binaryPath: binary,
    parentEnv: { CODEX_HOME: directory }, model: 'gpt-6-astra', reasoningEffort: 'medium',
    transport() { assert.fail('Identity rendering must never execute transport'); } });
  assert.equal(provider.describeRequestIdentity(fixture.request).request_digest,
    fixture.journal_record.request_digest);
  assert.equal(provider.liveCallCount, 0);
});

test('records a schema-valid and complete omission envelope', () => {
  const output = JSON.parse(fixture.journal_record.response.final_response);
  const validated = validateCandidateSourceAuditOutput({ batch: fixture.request, output });
  assert.deepEqual(validated.missing_omission_source_unit_ids, []);
  assert.deepEqual(validated.missing_candidate_ids, []);
  assert.equal(validated.findings.some(row => row.validation_errors.length > 0
    || row.concept_fit_validation_errors?.length > 0), false);
  assert.equal(validated.audit_proposals.some(row => row.validation_errors.length > 0), false);
  assert.equal(validated.omission_assessments.some(row => row.proposals
    .some(proposal => proposal.validation_errors.length > 0)), false);
  assert.equal(validated.omission_assessments.length, 3);
});

test('keeps the known cross-unit deal jump separate from the negative model result', () => {
  const output = JSON.parse(fixture.journal_record.response.final_response);
  const sourceFixture = require('./fixtures/phase2-recorded-metsera-deal-jump-omission.json');
  assert.deepEqual(fixture.expected_semantic_target, sourceFixture.expected_semantic_target);
  assert.deepEqual(fixture.expected_semantic_constraints, sourceFixture.expected_semantic_constraints);
  assert.equal(fixture.expected_semantic_target.concept_id, 'process.deal_jump');
  assert.equal(fixture.expected_semantic_target.value.actor, 'Metsera');
  assert.equal(fixture.expected_semantic_constraints.executed_path,
    'RENEWED_DISCUSSIONS_WITH_PFIZER_AND_PARTY_1');
  assert.equal(fixture.expected_semantic_constraints.board_role, 'DIRECTED_PATH_CHANGE');
  assert.deepEqual(output.omission_assessments.map(row => row.state), Array(3)
    .fill('NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED'));
  assert.equal(output.omission_assessments.flatMap(row => row.candidate_proposals).length, 0);
  assert.match(output.omission_assessments[1].reason,
    /does not say that the decision itself effects a change/);
  assert.match(output.omission_assessments[2].reason,
    /These conversations alone do not establish a change/);
  assert.equal(JSON.stringify(output).includes('process.deal_jump'), false);
});
