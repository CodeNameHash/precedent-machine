'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('./ordinary-analysis-job');

const PROOF_SCHEMA = 'storylines-ordinary-analysis-audit-recovery-terminalisation-proof/1.0.0';
const TERMINALISATION_SCHEMA = 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0';
const NEW_OUTCOME = Object.freeze({ code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' });
const OLD_OUTCOME = Object.freeze({ code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
const HEX = /^[a-f0-9]{64}$/;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}
function fail() { throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_INVALID'); }
function attempt(value, retry = false) {
  const keys = ['attempt_id', ...(retry ? ['retry_of_attempt_id'] : []),
    'journal_record_sha256', 'journal_file_sha256', 'state', 'failure_code', 'exit_signal',
    'final_response_state'];
  if (!exactKeys(value, keys)
    || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(value.attempt_id || '')
    || (retry && !/^codex-cli-attempt:[a-f0-9]{64}$/.test(value.retry_of_attempt_id || ''))
    || !HEX.test(value.journal_record_sha256 || '') || !HEX.test(value.journal_file_sha256 || '')
    || value.state !== 'TRANSPORT_FAILED' || value.failure_code !== 'CODEX_CLI_TIMEOUT'
    || value.exit_signal !== 'SIGTERM' || value.final_response_state !== 'MISSING') fail();
}

function proofBody(value) {
  const keys = ['schema', 'resolution', 'ordinary_analysis_job_id', 'expected_job_version',
    'expected_job_request', 'expected_host_id', 'expected_status', 'expected_claim',
    'expected_outcome', 'original_worker_state_record_sha256',
    'original_worker_state_file_sha256', 'audit_run_id', 'audit_batch_id',
    'failed_model_run_id', 'model_request_digest', 'provider_request_digest',
    'provider_invocation_digest', 'original_attempt', 'retry_attempt',
    'exhausted_durable_reserved_calls'];
  if (!exactKeys(value, keys) || value.schema !== PROOF_SCHEMA
    || value.resolution !== 'AUDIT_RECOVERY_EXHAUSTED'
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(value.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(value.expected_job_version) || value.expected_job_version < 1
    || !value.expected_job_request || typeof value.expected_job_request !== 'object'
    || Array.isArray(value.expected_job_request) || !SAFE_NAME.test(value.expected_host_id || '')
    || value.expected_job_request?.binding?.host_id !== value.expected_host_id
    || value.expected_status !== 'RECOVERY_REQUIRED' || value.expected_claim !== null
    || !isDeepStrictEqual(value.expected_outcome, OLD_OUTCOME)
    || !HEX.test(value.original_worker_state_record_sha256 || '')
    || !HEX.test(value.original_worker_state_file_sha256 || '')
    || !/^candidate-source-audit-run:[a-f0-9]{64}$/.test(value.audit_run_id || '')
    || !/^candidate-source-audit-batch:[a-f0-9]{64}$/.test(value.audit_batch_id || '')
    || !/^candidate-source-audit-model-run:[a-f0-9]{64}$/.test(value.failed_model_run_id || '')
    || !/^model-request:[a-f0-9]{64}$/.test(value.model_request_digest || '')
    || !HEX.test(value.provider_request_digest || '')
    || !HEX.test(value.provider_invocation_digest || '')
    || !Number.isSafeInteger(value.exhausted_durable_reserved_calls)
    || value.exhausted_durable_reserved_calls < 1) fail();
  attempt(value.original_attempt);
  attempt(value.retry_attempt, true);
  if (value.original_attempt.attempt_id === value.retry_attempt.attempt_id
    || value.retry_attempt.retry_of_attempt_id !== value.original_attempt.attempt_id) fail();
  const jobSchema = value.expected_job_request.schema
    ?.replace('-job-request/', '-job/');
  try {
    assertOrdinaryAnalysisJob({ schema: jobSchema,
      ordinary_analysis_job_id: value.ordinary_analysis_job_id,
      request: value.expected_job_request, status: value.expected_status,
      version: value.expected_job_version, created_at: '2000-01-01T00:00:00.000Z',
      updated_at: '2000-01-01T00:00:00.000Z', claim: value.expected_claim,
      outcome: value.expected_outcome });
  } catch { fail(); }
  return value;
}

function validateAuditRecoveryTerminalisationProof(proof) {
  if (!exactKeys(proof, ['terminalisation_proof_id', ...Object.keys(proof || {})
    .filter(key => key !== 'terminalisation_proof_id')])) fail();
  const { terminalisation_proof_id: id, ...body } = proof || {};
  proofBody(body);
  if (id !== contentId('ordinary-analysis-audit-recovery-terminalisation-proof', body)) fail();
  return proof;
}

function createAuditRecoveryTerminalisationProof(input) {
  const body = { schema: PROOF_SCHEMA, resolution: 'AUDIT_RECOVERY_EXHAUSTED',
    ...structuredClone(input), expected_status: 'RECOVERY_REQUIRED', expected_claim: null,
    expected_outcome: structuredClone(OLD_OUTCOME) };
  proofBody(body);
  return { terminalisation_proof_id:
    contentId('ordinary-analysis-audit-recovery-terminalisation-proof', body), ...body };
}

function validateAuditRecoveryTerminalisation({ job, terminalisation } = {}) {
  try { assertOrdinaryAnalysisJob(job); } catch { fail(); }
  const keys = ['terminalisation_id', 'schema', 'proof', 'ordinary_analysis_job_id',
    'prior_job_version', 'resulting_job_version', 'terminalised_at', 'resulting_status',
    'resulting_outcome'];
  if (!exactKeys(terminalisation, keys) || terminalisation.schema !== TERMINALISATION_SCHEMA) fail();
  validateAuditRecoveryTerminalisationProof(terminalisation.proof);
  const { terminalisation_id: id, ...body } = terminalisation;
  if (id !== contentId('ordinary-analysis-audit-recovery-terminalisation', body)
    || terminalisation.ordinary_analysis_job_id !== terminalisation.proof.ordinary_analysis_job_id
    || terminalisation.prior_job_version !== terminalisation.proof.expected_job_version
    || terminalisation.resulting_job_version !== terminalisation.prior_job_version + 1
    || terminalisation.resulting_status !== 'FAILED'
    || !isDeepStrictEqual(terminalisation.resulting_outcome, NEW_OUTCOME)
    || job.ordinary_analysis_job_id !== terminalisation.ordinary_analysis_job_id
    || job.version !== terminalisation.resulting_job_version || job.status !== 'FAILED'
    || job.claim !== null || job.updated_at !== terminalisation.terminalised_at
    || !isDeepStrictEqual(job.outcome, NEW_OUTCOME)
    || !isDeepStrictEqual(job.request, terminalisation.proof.expected_job_request)) fail();
  return { job, terminalisation };
}

module.exports = { NEW_OUTCOME, OLD_OUTCOME, PROOF_SCHEMA, TERMINALISATION_SCHEMA,
  createAuditRecoveryTerminalisationProof, validateAuditRecoveryTerminalisationProof,
  validateAuditRecoveryTerminalisation };
