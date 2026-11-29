'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function digest(value) {
  return crypto.createHash('sha256').update(Buffer.isBuffer(value) ? value
    : JSON.stringify(stable(value))).digest('hex');
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

function seal(value) {
  return { ...value, record_sha256: digest(value) };
}

function receipt(proof) {
  const outcome = { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' };
  const terminalisedAt = '2026-09-08T20:00:00.000Z';
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
    request: structuredClone(proof.expected_job_request), status: 'FAILED',
    version: proof.expected_job_version + 1, created_at: '2026-09-08T18:00:00.000Z',
    updated_at: terminalisedAt, claim: null, outcome };
  const body = { schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof: structuredClone(proof), ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
    prior_job_version: proof.expected_job_version,
    resulting_job_version: proof.expected_job_version + 1,
    terminalised_at: terminalisedAt, resulting_status: 'FAILED', resulting_outcome: outcome };
  return { job, terminalisation: { terminalisation_id:
    contentId('ordinary-analysis-audit-recovery-terminalisation', body), ...body } };
}

test('operator terminalisation is crash-safe, idempotent and evidence-bound', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-terminalisation-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const auth = path.join(root, 'auth');
  const stateDirectory = path.join(root, 'state');
  fs.mkdirSync(auth, { mode: 0o700 });
  fs.mkdirSync(stateDirectory, { mode: 0o700 });
  const binary = path.join(root, 'codex');
  fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const sourceDirectory = path.join(root, 'source');
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  fs.mkdirSync(path.join(sourceDirectory, 'analysis'), { mode: 0o700 });

  const selectionKey = 'operator-test';
  const executionRows = [{ selection_key: selectionKey, directory: sourceDirectory,
    assessment_partition: 'DEVELOPMENT', extraction_profile_key: 'phase2-disclosure/2.1',
    source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: binary,
    codex_home: auth, model: 'gpt-5.4', reasoning_effort: 'high', max_input_bytes: 131072,
    max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
  const { createOrdinaryAnalysisWorkerExecutionCatalogue,
    createOrdinaryAnalysisWorkerRuntime }
    = require('../lib/server/ordinary-analysis-worker-runtime');
  const executionCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
    JSON.stringify(executionRows), { hostId: 'test-host' });
  const request = { schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: { selection_key: selectionKey,
      request_nonce: '11111111-1111-4111-8111-111111111111' },
    binding: executionCatalogue.bindingFor(selectionKey) };
  const jobId = contentId('ordinary-analysis-job', request);
  const journalDirectory = path.join(sourceDirectory, 'cli-responses');
  const requestDigest = '7'.repeat(64);
  const providerInvocation = { model: 'test', purpose: 'candidate-source-audit' };
  const originalJournal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  const originalAttemptId = originalJournal.prepareAttempt({ request_digest: requestDigest,
    provider_invocation: providerInvocation }).attempt_id;
  originalJournal.recordTransportFailure({ attempt_id: originalAttemptId,
    failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM' });
  const retryJournal = createFileCodexCliResponseJournal({ directory: journalDirectory,
    retryFailedAttemptId: originalAttemptId });
  const retryAttemptId = retryJournal.prepareAttempt({ request_digest: requestDigest,
    provider_invocation: providerInvocation }).attempt_id;
  retryJournal.recordTransportFailure({ attempt_id: retryAttemptId,
    failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM' });
  const providerInvocationDigest = digest(providerInvocation);
  const profile = executionCatalogue.resolve(selectionKey).source_audit_profile;
  const runBindingBody = { contract_version: profile.contract_version,
    base_analysis_snapshot_id: `analysis-snapshot:${'a'.repeat(64)}`,
    base_analysis_snapshot_digest: `candidate-source-audit-base-snapshot:${'b'.repeat(64)}`,
    profile, prompt: { prompt_id: 'audit', version: '1.0.0', instruction: 'Audit.' },
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS' };
  const runBinding = { ...runBindingBody, binding_digest:
    contentId('candidate-source-audit-run-binding', runBindingBody) };
  const idempotencyKey = 'operator-test';
  const auditRunId = contentId('candidate-source-audit-run',
    { idempotency_key: idempotencyKey, ...runBinding });
  const modelRequestBody = { purpose: 'candidate-source-audit',
    audit_batch_id: `candidate-source-audit-batch:${'4'.repeat(64)}` };
  const modelRequest = { ...modelRequestBody, request_digest: modelRequestDigest(modelRequestBody) };
  const modelBody = { audit_run_id: auditRunId,
    audit_batch_id: modelRequest.audit_batch_id, request_digest: modelRequest.request_digest,
    request: modelRequest, status: 'FAILED', error_code: 'SOURCE_AUDIT_PROVIDER_CALL_FAILED',
    provider: null, model: null, parameters: {}, usage: { input_tokens: null,
      output_tokens: null, cost_usd: null, cost_basis: 'NOT_AVAILABLE' },
    started_at: '2026-09-08T19:00:00.000Z', ended_at: '2026-09-08T19:05:00.000Z' };
  const failedModelRunId = contentId('candidate-source-audit-model-run', modelBody);
  const priorBatchId = `candidate-source-audit-batch:${'3'.repeat(64)}`;
  const priorRequestBody = { purpose: 'candidate-source-audit', audit_batch_id: priorBatchId };
  const priorRequest = { ...priorRequestBody,
    request_digest: modelRequestDigest(priorRequestBody) };
  const priorFailedBody = { ...modelBody, audit_batch_id: priorBatchId,
    request_digest: priorRequest.request_digest, request: priorRequest,
    started_at: '2026-09-08T18:40:00.000Z', ended_at: '2026-09-08T18:45:00.000Z' };
  const priorFailedModelRunId = contentId('candidate-source-audit-model-run', priorFailedBody);
  const priorOutput = { assessments: [] };
  const priorRawResponse = { output: priorOutput };
  const priorCompletedBody = { audit_run_id: auditRunId, audit_batch_id: priorBatchId,
    request_digest: priorRequest.request_digest, request: priorRequest, status: 'COMPLETED',
    raw_response: priorRawResponse, response_digest: contentId('model-response', priorRawResponse),
    provider: null, model: null, parameters: {}, usage: { input_tokens: null,
      output_tokens: null, cost_usd: null, cost_basis: 'NOT_AVAILABLE' },
    started_at: '2026-09-08T18:46:00.000Z', ended_at: '2026-09-08T18:47:00.000Z' };
  const priorCompletedModelRunId = contentId('candidate-source-audit-model-run', priorCompletedBody);
  const priorRecoveryBody = { schema: 'storylines-candidate-source-audit-recovery/1.0.0',
    audit_run_id: auditRunId, audit_batch_id: priorBatchId,
    model_request_digest: priorRequest.request_digest,
    failed_model_run_id: priorFailedModelRunId,
    failed_provider_attempt_id: `codex-cli-attempt:${'1'.repeat(64)}`,
    retry_attempt_id: `codex-cli-attempt:${'2'.repeat(64)}`,
    provider_request_digest: '5'.repeat(64), provider_invocation_digest: '6'.repeat(64),
    failed_run_version: 0 };
  const priorRecoveryId = contentId('candidate-source-audit-recovery', priorRecoveryBody);
  const priorReservationBody = { recovery_id: priorRecoveryId, ...priorRecoveryBody,
    state: 'RESERVED', reserved_at: '2026-09-08T18:45:00.000Z' };
  const priorCompletionBody = { recovery_id: priorRecoveryId,
    retry_attempt_id: priorRecoveryBody.retry_attempt_id, state: 'COMPLETED',
    completed_at: '2026-09-08T18:47:00.000Z' };
  const recovery = { version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.0.0',
    kind: 'AUDIT_RETRY',
    audit_run_id: auditRunId,
    audit_batch_id: `candidate-source-audit-batch:${'4'.repeat(64)}`,
    model_request_digest: modelRequest.request_digest,
    failed_model_run_id: failedModelRunId,
    provider_request_digest: requestDigest, provider_invocation_digest: providerInvocationDigest,
    failed_attempt_id: originalAttemptId, retry_attempt_id: retryAttemptId };
  const recoveryBody = { schema: 'storylines-candidate-source-audit-recovery/1.0.0',
    audit_run_id: recovery.audit_run_id, audit_batch_id: recovery.audit_batch_id,
    model_request_digest: recovery.model_request_digest,
    failed_model_run_id: recovery.failed_model_run_id,
    failed_provider_attempt_id: originalAttemptId, retry_attempt_id: retryAttemptId,
    provider_request_digest: requestDigest, provider_invocation_digest: providerInvocationDigest,
    failed_run_version: 3 };
  const recoveryId = contentId('candidate-source-audit-recovery', recoveryBody);
  const reservationBody = { recovery_id: recoveryId, ...recoveryBody,
    state: 'RESERVED', reserved_at: '2026-09-08T19:06:00.000Z' };
  let auditRun = { audit_run_id: auditRunId, idempotency_key: idempotencyKey, ...runBinding,
    version: 4, status: 'failed', failure: { code: 'SOURCE_AUDIT_PROVIDER_CALL_FAILED',
    audit_batch_id: recovery.audit_batch_id, request_digest: recovery.model_request_digest },
    batch_ids: [priorBatchId, recovery.audit_batch_id], completed_batch_ids: [priorBatchId],
    batch_outputs: { [priorBatchId]: priorOutput },
    recovery_lineage: [
      { recovery_event_id: contentId('candidate-source-audit-recovery-event', priorReservationBody),
        ...priorReservationBody },
      { recovery_event_id: contentId('candidate-source-audit-recovery-event', priorCompletionBody),
        ...priorCompletionBody },
      { recovery_event_id: contentId('candidate-source-audit-recovery-event', reservationBody),
        ...reservationBody }
    ] };
  const modelRuns = [{ model_run_id: priorFailedModelRunId, ...priorFailedBody },
    { model_run_id: priorCompletedModelRunId, ...priorCompletedBody },
    { model_run_id: failedModelRunId, ...modelBody }];
  const auditStore = createFileCandidateSourceAuditStore({
    directory: path.join(sourceDirectory, 'analysis') });
  auditStore.putRun(auditRun);
  for (const modelRun of modelRuns) auditStore.putModelRun(modelRun);
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: jobId, request, status: 'RUNNING', version: 8,
    created_at: '2026-09-08T18:00:00.000Z', updated_at: '2026-09-08T19:00:00.000Z',
    claim: { claim_token: '11111111-1111-4111-8111-111111111111', worker_id: 'worker',
      host_id: 'test-host', claimed_at: '2026-09-08T19:00:00.000Z',
      lease_expires_at: '2026-09-08T19:06:00.000Z' }, outcome: null };
  const result = { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
    ordinary_analysis_job_id: jobId, version: 9 };
  const active = seal({ schema: 'storylines-ordinary-analysis-worker-state/1.3.0',
    host_id: 'test-host', worker_id: 'worker', provider_timeout_ms: 300000, lease_ms: 360000,
    phase: 'FINALISED', claim_intent: null, job, call: null, recovery: null,
    continuation: null, result, audit_timeout_recovery: recovery });
  const stateFile = path.join(stateDirectory, 'ordinary-analysis-worker-state.json');
  const prior = version => seal({ schema: 'prior', job: { ordinary_analysis_job_id: jobId },
    result: { version }, audit_timeout_recovery: version === 6
      ? { kind: 'LEASE_RECONCILIATION', failed_attempt_id: originalAttemptId,
        retry_attempt_id: retryAttemptId } : null });
  writeJson(path.join(stateDirectory,
    `ordinary-analysis-worker-state.json.${prior(3).record_sha256}.completed`), prior(3));
  writeJson(path.join(stateDirectory,
    `ordinary-analysis-worker-state.json.${prior(6).record_sha256}.completed`), prior(6));

  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline',
    STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{ selection_key: selectionKey,
      label: 'Operator test', binding: request.binding }]),
    STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'test-host',
    STORYLINES_ANALYSIS_WORKER_ID: 'worker',
    STORYLINES_ANALYSIS_WORKER_STATE_DIR: stateDirectory,
    STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '300000',
    STORYLINES_ANALYSIS_WORKER_LEASE_MS: '360000' };
  let databaseMode = 'success';
  let savedReceipt = null;
  let rpcCalls = 0;
  let acknowledgeFailure = false;
  function query(data) {
    return { select() { return this; }, eq() { return this; },
      async maybeSingle() { return { data, error: null }; } };
  }
  const client = { async rpc(name, args) {
    assert.equal(name, 'storyline_fail_exhausted_analysis_audit_recovery');
    rpcCalls += 1;
    if (databaseMode === 'refuse') return { data: null, error: { message: 'CAS_REFUSED' } };
    savedReceipt ||= receipt(args.p_proof);
    if (databaseMode === 'lost') return { data: null, error: { message: 'LOST_REPLY' } };
    return { data: structuredClone(savedReceipt), error: null };
  }, from(table) {
    if (!savedReceipt) return query(null);
    if (table === 'storyline_analysis_audit_recovery_terminalisations') {
      return query({ terminalisation: structuredClone(savedReceipt.terminalisation) });
    }
    const { schema, ...row } = savedReceipt.job;
    return query({ schema_version: schema, ...structuredClone(row) });
  } };
  function runtime(total = 273) {
    return createOrdinaryAnalysisWorkerRuntime({ env, clientFactory: () => client,
      workerFactory() {
        const worker = { stateFile, async runOneIteration() {}, acknowledgeFinalised() {},
          async recoverExpiredHostClaim() {}, async recoverTimedOutAudit() {},
          async withExclusiveSession(callback) {
            return callback({ inspect: () => ({ phase: fs.existsSync(stateFile)
              ? 'FINALISED' : null, terminal_result: fs.existsSync(stateFile) ? result : null,
            total_durable_reserved_calls: total }), acknowledgeFinalised(value) {
              assert.deepEqual(value, result);
              if (acknowledgeFailure) throw new Error('ACK_CRASH');
              const destination = `${stateFile}.${active.record_sha256}.completed`;
              fs.renameSync(stateFile, destination);
              return destination;
            } });
          } };
        return worker;
      } });
  }
  const input = { ordinary_analysis_job_id: jobId, original_attempt_id: originalAttemptId,
    retry_attempt_id: retryAttemptId, expected_job_version: 9,
    expected_durable_reserved_calls: 273 };
  function resetActive() {
    const archive = `${stateFile}.${active.record_sha256}.completed`;
    if (fs.existsSync(archive)) fs.unlinkSync(archive);
    writeJson(stateFile, active);
  }

  const auditFile = path.join(sourceDirectory, 'analysis', 'candidate-source-audit.json');
  const multiRecoveryAuditBytes = fs.readFileSync(auditFile);
  const singletonAudit = JSON.parse(multiRecoveryAuditBytes);
  singletonAudit.runs[auditRunId].batch_ids = [recovery.audit_batch_id];
  singletonAudit.runs[auditRunId].completed_batch_ids = [];
  singletonAudit.runs[auditRunId].batch_outputs = {};
  singletonAudit.runs[auditRunId].recovery_lineage.splice(0, 2);
  delete singletonAudit.model_runs[priorFailedModelRunId];
  delete singletonAudit.model_runs[priorCompletedModelRunId];
  singletonAudit.model_run_order = singletonAudit.model_run_order.filter(id =>
    ![priorFailedModelRunId, priorCompletedModelRunId].includes(id));
  writeJson(auditFile, singletonAudit);
  resetActive();
  databaseMode = 'refuse';
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /TERMINALISATION_FAILED/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, multiRecoveryAuditBytes, { mode: 0o600 });
  rpcCalls = 0;

  for (const crossed of [
    seal({ ...active, schema: 'storylines-ordinary-analysis-worker-state/1.3.0',
      audit_timeout_recovery: { ...recovery,
        version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0',
        reconciliation_origin: 'PROVIDER_TIMEOUT_FINALISED' }, record_sha256: undefined }),
    seal({ ...active, schema: 'storylines-ordinary-analysis-worker-state/1.4.0',
      audit_timeout_recovery: { ...recovery,
        version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.0.0' },
      record_sha256: undefined })
  ]) {
    const { record_sha256: omittedCrossHash, ...crossBody } = crossed;
    writeJson(stateFile, seal(Object.fromEntries(Object.entries(crossBody)
      .filter(([, value]) => value !== undefined))));
    const beforeCalls = rpcCalls;
    await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
    assert.equal(rpcCalls, beforeCalls);
  }
  resetActive();
  databaseMode = 'refuse';
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /TERMINALISATION_FAILED/);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)), active);
  savedReceipt = null;
  databaseMode = 'success';
  await assert.rejects(runtime(272).failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  const preArchived = `${stateFile}.${active.record_sha256}.completed`;
  fs.renameSync(stateFile, preArchived);
  await assert.rejects(runtime(274).failExhaustedAuditRecovery(input), /STATE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.renameSync(preArchived, stateFile);
  const auditBytes = fs.readFileSync(auditFile);
  const changedAudit = JSON.parse(auditBytes);
  changedAudit.runs[auditRunId].status = 'completed';
  writeJson(auditFile, changedAudit);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const changedPriorLineage = JSON.parse(auditBytes);
  changedPriorLineage.runs[auditRunId].recovery_lineage[1].retry_attempt_id
    = `codex-cli-attempt:${'0'.repeat(64)}`;
  writeJson(auditFile, changedPriorLineage);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const changedPriorOutput = JSON.parse(auditBytes);
  changedPriorOutput.runs[auditRunId].batch_outputs[priorBatchId] = { assessments: ['changed'] };
  writeJson(auditFile, changedPriorOutput);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const danglingReservation = JSON.parse(auditBytes);
  danglingReservation.runs[auditRunId].recovery_lineage.push(
    structuredClone(danglingReservation.runs[auditRunId].recovery_lineage[2]));
  writeJson(auditFile, danglingReservation);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const reusedAttempt = JSON.parse(auditBytes);
  const reusedPriorRecoveryBody = { ...priorRecoveryBody,
    failed_provider_attempt_id: retryAttemptId };
  const reusedPriorRecoveryId = contentId('candidate-source-audit-recovery',
    reusedPriorRecoveryBody);
  const reusedPriorReservationBody = { recovery_id: reusedPriorRecoveryId,
    ...reusedPriorRecoveryBody, state: 'RESERVED',
    reserved_at: priorReservationBody.reserved_at };
  const reusedPriorCompletionBody = { recovery_id: reusedPriorRecoveryId,
    retry_attempt_id: reusedPriorRecoveryBody.retry_attempt_id, state: 'COMPLETED',
    completed_at: priorCompletionBody.completed_at };
  reusedAttempt.runs[auditRunId].recovery_lineage.splice(0, 2,
    { recovery_event_id: contentId('candidate-source-audit-recovery-event',
      reusedPriorReservationBody), ...reusedPriorReservationBody },
    { recovery_event_id: contentId('candidate-source-audit-recovery-event',
      reusedPriorCompletionBody), ...reusedPriorCompletionBody });
  writeJson(auditFile, reusedAttempt);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const changedModel = JSON.parse(auditBytes);
  changedModel.model_runs[failedModelRunId].request.purpose = 'changed';
  writeJson(auditFile, changedModel);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /EVIDENCE_INVALID/);
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  const retryFile = path.join(journalDirectory,
    `${retryAttemptId.slice('codex-cli-attempt:'.length)}.json`);
  const retryBytes = fs.readFileSync(retryFile);
  const changedRetry = JSON.parse(retryBytes);
  changedRetry.validations = [{ parser_version: 'changed', state: 'REFUSED',
    result_code: 'CHANGED' }];
  writeJson(retryFile, changedRetry);
  await assert.rejects(runtime().failExhaustedAuditRecovery(input));
  assert.equal(rpcCalls, 1);
  fs.writeFileSync(retryFile, retryBytes, { mode: 0o600 });

  acknowledgeFailure = true;
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /ACK_CRASH/);
  assert.equal(fs.existsSync(stateFile), true);
  acknowledgeFailure = false;
  const originalFsync = fs.fsyncSync;
  let failFsync = true;
  let operatorFsyncCalls = 0;
  fs.fsyncSync = descriptor => {
    operatorFsyncCalls += 1;
    originalFsync(descriptor);
    if (failFsync) { failFsync = false; throw new Error('FSYNC_CRASH'); }
  };
  t.after(() => { fs.fsyncSync = originalFsync; });
  await assert.rejects(runtime().failExhaustedAuditRecovery(input), /FSYNC_CRASH/);
  assert.equal(fs.existsSync(stateFile), false);
  const activeResult = await runtime(999).failExhaustedAuditRecovery(input);
  assert.equal(activeResult.job.status, 'FAILED');
  assert.equal(activeResult.terminalisation.proof.exhausted_durable_reserved_calls, 273);
  assert.equal(fs.existsSync(stateFile), false);
  assert.deepEqual(fs.readFileSync(auditFile), auditBytes);

  const unrelated = { unrelated: true };
  writeJson(stateFile, unrelated);
  const unrelatedBefore = fs.readFileSync(stateFile);
  databaseMode = 'lost';
  const cold = await runtime(999).failExhaustedAuditRecovery(input);
  assert.deepEqual(cold, activeResult);
  assert.deepEqual(fs.readFileSync(stateFile), unrelatedBefore);
  assert.equal(operatorFsyncCalls, 3);
  assert.equal(fs.readdirSync(stateDirectory).filter(name => name.endsWith('.completed')).length, 3);

  fs.fsyncSync = originalFsync;
  const realStateDirectory = path.join(root, 'real-state');
  fs.mkdirSync(realStateDirectory, { mode: 0o700 });
  const realStateFile = path.join(realStateDirectory, 'ordinary-analysis-worker-state.json');
  const claimedAt = '2026-09-08T19:10:00.000Z';
  const leaseExpiresAt = '2026-09-08T19:21:00.000Z';
  const claimIntent = { claim_token: '22222222-2222-4222-8222-222222222222',
    provider_timeout_ms: 600000, claimed_at: claimedAt, lease_expires_at: leaseExpiresAt };
  const claimedJob = { ...structuredClone(job), claim: { ...claimIntent,
    worker_id: 'worker', host_id: 'test-host' } };
  const recoveredJob = { ...structuredClone(job), status: 'RECOVERY_REQUIRED', version: 6,
    updated_at: '2026-09-08T19:06:00.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
  const fullRecovery = { version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.0.0',
    kind: 'AUDIT_RETRY', prior_worker_record_sha256: '8'.repeat(64),
    reconciliation_record_sha256: '9'.repeat(64), recovered_job: recoveredJob,
    audit_run_id: recovery.audit_run_id, audit_batch_id: recovery.audit_batch_id,
    model_request_digest: recovery.model_request_digest,
    failed_model_run_id: recovery.failed_model_run_id,
    failed_attempt_id: originalAttemptId, retry_attempt_id: retryAttemptId,
    provider_request_digest: requestDigest, provider_invocation_digest: providerInvocationDigest,
    retry_provider_timeout_ms: 600000, retry_lease_ms: 660000,
    retry_claimed_at: claimedAt, retry_initial_lease_expires_at: leaseExpiresAt };
  const realState = seal({ schema: 'storylines-ordinary-analysis-worker-state/1.3.0',
    host_id: 'test-host', worker_id: 'worker', provider_timeout_ms: 300000, lease_ms: 360000,
    phase: 'FINALISED', claim_intent: claimIntent, job: claimedJob,
    call: { durable_invocation_identity:
      executionCatalogue.resolve(selectionKey).durable_invocation_identity, reserved_calls: 1 },
    result, recovery: null, continuation: null, audit_timeout_recovery: fullRecovery });
  writeJson(realStateFile, realState);
  const realEnv = { ...env, STORYLINES_ANALYSIS_WORKER_STATE_DIR: realStateDirectory };
  savedReceipt = null;
  databaseMode = 'success';
  const realInput = { ...input, expected_durable_reserved_calls: 1 };
  const realRuntime = () => createOrdinaryAnalysisWorkerRuntime({ env: realEnv,
    clientFactory: () => client });
  const realResult = await realRuntime().failExhaustedAuditRecovery(realInput);
  assert.equal(realResult.job.status, 'FAILED');
  assert.equal(fs.existsSync(realStateFile), false);
  const realArchive = `${realStateFile}.${realState.record_sha256}.completed`;
  assert.equal(fs.existsSync(realArchive), true);
  assert.deepEqual(await realRuntime().failExhaustedAuditRecovery(realInput), realResult);
  assert.deepEqual(JSON.parse(fs.readFileSync(realArchive)), realState);

  const providerStateDirectory = path.join(root, 'provider-state');
  fs.mkdirSync(providerStateDirectory, { mode: 0o700 });
  const providerStateFile = path.join(providerStateDirectory,
    'ordinary-analysis-worker-state.json');
  const providerRecovery = { ...fullRecovery,
    version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0',
    reconciliation_origin: 'PROVIDER_TIMEOUT_FINALISED',
    recovered_job: { ...recoveredJob,
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } } };
  const { record_sha256: omittedRealStateHash, ...realStateBody } = realState;
  const providerState = seal({ ...realStateBody,
    schema: 'storylines-ordinary-analysis-worker-state/1.4.0',
    audit_timeout_recovery: providerRecovery });
  writeJson(providerStateFile, providerState);
  savedReceipt = null;
  const providerEnv = { ...env, STORYLINES_ANALYSIS_WORKER_STATE_DIR: providerStateDirectory };
  const providerRuntime = () => createOrdinaryAnalysisWorkerRuntime({ env: providerEnv,
    clientFactory: () => client });
  const providerResult = await providerRuntime().failExhaustedAuditRecovery(realInput);
  assert.equal(providerResult.job.status, 'FAILED');
  assert.equal(fs.existsSync(providerStateFile), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(
    `${providerStateFile}.${providerState.record_sha256}.completed`)), providerState);
});
