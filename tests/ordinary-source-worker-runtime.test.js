'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createOrdinarySourceInstalledExecutionPolicy }
  = require('../lib/server/ordinary-source-execution-registry');
const { createOrdinarySourceRecoveryCatalogues, createOrdinarySourceWorkerRuntime }
  = require('../lib/server/ordinary-source-worker-runtime');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-worker-runtime-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const policy = { identity: { policy_id: 'source-policy', version: '1.0.0',
    digest: 'a'.repeat(64) } };
  const binding = { execution_policy: structuredClone(policy.identity) };
  const calls = [];
  const queueClient = { rpc() {}, from() {} };
  const queueClientFactory = () => queueClient;
  const storageClientFactory = () => { throw new Error('STORAGE_CLIENT_MUST_NOT_CREATE'); };
  const selectionCatalogue = { resolve: key => key === 'source' ? binding : null,
    listSelections: () => [{ source_selection_key: 'source' }] };
  const registrySelection = { resolve() { return null; }, listSelections() { return []; } };
  const registryExecution = { resolve() { return null; }, bindingFor() { return null; },
    assertSelectionCatalogue() {} };
  const registry = { install() {}, resolve() {}, selectionCatalogue: registrySelection,
    executionCatalogue: registryExecution };
  const bodyStorage = {};
  const driver = { runOneIteration() {} };
  const env = { STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify({
    policy_id: 'source-policy', version: '1.0.0', provider_options: { model: 'model' }
  }), STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]',
  VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'private-key',
  STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: root,
  STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host', STORYLINES_SOURCE_INTAKE_WORKER_ID: 'source-worker' };
  const options = { env, queueClientFactory, storageClientFactory,
    providerFactory(value) { calls.push(['provider', value]);
      return { durableInvocationIdentity: { provider: 'bound' } }; },
    policyFactory(value) { calls.push(['policy', value]); return policy; },
    catalogueFactory(value) { calls.push(['catalogue', value]); return selectionCatalogue; },
    registryFactory(value) { calls.push(['registry', value]); return registry; },
    intakeStoreFactory(value) { calls.push(['intakeStore', value]); return {}; },
    analysisStoreFactory(value) { calls.push(['analysisStore', value]); return {}; },
    bodyStorageFactory(value) { calls.push(['bodyStorage', value]); return bodyStorage; },
    coreStoreFactory(value) { calls.push(['coreStore', value]); return { value }; },
    journalStoreFactory(value) { calls.push(['journalStore', value]); return { value }; },
    journalFactory(value) { calls.push(['journal', value]); return { readState() {},
      replaySavedPackage() {} }; },
    completionFactory(value) { calls.push(['completion', value]); return {}; },
    captureProcessFactory(value) { calls.push(['capture', value]); return {}; },
    driverFactory(value) { calls.push(['driver', value]); return driver; } };
  return { options, calls, registrySelection, registryExecution, driver, bodyStorage, queueClient,
    root };
}

test('source worker runtime binds policy, bounded adapters and lazy per-claim context without IO', t => {
  const saved = fixture(t);
  const runtime = createOrdinarySourceWorkerRuntime(saved.options);
  assert.equal(runtime.sourceIntakeDriver, saved.driver);
  assert.equal(runtime.selectionCatalogue, saved.registrySelection);
  assert.equal(runtime.executionCatalogue, saved.registryExecution);
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.equal(saved.calls.some(row => row[0] === 'coreStore'), false);
  assert.equal(saved.calls.some(row => row[0] === 'journalStore'), false);
  assert.equal(saved.calls.find(row => row[0] === 'analysisStore')[1].client, saved.queueClient);
  const completion = saved.calls.find(row => row[0] === 'completion')[1];
  const request = { ordinary_source_intake_id: `ordinary-source-intake:${'b'.repeat(64)}` };
  const claim = { claim_token: '00000000-0000-4000-8000-000000000000' };
  const context = completion.sourceContextFactory({ intake_job: { private: true },
    intake_request: request, requested_at: '2026-01-01T00:00:00.000Z', claim });
  assert.deepEqual(Reflect.ownKeys(context), ['journal', 'journalStore', 'coreStore']);
  const journalStoreCall = saved.calls.find(row => row[0] === 'journalStore')[1];
  assert.equal(journalStoreCall.clientFactory, saved.options.queueClientFactory);
  assert.equal(journalStoreCall.claim_token, claim.claim_token);
  const coreStoreCall = saved.calls.find(row => row[0] === 'coreStore')[1];
  assert.equal(coreStoreCall.clientFactory, saved.options.queueClientFactory);
  assert.equal(coreStoreCall.bodyStorage, saved.bodyStorage);
  assert.equal(saved.calls.find(row => row[0] === 'bodyStorage')[1].clientFactory,
    saved.options.storageClientFactory);
});

for (const promptVersion of ['1.2.0', '1.3.0']) test('worker configuration forwards explicit extraction instructions: '+promptVersion, t => {
  const saved = fixture(t);
  const original = JSON.parse(saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON);
  saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON = JSON.stringify({
    ...original, extraction_prompt_version: promptVersion });
  createOrdinarySourceWorkerRuntime(saved.options);
  assert.equal(saved.calls.find(row => row[0] === 'policy')[1].extraction_prompt_version, promptVersion);
  for (const version of [null, '1.1.0', '1.4.0', 1.2]) {
    const invalid = fixture(t);
    invalid.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON = JSON.stringify({
      ...original, extraction_prompt_version: version });
    assert.throws(() => createOrdinarySourceWorkerRuntime(invalid.options), /CONFIG_INVALID/);
    assert.equal(invalid.calls.length, 0);
  }
  const legacy = fixture(t);
  createOrdinarySourceWorkerRuntime(legacy.options);
  assert.equal(Object.hasOwn(legacy.calls.find(row => row[0] === 'policy')[1],
    'extraction_prompt_version'), false);
});

test('recovery catalogues reuse policy, source and registry validation without intake services', t => {
  const saved = fixture(t);
  const catalogues = createOrdinarySourceRecoveryCatalogues({
    env: saved.options.env,
    providerFactory: saved.options.providerFactory,
    policyFactory: saved.options.policyFactory,
    catalogueFactory: saved.options.catalogueFactory,
    registryFactory: saved.options.registryFactory
  });
  assert.equal(catalogues.selectionCatalogue, saved.registrySelection);
  assert.equal(catalogues.executionCatalogue, saved.registryExecution);
  assert.deepEqual(saved.calls.map(row => row[0]), ['provider', 'policy', 'catalogue', 'registry']);
  for (const forbidden of ['intakeStore', 'analysisStore', 'bodyStorage', 'coreStore',
    'journalStore', 'journal', 'completion', 'capture', 'driver']) {
    assert.equal(saved.calls.some(row => row[0] === forbidden), false);
  }
});

for (const [name, construct] of [['normal', createOrdinarySourceWorkerRuntime], ['recovery', createOrdinarySourceRecoveryCatalogues]]) {
  for (const [roleVersion,expanded,occurrence=false,processing=false,recent=false] of [['ordinary-role-source-selection/1',false],['ordinary-role-source-selection/2',false],['ordinary-role-source-selection/2',true],['ordinary-role-source-selection/2',true,true],['ordinary-role-source-selection/2',true,true,true],['ordinary-role-source-selection/2',true,true,true,true]])
  test('explicit server development role policy '+roleVersion+' expanded='+expanded+' occurrence='+occurrence+' processing='+processing+' recent='+recent+' selects exact factory in '+name+' constructor', t => {
    const saved = fixture(t), codexHome = path.join(saved.root, 'codex-home');
    fs.mkdirSync(codexHome, { mode: 0o700 });
    const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high', binaryPath: process.execPath,
      parentEnv: { CODEX_HOME: codexHome }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
    const config = { policy_id: 'development-role-context', version: '1.0.0', provider_options: providerOptions,
      extraction_prompt_version: recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0', assessment_partition: 'DEVELOPMENT',
      ...(occurrence ? { extraction_profile_key: recent ? 'phase2-recent-meeting-occurrence/2.13' : 'phase2-reported-occurrence/2.10' } : {}),
      ...(processing?{candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{}),
      role_source_policy: { version: roleVersion },
      ...(expanded?{source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'}:{}) };
    const api = require('../lib/server/ordinary-source-execution-registry');
    const policy = (recent ? api.createOrdinaryRecentMeetingExecutionPolicy : processing ? api.createOrdinaryCandidateProofExecutionPolicy : occurrence ? api.createOrdinaryReportedOccurrenceExecutionPolicy : api.createOrdinaryDevelopmentRoleSourceExecutionPolicy)({
      ...config, durable_invocation_identity: createCodexCliModelProvider(providerOptions).durableInvocationIdentity });
    saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON = JSON.stringify(config);
    saved.options.providerFactory = createCodexCliModelProvider;
    saved.options.policyFactory = () => { throw Error('LEGACY_FACTORY_MUST_NOT_RUN'); };
    saved.options.catalogueFactory = () => ({ listSelections: () => [{ source_selection_key: 'development' }],
      resolve: () => ({ execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' }) });
    construct(saved.options);
    assert.deepEqual(saved.calls.find(row => row[0] === 'registry')[1].installed_policy, policy);
    saved.calls.length = 0;
    saved.options.catalogueFactory = () => ({ listSelections: () => [{ source_selection_key: 'development' }],
      resolve: () => ({ execution_policy: policy.identity, assessment_partition: 'EVALUATION' }) });
    assert.throws(() => construct(saved.options), /CONFIG_INVALID/);
    assert.equal(saved.calls.some(row => ['registry', 'intakeStore', 'analysisStore'].includes(row[0])), false);
    const { identity: omitted, ...historicalBody } = structuredClone(policy);
    historicalBody.provider_settings_digest = require('../lib/storylines/ordinary-analysis-worker').ordinaryAnalysisProviderSettingsDigest(
      policy.durable_invocation_identity, { ...policy.provider_options, parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
    const historicalIdentity = { policy_id: policy.policy_id, version: policy.version,
      digest: require('../lib/storylines/phase0-analysis').contentId('ordinary-source-installed-execution-policy', historicalBody).split(':')[1] };
    saved.options.catalogueFactory = () => ({ listSelections: () => [{ source_selection_key: 'development' }],
      resolve: () => ({ execution_policy: historicalIdentity, assessment_partition: 'DEVELOPMENT' }) });
    assert.throws(() => construct(saved.options), /CONFIG_INVALID/);
    assert.equal(saved.calls.some(row => ['registry', 'intakeStore', 'analysisStore'].includes(row[0])), false);
  });
  test('reported occurrence settings reject mixed versions before adapters in '+name+' constructor',t=>{
    const base={policy_id:'occurrence',version:'1',provider_options:{model:'model'},assessment_partition:'DEVELOPMENT',
      extraction_profile_key:'phase2-reported-occurrence/2.10',extraction_prompt_version:'1.4.0',
      source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
      role_source_policy:{version:'ordinary-role-source-selection/2'}};
    for(const patch of [{extraction_profile_key:undefined},{extraction_profile_key:'phase2-proposal-origin/2.9'},
      {extraction_prompt_version:'1.3.0'},{source_audit_profile_key:undefined},{source_audit_profile_key:'unknown'},
      {role_source_policy:undefined},{role_source_policy:{version:'ordinary-role-source-selection/1'}},
      {assessment_partition:'EVALUATION'},{persistent_source_evidence:{sources:[]}}]){
      const saved=fixture(t);saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON=JSON.stringify({...base,...patch});
      assert.throws(()=>construct(saved.options),/CONFIG_INVALID/);assert.equal(saved.calls.length,0);
    }
  });
  test('development role settings reject wrong or incomplete scope before adapters in '+name+' constructor', t => {
    const base = { policy_id: 'development-role-context', version: '1.0.0', provider_options: { model: 'model' },
      extraction_prompt_version: '1.3.0', assessment_partition: 'DEVELOPMENT',
      role_source_policy: { version: 'ordinary-role-source-selection/1' } };
    for (const patch of [{ assessment_partition: 'EVALUATION' }, { assessment_partition: undefined },
      { extraction_prompt_version: '1.2.0' }, { extraction_prompt_version: undefined },
      { role_source_policy: null }, { role_source_policy: undefined }, { role_source_policy: { version: 'future' } },
      { role_source_policy: { version: 'ordinary-role-source-selection/1', text: 'Untrusted roles' } },
      {source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'},
      {source_audit_profile_key:'unknown'},
      { persistent_source_evidence: { sources: [] } }]) {
      const saved = fixture(t);
      saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON = JSON.stringify({ ...base, ...patch });
      assert.throws(() => construct(saved.options), /CONFIG_INVALID/);
      assert.equal(saved.calls.length, 0);
    }
  });
  test('recent meeting settings reject missing proof and mixed versions before adapters in '+name+' constructor',t=>{
    const base={policy_id:'recent',version:'1',provider_options:{model:'model'},assessment_partition:'DEVELOPMENT',
      extraction_profile_key:'phase2-recent-meeting-occurrence/2.13',extraction_prompt_version:'1.5.0',
      source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
      role_source_policy:{version:'ordinary-role-source-selection/2'},
      candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}};
    for(const patch of [{candidate_proof_processing:undefined},{candidate_proof_processing:{...base.candidate_proof_processing,extra:true}},
      {candidate_proof_processing:{...base.candidate_proof_processing,mode:'EVALUATION'}},
      {extraction_prompt_version:'1.4.0'},{extraction_profile_key:'phase2-reported-occurrence/2.10'},
      {assessment_partition:'EVALUATION'},{assessment_partition:'PRODUCTION'},
      {role_source_policy:{version:'ordinary-role-source-selection/1'}},{source_audit_profile_key:undefined}]){
      const saved=fixture(t);saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON=JSON.stringify({...base,...patch});
      assert.throws(()=>construct(saved.options),/CONFIG_INVALID/);assert.equal(saved.calls.length,0);
    }
  });
}

test('source worker runtime accepts the exact historical policy only in recovery mode', async t => {
  const saved = fixture(t);
  const durableInvocationIdentity = { provider: 'bound' };
  const providerOptions = { model: 'model' };
  const installedPolicy = {
    schema: 'storylines-ordinary-source-installed-execution-policy/1.0.0',
    policy_id: 'source-policy', version: '1.0.0',
    extraction_profile_identity: { profile_id: 'process', version: '1',
      contract_version: 'process/1', digest: 'b'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'audit', version: '1',
      contract_version: 'audit/1', digest: 'c'.repeat(64) },
    runner_version: 'runner/1', durable_invocation_identity: durableInvocationIdentity,
    provider_options: providerOptions,
    provider_settings_digest: '898df22af974a5ff39394b3545cdd3d49a72426f8a250950830e753db065fe51',
    identity: { policy_id: 'source-policy', version: '1.0.0',
      digest: '8e478cf29cf27d2cd33fb133e3d5c9b9d43cd41bba27c368ae7489f38655c436' }
  };
  const historicalIdentity = Object.freeze({ policy_id: 'source-policy', version: '1.0.0',
    digest: 'df4f2ca5dcdcdef675ad3657655c91cc6cae8529ad72be080d5b36e52f366eb7' });
  const before = JSON.stringify(historicalIdentity);
  saved.options.providerFactory = () => ({ durableInvocationIdentity });
  saved.options.policyFactory = () => installedPolicy;
  saved.options.catalogueFactory = () => ({
    resolve: key => key === 'source' ? { execution_policy: historicalIdentity } : null,
    listSelections: () => [{ source_selection_key: 'source' }]
  });
  let sourceIterations = 0;
  saved.options.driverFactory = value => {
    saved.calls.push(['driver', value]);
    return { async runOneIteration() { sourceIterations += 1; throw new Error('MUST_NOT_CAPTURE'); } };
  };
  const runtime = createOrdinarySourceWorkerRuntime(saved.options);
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.deepEqual(await runtime.sourceIntakeDriver.runOneIteration(), {
    state: 'IDLE', ordinary_source_intake_id: null });
  await assert.rejects(runtime.sourceIntakeDriver.runOneIteration({ signal: { aborted: false } }),
    /ORDINARY_SOURCE_INTAKE_DRIVER_INPUT_INVALID/);
  assert.equal(sourceIterations, 0);
  assert.deepEqual(runtime.sourceIntakeCatalogue.resolve('source').execution_policy,
    historicalIdentity);
  assert.equal(JSON.stringify(historicalIdentity), before);
  const recovered = { status: 'PAUSED',
    outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 23,
      total_source_units: 229 },
    ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`, version: 2,
    retry_of_job_id: `ordinary-analysis-job:${'2'.repeat(64)}`, recovery_replayed: true };
  let analysisIterations = 0;
  let state = { phase: null, terminal_result: null, active_record_reserved_call: false,
    total_durable_reserved_calls: 0 };
  const session = { inspect: () => structuredClone(state), beginSourceCapture() {},
    completeSourceCapture() {}, quarantineSourceCapture() {},
    async runOneIteration() {
      analysisIterations += 1;
      state = { ...state, phase: 'FINALISED', terminal_result: recovered };
      return structuredClone(recovered);
    },
    acknowledgeFinalised() { state = { ...state, phase: null, terminal_result: null }; } };
  const serviceResult = await runOrdinaryAnalysisService({
    worker: { withExclusiveSession: callback => callback(session) },
    publisher: { publish() { throw new Error('MUST_NOT_PUBLISH'); } },
    sourceIntakeDriver: runtime.sourceIntakeDriver,
    maxTotalReservedCalls: 1, maxIterations: 2, wait: async () => {} });
  assert.deepEqual(serviceResult, { status: 'STOPPED', reason: 'RECOVERY_REPLAYED', iterations: 1,
    total_durable_reserved_calls: 0, last_job_id: recovered.ordinary_analysis_job_id });
  assert.equal(analysisIterations, 1);
  assert.equal(sourceIterations, 0);
});

test('source worker runtime refuses near, future and custom-parser policy identities', t => {
  const basePolicy = {
    schema: 'storylines-ordinary-source-installed-execution-policy/1.0.0',
    policy_id: 'source-policy', version: '1.0.0',
    extraction_profile_identity: { profile_id: 'process', version: '1',
      contract_version: 'process/1', digest: 'b'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'audit', version: '1',
      contract_version: 'audit/1', digest: 'c'.repeat(64) },
    runner_version: 'runner/1', durable_invocation_identity: { provider: 'bound' },
    provider_options: { model: 'model' },
    provider_settings_digest: '898df22af974a5ff39394b3545cdd3d49a72426f8a250950830e753db065fe51',
    identity: { policy_id: 'source-policy', version: '1.0.0',
      digest: '8e478cf29cf27d2cd33fb133e3d5c9b9d43cd41bba27c368ae7489f38655c436' }
  };
  const historical = { policy_id: 'source-policy', version: '1.0.0',
    digest: 'df4f2ca5dcdcdef675ad3657655c91cc6cae8529ad72be080d5b36e52f366eb7' };
  const cases = [
    { selected: { ...historical, digest: `${historical.digest.slice(0, -1)}8` }, policy: basePolicy },
    { selected: { ...historical, version: '1.1.0' }, policy: basePolicy },
    { selected: historical, policy: { ...basePolicy, provider_options: {
      model: 'model', parserVersion: 'storylines-codex-cli-jsonl/1.2.0' } } },
    { selected: historical, policy: { ...basePolicy, provider_options: {
      model: 'model', responseParser() {} } } }
  ];
  for (const item of cases) {
    const saved = fixture(t);
    saved.options.providerFactory = () => ({ durableInvocationIdentity: { provider: 'bound' } });
    saved.options.policyFactory = () => item.policy;
    saved.options.catalogueFactory = () => ({
      resolve: key => key === 'source' ? { execution_policy: item.selected } : null,
      listSelections: () => [{ source_selection_key: 'source' }]
    });
    assert.throws(() => createOrdinarySourceWorkerRuntime(saved.options), /CONFIG_INVALID/);
    assert.equal(saved.calls.some(row => row[0] === 'intakeStore'), false);
  }
});

test('source worker runtime rejects policy and catalogue drift before stores', t => {
  for (const mutate of [saved => { saved.options.env.STORYLINES_SOURCE_EXECUTION_POLICY_JSON = '{}'; },
    saved => { saved.options.catalogueFactory = () => ({
      resolve: () => ({ execution_policy: { policy_id: 'other', version: '1', digest: 'c'.repeat(64) } }),
      listSelections: () => [{ source_selection_key: 'source' }] }); }]) {
    const saved = fixture(t); mutate(saved);
    assert.throws(() => createOrdinarySourceWorkerRuntime(saved.options), /CONFIG_INVALID/);
    assert.equal(saved.calls.some(row => row[0] === 'intakeStore'), false);
  }
});

test('default source runtime constructs offline with no database, storage or model request', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-runtime-default-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const registry = path.join(root, 'registry');
  const state = path.join(root, 'state');
  const codexHome = path.join(root, 'codex-home');
  for (const directory of [registry, state, codexHome]) fs.mkdirSync(directory, { mode: 0o700 });
  const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high',
    binaryPath: process.execPath, parentEnv: { CODEX_HOME: codexHome },
    maxInputBytes: 131072, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const provider = createCodexCliModelProvider(providerOptions);
  const policy = createOrdinarySourceInstalledExecutionPolicy({ policy_id: 'source-policy',
    version: '1.0.0', durable_invocation_identity: provider.durableInvocationIdentity,
    provider_options: providerOptions });
  const binding = { transaction_input: { target_identity: '0002040807',
    transaction_anchor: { issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030', document_role: 'MERGER_AGREEMENT' },
    announced_transaction_ordinal: 0 }, source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'b'.repeat(64) },
  execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' };
  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-key',
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host', STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
    STORYLINES_SOURCE_INTAKE_WORKER_ID: 'source-worker',
    STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: registry,
    STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify({ policy_id: policy.policy_id,
      version: policy.version, provider_options: providerOptions }),
    STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: JSON.stringify([{
      source_selection_key: 'source', label: 'Offline source', binding
    }]) };
  let remoteCalls = 0;
  const queueClientFactory = () => ({ rpc() { remoteCalls += 1; },
    from() { remoteCalls += 1; } });
  const storageClientFactory = () => ({ storage: { getBucket() { remoteCalls += 1; },
    from() { return { download() { remoteCalls += 1; }, upload() { remoteCalls += 1; } }; } } });
  const runtime = createOrdinarySourceWorkerRuntime({ env, queueClientFactory,
    storageClientFactory });
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.deepEqual(runtime.selectionCatalogue.listSelections(), []);
  assert.equal(provider.callCount, 0);
  assert.equal(remoteCalls, 0);

  let providerConstructions = 0;
  assert.throws(() => createOrdinarySourceWorkerRuntime({ env: { ...env, VERCEL_ENV: 'production' },
    queueClientFactory, storageClientFactory,
    providerFactory() { providerConstructions += 1; } }), /CONFIG_INVALID/);
  assert.equal(providerConstructions, 0);
});
