'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createCompletedAuditRetryReconciliationProof: createProof,
  validateCompletedAuditRetryReconciliationProof: validateProof,
  validateCompletedAuditRetryReconciliation: validateReceipt }
  = require('../lib/storylines/ordinary-analysis-completed-audit-retry-reconciliation');

const hex = c => c.repeat(64);
const prefix = 'ordinary-analysis-completed-audit-retry-reconciliation';
function example() {
  const profile = { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: hex('3') };
  const job = createOrdinaryAnalysisJob({ request: { selection_key: 'completed-retry',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => ({
    host_id: 'local', source_bundle_id: `local-source-bundle:${hex('1')}`,
    extraction_profile_identity: { profile_id: 'extract', version: '2.1.0',
      contract_version: 'storylines-process-extraction/2.1.0', digest: hex('2') },
    source_audit_profile_identity: profile, runner_version: 'runner/1',
    provider_settings_digest: hex('4'), assessment_partition: 'DEVELOPMENT'
  }) }, clock: () => '2026-09-08T07:00:00.000Z' });
  const input = { ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    expected_job_version: 33, expected_job_request: job.request, expected_host_id: 'local',
    original_worker_record_sha256: hex('5'), original_worker_file_sha256: hex('6'),
    audit_run_id: `candidate-source-audit-run:${hex('7')}`,
    base_analysis_snapshot_id: `analysis-snapshot:${hex('8')}`,
    base_analysis_snapshot_digest: hex('9'), audit_profile_identity: profile,
    audit_batch_id: `candidate-source-audit-batch:${hex('a')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('b')}`,
    completed_model_run_id: `candidate-source-audit-model-run:${hex('c')}`,
    model_request_digest: `model-request:${hex('d')}`, provider_request_digest: hex('e'),
    provider_invocation_digest: hex('f'), original_attempt_id: `codex-cli-attempt:${hex('1')}`,
    original_attempt_record_sha256: hex('2'), retry_attempt_id: `codex-cli-attempt:${hex('3')}`,
    retry_attempt_record_sha256: hex('4'), accepted_retry_validation_digest: hex('5'),
    recovery_reservation_event_id: `candidate-source-audit-recovery-event:${hex('6')}`,
    recovery_completion_event_id: `candidate-source-audit-recovery-event:${hex('7')}`,
    completed_batch_ids_digest: hex('8'), completed_batch_count: 10, total_batch_count: 95,
    completed_source_units: 229, total_source_units: 229, expected_durable_reserved_calls: 284 };
  return { input, job };
}
function seal(body) { return { reconciliation_proof_id: contentId(`${prefix}-proof`, body), ...body }; }
function receiptExample() {
  const { input, job } = example();
  const proof = createProof(input);
  const body = { schema: `storylines-${prefix}/1.0.0`, proof,
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, prior_job_version: 33,
    resulting_job_version: 34, reconciled_at: '2026-09-08T08:00:00.000Z',
    resulting_status: 'PAUSED', resulting_outcome: proof.resulting_outcome };
  return { job: { ...job, status: 'PAUSED', version: 34, updated_at: body.reconciled_at,
    outcome: proof.resulting_outcome },
  reconciliation: { reconciliation_id: contentId(prefix, body), ...body } };
}

test('completed retry proof is deterministic, closed and does not alter its inputs', () => {
  const { input } = example();
  const before = structuredClone(input);
  const proof = createProof(input);
  assert.equal(validateProof(proof), proof);
  assert.deepEqual(createProof(input), proof);
  assert.deepEqual(input, before);
  proof.expected_job_request.public.selection_key = 'changed';
  assert.deepEqual(input, before);
  assert.throws(() => createProof({ ...input, expected_prior_status: 'RECOVERY_REQUIRED' }), /INVALID/);
  for (const invalid of [null, [], {}, { ...input, extra: true }]) {
    assert.throws(() => createProof(invalid), /INVALID/);
  }
});

test('recomputed proof identities cannot hide invalid states, types or relationships', () => {
  const { reconciliation_proof_id: ignored, ...body } = createProof(example().input);
  const mutations = [
    { schema: 'storylines-other/1.0.0' }, { expected_prior_status: 'PAUSED' },
    { expected_prior_outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } },
    { original_worker_state_schema: 'storylines-ordinary-analysis-worker-state/1.3.0' },
    { expected_host_id: 123 }, { expected_host_id: 'other' },
    { expected_job_version: '33' }, { expected_job_version: Number.MAX_SAFE_INTEGER },
    { completed_batch_count: 0 }, { completed_batch_count: 95 }, { total_batch_count: -1 },
    { expected_durable_reserved_calls: 0 }, { expected_durable_reserved_calls: 1.5 },
    { expected_durable_reserved_calls: Number.MAX_SAFE_INTEGER + 1 },
    { completed_source_units: 228 }, { resulting_outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE' } },
    { original_worker_record_sha256: 5 }, { original_worker_file_sha256: 'bad' },
    { original_attempt_id: body.retry_attempt_id }, { failed_model_run_id: body.completed_model_run_id },
    { recovery_reservation_event_id: body.recovery_completion_event_id },
    { audit_profile_identity: { ...body.audit_profile_identity, digest: hex('0') } },
    { ordinary_analysis_job_id: `ordinary-analysis-job:${hex('0')}` },
    { audit_run_id: 'not-an-id' }, { extra: true }
  ];
  for (const changed of mutations) assert.throws(() => validateProof(seal({ ...body, ...changed })), /INVALID/);
  const proof = seal(body);
  for (const field of Object.keys(proof)) {
    const missing = { ...proof };
    delete missing[field];
    assert.throws(() => validateProof(missing), /INVALID/, field);
  }
  assert.throws(() => validateProof({ ...proof, completed_batch_ids_digest: hex('0') }), /INVALID/);
});

test('receipt, proof and resulting job must agree exactly, including lost-reply readback', () => {
  const value = receiptExample();
  assert.equal(validateReceipt(value), value);
  for (const patch of [ { status: 'RECOVERY_REQUIRED' }, { version: 35 },
    { updated_at: '2026-09-08T08:00:01.000Z' },
    { outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 228, total_source_units: 229 } } ]) {
    assert.throws(() => validateReceipt({ ...value, job: { ...value.job, ...patch } }), /INVALID/);
  }
  for (const patch of [ { resulting_status: 'READY' }, { prior_job_version: 32 },
    { resulting_job_version: 35 }, { reconciled_at: '2026-02-30T08:00:00.000Z' },
    { schema: 'storylines-other/1.0.0' }, { extra: true } ]) {
    const { reconciliation_id: ignored, ...body } = value.reconciliation;
    const changed = { ...body, ...patch };
    assert.throws(() => validateReceipt({ ...value, reconciliation: {
      reconciliation_id: contentId(prefix, changed), ...changed } }), /INVALID/);
  }
  assert.throws(() => validateReceipt({ ...value, extra: true }), /INVALID/);
});
