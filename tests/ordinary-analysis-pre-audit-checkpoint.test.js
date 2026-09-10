'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob, createOrdinaryAnalysisRetryJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { prepareCompletedExtractionCheckpoint, verifyAppliedCompletedExtractionCheckpoint,
  verifyCompletedExtractionCheckpoint }
  = require('../lib/storylines/ordinary-analysis-pre-audit-checkpoint');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, SOURCE_AUDIT_ISSUE_PROJECTION_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { runCandidateSourceAudit, SOURCE_AUDIT_PROMPT }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');

function profileIdentity(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: profile.process_contract_version || profile.contract_version,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function fixture(t, mutateSnapshot = null, combinedSourceBundleId = null) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-audit-checkpoint-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const analysis = path.join(directory, 'analysis');
  const extraction = { profile_id: 'process', version: '2.1.0',
    process_contract_version: 'process/2.1.0' };
  const audit = { profile_id: 'audit', version: '2.1.0',
    contract_version: 'audit/2.1.0', candidate_selector: 'ALL_SNAPSHOT_CANDIDATES' };
  const binding = { host_id: 'host', source_bundle_id: `local-source-bundle:${'1'.repeat(64)}`,
    ...(combinedSourceBundleId ? { combined_source_bundle_id: combinedSourceBundleId } : {}),
    extraction_profile_identity: profileIdentity(extraction),
    source_audit_profile_identity: profileIdentity(audit),
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: '2'.repeat(64), assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: `intake/${'3'.repeat(64)}`,
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
  const parent = { ...structuredClone(queued), status: 'FAILED', version: 747,
    updated_at: '2026-09-07T12:01:00.000Z',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  const retry = createOrdinaryAnalysisRetryJob({ parent,
    ordinary_source_intake_id: `ordinary-source-intake:${'3'.repeat(64)}`,
    request_nonce: '22222222-2222-4222-8222-222222222222',
    clock: () => '2026-09-07T12:02:00.000Z' });
  const runId = `analysis-run:${'4'.repeat(64)}`;
  const unitIds = [`source-unit:${'5'.repeat(64)}`, `source-unit:${'6'.repeat(64)}`];
  const snapshotBody = { analysis_run_id: runId, status: 'completed',
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: unitIds,
      failed_source_unit_ids: [], source_gaps: [] }, reconciliation_batches: [{}, {}] };
  if (mutateSnapshot) mutateSnapshot(snapshotBody);
  const snapshotId = contentId('analysis-snapshot', snapshotBody);
  const store = createFilePhase1AStore({ directory: analysis, format: 'legacy-v1' });
  store.putRun({ analysis_run_id: runId, source_bundle_id: binding.source_bundle_id,
    ...(combinedSourceBundleId ? { combined_source_bundle_id: combinedSourceBundleId } : {}),
    extraction_profile_id: extraction.profile_id, extraction_profile: extraction,
    status: 'ready', ordered_section: { source_unit_ids: unitIds },
    completed_source_unit_ids: unitIds, failed_source_unit_ids: [], unit_results: {},
    analysis_snapshot_id: snapshotId });
  store.putSnapshot({ analysis_snapshot_id: snapshotId, ...snapshotBody });
  const idempotencyKey = contentId('local-candidate-source-audit-input', {
    analysis_snapshot_id: snapshotId, profile: audit, prompt: SOURCE_AUDIT_PROMPT });
  const auditBindingBody = { contract_version: audit.contract_version,
    base_analysis_snapshot_id: snapshotId,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot',
      { analysis_snapshot_id: snapshotId, ...snapshotBody }),
    profile: audit, prompt: SOURCE_AUDIT_PROMPT,
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS' };
  const auditBinding = { ...auditBindingBody, binding_digest:
    contentId('candidate-source-audit-run-binding', auditBindingBody) };
  const auditRunId = contentId('candidate-source-audit-run', {
    idempotency_key: idempotencyKey, ...auditBinding });
  const auditRun = { audit_run_id: auditRunId, idempotency_key: idempotencyKey,
    contract_version: audit.contract_version, base_analysis_snapshot_id: snapshotId,
    base_analysis_snapshot_digest: auditBinding.base_analysis_snapshot_digest, profile: audit,
    prompt: SOURCE_AUDIT_PROMPT,
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', binding_digest: auditBinding.binding_digest,
    version: 0, status: 'queued', batch_ids: [], completed_batch_ids: [], batch_outputs: {},
    batch_output_derivations: {}, issue_projection_version: 'issue/1.0.0', batch_claims: {},
    candidate_source_audit_id: null, created_at: '2026-09-07T12:03:00.000Z',
    updated_at: '2026-09-07T12:03:00.000Z' };
  const auditFile = path.join(analysis, 'candidate-source-audit.json');
  fs.writeFileSync(auditFile, `${JSON.stringify({
    schema: 'storylines-candidate-source-audit-store/1.0.0', runs: { [auditRunId]: auditRun },
    audits: {}, model_runs: {}, model_run_order: [] })}\n`, { mode: 0o600 });
  const verifiedStatus = { source_bundle_id: binding.source_bundle_id, total_source_units: 2,
    ...(combinedSourceBundleId ? { combined_source_bundle_id: combinedSourceBundleId } : {}),
    writer_lock_present: false, runs: [{ analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, saved_status: 'ready', processed_source_units: 2,
      total_source_units: 2, source_audit: { status: 'queued', audit_run_id: auditRunId } }] };
  return { directory, parent, retry, binding, runId, snapshotId, auditRunId,
    verifiedSourceBundleId: binding.source_bundle_id, verifiedStatus };
}

function progressiveFixture(t) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pre-audit-progress-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const analysis = path.join(directory, 'analysis');
  const extraction = { profile_id: 'process', version: '1.0.0',
    process_contract_version: 'process/1.0.0' };
  const audit = structuredClone(CANDIDATE_SOURCE_AUDIT_PROFILE);
  audit.limits.max_candidates_per_batch = 1;
  const binding = { host_id: 'host', source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
    extraction_profile_identity: profileIdentity(extraction),
    source_audit_profile_identity: profileIdentity(audit),
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'b'.repeat(64), assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: `intake/${'c'.repeat(64)}`,
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
  const parent = { ...structuredClone(queued), status: 'FAILED', version: 4,
    updated_at: '2026-09-07T12:01:00.000Z', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  const retry = createOrdinaryAnalysisRetryJob({ parent,
    ordinary_source_intake_id: `ordinary-source-intake:${'c'.repeat(64)}`,
    request_nonce: '22222222-2222-4222-8222-222222222222',
    clock: () => '2026-09-07T12:02:00.000Z' });
  let offset = 0;
  const sourceUnits = [1, 2].map(index => {
    const text = `Paragraph ${index} records supported fact ${index}.`;
    const start = offset; offset += Buffer.byteLength(text) + 1;
    return { source_unit_id: `source-unit:${index}`, document_id: 'document:one',
      start_byte: start, end_byte: offset - 1, text,
      text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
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
  const runId = `analysis-run:${'d'.repeat(64)}`;
  const snapshotBody = { analysis_run_id: runId, status: 'completed',
    execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: sourceUnits.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] }, reconciliation_batches: [],
    section_manifest: { section_manifest_id: 'section-manifest:one',
      units: sourceUnits.map(({ text, ...row }, sequence_index) => ({ ...row, sequence_index })) },
    source_units: sourceUnits, candidates };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const phaseStore = createFilePhase1AStore({ directory: analysis, format: 'legacy-v1' });
  phaseStore.putRun({ analysis_run_id: runId, source_bundle_id: binding.source_bundle_id,
    extraction_profile_id: extraction.profile_id, extraction_profile: extraction, status: 'ready',
    ordered_section: { source_unit_ids: sourceUnits.map(row => row.source_unit_id) },
    completed_source_unit_ids: sourceUnits.map(row => row.source_unit_id), failed_source_unit_ids: [],
    unit_results: {}, analysis_snapshot_id: snapshot.analysis_snapshot_id });
  phaseStore.putSnapshot(snapshot);
  const idempotencyKey = contentId('local-candidate-source-audit-input', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, profile: audit, prompt: SOURCE_AUDIT_PROMPT });
  const auditBindingBody = { contract_version: audit.contract_version,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    profile: audit, prompt: SOURCE_AUDIT_PROMPT, target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS' };
  const bindingDigest = contentId('candidate-source-audit-run-binding', auditBindingBody);
  const auditRunId = contentId('candidate-source-audit-run', { idempotency_key: idempotencyKey,
    ...auditBindingBody, binding_digest: bindingDigest });
  const auditRun = { audit_run_id: auditRunId, idempotency_key: idempotencyKey,
    ...auditBindingBody, binding_digest: bindingDigest, version: 0, status: 'queued', batch_ids: [],
    completed_batch_ids: [], batch_outputs: {}, batch_output_derivations: {},
    issue_projection_version: SOURCE_AUDIT_ISSUE_PROJECTION_VERSION, batch_claims: {},
    candidate_source_audit_id: null, created_at: '2026-09-07T12:03:00.000Z',
    updated_at: '2026-09-07T12:03:00.000Z' };
  fs.writeFileSync(path.join(analysis, 'candidate-source-audit.json'), `${JSON.stringify({
    schema: 'storylines-candidate-source-audit-store/1.0.0', runs: { [auditRunId]: auditRun },
    audits: {}, model_runs: {}, model_run_order: [] })}\n`, { mode: 0o600 });
  const verifiedStatus = { source_bundle_id: binding.source_bundle_id, total_source_units: 2,
    writer_lock_present: false, runs: [{ analysis_run_id: runId,
      analysis_snapshot_id: snapshot.analysis_snapshot_id, saved_status: 'ready',
      processed_source_units: 2, total_source_units: 2 }] };
  return { directory, parent, retry, binding, verifiedSourceBundleId: binding.source_bundle_id,
    verifiedStatus, snapshot, audit, idempotencyKey };
}

test('checkpoint binds one exact failed parent to complete extraction and queued zero-call audit', t => {
  const saved = fixture(t);
  const proof = prepareCompletedExtractionCheckpoint(saved);
  assert.equal(proof.parent_job_id, saved.parent.ordinary_analysis_job_id);
  assert.equal(proof.parent_job_version, 747);
  assert.equal(proof.retry_job_id, saved.retry.ordinary_analysis_job_id);
  assert.equal(proof.analysis_run_id, saved.runId);
  assert.equal(proof.analysis_snapshot_id, saved.snapshotId);
  assert.equal(proof.reconciliation_batch_count, 2);
  assert.equal(proof.audit_run_id, saved.auditRunId);
  assert.equal(proof.audit_model_run_count, 0);
  assert.equal(proof.model_response_replayed, false);
  assert.equal(verifyCompletedExtractionCheckpoint({ ...saved, checkpoint: proof }), true);
});

test('combined retry checkpoint binds both filings and rejects a changed saved source', t => {
  const saved = fixture(t, null, `combined-local-source-bundle:${'e'.repeat(64)}`);
  const proof = prepareCompletedExtractionCheckpoint(saved);
  assert.equal(proof.version, 'storylines-ordinary-analysis-pre-audit-checkpoint/1.1.0');
  assert.equal(proof.binding.combined_source_bundle_id, saved.binding.combined_source_bundle_id);
  assert.equal(verifyCompletedExtractionCheckpoint({ ...saved, checkpoint: proof }), true);
  for (const id of [undefined, `combined-local-source-bundle:${'f'.repeat(64)}`]) {
    assert.throws(() => prepareCompletedExtractionCheckpoint({ ...saved,
      verifiedStatus: { ...saved.verifiedStatus, combined_source_bundle_id: id } }),
    /ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
  const analysis = createFilePhase1AStore({ directory: path.join(saved.directory, 'analysis'),
    format: 'legacy-v1' });
  analysis.updateRun(saved.runId, 'ready', {
    combined_source_bundle_id: `combined-local-source-bundle:${'f'.repeat(64)}` });
  assert.throws(() => prepareCompletedExtractionCheckpoint(saved),
    /ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
});

test('checkpoint requires completed coverage with no source gaps and verified bundle status', t => {
  for (const mutate of [
    snapshot => { snapshot.status = 'ready'; },
    snapshot => { snapshot.execution_coverage.source_gaps.push({ reason: 'gap' }); }
  ]) {
    const saved = fixture(t, mutate);
    assert.throws(() => prepareCompletedExtractionCheckpoint(saved),
      /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
  const saved = fixture(t);
  for (const changed of [
    { ...saved, verifiedSourceBundleId: `local-source-bundle:${'8'.repeat(64)}` },
    { ...saved, verifiedStatus: { ...saved.verifiedStatus,
      source_bundle_id: `local-source-bundle:${'8'.repeat(64)}` } }
  ]) {
    assert.throws(() => prepareCompletedExtractionCheckpoint(changed),
      /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
});

test('checkpoint rejects parent, extraction, audit and identity drift', t => {
  for (const mutate of [
    value => { value.parent.version += 1; },
    value => { value.parent.outcome.code = 'ORDINARY_ANALYSIS_BINDING_DRIFT'; },
    value => { value.retry.request.binding.provider_settings_digest = '8'.repeat(64); },
    value => { const state = JSON.parse(fs.readFileSync(path.join(value.directory,
      'analysis/candidate-source-audit.json'))); state.runs[value.auditRunId].batch_ids.push('batch');
    fs.writeFileSync(path.join(value.directory, 'analysis/candidate-source-audit.json'),
      `${JSON.stringify(state)}\n`); }
  ]) {
    const saved = fixture(t);
    const proof = prepareCompletedExtractionCheckpoint(saved);
    const changed = { ...saved, parent: structuredClone(saved.parent),
      retry: structuredClone(saved.retry) };
    mutate(changed);
    assert.throws(() => verifyCompletedExtractionCheckpoint({ ...changed, checkpoint: proof }),
      /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
});

test('checkpoint refuses any audit claim, output, audit or model record', t => {
  for (const mutate of [
    state => { state.runs[Object.keys(state.runs)[0]].batch_claims.batch = {}; },
    state => { state.runs[Object.keys(state.runs)[0]].batch_outputs.batch = {}; },
    state => { state.audits['candidate-source-audit:test'] = {}; },
    state => { state.model_runs['model-run:test'] = {}; },
    state => { state.model_run_order.push('model-run:test'); }
  ]) {
    const saved = fixture(t);
    const proof = prepareCompletedExtractionCheckpoint(saved);
    const file = path.join(saved.directory, 'analysis/candidate-source-audit.json');
    const state = JSON.parse(fs.readFileSync(file));
    mutate(state);
    fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
    assert.throws(() => verifyCompletedExtractionCheckpoint({ ...saved, checkpoint: proof }),
      /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
});

test('checkpoint recomputes the audit identity after forged fields are re-signed', t => {
  for (const mutate of [
    run => { run.base_analysis_snapshot_digest =
      `candidate-source-audit-base-snapshot:${'8'.repeat(64)}`; },
    run => { run.binding_digest = `candidate-source-audit-run-binding:${'8'.repeat(64)}`; },
    run => { run.prompt.instruction = 'changed'; },
    run => { run.target_scope = 'CHANGED_SCOPE'; },
    run => { run.idempotency_key = `local-candidate-source-audit-input:${'8'.repeat(64)}`; }
  ]) {
    const saved = fixture(t);
    const proof = prepareCompletedExtractionCheckpoint(saved);
    const file = path.join(saved.directory, 'analysis/candidate-source-audit.json');
    const state = JSON.parse(fs.readFileSync(file));
    const run = state.runs[saved.auditRunId];
    mutate(run);
    const identityBody = { idempotency_key: run.idempotency_key,
      contract_version: run.contract_version,
      base_analysis_snapshot_id: run.base_analysis_snapshot_id,
      base_analysis_snapshot_digest: run.base_analysis_snapshot_digest,
      profile: run.profile, prompt: run.prompt, target_scope: run.target_scope,
      binding_digest: run.binding_digest };
    const changedId = contentId('candidate-source-audit-run', identityBody);
    delete state.runs[saved.auditRunId];
    run.audit_run_id = changedId;
    state.runs[changedId] = run;
    fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
    assert.throws(() => verifyCompletedExtractionCheckpoint({ ...saved, checkpoint: proof }),
      /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  }
});

test('applied checkpoint permits two verified audit batches and refuses changed progress', async t => {
  const saved = progressiveFixture(t);
  const checkpoint = prepareCompletedExtractionCheckpoint(saved);
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-audit',
    parameters: { output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
          citations: [{ source_unit_id: candidate.source_unit_id,
            quotation: candidate.evidence.quotation }] }], source_findings: [] })),
      audit_proposals: [] }) });
  const store = createFileCandidateSourceAuditStore({ directory:
    path.join(saved.directory, 'analysis') });
  const first = await runCandidateSourceAudit({ analysis_snapshot: saved.snapshot, provider, store,
    idempotency_key: saved.idempotencyKey, profile: saved.audit, max_model_calls: 1,
    clock: () => '2026-09-07T12:04:00.000Z' });
  assert.equal(first.status, 'partial');
  assert.equal(verifyAppliedCompletedExtractionCheckpoint({ ...saved, checkpoint }), true);
  const second = await runCandidateSourceAudit({ analysis_snapshot: saved.snapshot, provider, store,
    idempotency_key: saved.idempotencyKey, profile: saved.audit, max_model_calls: 1,
    clock: () => '2026-09-07T12:05:00.000Z' });
  assert.equal(second.status, 'ready');
  assert.equal(verifyAppliedCompletedExtractionCheckpoint({ ...saved, checkpoint }), true);
  const file = path.join(saved.directory, 'analysis/candidate-source-audit.json');
  const changed = JSON.parse(fs.readFileSync(file));
  const run = Object.values(changed.runs)[0];
  run.completed_batch_ids.push(`candidate-source-audit-batch:${'f'.repeat(64)}`);
  fs.writeFileSync(file, `${JSON.stringify(changed)}\n`);
  assert.throws(() => verifyAppliedCompletedExtractionCheckpoint({ ...saved, checkpoint }),
    /PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
});
