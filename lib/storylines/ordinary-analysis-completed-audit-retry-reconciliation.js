'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('./ordinary-analysis-job');

const PREFIX = 'ordinary-analysis-completed-audit-retry-reconciliation';
const PROOF_SCHEMA = `storylines-${PREFIX}-proof/1.0.0`;
const RECONCILIATION_SCHEMA = `storylines-${PREFIX}/1.0.0`;
const OLD_OUTCOME = Object.freeze({ code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
const HEX = /^[a-f0-9]{64}$/;
const ID_FIELDS = Object.freeze({
  ordinary_analysis_job_id: 'ordinary-analysis-job', audit_run_id: 'candidate-source-audit-run',
  base_analysis_snapshot_id: 'analysis-snapshot', audit_batch_id: 'candidate-source-audit-batch',
  failed_model_run_id: 'candidate-source-audit-model-run',
  completed_model_run_id: 'candidate-source-audit-model-run', model_request_digest: 'model-request',
  original_attempt_id: 'codex-cli-attempt', retry_attempt_id: 'codex-cli-attempt',
  recovery_reservation_event_id: 'candidate-source-audit-recovery-event',
  recovery_completion_event_id: 'candidate-source-audit-recovery-event'
});
const HASH_FIELDS = Object.freeze(['original_worker_record_sha256', 'original_worker_file_sha256',
  'base_analysis_snapshot_digest', 'provider_request_digest', 'provider_invocation_digest',
  'original_attempt_record_sha256', 'retry_attempt_record_sha256',
  'accepted_retry_validation_digest', 'completed_batch_ids_digest']);
const NUMBER_FIELDS = Object.freeze(['expected_job_version', 'completed_batch_count',
  'total_batch_count', 'completed_source_units', 'total_source_units',
  'expected_durable_reserved_calls']);
const INPUT_FIELDS = Object.freeze([...Object.keys(ID_FIELDS), ...HASH_FIELDS, ...NUMBER_FIELDS,
  'expected_job_request', 'expected_host_id', 'audit_profile_identity']);
const BODY_FIELDS = Object.freeze([...INPUT_FIELDS, 'schema', 'expected_prior_status',
  'expected_prior_outcome', 'original_worker_state_schema', 'resulting_outcome']);

function fail() { throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID'); }
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}
function outcome(value) {
  return { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: value.completed_source_units, total_source_units: value.total_source_units };
}
function bodyValid(value) {
  if (!exactKeys(value, BODY_FIELDS) || value.schema !== PROOF_SCHEMA
    || value.expected_prior_status !== 'RECOVERY_REQUIRED'
    || !isDeepStrictEqual(value.expected_prior_outcome, OLD_OUTCOME)
    || value.original_worker_state_schema !== 'storylines-ordinary-analysis-worker-state/1.4.0'
    || typeof value.expected_host_id !== 'string'
    || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(value.expected_host_id)
    || value.expected_job_request?.binding?.host_id !== value.expected_host_id
    || !isDeepStrictEqual(value.resulting_outcome, outcome(value))) fail();
  for (const [field, prefix] of Object.entries(ID_FIELDS)) {
    if (typeof value[field] !== 'string'
      || !new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value[field])) fail();
  }
  for (const field of HASH_FIELDS) {
    if (typeof value[field] !== 'string' || !HEX.test(value[field])) fail();
  }
  for (const field of NUMBER_FIELDS) {
    if (!Number.isSafeInteger(value[field]) || value[field] < 1) fail();
  }
  if (value.expected_job_version >= Number.MAX_SAFE_INTEGER
    || value.completed_batch_count >= value.total_batch_count
    || value.completed_source_units !== value.total_source_units
    || value.original_attempt_id === value.retry_attempt_id
    || value.failed_model_run_id === value.completed_model_run_id
    || value.recovery_reservation_event_id === value.recovery_completion_event_id) fail();
  const identity = value.audit_profile_identity;
  if (!exactKeys(identity, ['profile_id', 'version', 'contract_version', 'digest'])
    || ['profile_id', 'version', 'contract_version'].some(key =>
      typeof identity[key] !== 'string' || identity[key].length === 0)
    || typeof identity.digest !== 'string' || !HEX.test(identity.digest)
    || !isDeepStrictEqual(identity,
      value.expected_job_request?.binding?.source_audit_profile_identity)) fail();
  try {
    assertOrdinaryAnalysisJob({
      schema: value.expected_job_request.schema?.replace('-job-request/', '-job/'),
      ordinary_analysis_job_id: value.ordinary_analysis_job_id, request: value.expected_job_request,
      status: 'RECOVERY_REQUIRED', version: value.expected_job_version,
      created_at: '2000-01-01T00:00:00.000Z', updated_at: '2000-01-01T00:00:00.000Z',
      claim: null, outcome: value.expected_prior_outcome
    });
  } catch { fail(); }
}

function createCompletedAuditRetryReconciliationProof(input) {
  if (!exactKeys(input, INPUT_FIELDS)) fail();
  const body = { ...structuredClone(input), schema: PROOF_SCHEMA,
    expected_prior_status: 'RECOVERY_REQUIRED', expected_prior_outcome: { ...OLD_OUTCOME },
    original_worker_state_schema: 'storylines-ordinary-analysis-worker-state/1.4.0',
    resulting_outcome: outcome(input) };
  bodyValid(body);
  return { reconciliation_proof_id: contentId(`${PREFIX}-proof`, body), ...body };
}

function validateCompletedAuditRetryReconciliationProof(proof) {
  if (!exactKeys(proof, ['reconciliation_proof_id', ...BODY_FIELDS])) fail();
  const { reconciliation_proof_id: id, ...body } = proof;
  bodyValid(body);
  if (id !== contentId(`${PREFIX}-proof`, body)) fail();
  return proof;
}

function validateCompletedAuditRetryReconciliation(value) {
  if (!exactKeys(value, ['job', 'reconciliation'])) fail();
  const { job, reconciliation: receipt } = value;
  try { assertOrdinaryAnalysisJob(job); } catch { fail(); }
  if (!exactKeys(receipt, ['reconciliation_id', 'schema', 'proof', 'ordinary_analysis_job_id',
    'prior_job_version', 'resulting_job_version', 'reconciled_at', 'resulting_status',
    'resulting_outcome']) || receipt.schema !== RECONCILIATION_SCHEMA) fail();
  validateCompletedAuditRetryReconciliationProof(receipt.proof);
  const { reconciliation_id: id, ...body } = receipt;
  const proof = receipt.proof;
  if (id !== contentId(PREFIX, body)
    || receipt.ordinary_analysis_job_id !== proof.ordinary_analysis_job_id
    || receipt.prior_job_version !== proof.expected_job_version
    || receipt.resulting_job_version !== proof.expected_job_version + 1
    || receipt.resulting_status !== 'PAUSED'
    || !isDeepStrictEqual(receipt.resulting_outcome, proof.resulting_outcome)
    || typeof receipt.reconciled_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(receipt.reconciled_at)
    || Number.isNaN(Date.parse(receipt.reconciled_at))
    || new Date(receipt.reconciled_at).toISOString() !== receipt.reconciled_at
    || job.ordinary_analysis_job_id !== proof.ordinary_analysis_job_id
    || job.version !== receipt.resulting_job_version || job.status !== 'PAUSED'
    || job.claim !== null || job.updated_at !== receipt.reconciled_at
    || !isDeepStrictEqual(job.outcome, receipt.resulting_outcome)
    || !isDeepStrictEqual(job.request, proof.expected_job_request)) fail();
  return value;
}

module.exports = { PROOF_SCHEMA, RECONCILIATION_SCHEMA,
  createCompletedAuditRetryReconciliationProof, validateCompletedAuditRetryReconciliationProof,
  validateCompletedAuditRetryReconciliation };
