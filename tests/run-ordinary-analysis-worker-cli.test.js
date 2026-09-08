const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createAuditRecoveryTerminalisationProof }
  = require('../lib/storylines/ordinary-analysis-audit-recovery-terminalisation');
const { createCompletedAuditRetryReconciliationProof }
  = require('../lib/storylines/ordinary-analysis-completed-audit-retry-reconciliation');
const { createOrdinarySourceIntakeCatalogue }
  = require('../lib/server/ordinary-source-intake-catalogue');
const { createOrdinarySourceExecutionRegistry, createOrdinarySourceInstalledExecutionPolicy }
  = require('../lib/server/ordinary-source-execution-registry');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');
const { argumentsFrom, main } = require('../scripts/run-ordinary-analysis-worker');

const hex = character => character.repeat(64);

function terminalisationPair() {
  const expectedRequest = { schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: { selection_key: `intake/${hex('5')}`,
      request_nonce: '11111111-1111-4111-8111-111111111111' },
    binding: { host_id: 'local', source_bundle_id: `local-source-bundle:${hex('1')}`,
      extraction_profile_identity: { profile_id: 'extract', version: '2.1',
        contract_version: 'extract/2.1', digest: hex('2') },
      source_audit_profile_identity: { profile_id: 'audit', version: '2.1',
        contract_version: 'audit/2.1', digest: hex('3') },
      runner_version: 'runner/1', provider_settings_digest: hex('4'),
      assessment_partition: 'DEVELOPMENT' } };
  const jobId = contentId('ordinary-analysis-job', expectedRequest);
  const originalAttemptId = `codex-cli-attempt:${hex('e')}`;
  const retryAttemptId = `codex-cli-attempt:${hex('1')}`;
  const proof = createAuditRecoveryTerminalisationProof({
    ordinary_analysis_job_id: jobId, expected_job_version: 9,
    expected_job_request: expectedRequest, expected_host_id: 'local',
    original_worker_state_record_sha256: hex('6'),
    original_worker_state_file_sha256: hex('7'),
    audit_run_id: `candidate-source-audit-run:${hex('8')}`,
    audit_batch_id: `candidate-source-audit-batch:${hex('9')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('a')}`,
    model_request_digest: `model-request:${hex('b')}`,
    provider_request_digest: hex('c'), provider_invocation_digest: hex('d'),
    original_attempt: { attempt_id: originalAttemptId, journal_record_sha256: hex('f'),
      journal_file_sha256: hex('0'), state: 'TRANSPORT_FAILED',
      failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM',
      final_response_state: 'MISSING' },
    retry_attempt: { attempt_id: retryAttemptId, retry_of_attempt_id: originalAttemptId,
      journal_record_sha256: hex('2'), journal_file_sha256: hex('3'),
      state: 'TRANSPORT_FAILED', failure_code: 'CODEX_CLI_TIMEOUT',
      exit_signal: 'SIGTERM', final_response_state: 'MISSING' },
    exhausted_durable_reserved_calls: 273 });
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: jobId, request: structuredClone(expectedRequest), status: 'FAILED',
    version: 10, created_at: '2026-09-08T12:00:00.000Z',
    updated_at: '2026-09-08T12:01:00.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' } };
  const body = { schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof, ordinary_analysis_job_id: jobId, prior_job_version: 9, resulting_job_version: 10,
    terminalised_at: job.updated_at, resulting_status: 'FAILED',
    resulting_outcome: structuredClone(job.outcome) };
  return { originalAttemptId, retryAttemptId, pair: { job, terminalisation: {
    terminalisation_id: contentId('ordinary-analysis-audit-recovery-terminalisation', body),
    ...body } } };
}

function reconciliationPair() {
  const expectedRequest = { schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: { selection_key: `intake/${hex('5')}`,
      request_nonce: '11111111-1111-4111-8111-111111111111' },
    binding: { host_id: 'local', source_bundle_id: `local-source-bundle:${hex('1')}`,
      extraction_profile_identity: { profile_id: 'extract', version: '2.1',
        contract_version: 'extract/2.1', digest: hex('2') },
      source_audit_profile_identity: { profile_id: 'audit', version: '2.1',
        contract_version: 'audit/2.1', digest: hex('3') },
      runner_version: 'runner/1', provider_settings_digest: hex('4'),
      assessment_partition: 'DEVELOPMENT' } };
  const jobId = contentId('ordinary-analysis-job', expectedRequest);
  const originalAttemptId = `codex-cli-attempt:${hex('e')}`;
  const retryAttemptId = `codex-cli-attempt:${hex('1')}`;
  const proof = createCompletedAuditRetryReconciliationProof({
    ordinary_analysis_job_id: jobId, expected_job_version: 33,
    expected_job_request: expectedRequest, expected_host_id: 'local',
    original_worker_record_sha256: hex('5'), original_worker_file_sha256: hex('6'),
    audit_run_id: `candidate-source-audit-run:${hex('7')}`,
    base_analysis_snapshot_id: `analysis-snapshot:${hex('8')}`,
    base_analysis_snapshot_digest: hex('9'),
    audit_profile_identity: expectedRequest.binding.source_audit_profile_identity,
    audit_batch_id: `candidate-source-audit-batch:${hex('a')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('b')}`,
    completed_model_run_id: `candidate-source-audit-model-run:${hex('c')}`,
    model_request_digest: `model-request:${hex('d')}`, provider_request_digest: hex('e'),
    provider_invocation_digest: hex('f'), original_attempt_id: originalAttemptId,
    original_attempt_record_sha256: hex('1'), retry_attempt_id: retryAttemptId,
    retry_attempt_record_sha256: hex('2'), accepted_retry_validation_digest: hex('3'),
    recovery_reservation_event_id: `candidate-source-audit-recovery-event:${hex('4')}`,
    recovery_completion_event_id: `candidate-source-audit-recovery-event:${hex('5')}`,
    completed_batch_ids_digest: hex('6'), completed_batch_count: 10, total_batch_count: 95,
    completed_source_units: 229, total_source_units: 229,
    expected_durable_reserved_calls: 284 });
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: jobId, request: structuredClone(expectedRequest), status: 'PAUSED',
    version: 34, created_at: '2026-09-08T12:00:00.000Z',
    updated_at: '2026-09-08T12:01:00.000Z', claim: null,
    outcome: structuredClone(proof.resulting_outcome) };
  const body = { schema: 'storylines-ordinary-analysis-completed-audit-retry-reconciliation/1.0.0',
    proof, ordinary_analysis_job_id: jobId, prior_job_version: 33,
    resulting_job_version: 34, reconciled_at: job.updated_at, resulting_status: 'PAUSED',
    resulting_outcome: structuredClone(job.outcome) };
  return { originalAttemptId, retryAttemptId, pair: { job, reconciliation: {
    reconciliation_id: contentId('ordinary-analysis-completed-audit-retry-reconciliation', body),
    ...body } } };
}

test('local worker command performs exactly one iteration and does not acknowledge it', async () => {
  assert.deepEqual(argumentsFrom([]), { acknowledge: false });
  assert.deepEqual(argumentsFrom(['--acknowledge-result', '/private/result.json']), {
    acknowledge: true, resultFile: '/private/result.json'
  });
  for (const argv of [['--unknown'], ['--acknowledge'], ['--acknowledge-result', 'relative.json'],
    ['--acknowledge-result', '/one', 'extra']]) {
    assert.throws(() => argumentsFrom(argv), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
  }

  let runs = 0;
  let acknowledgements = 0;
  let output = '';
  const result = { status: 'IDLE', outcome: null,
    ordinary_analysis_job_id: null, version: null };
  const runtimeFactory = () => ({
    async runOneIteration() { runs += 1; return structuredClone(result); },
    acknowledgeFinalised() { acknowledgements += 1; throw new Error('MUST_NOT_ACKNOWLEDGE'); }
  });
  await main([], { runtimeFactory, stdout: { write(value) { output += value; } }, env: {} });
  assert.equal(runs, 1);
  assert.equal(acknowledgements, 0);
  assert.equal(output, `${JSON.stringify(result)}\n`);
  for (const status of ['QUEUED', 'RUNNING']) {
    await assert.rejects(main([], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ async runOneIteration() {
        return { status, outcome: null,
          ordinary_analysis_job_id: `ordinary-analysis-job:${'b'.repeat(64)}`, version: 2 };
      } }) }), /RESULT_INVALID/);
  }
});

test('local worker command reports exact recovery results before database finalisation', async () => {
  const recovery = { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
  const results = [
    { ...recovery, ordinary_analysis_job_id: null, version: null },
    { ...recovery, ordinary_analysis_job_id: `ordinary-analysis-job:${'d'.repeat(64)}`, version: 1 }
  ];
  for (const result of results) {
    let output = '';
    assert.deepEqual(await main([], { env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({ async runOneIteration() { return structuredClone(result); } }) }), result);
    assert.equal(output, `${JSON.stringify(result)}\n`);
  }

  for (const result of [
    { ...recovery, ordinary_analysis_job_id: null, version: 1 },
    { ...recovery, ordinary_analysis_job_id: `ordinary-analysis-job:${'d'.repeat(64)}`, version: null }
  ]) {
    await assert.rejects(main([], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ async runOneIteration() { return result; } }) }), /RESULT_INVALID/);
  }
});

test('acknowledgement archives only the exact saved terminal result', async () => {
  let runs = 0;
  let acknowledged;
  let output = '';
  const result = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 1, total_source_units: 120 },
  ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`, version: 2 };
  const archive = '/private/state/ordinary-analysis-worker-state.json.abc.completed';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-ack-')));
  try {
    const resultFile = path.join(root, 'result.json');
    fs.writeFileSync(resultFile, JSON.stringify(result), { mode: 0o600 });
    await main(['--acknowledge-result', resultFile], {
      env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({
        async runOneIteration() { runs += 1; throw new Error('MUST_NOT_RUN'); },
        acknowledgeFinalised(value) { acknowledged = structuredClone(value); return archive; }
      })
    });
    assert.equal(runs, 0);
    assert.deepEqual(acknowledged, result);
    assert.deepEqual(JSON.parse(output), { status: 'ACKNOWLEDGED',
      archived_record: path.basename(archive),
      terminal: result });
    assert.equal(output.includes('/private/'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acknowledgement refuses unsafe or non-terminal result files before runtime use', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-ack-')));
  try {
    const invalid = path.join(root, 'invalid.json');
    fs.writeFileSync(invalid, JSON.stringify({ status: 'IDLE', outcome: null,
      ordinary_analysis_job_id: null, version: null, private: 'extra' }), { mode: 0o600 });
    const open = path.join(root, 'open.json');
    fs.writeFileSync(open, '{}', { mode: 0o644 });
    const linked = path.join(root, 'linked.json');
    fs.symlinkSync(invalid, linked);
    const running = path.join(root, 'running.json');
    fs.writeFileSync(running, JSON.stringify({ status: 'RUNNING', outcome: null,
      ordinary_analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}`, version: 2 }),
    { mode: 0o600 });
    const localRecovery = path.join(root, 'local-recovery.json');
    fs.writeFileSync(localRecovery, JSON.stringify({ status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: null, version: null }), { mode: 0o600 });
    const claimedRecovery = path.join(root, 'claimed-recovery.json');
    fs.writeFileSync(claimedRecovery, JSON.stringify({ status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}`, version: 1 }),
    { mode: 0o600 });
    for (const file of [invalid, open, linked, running, localRecovery, claimedRecovery,
      path.join(root, 'missing.json')]) {
      let created = 0;
      await assert.rejects(main(['--acknowledge-result', file], {
        env: {}, stdout: { write() {} }, runtimeFactory() {
          created += 1;
          return { acknowledgeFinalised() { throw new Error('MUST_NOT_ACKNOWLEDGE'); } };
        }
      }), /RESULT_(?:FILE_)?INVALID/);
      assert.equal(created, 0);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('explicit audit timeout recovery validates exact arguments before one runtime call', async () => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const attemptId = `codex-cli-attempt:${'b'.repeat(64)}`;
  const argv = ['--recover-audit-timeout', jobId, attemptId,
    '--max-total-reserved-calls', '12'];
  assert.deepEqual(argumentsFrom(argv), { acknowledge: false, recoverAuditTimeout: true,
    ordinaryAnalysisJobId: jobId, failedAttemptId: attemptId, maxTotalReservedCalls: 12 });

  for (const invalid of [
    ['--recover-audit-timeout', jobId, attemptId],
    ['--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls', ''],
    ['--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls', '01'],
    ['--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls', '-1'],
    ['--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls', '1.0'],
    ['--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls',
      String(Number.MAX_SAFE_INTEGER + 1)],
    ['--recover-audit-timeout', 'ordinary-analysis-job:bad', attemptId,
      '--max-total-reserved-calls', '1'],
    ['--recover-audit-timeout', jobId, 'codex-cli-attempt:bad',
      '--max-total-reserved-calls', '1'],
    ['--max-total-reserved-calls', '1', '--recover-audit-timeout', jobId, attemptId],
    [...argv, '--max-total-reserved-calls', '12'],
    ['--acknowledge-result', '/private/result.json', ...argv]
  ]) {
    let constructions = 0;
    assert.throws(() => argumentsFrom(invalid), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    await assert.rejects(main(invalid, { env: {}, stdout: { write() {} }, runtimeFactory() {
      constructions++; throw new Error('MUST_NOT_CONSTRUCT');
    } }), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    assert.equal(constructions, 0);
  }

  let constructions = 0;
  let recoveries = 0;
  let iterations = 0;
  let acknowledgements = 0;
  let input;
  let output = '';
  const terminal = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 40, total_source_units: 120 },
  ordinary_analysis_job_id: jobId, version: 4 };
  const result = await main(argv, { env: { PRIVATE: 'not printed' },
    stdout: { write(value) { output += value; } }, runtimeFactory({ env }) {
      constructions++; assert.deepEqual(env, { PRIVATE: 'not printed' });
      return {
        async recoverTimedOutAudit(value) { recoveries++; input = structuredClone(value);
          return structuredClone(terminal); },
        async runOneIteration() { iterations++; throw new Error('MUST_NOT_RUN'); },
        acknowledgeFinalised() { acknowledgements++; throw new Error('MUST_NOT_ACKNOWLEDGE'); }
      };
    } });
  assert.deepEqual(result, terminal);
  assert.deepEqual(input, { ordinary_analysis_job_id: jobId,
    failed_attempt_id: attemptId, maxTotalReservedCalls: 12 });
  assert.equal(constructions, 1);
  assert.equal(recoveries, 1);
  assert.equal(iterations, 0);
  assert.equal(acknowledgements, 0);
  assert.equal(output, `${JSON.stringify(terminal)}\n`);
  assert.equal(output.includes('PRIVATE'), false);
});

test('exhausted audit recovery terminalisation is an exact operator-only command', async () => {
  const { originalAttemptId, retryAttemptId, pair } = terminalisationPair();
  const jobId = pair.job.ordinary_analysis_job_id;
  const argv = ['--fail-exhausted-audit-recovery', jobId, originalAttemptId, retryAttemptId,
    '--expected-job-version', '9', '--expected-durable-reserved-calls', '273'];
  assert.deepEqual(argumentsFrom(argv), { acknowledge: false, failExhaustedAuditRecovery: true,
    ordinaryAnalysisJobId: jobId, originalAttemptId, retryAttemptId,
    expectedJobVersion: 9, expectedDurableReservedCalls: 273 });

  for (const invalid of [
    argv.slice(0, -1),
    [...argv.slice(0, -1), '0273'],
    [...argv.slice(0, 5), '0', ...argv.slice(6)],
    [argv[0], jobId, originalAttemptId, originalAttemptId, ...argv.slice(4)],
    [argv[0], 'ordinary-analysis-job:bad', ...argv.slice(2)],
    [argv[0], jobId, 'codex-cli-attempt:bad', ...argv.slice(3)],
    [argv[0], jobId, originalAttemptId, 'codex-cli-attempt:bad', ...argv.slice(4)],
    [argv[0], jobId, originalAttemptId, retryAttemptId,
      '--expected-durable-reserved-calls', '273', '--expected-job-version', '9'],
    [...argv, 'extra']
  ]) {
    let constructions = 0;
    assert.throws(() => argumentsFrom(invalid), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    await assert.rejects(main(invalid, { env: {}, stdout: { write() {} }, runtimeFactory() {
      constructions += 1; throw new Error('MUST_NOT_CONSTRUCT');
    } }), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    assert.equal(constructions, 0);
  }

  let input;
  let calls = 0;
  let iterations = 0;
  let acknowledgements = 0;
  let output = '';
  const result = await main(argv, { env: {}, stdout: { write(value) { output += value; } },
    runtimeFactory() { return {
      async failExhaustedAuditRecovery(value) {
        calls += 1; input = structuredClone(value); return structuredClone(pair);
      },
      async runOneIteration() { iterations += 1; throw new Error('MUST_NOT_RUN'); },
      acknowledgeFinalised() { acknowledgements += 1; throw new Error('MUST_NOT_ACKNOWLEDGE'); }
    }; } });
  assert.deepEqual(input, { ordinary_analysis_job_id: jobId,
    original_attempt_id: originalAttemptId, retry_attempt_id: retryAttemptId,
    expected_job_version: 9, expected_durable_reserved_calls: 273 });
  assert.deepEqual(result, pair);
  assert.equal(calls, 1);
  assert.equal(iterations, 0);
  assert.equal(acknowledgements, 0);
  assert.deepEqual(JSON.parse(output), { status: 'FAILED',
    ordinary_analysis_job_id: jobId, version: 10,
    terminalisation_id: pair.terminalisation.terminalisation_id,
    terminalisation_proof_id: pair.terminalisation.proof.terminalisation_proof_id,
    worker_state_archived: true });
  assert.equal(output.includes('request_nonce'), false);
  assert.equal(output.includes('provider_invocation_digest'), false);

  for (const changed of [
    [argv[0], jobId, originalAttemptId, `codex-cli-attempt:${hex('2')}`, ...argv.slice(4)],
    [...argv.slice(0, -1), '274']
  ]) {
    let refusedOutput = '';
    await assert.rejects(main(changed, { env: {},
      stdout: { write(value) { refusedOutput += value; } },
      runtimeFactory: () => ({ async failExhaustedAuditRecovery() {
        return structuredClone(pair);
      } }) }), /ORDINARY_ANALYSIS_WORKER_RESULT_INVALID/);
    assert.equal(refusedOutput, '');
  }
});

test('completed audit retry reconciliation is an exact operator-only command', async () => {
  const { originalAttemptId, retryAttemptId, pair } = reconciliationPair();
  const jobId = pair.job.ordinary_analysis_job_id;
  const argv = ['--reconcile-completed-audit-retry', jobId, originalAttemptId, retryAttemptId,
    '--expected-job-version', '33', '--expected-durable-reserved-calls', '284'];
  assert.deepEqual(argumentsFrom(argv), { acknowledge: false, reconcileCompletedAuditRetry: true,
    ordinaryAnalysisJobId: jobId, originalAttemptId, retryAttemptId,
    expectedJobVersion: 33, expectedDurableReservedCalls: 284 });

  for (const invalid of [
    argv.slice(0, -1),
    argv.slice(0, -2),
    [...argv.slice(0, -1), '0284'],
    [...argv.slice(0, 5), '0', ...argv.slice(6)],
    [...argv.slice(0, 5), '-1', ...argv.slice(6)],
    [...argv.slice(0, 5), '1.0', ...argv.slice(6)],
    [...argv.slice(0, 5), '9007199254740992', ...argv.slice(6)],
    [...argv.slice(0, 7), '0'],
    [...argv.slice(0, 7), '-1'],
    [...argv.slice(0, 7), '1.0'],
    [...argv.slice(0, 7), '9007199254740992'],
    [argv[0], jobId, originalAttemptId, originalAttemptId, ...argv.slice(4)],
    [argv[0], 'ordinary-analysis-job:bad', ...argv.slice(2)],
    [argv[0], jobId, 'codex-cli-attempt:bad', ...argv.slice(3)],
    [argv[0], jobId, originalAttemptId, 'codex-cli-attempt:bad', ...argv.slice(4)],
    [argv[0], jobId, originalAttemptId, retryAttemptId,
      '--expected-durable-reserved-calls', '284', '--expected-job-version', '33'],
    [...argv, 'extra'],
    ['--acknowledge-result', '/private/result.json', ...argv]
  ]) {
    let constructions = 0;
    assert.throws(() => argumentsFrom(invalid), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    await assert.rejects(main(invalid, { env: {}, stdout: { write() {} }, runtimeFactory() {
      constructions += 1; throw new Error('MUST_NOT_CONSTRUCT');
    } }), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
    assert.equal(constructions, 0);
  }

  let input;
  let calls = 0;
  let iterations = 0;
  let acknowledgements = 0;
  let output = '';
  const result = await main(argv, { env: {}, stdout: { write(value) { output += value; } },
    runtimeFactory() { return {
      async reconcileCompletedAuditRetry(value) {
        calls += 1; input = structuredClone(value); return structuredClone(pair);
      },
      async runOneIteration() { iterations += 1; throw new Error('MUST_NOT_RUN'); },
      acknowledgeFinalised() { acknowledgements += 1; throw new Error('MUST_NOT_ACKNOWLEDGE'); }
    }; } });
  assert.deepEqual(input, { ordinary_analysis_job_id: jobId,
    original_attempt_id: originalAttemptId, retry_attempt_id: retryAttemptId,
    expected_job_version: 33, expected_durable_reserved_calls: 284 });
  assert.deepEqual(result, pair);
  assert.equal(calls, 1);
  assert.equal(iterations, 0);
  assert.equal(acknowledgements, 0);
  assert.deepEqual(JSON.parse(output), { status: 'PAUSED', ordinary_analysis_job_id: jobId,
    version: 34, reconciliation_id: pair.reconciliation.reconciliation_id,
    reconciliation_proof_id: pair.reconciliation.proof.reconciliation_proof_id,
    worker_state_archived: true });
  assert.equal(output.includes('request_nonce'), false);
  assert.equal(output.includes('provider_invocation_digest'), false);

  for (const [label, changed] of [
    ['job', [argv[0], `ordinary-analysis-job:${hex('0')}`, ...argv.slice(2)]],
    ['version', [...argv.slice(0, 5), '34', ...argv.slice(6)]],
    ['original attempt', [argv[0], jobId, `codex-cli-attempt:${hex('2')}`, ...argv.slice(3)]],
    ['retry attempt', [argv[0], jobId, originalAttemptId,
      `codex-cli-attempt:${hex('2')}`, ...argv.slice(4)]],
    ['reserved calls', [...argv.slice(0, -1), '285']]
  ]) {
    let refusedOutput = '';
    await assert.rejects(main(changed, { env: {},
      stdout: { write(value) { refusedOutput += value; } },
      runtimeFactory: () => ({ async reconcileCompletedAuditRetry() {
        return structuredClone(pair);
      } }) }),
    /ORDINARY_ANALYSIS_WORKER_RESULT_INVALID/);
    assert.equal(refusedOutput, '', label);
  }
});

test('audit timeout recovery default loader resolves an installed intake without source intake', async t => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const attemptId = `codex-cli-attempt:${'b'.repeat(64)}`;
  const argv = ['--recover-audit-timeout', jobId, attemptId,
    '--max-total-reserved-calls', '12'];
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worker-recovery-source-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const registryDirectory = path.join(root, 'registry');
  const codexHome = path.join(root, 'codex-home');
  for (const directory of [registryDirectory, codexHome]) fs.mkdirSync(directory, { mode: 0o700 });
  const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high',
    binaryPath: process.execPath, parentEnv: { CODEX_HOME: codexHome },
    maxInputBytes: 131072, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const provider = createCodexCliModelProvider(providerOptions);
  const policy = createOrdinarySourceInstalledExecutionPolicy({ policy_id: 'source-policy',
    version: '1.0.0', durable_invocation_identity: provider.durableInvocationIdentity,
    provider_options: providerOptions });
  const binding = { transaction_input: { target_identity: '0000000001',
    transaction_anchor: { issuer_cik: '0000000001',
      accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' },
    announced_transaction_ordinal: 0 }, source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'b'.repeat(64) },
  execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' };
  const selections = JSON.stringify([{ source_selection_key: 'source', label: 'Offline source',
    binding }]);
  const catalogue = createOrdinarySourceIntakeCatalogue(selections);
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes });
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const intake = createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'source',
    source_url: 'https://www.sec.gov/Archives/edgar/data/0000000001/000000000126000001/example.htm',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue });
  const registry = createOrdinarySourceExecutionRegistry({ directory: registryDirectory,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install({ intake_request: intake,
    source_package_journal_id: contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: intake.ordinary_source_intake_id }), source_bundle: bundle });
  const env = { STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: selections,
    STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify({ policy_id: policy.policy_id,
      version: policy.version, provider_options: providerOptions }),
    STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: registryDirectory,
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'source-host' };
  let runtimeOptions;
  let recoveries = 0;
  await main(argv, { env, stdout: { write() {} },
    runtimeFactory(options) {
      runtimeOptions = options;
      assert.deepEqual(options.additionalSelectionCatalogue.resolve(installed.selection_key),
        installed.binding);
      assert.equal(options.additionalExecutionCatalogue.resolve(installed.selection_key).directory,
        path.join(registryDirectory, 'intake', intake.ordinary_source_intake_id.split(':')[1],
          'source'));
      return { async recoverTimedOutAudit() {
        recoveries += 1;
        return { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
          completed_source_units: 1, total_source_units: 1 },
        ordinary_analysis_job_id: jobId, version: 2 };
      } };
    } });
  assert.equal(recoveries, 1);
  assert.equal(runtimeOptions.env, env);
  assert.equal(provider.callCount, 0);

  for (const partial of [
    { STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]' },
    { STORYLINES_SOURCE_EXECUTION_POLICY_JSON: '{}',
      STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: '/private/registry' }
  ]) {
    let constructions = 0;
    await assert.rejects(main(argv, { env: partial, stdout: { write() {} },
      recoveryCatalogueFactory() { throw new Error('MUST_NOT_LOAD'); },
      runtimeFactory() { constructions += 1; } }), /WORKER_RUNTIME_CONFIG_INVALID/);
    assert.equal(constructions, 0);
  }

  let ordinaryCatalogueCalls = 0;
  await main([], { env, stdout: { write() {} },
    recoveryCatalogueFactory() { ordinaryCatalogueCalls += 1; throw new Error('MUST_NOT_LOAD'); },
    runtimeFactory: () => ({ async runOneIteration() {
      return { status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null };
    } }) });
  assert.equal(ordinaryCatalogueCalls, 0);
});

test('audit timeout recovery refuses idle, local, rebound and malformed terminal results', async () => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const attemptId = `codex-cli-attempt:${'b'.repeat(64)}`;
  const argv = ['--recover-audit-timeout', jobId, attemptId,
    '--max-total-reserved-calls', '0'];
  const recoveryOutcome = { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' };
  for (const result of [
    { status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null },
    { status: 'RECOVERY_REQUIRED', outcome: recoveryOutcome,
      ordinary_analysis_job_id: null, version: null },
    { status: 'RECOVERY_REQUIRED', outcome: recoveryOutcome,
      ordinary_analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}`, version: 3 },
    { status: 'RUNNING', outcome: null, ordinary_analysis_job_id: jobId, version: 3 }
  ]) {
    let output = '';
    await assert.rejects(main(argv, { env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({ async recoverTimedOutAudit() { return structuredClone(result); } }) }),
    /ORDINARY_ANALYSIS_WORKER_RESULT_INVALID/);
    assert.equal(output, '');
  }
});

test('ordinary, audit recovery and acknowledgement preserve valid retry lineage', async () => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const parentId = `ordinary-analysis-job:${'c'.repeat(64)}`;
  const attemptId = `codex-cli-attempt:${'b'.repeat(64)}`;
  const terminal = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 95, total_source_units: 95 },
  ordinary_analysis_job_id: jobId, version: 9, retry_of_job_id: parentId };

  for (const [argv, method] of [[[], 'runOneIteration'], [[
    '--recover-audit-timeout', jobId, attemptId, '--max-total-reserved-calls', '273'
  ], 'recoverTimedOutAudit']]) {
    let output = '';
    const result = await main(argv, { env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({ async [method]() { return structuredClone(terminal); } }) });
    assert.deepEqual(result, terminal);
    assert.equal(output, `${JSON.stringify(terminal)}\n`);
  }
  for (const flag of ['recovery_replayed', 'pre_audit_checkpoint_applied']) {
    const flagged = { ...terminal, [flag]: true };
    const result = await main([], { env: {}, stdout: { write() {} }, runtimeFactory: () => ({
      async runOneIteration() { return structuredClone(flagged); }
    }) });
    assert.deepEqual(result, flagged);
  }

  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-lineage-')));
  try {
    const file = path.join(root, 'result.json');
    fs.writeFileSync(file, JSON.stringify(terminal), { mode: 0o600 });
    let acknowledged;
    await main(['--acknowledge-result', file], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ acknowledgeFinalised(value) {
        acknowledged = structuredClone(value); return '/private/state/exact.completed';
      } }) });
    assert.deepEqual(acknowledged, terminal);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('retry lineage refuses invalid parents, flags and field combinations', async () => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const parentId = `ordinary-analysis-job:${'c'.repeat(64)}`;
  const base = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 1, total_source_units: 2 },
  ordinary_analysis_job_id: jobId, version: 9, retry_of_job_id: parentId };
  const invalid = [
    { ...base, retry_of_job_id: 'ordinary-analysis-job:bad' },
    { ...base, recovery_replayed: false },
    { ...base, pre_audit_checkpoint_applied: false },
    { ...base, recovery_replayed: true, pre_audit_checkpoint_applied: true },
    { ...base, retry_of_job_id: undefined },
    { ...base, status: 'READY', outcome: { analysis_run_id: `analysis-run:${'d'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'e'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'f'.repeat(64)}`,
      completed_source_units: 2, total_source_units: 2 }, recovery_replayed: true },
    { status: base.status, outcome: base.outcome, ordinary_analysis_job_id: jobId,
      version: 9, recovery_replayed: true },
    { status: 'RECOVERY_REQUIRED', outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: null, version: null, retry_of_job_id: parentId },
    { ...base, unknown: true }
  ];
  for (const result of invalid) await assert.rejects(main([], { env: {}, stdout: { write() {} },
    runtimeFactory: () => ({ async runOneIteration() { return structuredClone(result); } }) }),
  /ORDINARY_ANALYSIS_WORKER_RESULT_INVALID/);
});
