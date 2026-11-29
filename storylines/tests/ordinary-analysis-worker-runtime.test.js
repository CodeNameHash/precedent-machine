const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { ordinaryAnalysisProviderSettingsDigest }
  = require('../lib/storylines/ordinary-analysis-worker');

const { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue, createOrdinaryAnalysisWorkerRuntime }
  = require('../lib/server/ordinary-analysis-worker-runtime');

test('worker catalogue composition reserves intake keys and exposes live registry rows', () => {
  const staticBinding = { host_id: 'host' };
  const dynamicBinding = { host_id: 'host', source_bundle_id: 'bundle' };
  let dynamicRows = [];
  const staticSelection = { resolve: key => key === 'saved' ? staticBinding : null,
    listSelections: () => [{ selection_key: 'saved' }] };
  const dynamicSelection = { resolve: key => key === `intake/${'a'.repeat(64)}`
    ? dynamicBinding : null, listSelections: () => structuredClone(dynamicRows) };
  function execution(selection, value) { return { resolve: key => selection.resolve(key) ? value : null,
    bindingFor: key => selection.resolve(key), assertSelectionCatalogue(candidate) {
      assert.equal(candidate, selection); return candidate; } }; }
  const combined = composeOrdinaryAnalysisWorkerCatalogues({
    staticSelectionCatalogue: staticSelection,
    staticExecutionCatalogue: execution(staticSelection, { directory: '/saved' }),
    dynamicSelectionCatalogue: dynamicSelection,
    dynamicExecutionCatalogue: execution(dynamicSelection, { directory: '/dynamic' }) });
  assert.deepEqual(combined.selectionCatalogue.listSelections(), [{ selection_key: 'saved' }]);
  dynamicRows = [{ selection_key: `intake/${'a'.repeat(64)}` }];
  assert.equal(combined.selectionCatalogue.resolve(dynamicRows[0].selection_key), dynamicBinding);
  assert.equal(combined.executionCatalogue.resolve(dynamicRows[0].selection_key).directory, '/dynamic');
  assert.deepEqual(combined.selectionCatalogue.listSelections(), [
    { selection_key: 'saved' }, dynamicRows[0]
  ]);
  assert.equal(combined.selectionCatalogue.resolve('intake/not-a-digest'), null);
});

async function sourceFixture(root) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = path.join(root, 'source');
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

for(const [occurrence,recent] of [[false,false],[true,false],[true,true]])test('private development catalogue requires exact rederived role selection and refuses an omitted selection occurrence='+occurrence+' recent='+recent,async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ordinary-role-runtime-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const {directory}=await sourceFixture(root),auth=path.join(root,'auth'),binary=path.join(root,'codex');fs.mkdirSync(auth,{mode:0o700});fs.writeFileSync(binary,'#!/bin/sh\nexit 1\n',{mode:0o700});
 const profile=recent?require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:occurrence?require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE:require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
 const prompt=recent?'1.5.0':occurrence?'1.4.0':'1.3.0';
 const selection=require('../lib/storylines/ordinary-role-source-selection').deriveOrdinaryRoleSourceSelection({directory,extractionProfile:profile,extractionPromptVersion:prompt,assessmentPartition:'DEVELOPMENT',selectionVersion:occurrence?'ordinary-role-source-selection/2':'ordinary-role-source-selection/1'}).binding;
 const row={selection_key:'development-role',directory,assessment_partition:'DEVELOPMENT',extraction_profile_key:recent?'phase2-recent-meeting-occurrence/2.13':occurrence?'phase2-reported-occurrence/2.10':'phase2-proposal-origin/2.9',source_audit_profile_key:occurrence?'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1':'phase2-concept-fit/2.1-six-candidate-96k',extraction_prompt_version:prompt,role_source_selection:selection,binary_path:binary,codex_home:auth,model:'model',reasoning_effort:'high',max_input_bytes:131072,max_stdout_bytes:1048576,max_stderr_bytes:65536,...(recent?{candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{})};
 const make=value=>createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify([value]),{hostId:'host'}),catalogue=make(row);
 assert.deepEqual(catalogue.resolve(row.selection_key).role_source_selection,selection);assert.deepEqual(catalogue.bindingFor(row.selection_key).role_source_selection,selection);
 const missing={...row};delete missing.role_source_selection;assert.throws(()=>make(missing),/EXECUTION_CONFIG_INVALID/);
 assert.throws(()=>make({...row,role_source_selection:{...selection,selection_id:'role-source-retrieval:'+'0'.repeat(64)}}),/SELECTION_CHANGED/);
 assert.throws(()=>make({...row,assessment_partition:'EVALUATION'}),/EXECUTION_CONFIG_INVALID/);
 if(recent){const missingProof={...row};delete missingProof.candidate_proof_processing;assert.throws(()=>make(missingProof),/EXECUTION_CONFIG_INVALID/);
 assert.throws(()=>make({...row,extraction_prompt_version:'1.4.0'}),/EXECUTION_CONFIG_INVALID/);}
 if(occurrence){
  const processing={version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'};
  const proof=make({...row,candidate_proof_processing:processing});
  assert.deepEqual(proof.resolve(row.selection_key).candidate_proof_processing,processing);
  assert.deepEqual(proof.bindingFor(row.selection_key).candidate_proof_processing,processing);
  for(const option of [null,{...processing,mode:'EVALUATION'},{...processing,extra:true}])
   assert.throws(()=>make({...row,candidate_proof_processing:option}),/EXECUTION_CONFIG_INVALID/);
  assert.throws(()=>make({...row,extraction_prompt_version:'1.3.0'}),/EXECUTION_CONFIG_INVALID/);
  assert.throws(()=>make({...row,source_audit_profile_key:'phase2-concept-fit/2.1-six-candidate-96k'}),/EXECUTION_CONFIG_INVALID/);
  assert.throws(()=>make({...row,role_source_selection:{...selection,version:'ordinary-role-source-selection/1'}}),/POLICY_INVALID/);
 }
 else assert.throws(()=>make({...row,candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}),/EXECUTION_CONFIG_INVALID/);
});

test('private execution catalogue resolves one exact disclosure execution and binding', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-runtime-')));
  try {
    const auth = path.join(root, 'auth');
    const state = path.join(root, 'state');
    fs.mkdirSync(auth, { mode: 0o700 });
    fs.mkdirSync(state, { mode: 0o700 });
    const binary = path.join(root, 'codex');
    fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const { directory, bundle } = await sourceFixture(root);
    const serialised = JSON.stringify([{
      selection_key: 'metsera-disclosure-2.1', directory,
      assessment_partition: 'DEVELOPMENT',
      extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1',
      binary_path: binary, codex_home: auth, model: 'gpt-5.4', reasoning_effort: 'high',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536
    }]);

    const catalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(serialised, {
      hostId: 'ben-local-host'
    });
    const execution = catalogue.resolve('metsera-disclosure-2.1');
    const binding = catalogue.bindingFor('metsera-disclosure-2.1');

    assert.equal(execution.directory, directory);
    assert.equal(execution.provider_options.binaryPath, binary);
    assert.deepEqual(execution.provider_options.parentEnv, { CODEX_HOME: auth });
    assert.equal(execution.extraction_profile.version, '2.1.0');
    assert.equal(execution.source_audit_profile.version, '2.1.0');
    assert.equal(binding.host_id, 'ben-local-host');
    assert.equal(binding.assessment_partition, 'DEVELOPMENT');
    assert.equal(binding.source_bundle_id, bundle.bundle_id);
    assert.equal(binding.extraction_profile_identity.version, '2.1.0');
    assert.equal(binding.source_audit_profile_identity.version, '2.1.0');
    assert.match(binding.provider_settings_digest, /^[a-f0-9]{64}$/);
    const promptRow = { ...JSON.parse(serialised)[0], extraction_prompt_version: '1.2.0' };
    const promptCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
      JSON.stringify([promptRow]), { hostId: 'ben-local-host' });
    assert.deepEqual(promptCatalogue.bindingFor(promptRow.selection_key),
      { ...binding, extraction_prompt_version: '1.2.0' });
    assert.deepEqual(promptCatalogue.resolve(promptRow.selection_key),
      { ...execution, extraction_prompt_version: '1.2.0' });
    const currencyCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
      JSON.stringify([{ ...promptRow, extraction_prompt_version: '1.3.0' }]), { hostId: 'ben-local-host' });
    assert.equal(currencyCatalogue.resolve(promptRow.selection_key).extraction_prompt_version, '1.3.0');
    assert.throws(() => currencyCatalogue.assertSelectionCatalogue({
      resolve: () => promptCatalogue.bindingFor(promptRow.selection_key),
      listSelections: () => [{ selection_key: promptRow.selection_key }] }), /BINDING_MISMATCH/);
    assert.throws(() => promptCatalogue.assertSelectionCatalogue({
      resolve: () => binding, listSelections: () => [{ selection_key: promptRow.selection_key }] }),
    /BINDING_MISMATCH/);
    for (const version of [null, '', '1.0.0', '1.4.0']) {
      assert.throws(() => createOrdinaryAnalysisWorkerExecutionCatalogue(
        JSON.stringify([{ ...promptRow, extraction_prompt_version: version }]),
        { hostId: 'ben-local-host' }), /CONFIG_INVALID/);
    }
    const boundedRow = { ...JSON.parse(serialised)[0],
      source_audit_profile_key: 'phase2-concept-fit/2.1-six-candidate' };
    const bounded = createOrdinaryAnalysisWorkerExecutionCatalogue(
      JSON.stringify([boundedRow]), { hostId: 'ben-local-host' });
    assert.equal(bounded.resolve('metsera-disclosure-2.1')
      .source_audit_profile.limits.max_candidates_per_batch, 6);
    assert.equal(bounded.resolve('metsera-disclosure-2.1')
      .source_audit_profile.limits.max_batch_bytes, 64 * 1024);
    assert.notDeepEqual(bounded.bindingFor('metsera-disclosure-2.1')
      .source_audit_profile_identity, binding.source_audit_profile_identity);
    const historicalBinding = { ...binding,
      provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        execution.durable_invocation_identity,
        { ...execution.provider_options,
          parserVersion: 'storylines-codex-cli-jsonl/1.0.0' }) };
    const historicalSelection = { resolve: key => key === 'metsera-disclosure-2.1'
      ? historicalBinding : null,
    listSelections: () => [{ selection_key: 'metsera-disclosure-2.1' }] };
    assert.equal(catalogue.assertSelectionCatalogue(historicalSelection), historicalSelection);
    const customSelection = { ...historicalSelection, resolve: key => key === 'metsera-disclosure-2.1'
      ? { ...binding, provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        execution.durable_invocation_identity,
        { ...execution.provider_options, parserVersion: 'custom-parser/1.2.0' }) } : null };
    assert.throws(() => catalogue.assertSelectionCatalogue(customSelection), /BINDING_MISMATCH/);
    execution.provider_options.parentEnv.CODEX_HOME = '/changed';
    assert.deepEqual(catalogue.resolve('metsera-disclosure-2.1').provider_options.parentEnv,
      { CODEX_HOME: auth });
    assert.equal(catalogue.resolve('unknown'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('worker runtime binds the private execution to the exact public selection before use', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-runtime-')));
  try {
    const auth = path.join(root, 'auth');
    const state = path.join(root, 'state');
    fs.mkdirSync(auth, { mode: 0o700 });
    fs.mkdirSync(state, { mode: 0o700 });
    const binary = path.join(root, 'codex');
    fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const { directory } = await sourceFixture(root);
    const executionRows = [{ selection_key: 'metsera-disclosure-2.1',
      directory,
      assessment_partition: 'DEVELOPMENT',
      extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1',
      binary_path: binary, codex_home: auth, model: 'gpt-5.4', reasoning_effort: 'high',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
    const privateCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
      JSON.stringify(executionRows), { hostId: 'ben-local-host' });
    const selections = [{ selection_key: 'metsera-disclosure-2.1', label: 'Metsera disclosure',
      binding: privateCatalogue.bindingFor('metsera-disclosure-2.1') }];
    let received;
    let clientFactories = 0;
    const runtime = createOrdinaryAnalysisWorkerRuntime({
      env: {
        VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
        STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
        STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
        STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
        STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
        STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-local-host',
        STORYLINES_ANALYSIS_WORKER_ID: 'worker-one',
        STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
        STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
        STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000'
      },
      clientFactory(url, credential, options) {
        clientFactories += 1;
        assert.equal(url, 'https://ioszocoyphyxbgsugumg.supabase.co');
        assert.equal(credential, 'offline-test-secret');
        assert.deepEqual(options, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
        return { rpc() { throw new Error('NETWORK_MUST_NOT_RUN'); }, from() {
          throw new Error('NETWORK_MUST_NOT_RUN');
        } };
      },
      workerFactory(input) {
        received = input;
        const worker = { stateFile: path.join(state, 'ordinary-analysis-worker-state.json'),
          async runOneIteration() { return { status: 'IDLE', outcome: null,
            ordinary_analysis_job_id: null, version: null }; },
          acknowledgeFinalised() { throw new Error('unused'); },
          async recoverExpiredHostClaim() { throw new Error('unused'); },
          async recoverTimedOutAudit(input) { return input; },
          async withExclusiveSession(callback) {
            return callback(Object.freeze({ runOneIteration: worker.runOneIteration,
              acknowledgeFinalised: worker.acknowledgeFinalised,
              recoverExpiredHostClaim: worker.recoverExpiredHostClaim,
              recoverTimedOutAudit: worker.recoverTimedOutAudit,
              inspect: () => ({ phase: null, terminal_result: null,
                active_record_reserved_call: false, total_durable_reserved_calls: 0 }) }));
          } };
        return worker;
      }
    });

    assert.equal(received.hostId, 'ben-local-host');
    assert.equal(clientFactories, 1);
    assert.equal(received.workerId, 'worker-one');
    assert.equal(received.providerTimeoutMs, 60000);
    assert.equal(received.leaseMs, 120000);
    assert.equal(received.stateDirectory, state);
    assert.deepEqual(received.catalogue.resolve('metsera-disclosure-2.1'), selections[0].binding);
    assert.equal(received.executionCatalogue.resolve('metsera-disclosure-2.1').directory,
      executionRows[0].directory);
    assert.deepEqual(await runtime.runOneIteration(), { status: 'IDLE', outcome: null,
      ordinary_analysis_job_id: null, version: null });
    assert.deepEqual(await runtime.recoverTimedOutAudit({ exact: true }), { exact: true });
    assert.deepEqual(await runtime.withExclusiveSession(session => session.inspect()), {
      phase: null, terminal_result: null,
      active_record_reserved_call: false, total_durable_reserved_calls: 0 });

    let networkCalls = 0;
    const actual = createOrdinaryAnalysisWorkerRuntime({
      env: {
        VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
        STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
        STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
        STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
        STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
        STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-local-host',
        STORYLINES_ANALYSIS_WORKER_ID: 'worker-one', STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
        STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
        STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000'
      },
      clientFactory: (url, credential, options) => {
        assert.equal(url, 'https://ioszocoyphyxbgsugumg.supabase.co');
        assert.equal(credential, 'offline-test-secret');
        assert.deepEqual(options, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
        return { rpc() { networkCalls += 1; }, from() { networkCalls += 1; } };
      }
    });
    assert.equal(actual.stateFile, path.join(state, 'ordinary-analysis-worker-state.json'));
    assert.equal(networkCalls, 0);
    assert.equal(fs.existsSync(actual.stateFile), false);

    assert.throws(() => createOrdinaryAnalysisWorkerRuntime({
      env: {
        VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
        STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
        STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
        STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
        STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
        STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-local-host',
        STORYLINES_ANALYSIS_WORKER_ID: 'worker-one', STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
        STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
        STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000'
      },
      client: { rpc() {}, from() {} }
    }), /RUNTIME_CONFIG_INVALID/);

    selections[0].binding.provider_settings_digest = '0'.repeat(64);
    assert.throws(() => createOrdinaryAnalysisWorkerRuntime({
      env: { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
        STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
        STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
        STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
        STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
        STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-local-host',
        STORYLINES_ANALYSIS_WORKER_ID: 'worker-one', STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
        STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
        STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000' },
      clientFactory() { throw new Error('CLIENT_MUST_NOT_CREATE'); },
      workerFactory() { throw new Error('MUST_NOT_CREATE'); }
    }), /SELECTION_BINDING_MISMATCH/);

    const extraSelections = [{ ...selections[0],
      binding: privateCatalogue.bindingFor('metsera-disclosure-2.1') }, {
      selection_key: 'unexecutable-selection', label: 'Must not be advertised',
      binding: privateCatalogue.bindingFor('metsera-disclosure-2.1')
    }];
    assert.throws(() => createOrdinaryAnalysisWorkerRuntime({
      env: { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
        STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
        STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
        STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(extraSelections),
        STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows),
        STORYLINES_ANALYSIS_WORKER_HOST_ID: 'ben-local-host',
        STORYLINES_ANALYSIS_WORKER_ID: 'worker-one', STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
        STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '60000',
        STORYLINES_ANALYSIS_WORKER_LEASE_MS: '120000' },
      clientFactory() { throw new Error('CLIENT_MUST_NOT_CREATE'); },
      workerFactory() { throw new Error('MUST_NOT_CREATE'); }
    }), /SELECTION_BINDING_MISMATCH/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('private execution catalogue rejects ambiguous files, profiles and rows', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-runtime-')));
  try {
    const auth = path.join(root, 'auth');
    fs.mkdirSync(auth, { mode: 0o755 });
    const binary = path.join(root, 'codex-real');
    fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const linkedBinary = path.join(root, 'codex');
    fs.symlinkSync(binary, linkedBinary);
    const { directory } = await sourceFixture(root);
    const row = { selection_key: 'metsera-disclosure-2.1',
      directory,
      assessment_partition: 'DEVELOPMENT',
      extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1',
      binary_path: linkedBinary, codex_home: auth, model: 'gpt-5.4', reasoning_effort: 'high',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 };
    const accepted = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify([row]), {
      hostId: 'ben-local-host'
    });
    assert.equal(accepted.resolve(row.selection_key).provider_options.binaryPath, linkedBinary);

    const badBinary = path.join(root, 'not-executable');
    fs.writeFileSync(badBinary, 'text', { mode: 0o600 });
    const linkedAuth = path.join(root, 'linked-auth');
    fs.symlinkSync(auth, linkedAuth);
    for (const rows of [[], [row, row], [{ ...row, unexpected: true }],
      [{ ...row, assessment_partition: 'UNKNOWN' }],
      [{ ...row, extraction_profile_key: 'unknown' }],
      [{ ...row, source_audit_profile_key: 'unknown' }],
      [{ ...row, directory: 'relative' }], [{ ...row, binary_path: badBinary }],
      [{ ...row, codex_home: linkedAuth }], [{ ...row, max_input_bytes: 0 }]]) {
      assert.throws(() => createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify(rows), {
        hostId: 'ben-local-host'
      }), /EXECUTION_CONFIG_INVALID/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
