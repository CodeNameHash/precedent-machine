'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisRetryJob }
  = require('../lib/storylines/ordinary-analysis-job');

const { createAuditRecoveryTerminalisationProof,
  validateAuditRecoveryTerminalisationProof,
  validateAuditRecoveryTerminalisation }
  = require('../lib/storylines/ordinary-analysis-audit-recovery-terminalisation');

const hex = character => character.repeat(64);
function request() {
  return { schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: { selection_key: `intake/${hex('5')}`,
      request_nonce: '11111111-1111-4111-8111-111111111111' },
    binding: { host_id: 'local', source_bundle_id: `local-source-bundle:${hex('1')}`,
      extraction_profile_identity: { profile_id: 'extract', version: '2.1',
        contract_version: 'extract/2.1', digest: hex('2') },
      source_audit_profile_identity: { profile_id: 'audit', version: '2.1',
        contract_version: 'audit/2.1', digest: hex('3') }, runner_version: 'runner/1',
      provider_settings_digest: hex('4'), assessment_partition: 'DEVELOPMENT' } };
}
function input() {
  const expectedRequest = request();
  return { ordinary_analysis_job_id: contentId('ordinary-analysis-job', expectedRequest),
    expected_job_version: 9, expected_job_request: expectedRequest, expected_host_id: 'local',
    original_worker_state_record_sha256: hex('6'), original_worker_state_file_sha256: hex('7'),
    audit_run_id: `candidate-source-audit-run:${hex('8')}`,
    audit_batch_id: `candidate-source-audit-batch:${hex('9')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('a')}`,
    model_request_digest: `model-request:${hex('b')}`, provider_request_digest: hex('c'),
    provider_invocation_digest: hex('d'), original_attempt: {
      attempt_id: `codex-cli-attempt:${hex('e')}`, journal_record_sha256: hex('f'),
      journal_file_sha256: hex('0'), state: 'TRANSPORT_FAILED', failure_code: 'CODEX_CLI_TIMEOUT',
      exit_signal: 'SIGTERM', final_response_state: 'MISSING' }, retry_attempt: {
      attempt_id: `codex-cli-attempt:${hex('1')}`, retry_of_attempt_id: `codex-cli-attempt:${hex('e')}`,
      journal_record_sha256: hex('2'), journal_file_sha256: hex('3'), state: 'TRANSPORT_FAILED',
      failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM', final_response_state: 'MISSING' },
    exhausted_durable_reserved_calls: 273 };
}

test('proof sealing is deterministic and closed', () => {
  const proof = createAuditRecoveryTerminalisationProof(input());
  assert.equal(validateAuditRecoveryTerminalisationProof(proof), proof);
  assert.match(proof.terminalisation_proof_id,
    /^ordinary-analysis-audit-recovery-terminalisation-proof:[a-f0-9]{64}$/);
  assert.equal(proof.expected_status, 'RECOVERY_REQUIRED');
  assert.equal(proof.expected_claim, null);
  assert.deepEqual(proof.expected_outcome, { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
  assert.deepEqual(createAuditRecoveryTerminalisationProof(input()), proof);
  for (const changed of [
    { ...proof, exhausted_durable_reserved_calls: 274 },
    { ...proof, failed_model_run_id: `candidate-source-audit-model-run:${hex('4')}` },
    { ...proof, original_attempt: { ...proof.original_attempt, failure_code: 'CODEX_CLI_NONZERO_EXIT' } },
    { ...proof, retry_attempt: { ...proof.retry_attempt, exit_signal: 'SIGKILL' } },
    { ...proof, retry_attempt: { ...proof.retry_attempt,
      retry_of_attempt_id: `codex-cli-attempt:${hex('4')}` } }
  ]) assert.throws(() => validateAuditRecoveryTerminalisationProof(changed));
});

test('receipt and failed job validate only as one exact pair', () => {
  const proof = createAuditRecoveryTerminalisationProof(input());
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: proof.ordinary_analysis_job_id, request: proof.expected_job_request,
    status: 'FAILED', version: 10, created_at: '2026-09-08T12:00:00.000Z',
    updated_at: '2026-09-08T12:01:00.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' } };
  const body = { schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof, ordinary_analysis_job_id: proof.ordinary_analysis_job_id, prior_job_version: 9,
    resulting_job_version: 10, terminalised_at: job.updated_at, resulting_status: 'FAILED',
    resulting_outcome: job.outcome };
  const terminalisation = { terminalisation_id:
    contentId('ordinary-analysis-audit-recovery-terminalisation', body), ...body };
  assert.deepEqual(validateAuditRecoveryTerminalisation({ job, terminalisation }),
    { job, terminalisation });
  assert.throws(() => validateAuditRecoveryTerminalisation({ job: { ...job,
    updated_at: '2026-09-08T12:02:00.000Z' }, terminalisation }));
  assert.throws(() => createOrdinaryAnalysisRetryJob({ parent: job,
    ordinary_source_intake_id: `ordinary-source-intake:${hex('5')}`,
    request_nonce: '22222222-2222-4222-8222-222222222222' }));
});
