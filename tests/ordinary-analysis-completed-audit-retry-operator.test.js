'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, candidateSourceAuditValuePointers }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');
const { createOrdinaryAnalysisWorkerExecutionCatalogue,
  createOrdinaryAnalysisWorkerRuntime }
  = require('../lib/server/ordinary-analysis-worker-runtime');
const { validateCompletedAuditRetryReconciliation }
  = require('../lib/storylines/ordinary-analysis-completed-audit-retry-reconciliation');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function hash(value) {
  return crypto.createHash('sha256').update(Buffer.isBuffer(value) ? value
    : JSON.stringify(stable(value))).digest('hex');
}

function seal(value) { return { ...value, record_sha256: hash(value) }; }

function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-operator' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'completed-retry-operator-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = path.join(root, 'source');
  saveLocalSourceBundle({ directory, bundle });
  const proposal = index => ({ bidder: `Party ${index}`, target: `Target ${index}`,
    proposal_date: '2025-01-01', consideration: '$10 per share', proposal_label: null,
    source_binding_characterisation: null });
  const extraction = createModelProvider({ provider: 'fixture', model: 'fixture',
    complete: async request => ({ candidates: request.sequence_index === 0
      ? Array.from({ length: 33 }, (_, index) => ({ concept_id: 'bid.proposal',
        value: proposal(index), quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(proposal(index)).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) })) : [],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
      concept_ids: request.sequence_index === 0 ? ['bid.proposal'] : [] } }) });
  const extracted = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    provider: extraction, maxModelCalls: bundle.source_units.length });
  assert.equal(extracted.analysis_status, 'ready');
  const auth = path.join(root, 'auth');
  const states = path.join(root, 'states');
  fs.mkdirSync(auth, { mode: 0o700 });
  fs.mkdirSync(states, { mode: 0o700 });
  const binary = path.join(root, 'codex');
  const transportMarker = path.join(root, 'operator-transport-ran');
  fs.writeFileSync(binary, `#!/bin/sh\ntouch '${transportMarker}'\nexit 99\n`, { mode: 0o700 });
  const providerOptions = { binaryPath: binary, parentEnv: { CODEX_HOME: auth },
    model: 'fixture-model', reasoningEffort: 'medium', maxInputBytes: 262144,
    maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const responses = path.join(directory, 'cli-responses');
  const firstJournal = createFileCodexCliResponseJournal({ directory: responses });
  let transports = 0;
  const timedOut = createCodexCliModelProvider({ ...providerOptions, journal: firstJournal,
    transport: async () => { transports += 1; const error = new Error('CODEX_CLI_TIMEOUT');
      error.transportResult = { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' };
      throw error; } });
  const failed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider: timedOut });
  assert.equal(failed.source_audit.status, 'failed');
  const originalAttempt = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8')))[0];
  const retryJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: originalAttempt.attempt_id });
  const retry = createCodexCliModelProvider({ ...providerOptions, journal: retryJournal,
    transport: async input => { transports += 1;
      const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
      const output = { audit_batch_id: request.audit_batch_id,
        target_process_profile_binding: request.target_process_profile_binding,
        findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
            json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
              source_unit_id: candidate.source_unit_id,
              quotation: candidate.evidence.quotation }] })), source_findings: [],
          concept_fit: { state: 'SUPPORTED', reason: 'The passage states the fact.',
            citations: [{ source_unit_id: candidate.source_unit_id,
              quotation: candidate.evidence.quotation }] } })), audit_proposals: [] };
      return { exitCode: 0, exitSignal: null, stderr: '', stdout: jsonl(output) }; },
    nativeFinalReader: async (_file, _maximum, result) => {
      const row = result.stdout.split('\n').map(JSON.parse)
        .find(item => item.type === 'item.completed');
      return { state: 'PRESENT', text: row.item.text };
    } });
  const recovered = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider: retry,
    maxModelCalls: 1, sourceAuditRecovery: { journal: retryJournal,
      failed_attempt_id: originalAttempt.attempt_id } });
  assert.equal(recovered.source_audit.status, 'partial');
  assert.equal(recovered.source_audit.completed_batches, 1);
  assert.ok(recovered.source_audit.total_batches > 1);
  const attempts = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8')));
  const retryAttempt = attempts.find(row => row.retry_of_attempt_id === originalAttempt.attempt_id);
  const auditStore = createFileCandidateSourceAuditStore({ directory: path.join(directory, 'analysis'),
    readOnly: true });
  const auditRun = auditStore.listRuns().find(row => row.status === 'partial');
  const failedModel = auditStore.listModelRuns(auditRun.audit_run_id)
    .find(row => row.status === 'FAILED');
  const reservation = auditRun.recovery_lineage.find(row => row.state === 'RESERVED');
  const selectionKey = 'operator-fixture';
  const row = { selection_key: selectionKey, directory,
    extraction_profile_key: 'phase2-disclosure/2.1',
    source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: binary,
    codex_home: auth, model: providerOptions.model, reasoning_effort: providerOptions.reasoningEffort,
    max_input_bytes: providerOptions.maxInputBytes, max_stdout_bytes: providerOptions.maxStdoutBytes,
    max_stderr_bytes: providerOptions.maxStderrBytes, assessment_partition: 'DEVELOPMENT' };
  const catalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify([row]),
    { hostId: 'test-host' });
  const request = { schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: { selection_key: selectionKey,
      request_nonce: '11111111-1111-4111-8111-111111111111' },
    binding: catalogue.bindingFor(selectionKey) };
  const jobId = contentId('ordinary-analysis-job', request);
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: jobId, request, status: 'RUNNING', version: 32,
    created_at: '2026-09-08T18:00:00.000Z', updated_at: '2026-09-08T19:00:00.000Z',
    claim: { claim_token: '11111111-1111-4111-8111-111111111111', worker_id: 'worker',
      host_id: 'test-host', provider_timeout_ms: 600000,
      claimed_at: '2026-09-08T19:00:00.000Z',
      lease_expires_at: '2026-09-08T19:11:00.000Z' }, outcome: null };
  const result = { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
    ordinary_analysis_job_id: jobId, version: 33 };
  const recovery = { version: 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0',
    kind: 'AUDIT_RETRY', reconciliation_origin: 'PROVIDER_TIMEOUT_FINALISED',
    prior_worker_record_sha256: '1'.repeat(64),
    reconciliation_record_sha256: '2'.repeat(64),
    recovered_job: { ...structuredClone(job), status: 'RECOVERY_REQUIRED', version: 31,
      claim: null, outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } },
    audit_run_id: auditRun.audit_run_id, audit_batch_id: reservation.audit_batch_id,
    model_request_digest: reservation.model_request_digest,
    failed_model_run_id: failedModel.model_run_id,
    provider_request_digest: reservation.provider_request_digest,
    provider_invocation_digest: reservation.provider_invocation_digest,
    failed_attempt_id: originalAttempt.attempt_id, retry_attempt_id: retryAttempt.attempt_id,
    retry_provider_timeout_ms: 600000, retry_lease_ms: 660000,
    retry_claimed_at: '2026-09-08T19:00:00.000Z',
    retry_initial_lease_expires_at: '2026-09-08T19:11:00.000Z' };
  const claimIntent = { claim_token: job.claim.claim_token, provider_timeout_ms: 600000,
    claimed_at: job.claim.claimed_at, lease_expires_at: job.claim.lease_expires_at };
  const state = seal({ schema: 'storylines-ordinary-analysis-worker-state/1.4.0',
    host_id: 'test-host', worker_id: 'worker', provider_timeout_ms: 300000, lease_ms: 360000,
    phase: 'FINALISED', claim_intent: claimIntent, job,
    call: { durable_invocation_identity: catalogue.resolve(selectionKey).durable_invocation_identity,
      reserved_calls: 1 }, recovery: null, continuation: null, result,
    audit_timeout_recovery: recovery });
  const stateFile = path.join(states, 'ordinary-analysis-worker-state.json');
  fs.writeFileSync(stateFile, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline',
    STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{ selection_key: selectionKey,
      label: 'Fixture', binding: request.binding }]),
    STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify([row]),
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'test-host', STORYLINES_ANALYSIS_WORKER_ID: 'worker',
    STORYLINES_ANALYSIS_WORKER_STATE_DIR: states,
    STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '300000',
    STORYLINES_ANALYSIS_WORKER_LEASE_MS: '360000' };
  return { root, directory, states, stateFile, state, result, env, transportMarker,
    getTransports: () => transports,
    input: { ordinary_analysis_job_id: jobId, original_attempt_id: originalAttempt.attempt_id,
      retry_attempt_id: retryAttempt.attempt_id, expected_job_version: 33,
      expected_durable_reserved_calls: 1 } };
}

function pairFor(proof) {
  const at = '2026-09-08T20:00:00.000Z';
  const job = { schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
    request: structuredClone(proof.expected_job_request), status: 'PAUSED',
    version: proof.expected_job_version + 1, created_at: '2026-09-08T18:00:00.000Z',
    updated_at: at, claim: null, outcome: structuredClone(proof.resulting_outcome) };
  const body = { schema:
    'storylines-ordinary-analysis-completed-audit-retry-reconciliation/1.0.0', proof,
  ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
  prior_job_version: proof.expected_job_version,
  resulting_job_version: proof.expected_job_version + 1, reconciled_at: at,
  resulting_status: 'PAUSED', resulting_outcome: structuredClone(proof.resulting_outcome) };
  return validateCompletedAuditRetryReconciliation({ job, reconciliation: {
    reconciliation_id: contentId('ordinary-analysis-completed-audit-retry-reconciliation', body),
    ...body } });
}

test('completed retry operator is zero-call, crash-safe and evidence-bound', async t => {
  const data = await fixture(t);
  const auditFile = path.join(data.directory, 'analysis/candidate-source-audit.json');
  const auditBytes = fs.readFileSync(auditFile);
  const journalDirectory = path.join(data.directory, 'cli-responses');
  const journalBytes = fs.readdirSync(journalDirectory).sort().map(name =>
    fs.readFileSync(path.join(journalDirectory, name)));
  let rpcMode = 'REFUSE';
  let rpcCalls = 0;
  let savedPair = null;
  const query = value => ({ select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: value, error: null }; } });
  const client = { async rpc(name, args) {
    assert.equal(name, 'storyline_reconcile_completed_analysis_audit_retry');
    rpcCalls += 1;
    if (rpcMode === 'REFUSE') return { data: null, error: { message: 'REFUSED' } };
    savedPair ||= pairFor(args.p_proof);
    if (rpcMode === 'LOST') return { data: null, error: { message: 'LOST' } };
    return { data: structuredClone(savedPair), error: null };
  }, from(table) {
    if (!savedPair) return query(null);
    if (table === 'storyline_analysis_completed_audit_retry_reconciliations') {
      return query({ reconciliation: structuredClone(savedPair.reconciliation) });
    }
    if (table === 'storyline_analysis_jobs') {
      const { schema, ...row } = savedPair.job;
      return query({ schema_version: schema, ...structuredClone(row) });
    }
    throw new Error('UNEXPECTED_TABLE');
  } };
  const create = () => createOrdinaryAnalysisWorkerRuntime({ env: data.env,
    clientFactory: () => client });
  const stateBefore = fs.readFileSync(data.stateFile);
  await assert.rejects(create().reconcileCompletedAuditRetry({ ...data.input,
    expected_durable_reserved_calls: 2 }), /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, 0);
  assert.equal(fs.readdirSync(data.states).some(name => name.startsWith(
    'ordinary-analysis-completed-audit-retry-reconciliation.')), false);
  const originalAttemptFile = path.join(journalDirectory,
    `${data.input.original_attempt_id.slice('codex-cli-attempt:'.length)}.json`);
  const originalAttemptBytes = fs.readFileSync(originalAttemptFile);
  const originalAttemptRecord = JSON.parse(originalAttemptBytes);
  const { record_sha256: omittedOriginalHash, ...originalAttemptBody } = originalAttemptRecord;
  originalAttemptBody.transport_failure.exit_signal = 'SIGKILL';
  fs.writeFileSync(originalAttemptFile, `${JSON.stringify({ ...originalAttemptBody,
    record_sha256: hash(originalAttemptBody) })}\n`, { mode: 0o600 });
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, 0);
  fs.writeFileSync(originalAttemptFile, originalAttemptBytes, { mode: 0o600 });
  const originalLink = fs.linkSync;
  try {
    fs.linkSync = () => { throw new Error('SIDECAR_PUBLICATION_CRASH'); };
    await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
      /SIDECAR_PUBLICATION_CRASH/);
  } finally { fs.linkSync = originalLink; }
  assert.equal(rpcCalls, 0);
  assert.deepEqual(fs.readFileSync(data.stateFile), stateBefore);
  assert.equal(fs.readdirSync(data.states).some(name => name.startsWith(
    'ordinary-analysis-completed-audit-retry-reconciliation.')), false);
  let refused;
  try { await create().reconcileCompletedAuditRetry(data.input); } catch (error) { refused = error; }
  assert.ok(refused, 'database refusal must reject');
  assert.deepEqual(fs.readFileSync(data.stateFile), stateBefore);
  assert.deepEqual(fs.readFileSync(auditFile), auditBytes);
  assert.deepEqual(fs.readdirSync(journalDirectory).sort().map(name =>
    fs.readFileSync(path.join(journalDirectory, name))), journalBytes);
  const sidecar = fs.readdirSync(data.states).find(name => name.startsWith(
    'ordinary-analysis-completed-audit-retry-reconciliation.'));
  assert.ok(sidecar, refused.stack);
  const sidecarBytes = fs.readFileSync(path.join(data.states, sidecar));
  rpcMode = 'SUCCESS';
  const originalRename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (from === data.stateFile) throw new Error('ARCHIVE_CRASH');
      return originalRename(from, to);
    };
    await assert.rejects(create().reconcileCompletedAuditRetry(data.input), /ARCHIVE_CRASH/);
  } finally { fs.renameSync = originalRename; }
  assert.equal(fs.existsSync(data.stateFile), true);
  assert.deepEqual(fs.readFileSync(data.stateFile), stateBefore);
  assert.deepEqual(fs.readFileSync(path.join(data.states, sidecar)), sidecarBytes);
  rpcMode = 'LOST';
  const reconciled = await create().reconcileCompletedAuditRetry(data.input);
  assert.equal(reconciled.job.status, 'PAUSED');
  assert.equal(reconciled.job.version, 34);
  assert.equal(reconciled.reconciliation.proof.completed_batch_count, 1);
  assert.equal(data.getTransports(), 2);
  assert.equal(fs.existsSync(data.transportMarker), false);
  assert.deepEqual(fs.readFileSync(path.join(data.states, sidecar)), sidecarBytes);
  assert.equal(fs.existsSync(data.stateFile), false);
  const archive = `${data.stateFile}.${data.state.record_sha256}.completed`;
  assert.deepEqual(fs.readFileSync(archive), stateBefore);
  rpcMode = 'SUCCESS';
  assert.deepEqual(await create().reconcileCompletedAuditRetry(data.input), reconciled);
  assert.deepEqual(fs.readFileSync(auditFile), auditBytes);
  assert.deepEqual(fs.readdirSync(journalDirectory).sort().map(name =>
    fs.readFileSync(path.join(journalDirectory, name))), journalBytes);
  assert.equal(rpcCalls, 4);

  const sidecarValue = JSON.parse(sidecarBytes);
  const proofBody = structuredClone(sidecarValue.proof);
  delete proofBody.reconciliation_proof_id;
  const sidecarPrefix = `ordinary-analysis-completed-audit-retry-reconciliation.${
    data.input.ordinary_analysis_job_id.split(':')[1]}.`;
  const conflictingBody = { ...proofBody,
    retry_attempt_id: `codex-cli-attempt:${'f'.repeat(64)}` };
  const conflictingProof = { reconciliation_proof_id: contentId(
    'ordinary-analysis-completed-audit-retry-reconciliation-proof', conflictingBody),
  ...conflictingBody };
  const conflictingSidecarBody = { schema:
    'storylines-ordinary-analysis-completed-audit-retry-reconciliation-intent/1.0.0',
  proof: conflictingProof };
  const conflictingFile = path.join(data.states,
    `${sidecarPrefix}${conflictingProof.reconciliation_proof_id.split(':')[1]}.json`);
  fs.writeFileSync(conflictingFile, `${JSON.stringify({ ...conflictingSidecarBody,
    record_sha256: hash(conflictingSidecarBody) })}\n`, { mode: 0o600 });
  const beforeSidecarConflict = rpcCalls;
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT/);
  assert.equal(rpcCalls, beforeSidecarConflict);
  fs.unlinkSync(conflictingFile);

  const wrongName = path.join(data.states, `${sidecarPrefix}${'e'.repeat(64)}.json`);
  fs.writeFileSync(wrongName, sidecarBytes, { mode: 0o600 });
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT/);
  assert.equal(rpcCalls, beforeSidecarConflict);
  fs.unlinkSync(wrongName);

  const malformedFile = path.join(data.states, `${sidecarPrefix}${'d'.repeat(64)}.json`);
  fs.writeFileSync(malformedFile, `${JSON.stringify({ schema: 'wrong',
    record_sha256: '0'.repeat(64) })}\n`, { mode: 0o600 });
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, beforeSidecarConflict);
  fs.unlinkSync(malformedFile);

  const differentVersionBody = { ...proofBody, expected_job_version: 32 };
  const differentVersionProof = { reconciliation_proof_id: contentId(
    'ordinary-analysis-completed-audit-retry-reconciliation-proof', differentVersionBody),
  ...differentVersionBody };
  const differentVersionSidecarBody = { schema:
    'storylines-ordinary-analysis-completed-audit-retry-reconciliation-intent/1.0.0',
  proof: differentVersionProof };
  const differentVersionFile = path.join(data.states,
    `${sidecarPrefix}${differentVersionProof.reconciliation_proof_id.split(':')[1]}.json`);
  fs.writeFileSync(differentVersionFile, `${JSON.stringify({ ...differentVersionSidecarBody,
    record_sha256: hash(differentVersionSidecarBody) })}\n`, { mode: 0o600 });
  assert.deepEqual(await create().reconcileCompletedAuditRetry(data.input), reconciled);
  assert.equal(rpcCalls, 5);
  fs.unlinkSync(differentVersionFile);

  const hiddenArchive = `${archive}.hidden`;
  fs.renameSync(archive, hiddenArchive);
  const beforeMissingArchive = rpcCalls;
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, beforeMissingArchive);
  fs.renameSync(hiddenArchive, archive);
  const archiveBytes = fs.readFileSync(archive);
  const alteredArchive = JSON.parse(archiveBytes);
  alteredArchive.record_sha256 = '0'.repeat(64);
  fs.writeFileSync(archive, `${JSON.stringify(alteredArchive)}\n`, { mode: 0o600 });
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, beforeMissingArchive);
  fs.writeFileSync(archive, archiveBytes, { mode: 0o600 });

  const unrelated = structuredClone(data.state);
  unrelated.job.request.public.request_nonce = '22222222-2222-4222-8222-222222222222';
  unrelated.claim_intent.claim_token = '33333333-3333-4333-8333-333333333333';
  unrelated.job.claim.claim_token = unrelated.claim_intent.claim_token;
  unrelated.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job',
    unrelated.job.request);
  unrelated.audit_timeout_recovery.recovered_job.request = structuredClone(unrelated.job.request);
  unrelated.audit_timeout_recovery.recovered_job.ordinary_analysis_job_id
    = unrelated.job.ordinary_analysis_job_id;
  unrelated.result.ordinary_analysis_job_id = unrelated.job.ordinary_analysis_job_id;
  const { record_sha256: omittedUnrelatedHash, ...unrelatedBody } = unrelated;
  const sealedUnrelated = seal(unrelatedBody);
  fs.writeFileSync(data.stateFile, `${JSON.stringify(sealedUnrelated)}\n`, { mode: 0o600 });
  const unrelatedBytes = fs.readFileSync(data.stateFile);
  assert.deepEqual(await create().reconcileCompletedAuditRetry(data.input), reconciled);
  assert.deepEqual(fs.readFileSync(data.stateFile), unrelatedBytes);
  const usage = await create().withExclusiveSession(session => session.inspect());
  assert.equal(usage.total_durable_reserved_calls, 2);
  assert.equal(rpcCalls, 6);
  fs.unlinkSync(data.stateFile);

  fs.renameSync(archive, data.stateFile);
  fs.unlinkSync(path.join(data.states, sidecar));
  async function refusesAuditChange(change) {
    const changed = JSON.parse(auditBytes);
    const run = Object.values(changed.runs).find(row => row.status === 'partial');
    change(changed, run);
    fs.writeFileSync(auditFile, `${JSON.stringify(changed)}\n`, { mode: 0o600 });
    const beforeCalls = rpcCalls;
    await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
      /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
    assert.equal(rpcCalls, beforeCalls);
    assert.deepEqual(fs.readFileSync(data.stateFile), stateBefore);
    assert.equal(fs.readdirSync(data.states).some(name => name.startsWith(
      'ordinary-analysis-completed-audit-retry-reconciliation.')), false);
    fs.writeFileSync(auditFile, auditBytes, { mode: 0o600 });
  }
  await refusesAuditChange((_state, run) => {
    run.batch_output_derivations[run.completed_batch_ids[0]].derivation_id
      = `candidate-source-audit-output-derivation:${'f'.repeat(64)}`;
  });
  await refusesAuditChange((_state, run) => { run.version -= 1; });
  await refusesAuditChange((_state, run) => {
    run.recovery_lineage.push(structuredClone(run.recovery_lineage[0]));
  });
  await refusesAuditChange((_state, run) => {
    run.recovery_lineage.push(structuredClone(run.recovery_lineage[1]));
  });
  await refusesAuditChange(state => {
    const failed = Object.values(state.model_runs).find(row => row.status === 'FAILED');
    failed.error_code = 'DIFFERENT_FAILURE';
  });
  await refusesAuditChange(state => {
    const completed = Object.values(state.model_runs).find(row => row.status === 'COMPLETED');
    completed.raw_response.usage.output_tokens += 1;
  });

  const retryFile = path.join(journalDirectory,
    `${data.input.retry_attempt_id.slice('codex-cli-attempt:'.length)}.json`);
  const retryBytes = fs.readFileSync(retryFile);
  const retryRecord = JSON.parse(retryBytes);
  const { record_sha256: omittedRecordHash, ...retryBody } = retryRecord;
  retryBody.validations = [];
  fs.writeFileSync(retryFile, `${JSON.stringify({ ...retryBody,
    record_sha256: hash(retryBody) })}\n`, { mode: 0o600 });
  const callsBeforeJournalTamper = rpcCalls;
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, callsBeforeJournalTamper);
  fs.writeFileSync(retryFile, retryBytes, { mode: 0o600 });

  const invalidState = JSON.parse(stateBefore);
  invalidState.record_sha256 = '0'.repeat(64);
  fs.writeFileSync(data.stateFile, `${JSON.stringify(invalidState)}\n`, { mode: 0o600 });
  const callsBeforeStateTamper = rpcCalls;
  await assert.rejects(create().reconcileCompletedAuditRetry(data.input),
    /COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID/);
  assert.equal(rpcCalls, callsBeforeStateTamper);
});
