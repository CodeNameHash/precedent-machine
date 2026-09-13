'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../storylines/codex-cli-response-journal');
const { createGroundedNarrativeRequest, generateGroundedNarrative }
  = require('../storylines/grounded-narrative-generation');
const { prepareGroundedNarrativeInput } = require('../storylines/grounded-narrative-input');
const { createOrdinaryNarrativeRuntime } = require('./ordinary-narrative-runtime');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { createSupabasePhase1BStore } = require('./phase1b-review-store');
const { createOrdinaryAnalysisSelectionCatalogue } = require('./ordinary-analysis-job-runtime');
const { createOrdinaryAnalysisWorkerExecutionCatalogue,
  composeOrdinaryAnalysisWorkerCatalogues } = require('./ordinary-analysis-worker-runtime');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createSupabaseOrdinaryAnalysisResultStorage }
  = require('./ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultDelivery } = require('./ordinary-analysis-result-delivery');
const { resolveOrdinaryAnalysisResultCacheDirectory } = require('./ordinary-analysis-result-runtime');
const { createSupabaseOrdinaryNarrativeGenerationJobStore }
  = require('./ordinary-narrative-generation-job-store');
const { createOrdinaryNarrativeGenerationDriver }
  = require('./ordinary-narrative-generation-driver');

const MAX_JOURNAL = 3 * 1024 * 1024;
function fail(code, cause) {
  const error = new Error(`ORDINARY_NARRATIVE_GENERATION_WORKER_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, stable(value[key])]));
  return value;
}
const digest = value => crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) fail('DIRECTORY_INVALID');
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory
    || (stat.mode & 0o077) !== 0) fail('DIRECTORY_INVALID');
  return directory;
}
function inspectJournals(root) {
  let total = 0;
  let recovery = false;
  if (!fs.existsSync(root)) return { total_durable_reserved_calls: 0, recovery_required: false };
  privateDirectory(root);
  for (const name of fs.readdirSync(root)) {
    if (!/^[a-f0-9]{64}$/.test(name)) fail('STORAGE_INVALID');
    const journalRoot = path.join(root, name, 'cli-responses');
    if (!fs.existsSync(journalRoot)) continue;
    privateDirectory(path.join(root, name)); privateDirectory(journalRoot);
    for (const fileName of fs.readdirSync(journalRoot)) {
      if (!/^[a-f0-9]{64}\.json$/.test(fileName)) fail('STORAGE_INVALID');
      const file = path.join(journalRoot, fileName);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0
        || stat.size < 2 || stat.size > MAX_JOURNAL) fail('STORAGE_INVALID');
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (record.attempt_id !== `codex-cli-attempt:${fileName.slice(0, -5)}`
        || !['PENDING', 'RECEIVED', 'TRANSPORT_FAILED'].includes(record.state)) fail('STORAGE_INVALID');
      total++;
      if (record.state !== 'RECEIVED') recovery = true;
    }
  }
  return { total_durable_reserved_calls: total, recovery_required: recovery };
}
function createLocalStorage({ root, parentStore, reviewStore, resultDelivery,
  executionCatalogue, providerTimeoutMs, providerFactory = createCodexCliModelProvider,
  readerFactory = createSavedStorylineReadScopeReader,
  inputFactory = prepareGroundedNarrativeInput }) {
  const jobsRoot = privateDirectory(path.join(privateDirectory(root), 'jobs'));
  async function loadContext(job) {
    const parent = await parentStore.readJob(job.request.ordinary_analysis_job_id);
    if (!parent || parent.status !== 'READY'
      || parent.outcome.analysis_snapshot_id !== job.request.analysis_snapshot_id
      || parent.request.binding.source_bundle_id !== job.request.source_bundle_id
      || parent.request.binding.host_id !== job.request.host_id
      || parent.request.binding.provider_settings_digest !== job.request.provider_settings_digest) {
      fail('PARENT_BINDING_INVALID');
    }
    const selection = parent.request.public.selection_key;
    const execution = executionCatalogue.resolve(selection);
    if (!execution || !isDeepStrictEqual(executionCatalogue.bindingFor(selection),
      parent.request.binding)) fail('EXECUTION_BINDING_INVALID');
    const opened = await resultDelivery.open({ job: parent,
      extractionProfile: execution.extraction_profile,
      sourceAuditProfile: execution.source_audit_profile });
    try {
      if (opened.receipt.receipt_id !== job.request.ordinary_result_receipt_id
        || opened.analysis_snapshot_id !== job.request.analysis_snapshot_id) fail('RECEIPT_MISMATCH');
      const snapshot = structuredClone(opened.verified_artifact.snapshot);
      const workspace = await reviewStore.readByStorylineReleaseId(
        job.request.storyline_release_id);
      const release = workspace?.state?.releases?.[job.request.storyline_release_id];
      if (workspace?.analysis_snapshot_id !== job.request.analysis_snapshot_id
        || !isDeepStrictEqual(workspace.state?.analysis_snapshot, snapshot)
        || !release || release.storyline_release_id !== job.request.storyline_release_id
        || release.analysis_snapshot_id !== job.request.analysis_snapshot_id
        || release.transaction_id !== snapshot.transaction_id
        || release.reviewed_snapshot_id !== job.request.reviewed_snapshot_id) {
        fail('RELEASE_BINDING_INVALID');
      }
      const boundReviewStore = Object.freeze({
        async readByStorylineReleaseId(releaseId) {
          if (releaseId !== job.request.storyline_release_id) fail('RELEASE_BINDING_INVALID');
          return structuredClone(workspace);
        },
        async compareAndSwap(snapshotId, version, nextState) {
          if (snapshotId !== job.request.analysis_snapshot_id
            || !isDeepStrictEqual(nextState?.analysis_snapshot, snapshot)) {
            fail('RELEASE_BINDING_INVALID');
          }
          return reviewStore.compareAndSwap(snapshotId, version, nextState);
        }
      });
      const reader = readerFactory({ directory: opened.directory,
        reviewStore: boundReviewStore });
      const input = await inputFactory({ reader,
        storyline_release_id: job.request.storyline_release_id });
      if (input.narrative_input_id !== job.request.narrative_input_id) fail('INPUT_BINDING_INVALID');
      return { input, reader, reviewStore: boundReviewStore, execution,
        release: () => opened.release() };
    } catch (error) { opened.release(); throw error; }
  }
  async function runGeneration({ job, context, signal, maxModelCalls }) {
    try {
    const suffix = job.narrative_generation_job_id.split(':')[1];
    const jobRoot = path.join(jobsRoot, suffix);
    if (!fs.existsSync(jobRoot)) fs.mkdirSync(jobRoot, { mode: 0o700 });
    privateDirectory(jobRoot);
    const journalRoot = path.join(jobRoot, 'cli-responses');
    if (!fs.existsSync(journalRoot)) fs.mkdirSync(journalRoot, { mode: 0o700 });
    privateDirectory(journalRoot);
    const narrative = createOrdinaryNarrativeRuntime({ store: context.reviewStore,
      reviewer: { reviewer_id: 'ordinary-narrative-generator' }, reader: context.reader,
      now: () => job.created_at });
    const existing = await narrative.read(job.request.storyline_release_id);
    const prior = Object.values(existing.narrative_revisions)
      .find(revision => revision.request_id === job.request.operation_id);
    if (prior) {
      if (prior.revision_kind !== 'GENERATED'
        || prior.narrative_input_id !== job.request.narrative_input_id) fail('OPERATION_CONFLICT');
      return { status: 'READY', narrative_revision_id: prior.narrative_revision_id,
        narrative_model_run_id: prior.generation_provenance.narrative_model_run_id,
        narrative_input_id: prior.narrative_input_id };
    }
    if (existing.narrative_head_id !== job.request.expected_narrative_head_id) fail('HEAD_STALE');
    const journal = createFileCodexCliResponseJournal({ directory: journalRoot,
      maxResponseBytes: context.execution.provider_options.maxStdoutBytes,
      maxJournalRecordBytes: MAX_JOURNAL });
    const provider = providerFactory({ ...context.execution.provider_options,
      timeoutMs: providerTimeoutMs, journal, signal });
    if (!isDeepStrictEqual(provider.durableInvocationIdentity,
      context.execution.durable_invocation_identity)) fail('PROVIDER_BINDING_INVALID');
    const request = createGroundedNarrativeRequest(context.input);
    if (maxModelCalls === 0) {
      const identity = provider.describeRequestIdentity(request);
      const attempt = `codex-cli-attempt:${digest({ request_digest: identity.request_digest,
        provider_invocation: identity.provider_invocation })}`;
      const file = path.join(journalRoot, `${attempt.split(':')[1]}.json`);
      if (!fs.existsSync(file) || JSON.parse(fs.readFileSync(file, 'utf8')).state !== 'RECEIVED') {
        fail('BUDGET_EXHAUSTED');
      }
    }
    const generated = await generateGroundedNarrative({ input: context.input, provider,
      generated_at: job.created_at });
    const saved = await narrative.saveGenerated(job.request.storyline_release_id, {
      request_id: job.request.operation_id,
      expected_narrative_head_id: job.request.expected_narrative_head_id,
      storyline_release_id: job.request.storyline_release_id, narrative_input: context.input,
      model_run: generated.model_run, draft: generated.draft });
    return { status: 'READY', narrative_revision_id: saved.revision.narrative_revision_id,
      narrative_model_run_id: generated.model_run.narrative_model_run_id,
      narrative_input_id: context.input.narrative_input_id };
    } finally { context.release(); }
  }
  function canRunWithoutReservation(job) {
    const directory = path.join(jobsRoot, job.narrative_generation_job_id.split(':')[1],
      'cli-responses');
    if (!fs.existsSync(directory)) return false;
    return fs.readdirSync(directory).some(name => {
      try { return JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')).state
        === 'RECEIVED'; } catch { fail('STORAGE_INVALID'); }
    });
  }
  return { inspectUsage: () => inspectJournals(jobsRoot), canRunWithoutReservation,
    loadContext, runGeneration };
}
function createOrdinaryNarrativeGenerationWorkerRuntime({ env = process.env,
  queueClientFactory = createClient, storageClientFactory = createClient,
  localStorageFactory = createLocalStorage, additionalSelectionCatalogue,
  additionalExecutionCatalogue } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (env.STORYLINES_NARRATIVE_GENERATION_ENABLED !== 'true') return Object.freeze({
    narrativeGenerationDriver: null, checkConfig: () => ({ status: 'CONFIG_OK' }) });
  const hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
  const workerId = env.STORYLINES_ANALYSIS_WORKER_ID;
  const timeout = Number(env.STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS);
  if (!hostId || !workerId || !Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600000) {
    fail('CONFIG_INVALID');
  }
  const state = privateDirectory(env.STORYLINES_ANALYSIS_WORKER_STATE_DIR);
  const root = path.join(state, 'ordinary-narrative-generation');
  if (!fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
  privateDirectory(root);
  let selectionCatalogue = createOrdinaryAnalysisSelectionCatalogue(
    env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  let executionCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
    env.STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON, { hostId });
  if (additionalSelectionCatalogue || additionalExecutionCatalogue) {
    if (!additionalSelectionCatalogue || !additionalExecutionCatalogue) fail('CONFIG_INVALID');
    ({ selectionCatalogue, executionCatalogue } = composeOrdinaryAnalysisWorkerCatalogues({
      staticSelectionCatalogue: selectionCatalogue, staticExecutionCatalogue: executionCatalogue,
      dynamicSelectionCatalogue: additionalSelectionCatalogue,
      dynamicExecutionCatalogue: additionalExecutionCatalogue }));
  }
  executionCatalogue.assertSelectionCatalogue(selectionCatalogue);
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const database = queueClientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const queue = createSupabaseOrdinaryNarrativeGenerationJobStore({ client: database });
  const parentStore = createSupabaseOrdinaryAnalysisJobStore({ client: database });
  const reviewStore = createSupabasePhase1BStore({ client: database });
  const storage = createSupabaseOrdinaryAnalysisResultStorage({ env,
    clientFactory: storageClientFactory });
  const delivery = createOrdinaryAnalysisResultDelivery({ storage,
    cacheDirectory: resolveOrdinaryAnalysisResultCacheDirectory(env), reuseVerifiedPackages: true });
  const local = localStorageFactory({ root, parentStore, reviewStore, resultDelivery: delivery,
    executionCatalogue, providerTimeoutMs: timeout });
  const narrativeGenerationDriver = createOrdinaryNarrativeGenerationDriver({ store: queue,
    workerId, hostId, providerTimeoutMs: timeout, randomUUID: crypto.randomUUID,
    inspectUsage: local.inspectUsage, loadContext: local.loadContext,
    runGeneration: local.runGeneration,
    canRunWithoutReservation: local.canRunWithoutReservation });
  return Object.freeze({ narrativeGenerationDriver,
    checkConfig: () => ({ status: 'CONFIG_OK' }) });
}

module.exports = { createOrdinaryNarrativeGenerationWorkerRuntime,
  inspectOrdinaryNarrativeGenerationStorage: inspectJournals,
  createOrdinaryNarrativeGenerationLocalStorage: createLocalStorage };
