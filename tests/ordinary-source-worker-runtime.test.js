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
const { createOrdinarySourceWorkerRuntime }
  = require('../lib/server/ordinary-source-worker-runtime');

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
