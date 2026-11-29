'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../storylines/codex-cli-response-journal');
const { createFileCandidateSourceAuditStore }
  = require('../storylines/phase1c-candidate-source-audit-store');
const { createOrdinaryAnalysisSelectionCatalogue }
  = require('./ordinary-analysis-job-runtime');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createSupabaseOrdinaryAnalysisResultStorage }
  = require('./ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultDelivery }
  = require('./ordinary-analysis-result-delivery');
const { resolveOrdinaryAnalysisResultCacheDirectory }
  = require('./ordinary-analysis-result-runtime');
const { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue }
  = require('./ordinary-analysis-worker-runtime');
const { readOrdinaryBackgroundExaminationSource }
  = require('./ordinary-background-examination-source');
const { runOrdinaryNegativeDisclosureAudit }
  = require('./ordinary-negative-disclosure-audit');
const { createSupabaseOrdinaryNegativeDisclosureJobStore }
  = require('./ordinary-negative-disclosure-job-store');
const { createOrdinaryNegativeDisclosureDriver }
  = require('./ordinary-negative-disclosure-driver');

const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const MAX_JOURNAL_RECORD_BYTES = 3 * 1024 * 1024;

function fail(code, cause) {
  const error = new Error(`ORDINARY_NEGATIVE_DISCLOSURE_WORKER_RUNTIME_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}
function ensurePrivateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) fail('STATE_DIRECTORY_INVALID');
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
  const metadata = fs.lstatSync(directory);
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(directory) !== directory
    || (metadata.mode & 0o077) !== 0) fail('STATE_DIRECTORY_INVALID');
  return directory;
}
function assertPrivateDirectory(directory) {
  const metadata = fs.lstatSync(directory);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()
    || fs.realpathSync(directory) !== directory || (metadata.mode & 0o077) !== 0) {
    fail('STORAGE_INVALID');
  }
}
function journalInspection(root) {
  let count = 0;
  let recovery = false;
  if (!fs.existsSync(root)) return { total_durable_reserved_calls: 0, recovery_required: false };
  assertPrivateDirectory(root);
  for (const jobName of fs.readdirSync(root)) {
    if (!/^[a-f0-9]{64}$/.test(jobName)) fail('STORAGE_INVALID');
    const jobRoot = path.join(root, jobName);
    assertPrivateDirectory(jobRoot);
    const auditDirectory = path.join(jobRoot, 'audit');
    if (fs.existsSync(path.join(auditDirectory, 'candidate-source-audit.json'))) {
      let runs;
      try {
        runs = createFileCandidateSourceAuditStore({ directory: auditDirectory,
          readOnly: true }).listRuns();
      } catch (error) { fail('STORAGE_INVALID', error); }
      if (runs.some(run => run?.batch_claims && Reflect.ownKeys(run.batch_claims).length > 0)) {
        recovery = true;
      }
    }
    const journal = path.join(jobRoot, 'cli-responses');
    if (!fs.existsSync(journal)) continue;
    const metadata = fs.lstatSync(journal);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || (metadata.mode & 0o077) !== 0) {
      fail('STORAGE_INVALID');
    }
    for (const name of fs.readdirSync(journal)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) fail('STORAGE_INVALID');
      const file = path.join(journal, name);
      const fileMetadata = fs.lstatSync(file);
      if (!fileMetadata.isFile() || fileMetadata.isSymbolicLink()
        || (fileMetadata.mode & 0o077) !== 0
        || fileMetadata.size < 1 || fileMetadata.size > MAX_JOURNAL_RECORD_BYTES) {
        fail('STORAGE_INVALID');
      }
      let record;
      try {
        const bytes = fs.readFileSync(file, 'utf8');
        record = JSON.parse(bytes);
        if (bytes !== `${JSON.stringify(record)}\n`) throw new Error();
      } catch (error) { fail('STORAGE_INVALID', error); }
      const { record_sha256: recorded, ...body } = record;
      if (recorded !== digest(body)
        || record.attempt_id !== `codex-cli-attempt:${name.slice(0, -5)}`
        || !['PENDING', 'RECEIVED', 'TRANSPORT_FAILED'].includes(record.state)) {
        fail('STORAGE_INVALID');
      }
      count += 1;
      if (record.state !== 'RECEIVED') recovery = true;
    }
  }
  return { total_durable_reserved_calls: count, recovery_required: recovery };
}

function createLocalStorage({ root, parentStore, executionCatalogue, providerTimeoutMs,
  resultDelivery }) {
  const jobsRoot = ensurePrivateDirectory(path.join(ensurePrivateDirectory(root), 'jobs'));
  async function loadJobContext(job) {
    const parent = await parentStore.readJob(job.request.ordinary_analysis_job_id);
    if (!parent || parent.status !== 'READY'
      || parent.outcome.analysis_snapshot_id !== job.request.analysis_snapshot_id
      || parent.request.binding.host_id !== job.request.host_id
      || parent.request.binding.source_bundle_id !== job.request.source_bundle_id
      || parent.request.binding.provider_settings_digest !== job.request.provider_settings_digest) {
      fail('PARENT_BINDING_INVALID');
    }
    const selectionKey = parent.request.public.selection_key;
    const execution = executionCatalogue.resolve(selectionKey);
    const binding = executionCatalogue.bindingFor(selectionKey);
    if (!execution || !isDeepStrictEqual(binding, parent.request.binding)) {
      fail('EXECUTION_BINDING_INVALID');
    }
    let opened;
    let snapshot;
    try {
      opened = await resultDelivery.open({ job: parent,
        extractionProfile: execution.extraction_profile,
        sourceAuditProfile: execution.source_audit_profile });
      if (!opened || opened.receipt.receipt_id !== job.request.ordinary_result_receipt_id
        || opened.analysis_snapshot_id !== job.request.analysis_snapshot_id) {
        fail('PARENT_RECEIPT_MISMATCH');
      }
      snapshot = structuredClone(opened.verified_artifact.snapshot);
    } catch (error) { fail('PARENT_RECEIPT_INVALID', error); }
    finally { opened?.release?.(); }
    const backgroundSource = await readOrdinaryBackgroundExaminationSource({
      snapshot, directory: execution.directory });
    if (backgroundSource.scope.background_examination_scope_id
      !== job.request.background_examination_scope_id) fail('SOURCE_SCOPE_MISMATCH');
    return { analysis_snapshot: snapshot, background_examination_source: backgroundSource,
      execution };
  }
  async function runAudit({ job, context, signal, idempotencyKey, maxModelCalls }) {
    const suffix = job.negative_disclosure_job_id.split(':')[1];
    const jobRoot = path.join(jobsRoot, suffix);
    if (!fs.existsSync(jobRoot)) fs.mkdirSync(jobRoot, { mode: 0o700 });
    ensurePrivateDirectory(jobRoot);
    const auditDirectory = path.join(jobRoot, 'audit');
    const journalDirectory = path.join(jobRoot, 'cli-responses');
    if (!fs.existsSync(auditDirectory)) fs.mkdirSync(auditDirectory, { mode: 0o700 });
    if (!fs.existsSync(journalDirectory)) fs.mkdirSync(journalDirectory, { mode: 0o700 });
    const store = createFileCandidateSourceAuditStore({ directory: auditDirectory });
    const journal = createFileCodexCliResponseJournal({ directory: journalDirectory,
      maxResponseBytes: context.execution.provider_options.maxStdoutBytes,
      maxJournalRecordBytes: MAX_JOURNAL_RECORD_BYTES });
    const provider = createCodexCliModelProvider({ ...context.execution.provider_options,
      timeoutMs: providerTimeoutMs, journal, signal });
    if (!isDeepStrictEqual(provider.durableInvocationIdentity,
      context.execution.durable_invocation_identity)) fail('PROVIDER_BINDING_INVALID');
    return runOrdinaryNegativeDisclosureAudit({
      analysis_snapshot: context.analysis_snapshot, directory: context.execution.directory,
      provider, store, idempotency_key: idempotencyKey, max_model_calls: maxModelCalls, signal });
  }
  return Object.freeze({ inspectAuditUsage: () => journalInspection(jobsRoot),
    loadJobContext, runAudit });
}

function createOrdinaryNegativeDisclosureWorkerRuntime({ env = process.env,
  queueClientFactory = createClient, storageClientFactory = createClient,
  localStorageFactory = createLocalStorage,
  additionalSelectionCatalogue, additionalExecutionCatalogue } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED !== 'true') {
    return Object.freeze({ negativeDisclosureDriver: null,
      checkConfig: () => Object.freeze({ status: 'CONFIG_OK' }) });
  }
  if (typeof queueClientFactory !== 'function' || typeof storageClientFactory !== 'function'
    || typeof localStorageFactory !== 'function') {
    fail('CONFIG_INVALID');
  }
  const hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
  const workerId = env.STORYLINES_ANALYSIS_WORKER_ID;
  const providerTimeoutMs = Number(env.STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS);
  if (!SAFE_NAME.test(hostId || '') || !SAFE_NAME.test(workerId || '')
    || !Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs < 1000
    || providerTimeoutMs > 600000) fail('CONFIG_INVALID');
  const stateDirectory = ensurePrivateDirectory(env.STORYLINES_ANALYSIS_WORKER_STATE_DIR);
  const root = path.join(stateDirectory, 'ordinary-negative-disclosure');
  if (!fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
  ensurePrivateDirectory(root);
  let selectionCatalogue = createOrdinaryAnalysisSelectionCatalogue(
    env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  let executionCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
    env.STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON, { hostId });
  const hasAdditional = additionalSelectionCatalogue !== undefined
    || additionalExecutionCatalogue !== undefined;
  if (hasAdditional) {
    if (!additionalSelectionCatalogue || !additionalExecutionCatalogue) fail('CONFIG_INVALID');
    ({ selectionCatalogue, executionCatalogue } = composeOrdinaryAnalysisWorkerCatalogues({
      staticSelectionCatalogue: selectionCatalogue, staticExecutionCatalogue: executionCatalogue,
      dynamicSelectionCatalogue: additionalSelectionCatalogue,
      dynamicExecutionCatalogue: additionalExecutionCatalogue }));
  }
  executionCatalogue.assertSelectionCatalogue(selectionCatalogue);
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const queueClient = queueClientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: queueClient });
  const parentStore = createSupabaseOrdinaryAnalysisJobStore({ client: queueClient });
  const resultStorage = createSupabaseOrdinaryAnalysisResultStorage({ env,
    clientFactory: storageClientFactory });
  const resultDelivery = createOrdinaryAnalysisResultDelivery({ storage: resultStorage,
    cacheDirectory: resolveOrdinaryAnalysisResultCacheDirectory(env),
    reuseVerifiedPackages: true });
  const storage = localStorageFactory({ root, parentStore, selectionCatalogue,
    executionCatalogue, providerTimeoutMs, resultDelivery });
  if (!storage || typeof storage.inspectAuditUsage !== 'function'
    || typeof storage.loadJobContext !== 'function' || typeof storage.runAudit !== 'function') {
    fail('STORAGE_CLIENT_INVALID');
  }
  const negativeDisclosureDriver = createOrdinaryNegativeDisclosureDriver({ store, workerId,
    hostId, providerTimeoutMs, randomUUID: crypto.randomUUID,
    inspectAuditUsage: storage.inspectAuditUsage, loadJobContext: storage.loadJobContext,
    runAudit: storage.runAudit });
  return Object.freeze({ negativeDisclosureDriver,
    checkConfig: () => Object.freeze({ status: 'CONFIG_OK' }) });
}

module.exports = { createOrdinaryNegativeDisclosureWorkerRuntime,
  inspectOrdinaryNegativeDisclosureStorage: journalInspection };
