const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { runCandidateSourceAudit }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');

function fixture() {
  const text = 'On January 4, representatives of Buyer and Target held a meeting.';
  const unit = { source_unit_id: 'source-unit:recovery', document_id: 'document:recovery',
    start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  const evidenceBody = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: text,
    quotation_sha256: unit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const candidateBody = { concept_id: 'meeting.occurrence',
    value: { meeting_date: 'January 4', meeting_label: 'Buyer and Target meeting' },
    document_id: unit.document_id, source_unit_id: unit.source_unit_id, evidence,
    producer_model_run_id: 'model-run:recovery', extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    extraction_profile_version: PHASE2_PROCESS_PROFILE.version };
  const candidate = { candidate_id: contentId('candidate', candidateBody), ...candidateBody,
    supporting_evidence: [], supporting_evidence_span_ids: [] };
  const body = { status: 'completed', extraction_profile: PHASE2_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [unit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:recovery', units: [{
      source_unit_id: unit.source_unit_id, document_id: unit.document_id, start_byte: 0,
      end_byte: unit.end_byte, text_sha256: unit.text_sha256, sequence_index: 0 }] },
    source_units: [unit], candidates: [candidate] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function outputFor(request) {
  return { audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: request.target_process_profile_binding,
    findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
        json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
      source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'The passage states one meeting.',
        citations: [{ source_unit_id: candidate.source_unit_id,
          quotation: candidate.evidence.quotation }] } })), audit_proposals: [] };
}

function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-recovery' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

function provider(journal, transport) {
  return createCodexCliModelProvider({ journal, binaryPath: process.execPath,
    model: 'recovery-fixture', reasoningEffort: 'medium', transport,
    nativeFinalReader: async (_file, _maximum, result) => {
      if (result.exitCode == null) return { state: 'MISSING', text: null };
      const message = result.stdout.split('\n').map(JSON.parse)
        .find(row => row.type === 'item.completed' && row.item?.type === 'agent_message');
      return { state: 'PRESENT', text: message.item.text };
    } });
}

async function twoBatchFailure(t, maxCandidates = 1) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-recovery-sequence-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const analysis = path.join(root, 'analysis');
  const responses = path.join(root, 'cli-responses');
  fs.mkdirSync(analysis, { mode: 0o700 });
  fs.mkdirSync(responses, { mode: 0o700 });
  const snapshot = fixture();
  const second = JSON.parse(JSON.stringify(snapshot.candidates[0]));
  second.value.meeting_label = 'Meeting of Buyer and Target representatives';
  const { candidate_id: omitted, supporting_evidence: support,
    supporting_evidence_span_ids: supportIds, ...body } = second;
  second.candidate_id = contentId('candidate', body);
  snapshot.candidates.push(second);
  const { analysis_snapshot_id: oldId, ...snapshotBody } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshotBody);
  const profile = { ...audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    limits: { ...audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits, max_candidates_per_batch: maxCandidates } };
  const store = createFileCandidateSourceAuditStore({ directory: analysis });
  const input = { analysis_snapshot: snapshot, profile, store, idempotency_key: 'recovery-sequence' };
  const timeout = async () => { throw Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' }
  }); };
  const journal = createFileCodexCliResponseJournal({ directory: responses });
  const failed = await runCandidateSourceAudit({ ...input, provider: provider(journal, timeout) });
  assert.equal(failed.status, 'failed');
  const attempts = () => fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8')));
  const retry = attempt => {
    const selected = createFileCodexCliResponseJournal({ directory: responses,
      retryFailedAttemptId: attempt.attempt_id });
    let calls = 0;
    return { recovery: { journal: selected, failed_attempt_id: attempt.attempt_id },
      provider: provider(selected, async request => {
        calls += 1;
        const value = JSON.parse(request.stdin.slice(request.stdin.lastIndexOf('REQUEST_JSON:') + 13));
        return { exitCode: 0, exitSignal: null, stderr: '', stdout: jsonl(outputFor(value)) };
      }), calls: () => calls };
  };
  return { input, analysis, responses, attempts, retry, timeout, firstAttempt: attempts()[0] };
}

test('two cold callers recover one received retry without duplicate model records', async t => {
  const { Worker } = require('node:worker_threads');
  for (const maxCandidates of [1, 2]) {
  const state = await twoBatchFailure(t, maxCandidates);
  const selected = state.retry(state.firstAttempt);
  await assert.rejects(runCandidateSourceAudit({ ...state.input, ...selected,
    provider: { ...selected.provider,
      durableInvocationIdentity: selected.provider.durableInvocationIdentity,
      async complete(request) {
        await selected.provider.complete(request);
        throw new Error('CRASH_AFTER_RECEIVED');
      } }
  }), /CRASH_AFTER_RECEIVED/);
  const coordination = new SharedArrayBuffer(6 * Int32Array.BYTES_PER_ELEMENT);
  const workerCode = `
    const { workerData: data, parentPort } = require('node:worker_threads');
    const { createFileCandidateSourceAuditStore } = require(data.repo + '/lib/storylines/phase1c-candidate-source-audit-store');
    const { createCodexCliModelProvider } = require(data.repo + '/lib/storylines/codex-cli-model-provider');
    const { createFileCodexCliResponseJournal } = require(data.repo + '/lib/storylines/codex-cli-response-journal');
    const { runCandidateSourceAudit } = require(data.repo + '/lib/storylines/phase1c-candidate-source-audit-runner');
    const provider = ${provider.toString()};
    const control = new Int32Array(data.coordination);
    function barrier(index) {
      Atomics.add(control, index, 1);
      Atomics.notify(control, index);
      while (Atomics.load(control, index) < 2) {
        if (Atomics.wait(control, index, 1, 10000) === 'timed-out') throw new Error('BARRIER_TIMEOUT');
      }
    }
    const store = createFileCandidateSourceAuditStore({ directory: data.analysis });
    const journal = createFileCodexCliResponseJournal({ directory: data.responses,
      retryFailedAttemptId: data.failedAttemptId });
    const cold = provider(journal, async () => { throw new Error('PAID_CALL_FORBIDDEN'); });
    let responseRead = false;
    let observed = false;
    const wrapped = { ...store,
      listModelRuns(id) {
        const records = store.listModelRuns(id);
        if (responseRead && !observed) { observed = true; barrier(0); }
        return records;
      }
    };
    for (const method of ['putModelRun', 'completeRecoveryBatch']) {
      if (!store[method]) continue;
      wrapped[method] = (...args) => {
        barrier(1);
        while (Atomics.load(control, 3) !== data.index) {
          if (Atomics.wait(control, 3, 0, 10000) === 'timed-out') throw new Error('WRITE_TURN_TIMEOUT');
        }
        try { return store[method](...args); }
        finally {
          Atomics.add(control, 3, 1);
          Atomics.notify(control, 3);
          if (method === 'putModelRun') barrier(2);
        }
      };
    }
    runCandidateSourceAudit({ ...data.input, store: wrapped,
      clock: () => '2026-09-06T12:00:0' + data.index + '.000Z',
      provider: { ...cold, durableInvocationIdentity: cold.durableInvocationIdentity,
        async complete(request) { const result = await cold.complete(request); responseRead = true; return result; } },
      recovery: { journal, failed_attempt_id: data.failedAttemptId }
    }).then(result => parentPort.postMessage({ status: result.status }),
      error => parentPort.postMessage({ error: error.message }));
  `;
  const { store: omitted, ...input } = state.input;
  const results = await Promise.all([0, 1].map(index => new Promise((resolve, reject) => {
    const worker = new Worker(workerCode, { eval: true, workerData: {
      repo: path.resolve(__dirname, '..'), analysis: state.analysis, responses: state.responses,
      failedAttemptId: state.firstAttempt.attempt_id, input, coordination, index
    } });
    worker.once('message', resolve);
    worker.once('error', reject);
    t.after(() => worker.terminate());
  })));
  const run = state.input.store.findRunByIdempotencyKey(state.input.idempotency_key);
  const completed = state.input.store.listModelRuns(run.audit_run_id).filter(row => row.status === 'COMPLETED');
  assert.equal(completed.length, 1, JSON.stringify(results));
  const expectedStatus = maxCandidates === 1 ? 'partial' : 'ready';
  assert.equal(results[0].status, expectedStatus, JSON.stringify(results));
  assert.ok(['partial', expectedStatus].includes(results[1].status), JSON.stringify(results));
  assert.equal(run.recovery_lineage.length, 2);
  const { readCandidateSourceAuditStatus } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  assert.equal(readCandidateSourceAuditStatus(state.input).status, expectedStatus);
  const bytes = fs.readFileSync(path.join(state.analysis, 'candidate-source-audit.json'));
  const reopened = await runCandidateSourceAudit({ ...state.input, ...selected });
  assert.equal(reopened.status, expectedStatus);
  assert.deepEqual(fs.readFileSync(path.join(state.analysis, 'candidate-source-audit.json')), bytes);
  assert.equal(selected.calls(), 1);
  }
});

test('an atomic recovery record collision preserves both the run and model history', t => {
  const { createMemoryCandidateSourceAuditStore }
    = require('../lib/storylines/phase1c-candidate-source-audit-store');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-audit-recovery-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const store of [createMemoryCandidateSourceAuditStore(),
    createFileCandidateSourceAuditStore({ directory: root })]) {
    const run = { audit_run_id: 'run-atomic', idempotency_key: 'atomic', version: 1,
      status: 'failed' };
    const record = { model_run_id: 'model-atomic', audit_run_id: run.audit_run_id,
      status: 'COMPLETED', raw_response: { output: 'first' } };
    store.putRun(run);
    store.putModelRun(record);
    assert.throws(() => store.completeRecoveryBatch(run.audit_run_id, 1,
      { ...record, raw_response: { output: 'different' } }, { status: 'partial' }),
    /AUDIT_MODEL_RUN_ID_COLLISION/);
    assert.deepEqual(store.getRun(run.audit_run_id), run);
    assert.deepEqual(store.listModelRuns(run.audit_run_id), [record]);
    assert.throws(() => store.completeRecoveryBatch(run.audit_run_id, 0,
      { ...record, model_run_id: 'new-model' }, { status: 'partial' }),
    /AUDIT_RUN_VERSION_CONFLICT/);
    assert.deepEqual(store.getRun(run.audit_run_id), run);
    assert.deepEqual(store.listModelRuns(run.audit_run_id), [record]);
  }
});

test('recovery honours zero budget, abort and pause without a reservation or transport', async t => {
  const delayedAbort = new AbortController();
  for (const controls of [{ max_model_calls: 0 }, { signal: AbortSignal.abort() },
    { should_pause: async () => true },
    { signal: delayedAbort.signal, should_pause: async () => {
      delayedAbort.abort();
      return false;
    } }]) {
    const state = await twoBatchFailure(t);
    const selected = state.retry(state.firstAttempt);
    const file = path.join(state.analysis, 'candidate-source-audit.json');
    const bytes = fs.readFileSync(file);
    const result = await runCandidateSourceAudit({ ...state.input, ...selected, ...controls });
    assert.equal(selected.calls(), 0);
    assert.equal(result.status, 'failed');
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.equal(state.attempts().length, 1);
  }
});

test('multiple explicit recoveries preserve earlier history and exact completed retries', async t => {
  const state = await twoBatchFailure(t);
  const selected = state.retry(state.firstAttempt);
  const first = await runCandidateSourceAudit({ ...state.input, ...selected });
  assert.equal(first.status, 'partial');
  const file = path.join(state.analysis, 'candidate-source-audit.json');
  const firstBytes = fs.readFileSync(file);
  const repeated = await runCandidateSourceAudit({ ...state.input, ...selected });
  assert.equal(repeated.status, 'partial');
  assert.equal(selected.calls(), 1);
  assert.deepEqual(fs.readFileSync(file), firstBytes);
  const firstLineage = state.input.store.getRun(first.audit_run_id).recovery_lineage;
  const failedAgain = await runCandidateSourceAudit({ ...state.input,
    provider: provider(createFileCodexCliResponseJournal({ directory: state.responses }), state.timeout) });
  assert.equal(failedAgain.status, 'failed');
  const { readCandidateSourceAuditStatus } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  assert.equal(readCandidateSourceAuditStatus(state.input).status, 'failed');
  const secondAttempt = state.attempts().find(row => row.state === 'TRANSPORT_FAILED'
    && row.attempt_id !== state.firstAttempt.attempt_id);
  assert.ok(secondAttempt);
  const second = state.retry(secondAttempt);
  const ready = await runCandidateSourceAudit({ ...state.input, ...second });
  assert.equal(ready.status, 'ready');
  assert.equal(second.calls(), 1);
  const final = state.input.store.getRun(first.audit_run_id);
  assert.deepEqual(final.recovery_lineage.slice(0, 2), firstLineage);
  assert.equal(final.recovery_lineage.length, 4);
  for (const changed of [[], null, final.recovery_lineage.slice(0, 2),
    [{ ...final.recovery_lineage[0], reserved_at: 'changed' }, ...final.recovery_lineage.slice(1)]]) {
    assert.throws(() => state.input.store.updateRun(final.audit_run_id, final.version,
      { recovery_lineage: changed }), /AUDIT_RUN_RECOVERY_LINEAGE_IMMUTABLE/);
  }
  await assert.rejects(runCandidateSourceAudit({ ...state.input, ...second,
    recovery: { ...second.recovery, failed_attempt_id: `codex-cli-attempt:${'0'.repeat(64)}` } }),
  /SOURCE_AUDIT_RECOVERY_/);
  assert.equal(second.calls(), 1);
});

test('the existing retry control stays with extraction until source reading finishes', async t => {
  const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
  const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
  const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
  const input = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(input);
  const bundle = createLocalSourceBundle({ transactionId: input.transactionId,
    admissionSetId: input.admissionSetId, packageDocument: [...input.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'extraction-retry-routing-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const empty = () => ({ candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'PARTIAL', concept_ids: [] } });
  let calls = 0;
  const first = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    provider: createModelProvider({ provider: 'offline', model: 'extraction-retry',
      complete: async () => {
        calls += 1;
        if (calls === bundle.source_units.length) throw new Error('RETAINED_EXTRACTION_FAILURE');
        return empty();
      } }) });
  assert.equal(first.status, 'partial');
  assert.equal(first.completed_source_units, bundle.source_units.length - 1);
  let retryCalls = 0;
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    maxModelCalls: 1, sourceAuditRecovery: { journal: {}, failed_attempt_id: `codex-cli-attempt:${'a'.repeat(64)}` },
    provider: createModelProvider({ provider: 'offline', model: 'extraction-retry',
      complete: async request => {
        assert.equal(request.purpose, 'source-unit-extraction');
        retryCalls += 1;
        return empty();
      } }) });
  assert.equal(retryCalls, 1);
  assert.equal(result.completed_source_units, bundle.source_units.length);
  assert.equal(result.status, 'ready');
});

test('one explicit audit recovery preserves the failed attempt and reopens without another paid call', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-recovery-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const analysis = path.join(root, 'analysis');
  const responses = path.join(root, 'cli-responses');
  fs.mkdirSync(analysis, { mode: 0o700 });
  fs.mkdirSync(responses, { mode: 0o700 });
  const snapshot = fixture();
  const idempotencyKey = 'audit-recovery:fixture';
  const timeout = Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '{"type":"turn.started"}\n', stderr: '' }
  });
  const firstJournal = createFileCodexCliResponseJournal({ directory: responses });
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }),
    provider: provider(firstJournal, async () => { throw timeout; }), idempotency_key: idempotencyKey });
  assert.equal(first.status, 'failed');
  const failedFile = fs.readdirSync(responses).at(0);
  const failedBytes = fs.readFileSync(path.join(responses, failedFile));
  const failedAttempt = JSON.parse(failedBytes);
  assert.equal(failedAttempt.state, 'TRANSPORT_FAILED');
  const failedModelBefore = createFileCandidateSourceAuditStore({ directory: analysis })
    .listModelRuns(first.audit_run_id).find(row => row.status === 'FAILED');

  let calls = 0;
  const retryJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: failedAttempt.attempt_id });
  const retryProvider = provider(retryJournal, async input => {
    calls += 1;
    const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
    const output = outputFor(request);
    return { exitCode: 0, exitSignal: null, stderr: '', stdout: jsonl(output) };
  });
  const recovered = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }), provider: retryProvider,
    idempotency_key: idempotencyKey,
    recovery: { journal: retryJournal, failed_attempt_id: failedAttempt.attempt_id } });
  assert.equal(recovered.status, 'ready');
  assert.equal(calls, 1);
  assert.deepEqual(fs.readFileSync(path.join(responses, failedFile)), failedBytes);
  const retry = fs.readdirSync(responses).map(name => JSON.parse(fs.readFileSync(path.join(responses, name))))
    .find(row => row.retry_of_attempt_id === failedAttempt.attempt_id);
  assert.equal(retry.state, 'RECEIVED');
  assert.equal(retry.schema, 'storylines-codex-cli-response-journal/1.1.0');
  const run = createFileCandidateSourceAuditStore({ directory: analysis })
    .findRunByIdempotencyKey(idempotencyKey);
  assert.equal(run.recovery_lineage.length, 2);
  assert.equal(run.recovery_lineage[0].state, 'RESERVED');
  assert.equal(run.recovery_lineage[1].state, 'COMPLETED');
  assert.equal(run.recovery_lineage[1].retry_attempt_id, retry.attempt_id);
  const recoveredRecords = createFileCandidateSourceAuditStore({ directory: analysis })
    .listModelRuns(run.audit_run_id);
  assert.deepEqual(recoveredRecords.find(row => row.status === 'FAILED'), failedModelBefore);
  const completedOutput = recoveredRecords.find(row => row.status === 'COMPLETED').raw_response.output;
  assert.deepEqual(completedOutput, run.batch_outputs[run.completed_batch_ids[0]]);

  let reopenCalls = 0;
  const reopened = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }),
    provider: provider(createFileCodexCliResponseJournal({ directory: responses,
      retryFailedAttemptId: failedAttempt.attempt_id }), async () => {
      reopenCalls += 1;
      throw new Error('PAID_CALL_FORBIDDEN');
    }), idempotency_key: idempotencyKey,
    recovery: { journal: retryJournal, failed_attempt_id: failedAttempt.attempt_id } });
  assert.equal(reopened.audit.candidate_source_audit_id, recovered.audit.candidate_source_audit_id);
  assert.equal(reopenCalls, 0);
  const reopenedRun = createFileCandidateSourceAuditStore({ directory: analysis })
    .findRunByIdempotencyKey(idempotencyKey);
  assert.deepEqual(reopenedRun.batch_outputs[reopenedRun.completed_batch_ids[0]], completedOutput);
  assert.equal(format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    retry.provider_invocation.output_contract_version);
});

test('a received retry survives a crash before the audit model record without another paid call', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-recovery-crash-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const analysis = path.join(root, 'analysis');
  const responses = path.join(root, 'cli-responses');
  fs.mkdirSync(analysis, { mode: 0o700 });
  fs.mkdirSync(responses, { mode: 0o700 });
  const snapshot = fixture();
  const idempotencyKey = 'audit-recovery:crash';
  const timeout = Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' }
  });
  await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }),
    provider: provider(createFileCodexCliResponseJournal({ directory: responses }),
      async () => { throw timeout; }), idempotency_key: idempotencyKey });
  const failedAttempt = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8'))).find(row => row.state === 'TRANSPORT_FAILED');
  const retryJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: failedAttempt.attempt_id });
  let paidCalls = 0;
  const durable = provider(retryJournal, async input => {
    paidCalls += 1;
    const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
    const output = outputFor(request);
    return { exitCode: 0, exitSignal: null, stderr: '', stdout: jsonl(output) };
  });
  const crashAfterReceived = { ...durable, durableInvocationIdentity: durable.durableInvocationIdentity,
    async complete(request) {
      await durable.complete(request);
      throw new Error('CRASH_AFTER_RECEIVED');
    } };
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }), provider: crashAfterReceived,
    idempotency_key: idempotencyKey,
    recovery: { journal: retryJournal, failed_attempt_id: failedAttempt.attempt_id } }),
  /CRASH_AFTER_RECEIVED/);
  assert.equal(paidCalls, 1);
  const interrupted = createFileCandidateSourceAuditStore({ directory: analysis })
    .findRunByIdempotencyKey(idempotencyKey);
  assert.equal(interrupted.status, 'failed');
  assert.equal(interrupted.recovery_lineage.length, 1);

  let forbiddenCalls = 0;
  const coldJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: failedAttempt.attempt_id });
  const cold = provider(coldJournal, async () => {
    forbiddenCalls += 1;
    throw new Error('SECOND_PAID_CALL');
  });
  const recovered = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }), provider: cold,
    idempotency_key: idempotencyKey,
    recovery: { journal: coldJournal, failed_attempt_id: failedAttempt.attempt_id } });
  assert.equal(recovered.status, 'ready');
  assert.equal(forbiddenCalls, 0);
  assert.equal(cold.replayCallCount, 1);
  assert.equal(createFileCandidateSourceAuditStore({ directory: analysis })
    .listModelRuns(interrupted.audit_run_id).filter(row => row.status === 'FAILED').length, 1);
});

test('a pending retry refuses recovery without changing either durable store', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-recovery-pending-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const analysis = path.join(root, 'analysis');
  const responses = path.join(root, 'cli-responses');
  fs.mkdirSync(analysis, { mode: 0o700 });
  fs.mkdirSync(responses, { mode: 0o700 });
  const snapshot = fixture();
  const idempotencyKey = 'audit-recovery:pending';
  const timeout = Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' }
  });
  await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }),
    provider: provider(createFileCodexCliResponseJournal({ directory: responses }),
      async () => { throw timeout; }), idempotency_key: idempotencyKey });
  const failedAttempt = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8'))).find(row => row.state === 'TRANSPORT_FAILED');
  const retryJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: failedAttempt.attempt_id });
  retryJournal.prepareAttempt({ request_digest: failedAttempt.request_digest,
    provider_invocation: failedAttempt.provider_invocation });
  const auditFile = path.join(analysis, 'candidate-source-audit.json');
  const auditBytes = fs.readFileSync(auditFile);
  const journalBytes = new Map(fs.readdirSync(responses)
    .map(name => [name, fs.readFileSync(path.join(responses, name))]));
  let calls = 0;
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory: analysis }),
    provider: provider(retryJournal, async () => {
      calls += 1;
      throw new Error('PAID_CALL_FORBIDDEN');
    }), idempotency_key: idempotencyKey,
    recovery: { journal: retryJournal, failed_attempt_id: failedAttempt.attempt_id } }),
  /SOURCE_AUDIT_RECOVERY_RETRY_PENDING/);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readFileSync(auditFile), auditBytes);
  assert.deepEqual(new Set(fs.readdirSync(responses)), new Set(journalBytes.keys()));
  for (const [name, bytes] of journalBytes) {
    assert.deepEqual(fs.readFileSync(path.join(responses, name)), bytes);
  }
});
