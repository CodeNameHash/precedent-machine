'use strict';

const { isDeepStrictEqual } = require('node:util');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { createOrdinarySourcePackageJournal }
  = require('../storylines/ordinary-source-package-journal');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createOrdinarySourceCaptureProcess } = require('./ordinary-source-capture-process');
const { createOrdinarySourceExecutionRegistry,
  createOrdinarySourceInstalledExecutionPolicy }
  = require('./ordinary-source-execution-registry');
const { createOrdinarySourceIntakeCatalogue } = require('./ordinary-source-intake-catalogue');
const { createOrdinarySourceIntakeCompletion } = require('./ordinary-source-intake-completion');
const { createOrdinarySourceIntakeDriver } = require('./ordinary-source-intake-driver');
const { createSupabaseOrdinarySourceIntakeJobStore }
  = require('./ordinary-source-intake-job-store');
const { createSupabaseOrdinarySourcePackageJournalStore }
  = require('./ordinary-source-package-journal-store');
const { createSupabaseSharedSourceBodyStorage } = require('./shared-source-body-storage');
const { createSupabaseSharedSourceStore } = require('./shared-source-store');

const POLICY_KEYS = ['policy_id', 'version', 'provider_options'];

function fail() { throw new Error('ORDINARY_SOURCE_WORKER_RUNTIME_CONFIG_INVALID'); }
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function parsePolicy(serialised, providerFactory, policyFactory) {
  let value;
  try { value = JSON.parse(serialised); } catch { fail(); }
  if (!exact(value, POLICY_KEYS)) fail();
  let identity;
  try { identity = providerFactory(value.provider_options).durableInvocationIdentity; } catch { fail(); }
  try {
    return policyFactory({ policy_id: value.policy_id, version: value.version,
      durable_invocation_identity: identity, provider_options: value.provider_options });
  } catch { fail(); }
}

function createOrdinarySourceWorkerRuntime({ env = process.env, queueClientFactory,
  storageClientFactory, providerFactory = createCodexCliModelProvider,
  policyFactory = createOrdinarySourceInstalledExecutionPolicy,
  catalogueFactory = createOrdinarySourceIntakeCatalogue,
  registryFactory = createOrdinarySourceExecutionRegistry,
  intakeStoreFactory = createSupabaseOrdinarySourceIntakeJobStore,
  analysisStoreFactory = createSupabaseOrdinaryAnalysisJobStore,
  bodyStorageFactory = createSupabaseSharedSourceBodyStorage,
  coreStoreFactory = createSupabaseSharedSourceStore,
  journalStoreFactory = createSupabaseOrdinarySourcePackageJournalStore,
  journalFactory = createOrdinarySourcePackageJournal,
  completionFactory = createOrdinarySourceIntakeCompletion,
  captureProcessFactory = createOrdinarySourceCaptureProcess,
  driverFactory = createOrdinarySourceIntakeDriver } = {}) {
  if (typeof window !== 'undefined' || !env || typeof env !== 'object' || Array.isArray(env)
    || typeof queueClientFactory !== 'function' || typeof storageClientFactory !== 'function'
    || [providerFactory, policyFactory, catalogueFactory, registryFactory, intakeStoreFactory,
      analysisStoreFactory, bodyStorageFactory, coreStoreFactory, journalStoreFactory,
      journalFactory, completionFactory, captureProcessFactory, driverFactory]
      .some(factory => typeof factory !== 'function')) fail();
  let storeConfig;
  try {
    storeConfig = loadOrdinaryAnalysisJobStoreConfig(env);
    if (env.VERCEL_ENV !== 'preview' || env.STORYLINES_ANALYSIS_JOB_STORE_ENV !== 'preview') fail();
  } catch { fail(); }
  let installedPolicy;
  let sourceCatalogue;
  let registry;
  try {
    installedPolicy = parsePolicy(env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON,
      providerFactory, policyFactory);
    sourceCatalogue = catalogueFactory(env.STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON);
    for (const row of sourceCatalogue.listSelections()) {
      const binding = sourceCatalogue.resolve(row.source_selection_key);
      if (!binding || !isDeepStrictEqual(binding.execution_policy, installedPolicy.identity)) fail();
    }
    registry = registryFactory({ directory: env.STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR,
      host_id: env.STORYLINES_ANALYSIS_WORKER_HOST_ID, installed_policy: installedPolicy });
  } catch { fail(); }
  if (!registry?.selectionCatalogue || !registry?.executionCatalogue
    || typeof registry.install !== 'function' || typeof registry.resolve !== 'function') fail();

  let intakeStore;
  let analysisStore;
  let bodyStorage;
  try {
    intakeStore = intakeStoreFactory({ env, clientFactory: queueClientFactory });
    const queueClient = queueClientFactory(storeConfig.url, storeConfig.serviceKey,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    analysisStore = analysisStoreFactory({ client: queueClient });
    bodyStorage = bodyStorageFactory({ env, clientFactory: storageClientFactory });
  } catch { fail(); }
  function sourceContextFactory({ intake_request: intakeRequest, requested_at: requestedAt,
    claim } = {}) {
    let journalStore;
    let coreStore;
    let journal;
    try {
      journalStore = journalStoreFactory({ env, clientFactory: queueClientFactory,
        intake_request: intakeRequest, requested_at: requestedAt, claim_token: claim?.claim_token });
      coreStore = coreStoreFactory({ env, clientFactory: queueClientFactory, bodyStorage });
      journal = journalFactory({ core_store: coreStore, journal_store: journalStore,
        body_storage: bodyStorage, intake_request: intakeRequest, requested_at: requestedAt });
    } catch { fail(); }
    return Object.freeze({ journal, journalStore, coreStore });
  }
  let completion;
  let captureProcess;
  let driver;
  try {
    completion = completionFactory({ intakeStore, analysisStore, executionRegistry: registry,
      sourceContextFactory });
    captureProcess = captureProcessFactory({ env });
    driver = driverFactory({ intakeStore, completion, captureProcess,
      host_id: env.STORYLINES_ANALYSIS_WORKER_HOST_ID,
      worker_id: env.STORYLINES_SOURCE_INTAKE_WORKER_ID });
  } catch { fail(); }
  if (!driver || typeof driver.runOneIteration !== 'function') fail();
  return Object.freeze({ sourceIntakeDriver: driver,
    selectionCatalogue: registry.selectionCatalogue,
    executionCatalogue: registry.executionCatalogue,
    sourceIntakeCatalogue: sourceCatalogue,
    checkConfig: () => ({ status: 'CONFIG_OK' }) });
}

module.exports = { createOrdinarySourceWorkerRuntime };
