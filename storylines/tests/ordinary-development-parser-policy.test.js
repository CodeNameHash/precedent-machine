'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const registry = require('../lib/server/ordinary-source-execution-registry');
const cli = require('../lib/storylines/codex-cli-model-provider');
const workerApi = require('../lib/storylines/ordinary-analysis-worker');
const { contentId } = require('../lib/storylines/phase0-analysis');
const notice = 'Code Mode is unavailable because code-mode host is disabled. Falling back to direct tools; enable `features.code_mode_host` and install `codex-code-mode-host`.';
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-parser-policy-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['auth', 'registry', 'jobs']) fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const binary = path.join(root, 'synthetic-cli');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs');
(async()=>{let input='';for await(const part of process.stdin)input+=part;
const output=JSON.stringify({candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}});
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],output);
for(const row of [{type:'thread.started',thread_id:'offline'},
{type:'item.completed',item:{type:'error',message:${JSON.stringify(notice)}}},{type:'turn.started'},
{type:'item.completed',item:{type:'agent_message',text:output}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])console.log(JSON.stringify(row));})();
`, { mode: 0o700 });
  const options = { model: 'synthetic-offline', reasoningEffort: 'medium', binaryPath: binary,
    parentEnv: { CODEX_HOME: path.join(root, 'auth') }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const input = { policy_id: 'explicit-parser', version: '1',
    durable_invocation_identity: cli.createCodexCliModelProvider(options).durableInvocationIdentity,
    provider_options: options, extraction_profile_key: registry.RECENT_MEETING_PROFILE_KEY,
    extraction_prompt_version: '1.5.0', assessment_partition: 'DEVELOPMENT',
    role_source_policy: { version: 'ordinary-role-source-selection/2' },
    source_audit_profile_key: registry.SIXTEEN_SOURCE_AUDIT_KEY,
    candidate_proof_processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } };
  return { root, input };
}
test('explicit parser policy preserves old identity and refuses unknown, downgraded and function settings', t => {
  const { root, input } = fixture(t);
  const old = registry.createOrdinaryRecentMeetingExecutionPolicy(input);
  const nextInput = { ...input, provider_options: { ...input.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION } };
  const next = registry.createOrdinaryRecentMeetingParserExecutionPolicy(nextInput);
  assert.equal(next.schema, registry.RECENT_MEETING_PARSER_DEVELOPMENT_POLICY_SCHEMA);
  assert.notEqual(next.provider_settings_digest, old.provider_settings_digest);
  assert.notEqual(next.identity.digest, old.identity.digest);
  assert.deepEqual(registry.createOrdinaryRecentMeetingExecutionPolicy(input), old);
  assert.deepEqual({ ...next, schema: old.schema, provider_options: old.provider_options,
    provider_settings_digest: old.provider_settings_digest, identity: old.identity }, old);
  assert.throws(() => registry.createOrdinaryRecentMeetingExecutionPolicy(nextInput), /POLICY_INVALID/);
  for (const change of [
    x => { delete x.provider_options.parserVersion; },
    x => { x.provider_options.parserVersion = 'storylines-codex-cli-jsonl/1.1.0'; },
    x => { x.provider_options.parserVersion = 'unknown'; },
    x => { x.provider_options.responseParser = () => ({}); },
    x => { x.extraction_prompt_version = '1.4.0'; },
    x => { x.assessment_partition = 'EVALUATION'; },
    x => { x.extraction_profile_key = registry.REPORTED_OCCURRENCE_PROFILE_KEY; }
  ]) {
    const changed = structuredClone(nextInput); change(changed);
    assert.throws(() => registry.createOrdinaryRecentMeetingParserExecutionPolicy(changed), /POLICY_INVALID/);
  }
  const downgraded = structuredClone(next); downgraded.schema = old.schema;
  const { identity, ...body } = downgraded;
  downgraded.identity = { ...identity, digest: contentId('ordinary-source-installed-execution-policy', body).split(':')[1] };
  assert.throws(() => registry.createOrdinarySourceExecutionRegistry({
    directory: path.join(root, 'registry'), host_id: 'local', installed_policy: downgraded }), /POLICY_INVALID/);
});
test('policy registry and real worker resolve the known startup parser with durable accepted evidence', async t => {
  const { root, input } = fixture(t);
  const policy = registry.createOrdinaryRecentMeetingParserExecutionPolicy({
    ...input, provider_options: { ...input.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION } });
  const source = await require('./helpers/background-section-structure-fixture').createBackgroundSourceFixture();
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundle = require('../lib/storylines/local-source-bundle').createLocalSourceBundle({
    transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const intake = require('../lib/storylines/ordinary-source-intake-request').createOrdinarySourceIntakeRequest({
    request: { source_selection_key: 'offline-source', source_url: bundle.package_document.requested_url, request_nonce: crypto.randomUUID() },
    catalogue: { resolve: () => ({ transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' },
      announced_transaction_ordinal: 0 }, source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      source_policy: { policy_id: 'offline', version: '1', digest: 'a'.repeat(64) },
      execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' }) } });
  const open = () => registry.createOrdinarySourceExecutionRegistry({ directory: path.join(root, 'registry'),
    host_id: 'local', installed_policy: policy });
  const installed = open().install({ intake_request: intake, source_bundle: bundle,
    source_package_journal_id: contentId('ordinary-source-package-journal', { ordinary_source_intake_id: intake.ordinary_source_intake_id }) });
  const job = require('../lib/storylines/ordinary-analysis-job').createOrdinaryAnalysisJob({
    request: { selection_key: installed.selection_key, request_nonce: crypto.randomUUID() }, catalogue: open().selectionCatalogue });
  assert.equal(job.schema, 'storylines-ordinary-analysis-job/1.8.0');
  const execution = open().resolve(installed.selection_key).execution;
  assert.equal(workerApi.ordinaryAnalysisRuntimeProviderOptions(execution).responseParser, cli.parseCodexJsonLinesV1_2);
  assert.equal(job.request.binding.provider_settings_digest, policy.provider_settings_digest);
  const store = require('../scripts/experiments/local-development-job-store.cjs').createLocalDevelopmentJobStore({
    directory: path.join(root, 'jobs') });
  await store.ensureJob(job);
  const make = () => workerApi.createOrdinaryAnalysisWorker({ store, catalogue: open().selectionCatalogue,
    executionCatalogue: open().executionCatalogue, hostId: 'local', workerId: 'offline',
    providerTimeoutMs: 5000, leaseMs: 120000, stateDirectory: path.join(root, 'worker') });
  const result = await make().runOneIteration();
  if (result.status !== 'PAUSED') {
    const directory = path.join(execution.directory, 'cli-responses');
    t.diagnostic(JSON.stringify(fs.existsSync(directory) ? fs.readdirSync(directory)
      .filter(name => name.endsWith('.json')).map(name => JSON.parse(fs.readFileSync(path.join(directory, name)))) : []));
  }
  assert.equal(result.status, 'PAUSED', JSON.stringify(result));
  assert.deepEqual(await make().runOneIteration(), result);
  const journal = path.join(execution.directory, 'cli-responses');
  const bytes = fs.readdirSync(journal).filter(name => name.endsWith('.json'))
    .map(name => fs.readFileSync(path.join(journal, name), 'utf8')).join('\n');
  assert.match(bytes, /storylines-codex-cli-jsonl\/1\.2\.0/);
  assert.match(bytes, /ACCEPTED/);
  const runStore = require('../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(execution.directory, 'analysis'), readOnly: true });
  const run = runStore.listRuns()[0];
  assert.equal(run.completed_source_unit_ids.length, 1);
  assert.equal(runStore.listModelRuns(run.analysis_run_id).filter(row => row.status === 'COMPLETED').length, 1);
});
test('cold runtime configuration rebuilds the exact parser policy and refuses parser downgrade', t => {
  const { root, input } = fixture(t);
  const { durable_invocation_identity, ...config } = input;
  config.provider_options = { ...config.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION };
  const policy = registry.createOrdinaryRecentMeetingParserExecutionPolicy({ ...config, durable_invocation_identity });
  const runtime = require('../lib/server/ordinary-source-worker-runtime');
  const options = { env: { STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify(config),
    STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]', STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: path.join(root, 'registry'),
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'local' },
    catalogueFactory: () => ({ listSelections: () => [{ source_selection_key: 'source' }],
      resolve: () => ({ assessment_partition: 'DEVELOPMENT', execution_policy: policy.identity }) }),
    registryFactory: args => {
      assert.deepEqual(args.installed_policy, policy);
      return registry.createOrdinarySourceExecutionRegistry(args);
    } };
  assert(runtime.createOrdinarySourceRecoveryCatalogues(options).executionCatalogue);
  for (const version of [undefined, 'storylines-codex-cli-jsonl/1.1.0', 'unknown']) {
    const changed = structuredClone(config);
    if (version === undefined) delete changed.provider_options.parserVersion;
    else changed.provider_options.parserVersion = version;
    assert.throws(() => runtime.createOrdinarySourceRecoveryCatalogues({ ...options,
      env: { ...options.env, STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify(changed) } }), /CONFIG_INVALID/);
  }
});
