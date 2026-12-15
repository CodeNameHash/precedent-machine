const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, LEGACY_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, SOURCE_AUDIT_CONTRACT_VERSION,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION, buildCandidateSourceAuditBundle,
  planCandidateSourceAuditBatches } = require('../lib/storylines/phase1c-candidate-source-audit');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { partitionProcessCandidateProposals } = require('../lib/storylines/phase1a-candidate-exclusion');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { createMemoryCandidateSourceAuditStore,
  createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_PROMPT, readCandidateSourceAuditStatus,
  readCandidateSourceAuditResult, runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { LEGACY_OUTPUT_CONTRACT_DIGEST, LEGACY_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');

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

function remintCandidate(candidate) {
  const body = { concept_id: candidate.concept_id, value: structuredClone(candidate.value),
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id,
    evidence: structuredClone(candidate.evidence), producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    field_evidence: structuredClone(candidate.field_evidence) };
  Object.assign(candidate, { candidate_id: contentId('candidate', body), ...body });
}

function providerFixture({ invalid = false, fail = false } = {}) {
  const requests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-audit', parameters: { live: false,
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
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
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(result.audit.coverage.state, 'NO_CANDIDATES');
  assert.equal(result.audit.coverage.absence_of_other_contradictions, 'NOT_CLAIMED');
  assert.equal(fixture.provider.callCount, 0);
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: empty, store,
    idempotency_key: 'audit:empty' }).status, 'ready');
});

test('a retained extraction exclusion makes semantic audit coverage partial without another target call', async () => {
  const snapshot = snapshotFixture(1);
  snapshot.extraction_profile = DISCLOSURE_PROCESS_PROFILE;
  const schema = DISCLOSURE_PROCESS_PROFILE.concepts['adviser.opinion'].value_schema;
  const value = Object.fromEntries(Object.entries(schema).map(([field, definition]) => [field,
    ['string_array', 'reference_array'].includes(definition.type) ? [] : null]));
  value.delivery_state = 'EXPRESSLY_NOT_DELIVERED';
  value.relative_time = 'during these negotiations';
  const source = snapshot.source_units[0];
  const exclusion = partitionProcessCandidateProposals({ proposals: [{ concept_id: 'adviser.opinion',
    value, quotation: source.text, field_evidence: Object.fromEntries(Object.keys(value).map(field =>
      [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unit: source,
  model_run_id: 'model-run:excluded', extraction_profile: DISCLOSURE_PROCESS_PROFILE,
  verify_quotation: verifyQuotation }).exclusions[0];
  snapshot.candidate_exclusions = [exclusion];
  snapshot.semantic_coverage = { state: 'PARTIAL', basis: 'PROFILE_VALUE_EXCLUSIONS',
    candidate_exclusion_ids: [exclusion.candidate_exclusion_id],
    affected_source_unit_ids: [source.source_unit_id], absence_of_other_exclusions: 'NOT_CLAIMED' };
  remintSnapshot(snapshot);
  const requests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-phase2-audit',
    parameters: {
      output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
    },
    complete: async request => {
      requests.push(request);
      return { audit_batch_id: request.audit_batch_id,
        target_process_profile_binding: request.target_process_profile_binding,
        findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
            citations: [{ source_unit_id: candidate.source_unit_id,
              quotation: candidate.evidence.quotation }] }], source_findings: [] })),
        audit_proposals: [] };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider,
    store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'audit:excluded-row',
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].target_candidate_ids.length, 1);
  assert.equal(result.audit.coverage.state, 'PARTIAL');
  assert.equal(result.audit.coverage.extraction_candidate_exclusion_scope, 'NOT_AUDITED');
  assert.deepEqual(result.audit.coverage.extraction_candidate_exclusion_ids,
    [exclusion.candidate_exclusion_id]);
});

test('zero surviving candidates retain exclusion coverage with no provider call and cold-read parity', async (t) => {
  const snapshot = snapshotFixture(1);
  snapshot.extraction_profile = DISCLOSURE_PROCESS_PROFILE;
  const schema = DISCLOSURE_PROCESS_PROFILE.concepts['adviser.opinion'].value_schema;
  const value = Object.fromEntries(Object.entries(schema).map(([field, definition]) => [field,
    ['string_array', 'reference_array'].includes(definition.type) ? [] : null]));
  value.delivery_state = 'EXPRESSLY_NOT_DELIVERED';
  value.relative_time = 'during these negotiations';
  const source = snapshot.source_units[0];
  const exclusion = partitionProcessCandidateProposals({ proposals: [{ concept_id: 'adviser.opinion',
    value, quotation: source.text, field_evidence: Object.fromEntries(Object.keys(value).map(field =>
      [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unit: source,
  model_run_id: 'model-run:excluded-only', extraction_profile: DISCLOSURE_PROCESS_PROFILE,
  verify_quotation: verifyQuotation }).exclusions[0];
  snapshot.candidates = [];
  snapshot.candidate_exclusions = [exclusion];
  snapshot.semantic_coverage = { state: 'PARTIAL', basis: 'PROFILE_VALUE_EXCLUSIONS',
    candidate_exclusion_ids: [exclusion.candidate_exclusion_id],
    affected_source_unit_ids: [source.source_unit_id], absence_of_other_exclusions: 'NOT_CLAIMED' };
  remintSnapshot(snapshot);

  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-excluded-only-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fixture = providerFixture();
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider,
    store: createFileCandidateSourceAuditStore({ directory: root }),
    idempotency_key: 'audit:excluded-only', profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(fixture.provider.callCount, 0);
  assert.equal(result.audit.coverage.state, 'PARTIAL');
  assert.equal(result.audit.coverage.field_support_state, 'PARTIAL');
  assert.equal(result.audit.coverage.proposal_semantics_state, 'PARTIAL');
  assert.equal(result.audit.coverage.normalisation_state, 'PARTIAL');
  assert.equal(result.audit.coverage.extraction_candidate_exclusion_scope, 'NOT_AUDITED');
  assert.deepEqual(result.audit.coverage.extraction_candidate_exclusion_ids,
    [exclusion.candidate_exclusion_id]);
  const cold = readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: createFileCandidateSourceAuditStore({ directory: root, readOnly: true }),
    idempotency_key: 'audit:excluded-only', profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(cold.status, result.status);
  assert.equal(cold.audit_run_id, result.audit_run_id);
  assert.deepEqual(cold.audit, result.audit);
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

test('runner derives a legacy reference response once and resumes at the next unchanged batch', async () => {
  const snapshot = snapshotFixture();
  const firstCandidate = snapshot.candidates[0];
  firstCandidate.value = { proposal_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:prior',
    concept_id: 'bid.proposal', evidence_span_id: 'evidence:prior' } };
  firstCandidate.field_evidence = { proposal_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } };
  remintCandidate(firstCandidate);
  remintSnapshot(snapshot);
  const store = createMemoryCandidateSourceAuditStore();
  const legacy = createModelProvider({ provider: 'fixture', model: 'legacy-audit', parameters: {
    output_contract_version: LEGACY_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: LEGACY_OUTPUT_CONTRACT_DIGEST }, complete: async request => ({
    audit_batch_id: request.audit_batch_id,
    findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      field_support: candidate === request.candidates[0] ? Object.keys(candidate.value.proposal_reference).map(key => ({
        json_pointer: `/proposal_reference/${key}`, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })) : [{
        json_pointer: '/label', origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] }],
      source_findings: [] })), audit_proposals: []
  }) });
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: legacy, store,
    idempotency_key: 'audit:legacy-resume', max_model_calls: 1 });
  assert.equal(first.status, 'partial');
  const saved = store.findRunByIdempotencyKey('audit:legacy-resume');
  const firstBatchId = saved.completed_batch_ids[0];
  const rawOutput = structuredClone(saved.batch_outputs[firstBatchId]);
  const modelRecord = structuredClone(store.listModelRuns(saved.audit_run_id)[0]);
  const originalRunId = saved.audit_run_id;
  const originalBatchIds = structuredClone(saved.batch_ids);
  store.updateRun(saved.audit_run_id, saved.version, { batch_output_derivations: {} });
  const modern = providerFixture();
  const resumed = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: modern.provider, store,
    idempotency_key: 'audit:legacy-resume' });
  assert.equal(resumed.status, 'ready');
  assert.equal(modern.provider.callCount, 1);
  assert.equal(modern.requests[0].batch_index, 1);
  const finalRun = store.findRunByIdempotencyKey('audit:legacy-resume');
  assert.equal(finalRun.audit_run_id, originalRunId);
  assert.deepEqual(finalRun.batch_ids, originalBatchIds);
  assert.deepEqual(finalRun.batch_outputs[firstBatchId], rawOutput);
  assert.deepEqual(store.listModelRuns(saved.audit_run_id)[0], modelRecord);
  const receipt = finalRun.batch_output_derivations[firstBatchId];
  assert.equal(receipt.source_output_contract_version, LEGACY_OUTPUT_CONTRACT_VERSION);
  assert.equal(receipt.reference_normalisations[0].raw_rows.length, 4);
  assert.equal(resumed.audit.field_support_assessments.find(row => row.candidate_id === firstCandidate.candidate_id)
    .validation_errors.length, 0);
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
  let auditReads = 0;
  const getAudit = readOnly.getAudit.bind(readOnly);
  readOnly.getAudit = id => {
    auditReads += 1;
    if (auditReads > 1) throw new Error('SECOND_AUDIT_READ');
    return getAudit(id);
  };
  const result = readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: readOnly,
    idempotency_key: 'audit:status' });
  assert.deepEqual(result.audit, ready.audit);
  assert.equal(auditReads, 1);
  result.audit.candidates.length = 0;
  auditReads = 0;
  assert.ok(readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: readOnly,
    idempotency_key: 'audit:status' }).audit.candidates.length > 0);
  assert.equal(auditReads, 1);
  auditReads = 0;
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

test('read-only result rejects a substantively forged audit with a recomputed identity', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-forged-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(1);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: 'audit:forged', clock: () => '2026-09-05T20:00:00.000Z' });
  const file = path.join(root, 'candidate-source-audit.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const originalId = ready.audit.candidate_source_audit_id;
  const forgedBody = structuredClone(state.audits[originalId]);
  delete forgedBody.candidate_source_audit_id;
  forgedBody.coverage.absence_of_other_contradictions = 'FORGED_CLAIM';
  const forgedId = contentId('candidate-source-audit', forgedBody);
  state.audits = { [forgedId]: { candidate_source_audit_id: forgedId, ...forgedBody } };
  state.runs[ready.audit_run_id].candidate_source_audit_id = forgedId;
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  const readOnly = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: readOnly,
    idempotency_key: 'audit:forged' }), /SOURCE_AUDIT_STORED_AUDIT_INVALID/);
});

test('read-only result accepts unchanged snapshot content after database object-key reordering', async () => {
  const snapshot = snapshotFixture(1);
  const store = createMemoryCandidateSourceAuditStore();
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: 'audit:object-order', clock: () => '2026-09-05T20:00:00.000Z' });
  function reorder(value) {
    if (Array.isArray(value)) return value.map(reorder);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]));
  }
  const reordered = reorder(snapshot);
  assert.equal(contentId('same-snapshot', reordered), contentId('same-snapshot', snapshot));
  assert.deepEqual(readCandidateSourceAuditResult({ analysis_snapshot: reordered, store,
    idempotency_key: 'audit:object-order' }).audit, ready.audit);
});

test('queued audit binding accepts canonical profile and prompt key order from durable storage', async () => {
  const snapshot = snapshotFixture(1);
  const store = createMemoryCandidateSourceAuditStore();
  const key = 'audit:queued-binding-object-order';
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: key, max_model_calls: 0 });
  const saved = store.findRunByIdempotencyKey(key);
  function reorder(value) {
    if (Array.isArray(value)) return value.map(reorder);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([name, item]) => [name, reorder(item)]));
  }
  store.updateRun(saved.audit_run_id, saved.version,
    { profile: reorder(saved.profile), prompt: reorder(saved.prompt) });
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store,
    idempotency_key: key }).status, 'partial');
  const never = providerFixture({ fail: true });
  const resumed = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider,
    store, idempotency_key: key, max_model_calls: 0 });
  assert.equal(resumed.status, 'partial');
  assert.equal(never.requests.length, 0);
});

test('ready reconstruction needs derivation receipts but no packaged model records', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-packaged-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(1);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: 'audit:packaged' });
  const file = path.join(root, 'candidate-source-audit.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.model_runs = {};
  state.model_run_order = [];
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  const packaged = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  assert.deepEqual(readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: packaged,
    idempotency_key: 'audit:packaged' }).audit, ready.audit);
});

test('ready reconstruction preserves an exact legacy projection and rejects an unknown version', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-legacy-projection-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(1);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: 'audit:legacy-projection' });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) });
  const file = path.join(root, 'candidate-source-audit.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = state.runs[ready.audit_run_id];
  const legacy = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: batches.map(batch => run.batch_outputs[batch.audit_batch_id]),
    issue_projection_version: LEGACY_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION });
  state.audits = { [legacy.candidate_source_audit_id]: legacy };
  run.candidate_source_audit_id = legacy.candidate_source_audit_id;
  delete run.issue_projection_version;
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  const legacyStore = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  assert.deepEqual(readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: legacyStore,
    idempotency_key: 'audit:legacy-projection' }).audit, legacy);
  state.runs[ready.audit_run_id].issue_projection_version = 'unknown';
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  const invalidStore = createFileCandidateSourceAuditStore({ directory: root, readOnly: true });
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: invalidStore,
    idempotency_key: 'audit:legacy-projection' }), /SOURCE_AUDIT_ISSUE_PROJECTION_VERSION_UNSUPPORTED/);
});

test('zero-candidate legacy ready identity remains readable and an unknown version is refused', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-zero-legacy-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(0);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider,
    store, idempotency_key: 'audit:zero-legacy' });
  const file = path.join(root, 'candidate-source-audit.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = state.runs[ready.audit_run_id];
  const legacyBody = structuredClone(ready.audit);
  delete legacyBody.candidate_source_audit_id;
  delete legacyBody.issue_projection.projection_version;
  const legacy = { candidate_source_audit_id: contentId('candidate-source-audit', legacyBody), ...legacyBody };
  state.audits = { [legacy.candidate_source_audit_id]: legacy };
  run.candidate_source_audit_id = legacy.candidate_source_audit_id;
  delete run.issue_projection_version;
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  assert.deepEqual(readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: createFileCandidateSourceAuditStore({ directory: root, readOnly: true }),
    idempotency_key: 'audit:zero-legacy' }).audit, legacy);
  run.issue_projection_version = 'unknown';
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: createFileCandidateSourceAuditStore({ directory: root, readOnly: true }),
    idempotency_key: 'audit:zero-legacy' }), /SOURCE_AUDIT_ISSUE_PROJECTION_VERSION_UNSUPPORTED/);
});

test('unfinished runs reject explicit non-current projection versions before a provider call', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-projection-downgrade-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = snapshotFixture(1);
  const store = createFileCandidateSourceAuditStore({ directory: root });
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: providerFixture().provider, store,
    idempotency_key: 'audit:projection-downgrade', max_model_calls: 0 });
  const file = path.join(root, 'candidate-source-audit.json');
  const original = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const version of [LEGACY_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION, 'unknown']) {
    const changed = structuredClone(original);
    Object.values(changed.runs)[0].issue_projection_version = version;
    fs.writeFileSync(file, `${JSON.stringify(changed)}\n`);
    const never = providerFixture();
    await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider,
      store: createFileCandidateSourceAuditStore({ directory: root }),
      idempotency_key: 'audit:projection-downgrade' }), /SOURCE_AUDIT_ISSUE_PROJECTION_VERSION_UNSUPPORTED/);
    assert.equal(never.provider.callCount, 0);
  }
  const missing = structuredClone(original);
  delete Object.values(missing.runs)[0].issue_projection_version;
  fs.writeFileSync(file, `${JSON.stringify(missing)}\n`);
  const never = providerFixture();
  const pinned = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider,
    store: createFileCandidateSourceAuditStore({ directory: root }),
    idempotency_key: 'audit:projection-downgrade', max_model_calls: 0 });
  assert.equal(pinned.status, 'partial');
  assert.equal(never.provider.callCount, 0);
  assert.equal(createFileCandidateSourceAuditStore({ directory: root, readOnly: true })
    .findRunByIdempotencyKey('audit:projection-downgrade').issue_projection_version,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION);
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
    request_digest: request.request_digest, request, status: 'COMPLETED', raw_response: response,
    parameters: response.parameters });
  assert.equal(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot, store,
    idempotency_key: 'audit:claimed' }).pause_reason, 'SAVED_RESPONSE_AWAITING_RECOVERY');
  const never = providerFixture({ fail: true });
  const recovered = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider,
    store, idempotency_key: 'audit:claimed' });
  assert.equal(recovered.status, 'ready');
  assert.equal(never.provider.callCount, 0);
});
