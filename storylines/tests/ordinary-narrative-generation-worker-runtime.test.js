'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOrdinaryNarrativeGenerationWorkerRuntime,
  inspectOrdinaryNarrativeGenerationStorage, createOrdinaryNarrativeGenerationLocalStorage }
  = require('../lib/server/ordinary-narrative-generation-worker-runtime');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryAnalysisWorkerExecutionCatalogue }
  = require('../lib/server/ordinary-analysis-worker-runtime');

test('disabled narrative worker has no queue, files or network work', () => {
  let calls = 0;
  const runtime = createOrdinaryNarrativeGenerationWorkerRuntime({ env: {},
    queueClientFactory() { calls++; }, storageClientFactory() { calls++; } });
  assert.equal(runtime.narrativeGenerationDriver, null);
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.equal(calls, 0);
});

test('enabled narrative worker uses the ordinary host and private one-call storage', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-worker-')));
  try {
    const state = path.join(root, 'state'); const cache = path.join(root, 'cache');
    const auth = path.join(root, 'auth');
    for (const directory of [state, cache, auth]) fs.mkdirSync(directory, { mode: 0o700 });
    const sourceFixture = await createBackgroundSourceFixture();
    const section = buildBackgroundSection(sourceFixture);
    const source = path.join(root, 'source');
    saveLocalSourceBundle({ directory: source, bundle: createLocalSourceBundle({
      transactionId: sourceFixture.transactionId, admissionSetId: sourceFixture.admissionSetId,
      packageDocument: [...sourceFixture.core.store.documents.values()][0],
      sourceUnits: section.source_units, orderedSection: section.ordered_section }) });
    const binary = path.join(root, 'codex'); fs.writeFileSync(binary, 'fixture', { mode: 0o700 });
    const execution = [{ selection_key: 'fixture', directory: source,
      assessment_partition: 'DEVELOPMENT', extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: binary,
      codex_home: auth, model: 'gpt-6-astra', reasoning_effort: 'medium',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
    const catalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify(execution),
      { hostId: 'host-one' });
    const env = { STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true',
      STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'private',
      STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host-one', STORYLINES_ANALYSIS_WORKER_ID: 'worker-one',
      STORYLINES_ANALYSIS_WORKER_STATE_DIR: state, STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cache,
      STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '600000',
      STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(execution),
      STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{ selection_key: 'fixture',
        label: 'Fixture', binding: catalogue.bindingFor('fixture') }]) };
    let local;
    const runtime = createOrdinaryNarrativeGenerationWorkerRuntime({ env,
      queueClientFactory: () => ({ rpc() {}, from() {} }),
      storageClientFactory: () => ({ storage: { getBucket() {}, from() {
        return { download() {}, upload() {} }; } } }),
      localStorageFactory(input) { local = input; return {
        inspectUsage: () => ({ total_durable_reserved_calls: 3, recovery_required: false }),
        canRunWithoutReservation: () => false,
        loadContext: async () => ({}), runGeneration: async () => ({}) }; } });
    assert.equal(local.root, path.join(state, 'ordinary-narrative-generation'));
    assert.equal(fs.statSync(local.root).mode & 0o077, 0);
    assert.deepEqual(runtime.narrativeGenerationDriver.inspect(), {
      total_durable_reserved_calls: 3, recovery_required: false });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('narrative journal inspection retains received and uncertain reservations', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-journal-')));
  try {
    const journal = path.join(root, 'a'.repeat(64), 'cli-responses');
    fs.mkdirSync(journal, { recursive: true, mode: 0o700 });
    const record = state => ({ attempt_id: `codex-cli-attempt:${'b'.repeat(64)}`, state });
    fs.writeFileSync(path.join(journal, `${'b'.repeat(64)}.json`),
      JSON.stringify(record('RECEIVED')) + '\n', { mode: 0o600 });
    assert.deepEqual(inspectOrdinaryNarrativeGenerationStorage(root), {
      total_durable_reserved_calls: 1, recovery_required: false });
    fs.writeFileSync(path.join(journal, `${'b'.repeat(64)}.json`),
      JSON.stringify(record('PENDING')) + '\n', { mode: 0o600 });
    assert.deepEqual(inspectOrdinaryNarrativeGenerationStorage(root), {
      total_durable_reserved_calls: 1, recovery_required: true });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('generation loads the current reviewed release, not the immutable result package copy',
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-current-release-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.chmodSync(root, 0o700);
    const snapshotId = `analysis-snapshot:${'1'.repeat(64)}`;
    const releaseId = `storyline-release:${'2'.repeat(64)}`;
    const reviewedId = `reviewed-snapshot:${'3'.repeat(64)}`;
    const inputId = `narrative-input:${'4'.repeat(64)}`;
    const receiptId = `ordinary-analysis-result-package-receipt:${'5'.repeat(64)}`;
    const sourceBundleId = `local-source-bundle:${'6'.repeat(64)}`;
    const snapshot = { analysis_snapshot_id: snapshotId, transaction_id: '7'.repeat(64),
      releases: {} };
    const binding = { source_bundle_id: sourceBundleId, host_id: 'local',
      provider_settings_digest: '8'.repeat(64) };
    const release = { storyline_release_id: releaseId, analysis_snapshot_id: snapshotId,
      transaction_id: snapshot.transaction_id, reviewed_snapshot_id: reviewedId };
    const workspace = { analysis_snapshot_id: snapshotId, version: 4,
      state: { analysis_snapshot: snapshot, releases: { [releaseId]: release } } };
    let packageReleased = 0;
    const local = createOrdinaryNarrativeGenerationLocalStorage({ root,
      parentStore: { readJob: async () => ({ status: 'READY',
        outcome: { analysis_snapshot_id: snapshotId },
        request: { public: { selection_key: 'fixture' }, binding } }) },
      reviewStore: { readByStorylineReleaseId: async () => structuredClone(workspace),
        compareAndSwap: async () => 5 },
      resultDelivery: { open: async () => ({ receipt: { receipt_id: receiptId },
        analysis_snapshot_id: snapshotId, verified_artifact: { snapshot }, directory: root,
        release() { packageReleased++; } }) },
      executionCatalogue: { resolve: () => ({ provider_options: {},
        durable_invocation_identity: {} }), bindingFor: () => binding },
      providerTimeoutMs: 600000,
      readerFactory: ({ reviewStore }) => ({ reviewStore }),
      inputFactory: async ({ reader, storyline_release_id }) => {
        assert.equal(storyline_release_id, releaseId);
        assert.deepEqual(await reader.reviewStore.readByStorylineReleaseId(releaseId), workspace);
        return { narrative_input_id: inputId };
      } });
    const context = await local.loadContext({ request: {
      ordinary_analysis_job_id: `ordinary-analysis-job:${'9'.repeat(64)}`,
      analysis_snapshot_id: snapshotId, source_bundle_id: sourceBundleId,
      ordinary_result_receipt_id: receiptId, storyline_release_id: releaseId,
      reviewed_snapshot_id: reviewedId, narrative_input_id: inputId, host_id: 'local',
      provider_settings_digest: binding.provider_settings_digest } });
    assert.equal(context.input.narrative_input_id, inputId);
    assert.equal(packageReleased, 0);
    context.release();
    assert.equal(packageReleased, 1);
  });
