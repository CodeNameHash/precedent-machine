'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createAuditRecoveryTerminalisationProof }
  = require('../lib/storylines/ordinary-analysis-audit-recovery-terminalisation');
const { createSupabaseOrdinaryAnalysisJobStore }
  = require('../lib/server/ordinary-analysis-job-store');

const hex = character => character.repeat(64);
function fixture(nonce = '11111111-1111-4111-8111-111111111111') {
  const binding = { host_id: 'test-host', source_bundle_id: `local-source-bundle:${hex('1')}`,
    extraction_profile_identity: { profile_id: 'extract', version: '2.1',
      contract_version: 'extract/2.1', digest: hex('2') },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1',
      contract_version: 'audit/2.1', digest: hex('3') }, runner_version: 'runner/1',
    provider_settings_digest: hex('4'), assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'secureworks',
    request_nonce: nonce },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-08T12:00:00.000Z' });
  const proof = createAuditRecoveryTerminalisationProof({
    ordinary_analysis_job_id: queued.ordinary_analysis_job_id, expected_job_version: 9,
    expected_job_request: queued.request, expected_host_id: binding.host_id,
    original_worker_state_record_sha256: hex('5'), original_worker_state_file_sha256: hex('6'),
    audit_run_id: `candidate-source-audit-run:${hex('7')}`,
    audit_batch_id: `candidate-source-audit-batch:${hex('8')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('9')}`,
    model_request_digest: `model-request:${hex('a')}`, provider_request_digest: hex('b'),
    provider_invocation_digest: hex('c'), original_attempt: {
      attempt_id: `codex-cli-attempt:${hex('d')}`, journal_record_sha256: hex('e'),
      journal_file_sha256: hex('f'), state: 'TRANSPORT_FAILED', failure_code: 'CODEX_CLI_TIMEOUT',
      exit_signal: 'SIGTERM', final_response_state: 'MISSING' }, retry_attempt: {
      attempt_id: `codex-cli-attempt:${hex('0')}`, retry_of_attempt_id: `codex-cli-attempt:${hex('d')}`,
      journal_record_sha256: hex('1'), journal_file_sha256: hex('2'), state: 'TRANSPORT_FAILED',
      failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM', final_response_state: 'MISSING' },
    exhausted_durable_reserved_calls: 273 });
  const job = { ...structuredClone(queued), status: 'FAILED', version: 10,
    updated_at: '2026-09-08T12:01:00.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' } };
  const body = { schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof, ordinary_analysis_job_id: job.ordinary_analysis_job_id, prior_job_version: 9,
    resulting_job_version: 10, terminalised_at: job.updated_at, resulting_status: 'FAILED',
    resulting_outcome: job.outcome };
  return { proof, job, terminalisation: { terminalisation_id:
    contentId('ordinary-analysis-audit-recovery-terminalisation', body), ...body } };
}

function changedProof(saved) {
  const { terminalisation_proof_id: omittedId, schema: omittedSchema,
    resolution: omittedResolution, expected_status: omittedStatus,
    expected_claim: omittedClaim, expected_outcome: omittedOutcome, ...input } = saved.proof;
  void omittedId; void omittedSchema; void omittedResolution; void omittedStatus;
  void omittedClaim; void omittedOutcome;
  return createAuditRecoveryTerminalisationProof({ ...input,
    original_worker_state_file_sha256: hex('a') });
}

function pair(proof, job) {
  const body = { schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof, ordinary_analysis_job_id: job.ordinary_analysis_job_id, prior_job_version: 9,
    resulting_job_version: 10, terminalised_at: job.updated_at, resulting_status: 'FAILED',
    resulting_outcome: job.outcome };
  return { job, terminalisation: { terminalisation_id:
    contentId('ordinary-analysis-audit-recovery-terminalisation', body), ...body } };
}

function query(result) {
  const value = { select() { return value; }, eq() { return value; }, maybeSingle() {
    return Promise.resolve(result); } };
  return value;
}

test('store accepts one exact pair and rejects malformed input before transport', async () => {
  const saved = fixture(); let calls = 0;
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc(name, args) { calls += 1;
      assert.equal(name, 'storyline_fail_exhausted_analysis_audit_recovery');
      assert.deepEqual(args, { p_proof: saved.proof });
      return Promise.resolve({ data: { job: saved.job, terminalisation: saved.terminalisation },
        error: null }); }, from() { assert.fail('readback not expected'); } } });
  assert.deepEqual(await store.failExhaustedAuditRecovery({ proof: saved.proof }),
    { job: saved.job, terminalisation: saved.terminalisation });
  await assert.rejects(store.failExhaustedAuditRecovery({ proof: { ...saved.proof,
    exhausted_durable_reserved_calls: 274 } }), /INPUT_INVALID/);
  assert.equal(calls, 1);
});

test('lost RPC reply returns only the exact stored proof receipt and job', async () => {
  const saved = fixture();
  const client = { rpc: async () => { throw new Error('lost'); },
    from(table) { return table === 'storyline_analysis_audit_recovery_terminalisations'
      ? query({ data: { terminalisation: saved.terminalisation }, error: null })
      : query({ data: { schema_version: saved.job.schema,
        ...Object.fromEntries(Object.entries(saved.job).filter(([key]) => key !== 'schema')) },
      error: null }); } };
  const store = createSupabaseOrdinaryAnalysisJobStore({ client });
  assert.deepEqual(await store.failExhaustedAuditRecovery({ proof: saved.proof }),
    { job: saved.job, terminalisation: saved.terminalisation });
  saved.terminalisation.terminalised_at = '2026-09-08T12:02:00.000Z';
  await assert.rejects(store.failExhaustedAuditRecovery({ proof: saved.proof }),
    /AUDIT_RECOVERY_EXHAUSTED_FAILED/);
});

test('a valid pair for another proof or job never satisfies this invocation', async () => {
  const saved = fixture();
  const sameJobForeign = pair(changedProof(saved), saved.job);
  const successStore = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => ({ data: sameJobForeign, error: null }),
    from() { throw new Error('no readback'); } } });
  await assert.rejects(successStore.failExhaustedAuditRecovery({ proof: saved.proof }),
    /RESULT_INVALID/);

  const other = fixture('22222222-2222-4222-8222-222222222222');
  const readbackStore = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => { throw new Error('lost'); }, from(table) {
      return table === 'storyline_analysis_audit_recovery_terminalisations'
        ? query({ data: { terminalisation: other.terminalisation }, error: null })
        : query({ data: { schema_version: other.job.schema,
          ...Object.fromEntries(Object.entries(other.job).filter(([key]) => key !== 'schema')) },
        error: null }); } } });
  await assert.rejects(readbackStore.failExhaustedAuditRecovery({ proof: saved.proof }),
    /AUDIT_RECOVERY_EXHAUSTED_FAILED/);

  const sameJobReadback = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => { throw new Error('lost'); }, from(table) {
      return table === 'storyline_analysis_audit_recovery_terminalisations'
        ? query({ data: { terminalisation: sameJobForeign.terminalisation }, error: null })
        : query({ data: { schema_version: saved.job.schema,
          ...Object.fromEntries(Object.entries(saved.job).filter(([key]) => key !== 'schema')) },
        error: null }); } } });
  await assert.rejects(sameJobReadback.failExhaustedAuditRecovery({ proof: saved.proof }),
    /AUDIT_RECOVERY_EXHAUSTED_FAILED/);
});

test('lost reply refuses each missing half of the stored pair', async () => {
  const saved = fixture();
  for (const missing of ['terminalisation', 'job']) {
    const store = createSupabaseOrdinaryAnalysisJobStore({ client: {
      rpc: async () => { throw new Error('lost'); }, from(table) {
        const receipt = table === 'storyline_analysis_audit_recovery_terminalisations';
        if ((receipt && missing === 'terminalisation') || (!receipt && missing === 'job')) {
          return query({ data: null, error: null });
        }
        return receipt ? query({ data: { terminalisation: saved.terminalisation }, error: null })
          : query({ data: { schema_version: saved.job.schema,
            ...Object.fromEntries(Object.entries(saved.job).filter(([key]) => key !== 'schema')) },
          error: null });
      } } });
    await assert.rejects(store.failExhaustedAuditRecovery({ proof: saved.proof }),
      /AUDIT_RECOVERY_EXHAUSTED_FAILED/);
  }
});
