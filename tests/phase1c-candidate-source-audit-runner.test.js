const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, SOURCE_AUDIT_CONTRACT_VERSION,
  planCandidateSourceAuditBatches } = require('../lib/storylines/phase1c-candidate-source-audit');
const { createMemoryCandidateSourceAuditStore,
  createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_PROMPT, readCandidateSourceAuditStatus,
  runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function snapshotFixture(count = 10) {
  let offset = 0;
  const sourceUnits = Array.from({ length: count }, (_, index) => {
    const text = `Paragraph ${index + 1} records supported fact ${index + 1}.`;
    const start = offset;
    offset += Buffer.byteLength(text, 'utf8') + 1;
    return { source_unit_id: `source-unit:${index + 1}`, document_id: 'document:one',
      start_byte: start, end_byte: offset - 1, text, text_sha256: sha256(text) };
  });
  const candidates = sourceUnits.map((source, index) => {
    const evidenceBody = { document_id: source.document_id, source_unit_id: source.source_unit_id,
      start_byte: source.start_byte, end_byte: source.end_byte, quotation: source.text,
      quotation_sha256: source.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
    const identity = { concept_id: 'process.observation', value: { label: `supported fact ${index + 1}` },
      document_id: source.document_id, source_unit_id: source.source_unit_id,
      evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
      producer_model_run_id: `model-run:source-${index + 1}`,
      extraction_profile_id: 'storylines-process-extraction', extraction_profile_version: '1.0.0',
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } };
    return { candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  });
  const body = { status: 'completed',
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: sourceUnits.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:one',
      units: sourceUnits.map(({ text, ...row }, index) => ({ ...row, sequence_index: index })) },
    source_units: sourceUnits, candidates };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function remintSnapshot(snapshot) {
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
}

function providerFixture({ invalid = false, fail = false } = {}) {
  const requests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-audit', parameters: { live: false },
    complete: async request => {
      requests.push(request);
      if (fail) throw new Error('FIXTURE_TRANSPORT_FAILURE');
      if (invalid) return { unexpected: [] };
      return { audit_batch_id: request.audit_batch_id,
        findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
            citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] }],
          source_findings: [] })), audit_proposals: [] };
    } });
  return { provider, requests };
}

test('runner requires a final complete snapshot and handles no candidates without a provider call', async () => {
  const store = createMemoryCandidateSourceAuditStore();
  const fixture = providerFixture();
  const partial = snapshotFixture(1);
  partial.status = 'partial';
  remintSnapshot(partial);
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: partial, provider: fixture.provider, store,
    idempotency_key: 'audit:partial' }), /SOURCE_AUDIT_SNAPSHOT_NOT_READY/);
  const gapped = snapshotFixture(1);
  gapped.execution_coverage.source_gaps = [{ reason: 'OMITTED_SOURCE_BYTES' }];
  remintSnapshot(gapped);
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: gapped, provider: fixture.provider, store,
    idempotency_key: 'audit:gapped' }), /SOURCE_AUDIT_SNAPSHOT_NOT_READY/);
  const empty = snapshotFixture(0);
  const result = await runCandidateSourceAudit({ analysis_snapshot: empty, provider: fixture.provider, store,
    idempotency_key: 'audit:empty' });
  assert.equal(result.status, 'ready');
  assert.equal(result.audit.coverage.state, 'NO_CANDIDATES');
  assert.equal(result.audit.coverage.absence_of_other_contradictions, 'NOT_CLAIMED');
  assert.equal(fixture.provider.callCount, 0);
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: empty, store,
    idempotency_key: 'audit:empty' }).status, 'ready');
});

test('runner persists each response, pauses on a call budget, and cold-resumes the exact next batch', async (t) => {
  const snapshot = snapshotFixture();
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-runner-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let store = createFileCandidateSourceAuditStore({ directory: root });
  const firstProvider = providerFixture();
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: firstProvider.provider, store,
    idempotency_key: 'audit:resume', max_model_calls: 1, clock: () => '2026-09-05T20:00:00.000Z' });
  assert.equal(first.status, 'partial');
  assert.equal(first.pause_reason, 'MODEL_CALL_BUDGET_REACHED');
  assert.equal(firstProvider.provider.callCount, 1);
  assert.equal(store.listModelRuns(first.audit_run_id).length, 1);
  assert.equal(store.listModelRuns(first.audit_run_id)[0].status, 'COMPLETED');
  assert.ok(store.listModelRuns(first.audit_run_id)[0].raw_response.output);

  store = createFileCandidateSourceAuditStore({ directory: root });
  const nextProvider = providerFixture();
  const resumed = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: nextProvider.provider, store,
    idempotency_key: 'audit:resume', max_model_calls: 4, clock: () => '2026-09-05T20:01:00.000Z' });
  assert.equal(resumed.status, 'ready');
  assert.equal(nextProvider.provider.callCount, 1);
  assert.equal(nextProvider.requests[0].batch_index, 1);
  assert.equal(store.listModelRuns(first.audit_run_id).length, 2);

  const never = providerFixture({ fail: true });
  const replay = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider, store,
    idempotency_key: 'audit:resume' });
  assert.equal(replay.audit.candidate_source_audit_id, resumed.audit.candidate_source_audit_id);
  assert.equal(never.provider.callCount, 0);
});

test('runner records invalid output and transport failure once, then refuses a hidden retry', async () => {
  for (const mode of ['invalid', 'fail']) {
    const snapshot = snapshotFixture(1);
    const store = createMemoryCandidateSourceAuditStore();
    const fixture = providerFixture({ [mode]: true });
    const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider, store,
      idempotency_key: `audit:${mode}`, clock: () => '2026-09-05T20:00:00.000Z' });
    assert.equal(first.status, 'failed');
    assert.equal(fixture.provider.callCount, 1);
    const records = store.listModelRuns(first.audit_run_id);
    assert.equal(records.length, 1);
    assert.equal(records[0].status, 'FAILED');
    assert.ok(mode === 'invalid' ? records[0].raw_response : !records[0].raw_response);
    assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store,
      idempotency_key: `audit:${mode}` }).pause_reason, undefined);

    const secondProvider = providerFixture();
    const second = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: secondProvider.provider,
      store, idempotency_key: `audit:${mode}` });
    assert.equal(second.status, 'failed');
    assert.equal(secondProvider.provider.callCount, 0);
    assert.equal(store.listModelRuns(first.audit_run_id).length, 1);
  }
});

test('runner rejects a changed snapshot under the same idempotency key', async () => {
  const store = createMemoryCandidateSourceAuditStore();
  const fixture = providerFixture();
  const snapshot = snapshotFixture(1);
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider, store,
    idempotency_key: 'audit:bound' });
  const changed = snapshotFixture(1);
  delete changed.analysis_snapshot_id;
  changed.trust_envelope = { legal_meaning_state: 'PROPOSED' };
  changed.analysis_snapshot_id = contentId('analysis-snapshot', changed);
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: changed, provider: fixture.provider, store,
    idempotency_key: 'audit:bound' }), /SOURCE_AUDIT_RUN_IDEMPOTENCY_CONFLICT/);
});

test('read-only status validates saved identities without changing the sidecar', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-status-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(1);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  const fixture = providerFixture();
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider, store,
    idempotency_key: 'audit:status', clock: () => '2026-09-05T20:00:00.000Z' });
  const file = path.join(root, 'candidate-source-audit.json');
  const before = fs.readFileSync(file);
  const readOnly = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  const status = readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store: readOnly,
    idempotency_key: 'audit:status' });
  assert.deepEqual(status, { audit_run_id: ready.audit_run_id, status: 'ready',
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: ready.audit.candidate_source_audit_id,
    completed_batch_count: 1, total_batch_count: 1 });
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store: readOnly,
    idempotency_key: 'audit:missing' }), null);
  assert.deepEqual(fs.readFileSync(file), before);

  const saved = store.findRunByIdempotencyKey('audit:status');
  store.updateRun(saved.audit_run_id, saved.version, { binding_digest: 'candidate-source-audit-run-binding:wrong' });
  const tampered = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  assert.throws(() => readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store: tampered,
    idempotency_key: 'audit:status' }), /SOURCE_AUDIT_STORED_RUN_INVALID/);
});

test('atomic batch ownership permits only one concurrent provider call', async () => {
  const snapshot = snapshotFixture(1);
  const store = createMemoryCandidateSourceAuditStore();
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider, store,
    idempotency_key: 'audit:concurrent', max_model_calls: 0 });
  let arrivals = 0;
  let releaseChecks;
  const checksReleased = new Promise(resolve => { releaseChecks = resolve; });
  const shouldPause = async () => {
    arrivals += 1;
    if (arrivals === 2) releaseChecks();
    await checksReleased;
    return false;
  };
  const base = providerFixture();
  const first = runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: base.provider, store,
    idempotency_key: 'audit:concurrent', should_pause: shouldPause });
  const second = runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: base.provider, store,
    idempotency_key: 'audit:concurrent', should_pause: shouldPause });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(row => row.status).sort(), ['partial', 'ready']);
  assert.equal(results.find(row => row.status === 'partial').pause_reason, 'BATCH_OWNERSHIP_UNRESOLVED');
  assert.equal(base.provider.callCount, 1);
});

test('an interrupted claim recovers only from its exact saved response', async () => {
  const snapshot = snapshotFixture(1);
  const store = createMemoryCandidateSourceAuditStore();
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider, store,
    idempotency_key: 'audit:claimed', max_model_calls: 0, clock: () => '2026-09-05T20:00:00.000Z' });
  const batch = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) })[0];
  const request = { purpose: 'candidate-source-audit', contract_version: SOURCE_AUDIT_CONTRACT_VERSION,
    source_audit_profile: structuredClone(CANDIDATE_SOURCE_AUDIT_PROFILE),
    prompt: structuredClone(SOURCE_AUDIT_PROMPT), base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', ...structuredClone(batch) };
  request.request_digest = modelRequestDigest(request);
  let run = store.findRunByIdempotencyKey('audit:claimed');
  run = store.updateRun(run.audit_run_id, run.version, { batch_claims: { [batch.audit_batch_id]: {
    claim_id: 'candidate-source-audit-claim:crashed', audit_batch_id: batch.audit_batch_id,
    request_digest: request.request_digest, claimed_at: '2026-09-05T20:00:00.000Z' } } });

  const blockedProvider = providerFixture();
  const blocked = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: blockedProvider.provider,
    store, idempotency_key: 'audit:claimed' });
  assert.equal(blocked.pause_reason, 'BATCH_OWNERSHIP_UNRESOLVED');
  assert.equal(blockedProvider.provider.callCount, 0);
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store,
    idempotency_key: 'audit:claimed' }).pause_reason, 'BATCH_OWNERSHIP_UNRESOLVED');

  const savedProvider = providerFixture();
  const response = await savedProvider.provider.complete(request);
  store.putModelRun({ model_run_id: 'candidate-source-audit-model-run:saved-after-crash',
    audit_run_id: run.audit_run_id, audit_batch_id: batch.audit_batch_id,
    request_digest: request.request_digest, request, status: 'COMPLETED', raw_response: response });
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store,
    idempotency_key: 'audit:claimed' }).pause_reason, 'SAVED_RESPONSE_AWAITING_RECOVERY');
  const never = providerFixture({ fail: true });
  const recovered = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider,
    store, idempotency_key: 'audit:claimed' });
  assert.equal(recovered.status, 'ready');
  assert.equal(never.provider.callCount, 0);
});
