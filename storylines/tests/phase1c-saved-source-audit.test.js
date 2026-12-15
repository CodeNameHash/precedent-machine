const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { prepareProcessSourcePackage } = require('../lib/server/phase1c-preview-source-package');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { candidateSourceAuditValuePointers, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { candidateSourceAuditInputKey } = require('../lib/storylines/local-analysis-runner');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/codex-cli-model-provider');
const { createFilePhase1BStore } = require('../lib/storylines/phase1b-store');
const { createPhase1BReviewRuntime, METSERA_PHASE1C_WORKSPACE_KEY } = require('../lib/server/phase1b-review-store');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-audit-reader-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const provider = createModelProvider({ provider: 'offline-test', model: 'saved-audit-reader',
    parameters: { output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose === 'candidate-source-audit') return {
      audit_batch_id: request.audit_batch_id, findings: [], audit_proposals: [] };
    return { candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'PARTIAL', concept_ids: [] } };
  } });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider, maxModelCalls: bundle.source_units.length });
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
    .getSnapshot(result.analysis_snapshot_id);
  return { directory, snapshot, provider };
}

async function setupConceptFit(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-concept-fit-package-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const extractionProvider = createModelProvider({ provider: 'offline-test', model: 'disclosure-package',
    parameters: { output_contract_version: DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
      const value = { contact_date: null, relative_time: request.source_unit.text,
        actors: [request.source_unit.text.split(/\s+/u)[0]], contact_form: null,
        subject: request.source_unit.text, conditions: [], related_event_references: [] };
      return { candidates: [{ concept_id: 'contact.event', value, quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['contact.event'] } };
    } });
  const auditProvider = createModelProvider({ provider: 'offline-test', model: 'concept-fit-package',
    parameters: { output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
          json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
        source_findings: [], concept_fit: { state: 'UNCERTAIN',
          reason: 'Synthetic package fixture. No semantic conclusion is claimed.', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] }) });
  const provider = { get callCount() { return extractionProvider.callCount + auditProvider.callCount; },
    complete: request => request.purpose === 'candidate-source-audit'
      ? auditProvider.complete(request) : extractionProvider.complete(request) };
  const result = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
    .getSnapshot(result.analysis_snapshot_id);
  assert.ok(snapshot.candidates.length > 0);
  return { directory, provider, result, snapshot };
}

test('review audit loader returns only a ready validated bundle and never mutates saved state', async t => {
  const { directory, snapshot, provider } = await setup(t);
  assert.deepEqual(readSavedCandidateSourceAudit({ snapshot }), { status: 'not_run', audit: null });
  const partial = readSavedCandidateSourceAudit({ snapshot, directory });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.audit, null);
  await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider });
  const file = path.join(directory, 'analysis/candidate-source-audit.json');
  const bytes = fs.readFileSync(file);
  const before = provider.callCount;
  const ready = readSavedCandidateSourceAudit({ snapshot, directory });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.audit.base_analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(ready.audit.candidate_source_audit_id, ready.candidate_source_audit_id);
  assert.equal(Object.hasOwn(ready, 'model_runs'), false);
  const reviewStore = createFilePhase1BStore({ directory });
  await reviewStore.ensureWorkspace(snapshot, METSERA_PHASE1C_WORKSPACE_KEY);
  const runtime = await createPhase1BReviewRuntime({ workspaceKey: METSERA_PHASE1C_WORKSPACE_KEY,
    env: { NODE_ENV: 'development', STORYLINES_REVIEW_STORE_ENV: 'local',
      STORYLINES_REVIEW_FILE_STORE_DIR: directory,
      STORYLINES_PROCESS_SOURCE_BUNDLE_DIR: path.relative(process.cwd(), directory) },
    sourceLoader: async () => { throw new Error('LEGACY_FETCH_MUST_NOT_RUN'); } });
  const workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.source_audit.candidate_source_audit_id, ready.candidate_source_audit_id);
  assert.deepEqual(await runtime.getReadScopeNavigation(), {
    analysis_run_id: snapshot.analysis_run_id, storyline_release_id: null
  });
  const scoped = await runtime.readStorylineScope({ analysis_run_id: snapshot.analysis_run_id });
  assert.equal(scoped.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(scoped.facts.length, 0);
  assert.equal(scoped.proposals.length, snapshot.candidates.length);
  assert.equal((await runtime.readSourceContext()).source_origin, 'IMMUTABLE_SAVED_BUNDLE');
  ready.audit.candidates.length = 0;
  assert.ok(readSavedCandidateSourceAudit({ snapshot, directory }).audit.candidates.length > 0);
  assert.equal(provider.callCount, before);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const state = JSON.parse(bytes);
  Object.values(state.audits)[0].target_scope = 'FORGED_SCOPE';
  fs.writeFileSync(file, JSON.stringify(state));
  assert.throws(() => readSavedCandidateSourceAudit({ snapshot, directory }), /SOURCE_AUDIT_STORED_AUDIT_INVALID/);
  fs.unlinkSync(file);
  assert.deepEqual(readSavedCandidateSourceAudit({ snapshot, directory }), { status: 'not_run', audit: null });
  assert.equal(fs.existsSync(file), false);
});

test('private source packaging verifies both records, excludes model logs and refuses overwrites', async t => {
  const { directory, snapshot, provider } = await setup(t);
  const outputDirectory = path.join(directory, 'private-package');
  await assert.rejects(prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory }), /PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY/);
  assert.equal(fs.existsSync(outputDirectory), false);
  await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider });
  const file = path.join(directory, 'analysis/candidate-source-audit.json');
  const before = fs.readFileSync(file);
  const result = await prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory });
  assert.equal(result.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(result.analysis_run_id, snapshot.analysis_run_id);
  assert.equal(result.files.length, 3);
  assert.deepEqual(fs.readdirSync(outputDirectory).sort(), ['analysis', 'local-source-bundle.json']);
  assert.deepEqual(fs.readdirSync(path.join(outputDirectory, 'analysis')).sort(),
    ['candidate-source-audit.json', 'phase1a-analysis.json']);
  const packed = JSON.parse(fs.readFileSync(path.join(outputDirectory, 'analysis/candidate-source-audit.json')));
  assert.deepEqual(packed.model_run_order, []);
  assert.deepEqual(packed.model_runs, {});
  const packedAnalysis = JSON.parse(fs.readFileSync(path.join(outputDirectory,
    'analysis/phase1a-analysis.json')));
  assert.deepEqual(packedAnalysis.model_run_order, []);
  assert.deepEqual(packedAnalysis.model_runs, {});
  assert.deepEqual(Object.keys(packedAnalysis.runs), [snapshot.analysis_run_id]);
  assert.deepEqual(Object.keys(packedAnalysis.snapshots), [snapshot.analysis_snapshot_id]);
  const packedRun = packedAnalysis.runs[snapshot.analysis_run_id];
  assert.deepEqual(Object.keys(packedRun).sort(), [
    'admission_set_id', 'analysis_run_id', 'analysis_snapshot_id', 'contract_version',
    'extraction_profile', 'extraction_profile_id', 'idempotency_key',
    'occurrence_identity_version', 'ordered_section', 'section_manifest', 'source_bundle_id',
    'status', 'transaction_id'
  ]);
  assert.equal(Object.hasOwn(packedRun, 'unit_results'), false);
  assert.equal(Object.hasOwn(packedRun, 'context_checkpoints'), false);
  assert.equal(JSON.stringify(packedAnalysis).includes('raw_response'), false);
  const readScope = createSavedStorylineReadScopeReader({ directory: outputDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } });
  const read = await readScope.read({ analysis_run_id: snapshot.analysis_run_id });
  assert.equal(read.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(read.proposals.length, snapshot.candidates.length);
  assert.equal(readSavedCandidateSourceAudit({ snapshot, directory: outputDirectory }).candidate_source_audit_id,
    result.candidate_source_audit_id);
  await assert.rejects(prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory }), /PROCESS_SOURCE_PACKAGE_OUTPUT_EXISTS/);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('explicit concept-fit audit selection packages and reopens only the exact saved 2.1 audit', async t => {
  const saved = await setupConceptFit(t);
  const beforeCalls = saved.provider.callCount;
  const selected = readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: saved.directory, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(selected.status, 'ready');
  assert.equal(selected.audit.audit_profile.contract_version,
    PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version);
  assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: saved.directory, sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }).status,
  'not_run');

  const outputDirectory = path.join(saved.directory, 'concept-fit-package');
  const wrongOutput = path.join(saved.directory, 'wrong-audit-package');
  await assert.rejects(prepareProcessSourcePackage({ sourceDirectory: saved.directory,
    analysisSnapshot: saved.snapshot, outputDirectory: wrongOutput,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }),
  /PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY/);
  assert.equal(fs.existsSync(wrongOutput), false);
  const packed = await prepareProcessSourcePackage({ sourceDirectory: saved.directory,
    analysisSnapshot: saved.snapshot, outputDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(packed.candidate_source_audit_id, selected.candidate_source_audit_id);
  const reopened = readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: outputDirectory, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(reopened.candidate_source_audit_id, selected.candidate_source_audit_id);
  assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: outputDirectory, sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }).status,
  'not_run');
  const auditBytes = fs.readFileSync(path.join(outputDirectory, 'analysis/candidate-source-audit.json'));
  assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: outputDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).candidate_source_audit_id,
  selected.candidate_source_audit_id);
  assert.deepEqual(fs.readFileSync(path.join(outputDirectory,
    'analysis/candidate-source-audit.json')), auditBytes);
  assert.equal(saved.provider.callCount, beforeCalls);
});

for (const received of [false, true]) {
  test(`private package preserves ${received ? 'received revalidation' : 'transport retry'} proof`, async t => {
    const saved = await setupConceptFit(t);
    const directory = path.join(saved.directory, 'analysis');
    const store = createFileCandidateSourceAuditStore({ directory });
    const run = store.findRunByIdempotencyKey(candidateSourceAuditInputKey(
      saved.snapshot.analysis_snapshot_id, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE));
    const completed = store.listModelRuns(run.audit_run_id)[0];
    const { model_run_id: omitted, raw_response: response, response_digest: digest,
      ...failedBody } = completed;
    failedBody.status = 'FAILED';
    failedBody.error_code = received ? 'CODEX_CLI_TURN_FAILED' : 'CODEX_CLI_TIMEOUT';
    const failed = { model_run_id: contentId('candidate-source-audit-model-run', failedBody), ...failedBody };
    store.putModelRun(failed);
    const attempt = `codex-cli-attempt:${'a'.repeat(64)}`;
    const recoveryBody = {
      schema: `storylines-candidate-source-audit-recovery/${received ? '1.1.0' : '1.0.0'}`,
      audit_run_id: run.audit_run_id, audit_batch_id: completed.audit_batch_id,
      failed_model_run_id: failed.model_run_id, failed_run_version: run.version,
      model_request_digest: completed.request_digest,
      provider_request_digest: 'b'.repeat(64), provider_invocation_digest: 'c'.repeat(64),
      ...(received ? { mode: 'RECEIVED_REVALIDATION', provider_attempt_id: attempt,
        provider_response_digest: `candidate-source-audit-received-response:${'d'.repeat(64)}`,
        prior_parser_version: 'storylines-codex-cli-jsonl/1.0.0',
        prior_parser_result_code: 'CODEX_CLI_TURN_FAILED',
        target_parser_version: 'storylines-codex-cli-jsonl/1.1.0' }
        : { failed_provider_attempt_id: attempt, retry_attempt_id: `codex-cli-attempt:${'e'.repeat(64)}` })
    };
    const reservationBody = { ...recoveryBody,
      recovery_id: contentId('candidate-source-audit-recovery', recoveryBody),
      state: 'RESERVED', reserved_at: '2026-09-07T00:00:00.000Z' };
    const reservation = { ...reservationBody,
      recovery_event_id: contentId('candidate-source-audit-recovery-event', reservationBody) };
    const completionBody = { recovery_id: reservation.recovery_id, state: 'COMPLETED',
      completed_at: '2026-09-07T00:00:01.000Z',
      ...(received ? { provider_attempt_id: attempt,
        target_parser_version: 'storylines-codex-cli-jsonl/1.1.0' }
        : { retry_attempt_id: recoveryBody.retry_attempt_id }) };
    const completion = { ...completionBody,
      recovery_event_id: contentId('candidate-source-audit-recovery-event', completionBody) };
    store.updateRun(run.audit_run_id, run.version, { recovery_lineage: [reservation] });
    store.updateRun(run.audit_run_id, run.version + 1, { recovery_lineage: [reservation, completion] });
    const unrelatedBody = { ...failedBody, audit_run_id: 'unrelated-audit-run' };
    store.putModelRun({ model_run_id: contentId('candidate-source-audit-model-run', unrelatedBody), ...unrelatedBody });
    const sourceFile = path.join(directory, 'candidate-source-audit.json');
    const before = fs.readFileSync(sourceFile);
    const beforeCalls = saved.provider.callCount;
    assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
      directory: saved.directory, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).status, 'ready');
    const outputDirectory = path.join(saved.directory, 'recovered-package');
    const result = await prepareProcessSourcePackage({ sourceDirectory: saved.directory,
      analysisSnapshot: saved.snapshot, outputDirectory,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
    const packed = createFileCandidateSourceAuditStore({ directory: path.join(outputDirectory, 'analysis'), readOnly: true });
    assert.deepEqual(packed.listRuns(), [store.getRun(run.audit_run_id)]);
    assert.deepEqual(packed.listModelRuns(run.audit_run_id), [completed, failed]);
    assert.deepEqual(packed.listModelRuns('unrelated-audit-run'), []);
    assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot, directory: outputDirectory,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).candidate_source_audit_id,
    result.candidate_source_audit_id);
    assert.equal(saved.provider.callCount, beforeCalls);
    assert.deepEqual(fs.readFileSync(sourceFile), before);
    const packedFile = path.join(outputDirectory, 'analysis/candidate-source-audit.json');
    const state = JSON.parse(fs.readFileSync(packedFile));
    delete state.model_runs[failed.model_run_id];
    state.model_run_order = state.model_run_order.filter(id => id !== failed.model_run_id);
    fs.writeFileSync(packedFile, JSON.stringify(state));
    assert.throws(() => readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
      directory: outputDirectory, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /SOURCE_AUDIT_RECOVERY_LINEAGE_INVALID/);
  });
}

test('legacy package cleanup refuses a replacement output directory', async t => {
  const saved = await setupConceptFit(t);
  const outputDirectory = path.join(saved.directory, 'replacement-package');
  const movedDirectory = path.join(saved.directory, 'moved-owned-package');
  const pending = prepareProcessSourcePackage({ sourceDirectory: saved.directory,
    analysisSnapshot: saved.snapshot, outputDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  for (let attempts = 0; !fs.existsSync(outputDirectory) && attempts < 1000; attempts++) {
    await Promise.resolve();
  }
  assert.equal(fs.existsSync(outputDirectory), true);
  fs.renameSync(outputDirectory, movedDirectory);
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  const sentinel = path.join(outputDirectory, 'unrelated-user-file');
  fs.writeFileSync(sentinel, 'keep', { mode: 0o600 });
  await assert.rejects(pending, /PROCESS_SOURCE_PACKAGE_OUTPUT_DIRECTORY_REPLACED/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(movedDirectory, 'local-source-bundle.json')), true);
});

test('scoped draft reading refuses a packaged run from a different persisted workspace snapshot', async t => {
  const { directory, snapshot } = await setup(t);
  const selectedBody = structuredClone(snapshot);
  delete selectedBody.analysis_snapshot_id;
  selectedBody.trust_envelope = { ...selectedBody.trust_envelope,
    legal_meaning_state: 'DIFFERENT_PERSISTED_WORKSPACE' };
  const selectedSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', selectedBody),
    ...selectedBody };
  const store = createFilePhase1BStore({ directory });
  await store.ensureWorkspace(selectedSnapshot, METSERA_PHASE1C_WORKSPACE_KEY);
  const runtime = await createPhase1BReviewRuntime({ workspaceKey: METSERA_PHASE1C_WORKSPACE_KEY,
    env: { NODE_ENV: 'development', STORYLINES_REVIEW_STORE_ENV: 'local',
      STORYLINES_REVIEW_FILE_STORE_DIR: directory,
      STORYLINES_PROCESS_SOURCE_BUNDLE_DIR: directory } });
  const reviewFile = path.join(directory, 'phase1b-review.json');
  const before = fs.readFileSync(reviewFile);
  await assert.rejects(runtime.readStorylineScope({ analysis_run_id: snapshot.analysis_run_id }),
    /READ_SCOPE_WORKSPACE_RUN_MISMATCH/);
  await assert.rejects(runtime.readStorylineEvidence({ analysis_run_id: snapshot.analysis_run_id },
    snapshot.candidates[0].evidence.evidence_span_id), /READ_SCOPE_WORKSPACE_RUN_MISMATCH/);
  await assert.rejects(runtime.readStorylineScope({ storyline_release_id:
    `storyline-release:${'f'.repeat(64)}` }), /READ_SCOPE_WORKSPACE_RELEASE_MISMATCH/);
  assert.deepEqual(fs.readFileSync(reviewFile), before);
});
