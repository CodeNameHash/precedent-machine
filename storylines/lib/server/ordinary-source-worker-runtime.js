'use strict';

const { isDeepStrictEqual } = require('node:util');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { ordinaryAnalysisProviderSettingsDigest, isHistoricalParserBinding }
  = require('../storylines/ordinary-analysis-worker');
const { contentId } = require('../storylines/phase0-analysis');
const { createOrdinarySourcePackageJournal }
  = require('../storylines/ordinary-source-package-journal');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createOrdinarySourceCaptureProcess } = require('./ordinary-source-capture-process');
const { createOrdinarySourceExecutionRegistry,
  createOrdinarySourceInstalledExecutionPolicy,
  createOrdinaryReportedOccurrenceExecutionPolicy, REPORTED_OCCURRENCE_DEVELOPMENT_POLICY_SCHEMA, REPORTED_OCCURRENCE_PROFILE_KEY,
  createOrdinaryCandidateProofExecutionPolicy, CANDIDATE_PROOF_DEVELOPMENT_POLICY_SCHEMA,
  createOrdinaryRecentMeetingExecutionPolicy, RECENT_MEETING_DEVELOPMENT_POLICY_SCHEMA, RECENT_MEETING_PROFILE_KEY,
  createOrdinaryRecentMeetingParserExecutionPolicy, RECENT_MEETING_PARSER_DEVELOPMENT_POLICY_SCHEMA, DEVELOPMENT_PARSER_VERSION,
  createOrdinaryMeetingOwnerContextExecutionPolicy, MEETING_OWNER_CONTEXT_PROFILE_KEY, MEETING_OWNER_CONTEXT_DEVELOPMENT_POLICY_SCHEMA,
  createOrdinaryProseSupportExecutionPolicy, PROSE_SUPPORT_AUDIT_KEY, PROSE_SUPPORT_DEVELOPMENT_POLICY_SCHEMA,
  createOrdinaryDevelopmentRoleSourceExecutionPolicy, DEVELOPMENT_ROLE_SOURCE_POLICY_SCHEMA, EXTENDED_DEVELOPMENT_ROLE_SOURCE_POLICY_SCHEMA, SIXTEEN_SOURCE_DEVELOPMENT_POLICY_SCHEMA, SIXTEEN_SOURCE_AUDIT_KEY }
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
const RECOVERY_COMPATIBLE_PARSER_VERSION = 'storylines-codex-cli-jsonl/1.0.0';
const CURRENT_POLICY = 'CURRENT_POLICY';
const HISTORICAL_RECOVERY_POLICY = 'HISTORICAL_RECOVERY_POLICY';

function fail() { throw new Error('ORDINARY_SOURCE_WORKER_RUNTIME_CONFIG_INVALID'); }
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function parsePolicy(serialised, providerFactory, policyFactory) {
  let value;
  try { value = JSON.parse(serialised); } catch { fail(); }
  const selected = Object.hasOwn(value || {}, 'extraction_prompt_version');
  const development = Object.hasOwn(value || {}, 'role_source_policy');
  const expanded = Object.hasOwn(value || {}, 'source_audit_profile_key');
  const occurrence = Object.hasOwn(value || {}, 'extraction_profile_key');
  const processing = Object.hasOwn(value || {}, 'candidate_proof_processing');
  const ownerContext = value?.extraction_profile_key === MEETING_OWNER_CONTEXT_PROFILE_KEY;
  const prose = value?.source_audit_profile_key === PROSE_SUPPORT_AUDIT_KEY;
  const recent = ownerContext || value?.extraction_profile_key === RECENT_MEETING_PROFILE_KEY;
  if (!exact(value, [...POLICY_KEYS, ...(selected ? ['extraction_prompt_version'] : []),
    ...(development ? ['assessment_partition', 'role_source_policy'] : []),
    ...(expanded ? ['source_audit_profile_key'] : []), ...(occurrence ? ['extraction_profile_key'] : []),
    ...(processing?['candidate_proof_processing']:[])])
    || (processing && (!occurrence || !exact(value.candidate_proof_processing,['version','mode'])
      || value.candidate_proof_processing.version!=='reported-occurrence-candidate-disposition/1'
      || value.candidate_proof_processing.mode!=='DEVELOPMENT'))
    || (expanded && !development)
    || (recent && !processing)
    || (occurrence && (!development || !expanded || (!recent && value.extraction_profile_key !== REPORTED_OCCURRENCE_PROFILE_KEY)))
    || (selected && !(recent ? ['1.5.0'] : occurrence ? ['1.4.0'] : ['1.2.0', '1.3.0']).includes(value.extraction_prompt_version))) fail();
  if (development && (value.assessment_partition !== 'DEVELOPMENT'
    || value.extraction_prompt_version !== (recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0')
    || !exact(value.role_source_policy, ['version'])
    || !['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2'].includes(value.role_source_policy.version))) fail();
  if (prose && !ownerContext) fail();
  if (expanded && (!([SIXTEEN_SOURCE_AUDIT_KEY, ...(ownerContext ? [PROSE_SUPPORT_AUDIT_KEY] : [])]
    .includes(value.source_audit_profile_key))
    || value.role_source_policy.version !== 'ordinary-role-source-selection/2')) fail();
  let identity;
  try { identity = providerFactory(value.provider_options).durableInvocationIdentity; } catch { fail(); }
  try {
    const factory = prose ? createOrdinaryProseSupportExecutionPolicy : ownerContext ? createOrdinaryMeetingOwnerContextExecutionPolicy : recent && value.provider_options?.parserVersion === DEVELOPMENT_PARSER_VERSION
      ? createOrdinaryRecentMeetingParserExecutionPolicy : recent ? createOrdinaryRecentMeetingExecutionPolicy : processing ? createOrdinaryCandidateProofExecutionPolicy : occurrence ? createOrdinaryReportedOccurrenceExecutionPolicy : development ? createOrdinaryDevelopmentRoleSourceExecutionPolicy : policyFactory;
    return factory({ policy_id: value.policy_id, version: value.version,
      durable_invocation_identity: identity, provider_options: value.provider_options,
      ...(processing?{candidate_proof_processing:value.candidate_proof_processing}:{}),
      ...(occurrence ? { extraction_profile_key: value.extraction_profile_key } : {}),
      ...(selected ? { extraction_prompt_version: value.extraction_prompt_version } : {}),
      ...(development ? { assessment_partition: value.assessment_partition,
        role_source_policy: value.role_source_policy,
        ...(expanded ? {source_audit_profile_key:value.source_audit_profile_key} : {}) } : {}) });
  } catch { fail(); }
}

function compatiblePolicyIdentity(selected, installed) {
  if (isDeepStrictEqual(selected, installed.identity)) return CURRENT_POLICY;
  if (Object.hasOwn(installed, 'extraction_prompt_version')) return null;
  let historicalProviderSettingsDigest;
  try {
    historicalProviderSettingsDigest = ordinaryAnalysisProviderSettingsDigest(
      installed.durable_invocation_identity,
      { ...installed.provider_options, parserVersion: RECOVERY_COMPATIBLE_PARSER_VERSION });
  } catch { return null; }
  if (!isHistoricalParserBinding(historicalProviderSettingsDigest,
    installed.durable_invocation_identity, installed.provider_options)) return null;
  const { identity: omitted, ...currentBody } = installed;
  const historicalBody = { ...currentBody,
    provider_settings_digest: historicalProviderSettingsDigest };
  const historicalIdentity = { policy_id: historicalBody.policy_id,
    version: historicalBody.version,
    digest: contentId('ordinary-source-installed-execution-policy', historicalBody).split(':')[1] };
  return isDeepStrictEqual(selected, historicalIdentity) ? HISTORICAL_RECOVERY_POLICY : null;
}

function recoveryOnlySourceDriver() {
  return Object.freeze({ async runOneIteration({ signal } = {}) {
    if (signal !== undefined && !(signal instanceof AbortSignal)) {
      throw new Error('ORDINARY_SOURCE_INTAKE_DRIVER_INPUT_INVALID');
    }
    return Object.freeze({ state: signal?.aborted ? 'STOPPED' : 'IDLE',
      ordinary_source_intake_id: null });
  } });
}

function loadSourceExecutionContext({ env, providerFactory, policyFactory,
  catalogueFactory, registryFactory }) {
  let installedPolicy;
  let sourceCatalogue;
  let registry;
  let historicalRecoveryOnly = false;
  try {
    installedPolicy = parsePolicy(env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON,
      providerFactory, policyFactory);
    sourceCatalogue = catalogueFactory(env.STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON);
    for (const row of sourceCatalogue.listSelections()) {
      const binding = sourceCatalogue.resolve(row.source_selection_key);
      if ([DEVELOPMENT_ROLE_SOURCE_POLICY_SCHEMA, EXTENDED_DEVELOPMENT_ROLE_SOURCE_POLICY_SCHEMA, SIXTEEN_SOURCE_DEVELOPMENT_POLICY_SCHEMA, REPORTED_OCCURRENCE_DEVELOPMENT_POLICY_SCHEMA,CANDIDATE_PROOF_DEVELOPMENT_POLICY_SCHEMA,RECENT_MEETING_DEVELOPMENT_POLICY_SCHEMA,RECENT_MEETING_PARSER_DEVELOPMENT_POLICY_SCHEMA,MEETING_OWNER_CONTEXT_DEVELOPMENT_POLICY_SCHEMA,PROSE_SUPPORT_DEVELOPMENT_POLICY_SCHEMA].includes(installedPolicy.schema)
        && binding?.assessment_partition !== 'DEVELOPMENT') fail();
      const compatibility = binding
        ? compatiblePolicyIdentity(binding.execution_policy, installedPolicy) : null;
      if (compatibility === null) fail();
      if (compatibility === HISTORICAL_RECOVERY_POLICY) historicalRecoveryOnly = true;
    }
    registry = registryFactory({ directory: env.STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR,
      host_id: env.STORYLINES_ANALYSIS_WORKER_HOST_ID, installed_policy: installedPolicy });
  } catch { fail(); }
  if (!registry?.selectionCatalogue || !registry?.executionCatalogue
    || typeof registry.install !== 'function' || typeof registry.resolve !== 'function') fail();
  return { installedPolicy, sourceCatalogue, registry, historicalRecoveryOnly };
}

function createOrdinarySourceRecoveryCatalogues({ env = process.env,
  providerFactory = createCodexCliModelProvider,
  policyFactory = createOrdinarySourceInstalledExecutionPolicy,
  catalogueFactory = createOrdinarySourceIntakeCatalogue,
  registryFactory = createOrdinarySourceExecutionRegistry } = {}) {
  if (typeof window !== 'undefined' || !env || typeof env !== 'object' || Array.isArray(env)
    || [providerFactory, policyFactory, catalogueFactory, registryFactory]
      .some(factory => typeof factory !== 'function')) fail();
  const { registry } = loadSourceExecutionContext({ env, providerFactory, policyFactory,
    catalogueFactory, registryFactory });
  return Object.freeze({ selectionCatalogue: registry.selectionCatalogue,
    executionCatalogue: registry.executionCatalogue });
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
  const { sourceCatalogue, registry, historicalRecoveryOnly } = loadSourceExecutionContext({
    env, providerFactory, policyFactory, catalogueFactory, registryFactory });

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
  return Object.freeze({ sourceIntakeDriver: historicalRecoveryOnly
    ? recoveryOnlySourceDriver() : driver,
    selectionCatalogue: registry.selectionCatalogue,
    executionCatalogue: registry.executionCatalogue,
    sourceIntakeCatalogue: sourceCatalogue,
    checkConfig: () => ({ status: 'CONFIG_OK' }) });
}

module.exports = { createOrdinarySourceRecoveryCatalogues, createOrdinarySourceWorkerRuntime };
