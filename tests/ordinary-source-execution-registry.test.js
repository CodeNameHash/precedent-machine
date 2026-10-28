'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore }
  = require('../lib/storylines/released-shared-source-core');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { ordinaryAnalysisProviderSettingsDigest }
  = require('../lib/storylines/ordinary-analysis-worker');
const { createBackgroundSourceFixture, defaultHtml }
  = require('./helpers/background-section-structure-fixture');
const {
  createOrdinarySourceExecutionRegistry,
  readPinnedOrdinarySourceSelection,
  createOrdinarySourceInstalledExecutionPolicy
} = require('../lib/server/ordinary-source-execution-registry');

const SOURCE_URL = 'https://www.sec.gov/Archives/edgar/data/0000000001/000000000126000001/example.htm';

test('development role policy requires explicit 2.9 scope while legacy policy stays unchanged', t => {
  const { createOrdinaryDevelopmentRoleSourceExecutionPolicy: createDevelopment } = require('../lib/server/ordinary-source-execution-registry');
  const root = temporaryRoot(t), old = installedPolicy(root);
  const options = { policy_id: 'development-role-context', version: '1.0.0',
    durable_invocation_identity: old.durable_invocation_identity, provider_options: old.provider_options,
    assessment_partition: 'DEVELOPMENT', extraction_prompt_version: '1.3.0',
    role_source_policy: { version: 'ordinary-role-source-selection/1' } };
  const policy = createDevelopment(options);
  assert.equal(policy.schema, 'storylines-ordinary-source-installed-execution-policy/1.2.0');
  assert.equal(policy.extraction_profile_identity.version, '2.9.0');
  assert.equal(policy.assessment_partition, 'DEVELOPMENT');
  assert.equal(old.extraction_profile_identity.version, '2.1.0');
  assert(!Object.hasOwn(old, 'role_source_policy'));
  assert.deepEqual(createOrdinarySourceInstalledExecutionPolicy({ policy_id: old.policy_id,
    version: old.version, durable_invocation_identity: old.durable_invocation_identity,
    provider_options: old.provider_options }), old);
  for (const patch of [{ assessment_partition: 'EVALUATION' }, { assessment_partition: undefined },
    { extraction_prompt_version: '1.2.0' }, { role_source_policy: null },
    { role_source_policy: { version: 'ordinary-role-source-selection/1', inferred_roles: true } }]) {
    assert.throws(() => createDevelopment({ ...options, ...patch }), /POLICY_INVALID/);
  }
  assert.doesNotThrow(() => createOrdinarySourceExecutionRegistry({ directory: root, host_id: 'development', installed_policy: policy }));
  const expanded={...options,role_source_policy:{version:'ordinary-role-source-selection/2'},
    source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'};
  const newPolicy=createDevelopment(expanded);
  assert.equal(newPolicy.schema,'storylines-ordinary-source-installed-execution-policy/1.4.0');
  assert.equal(newPolicy.source_audit_profile_identity.digest,'7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345');
  for(const patch of [{source_audit_profile_key:null},{source_audit_profile_key:'unknown'},
    {role_source_policy:{version:'ordinary-role-source-selection/1'}},{assessment_partition:'EVALUATION'}])
    assert.throws(()=>createDevelopment({...expanded,...patch}),/POLICY_INVALID/);
  const oldTwo=createDevelopment({...options,role_source_policy:{version:'ordinary-role-source-selection/2'}});
  assert.equal(oldTwo.schema,'storylines-ordinary-source-installed-execution-policy/1.3.0');
  assert(!Object.hasOwn(oldTwo,'source_audit_profile_key'));
  const {createOrdinaryReportedOccurrenceExecutionPolicy:createOccurrence}=require('../lib/server/ordinary-source-execution-registry');
  const occurrenceOptions={...expanded,extraction_profile_key:'phase2-reported-occurrence/2.10',extraction_prompt_version:'1.4.0'};
  const occurrence=createOccurrence(occurrenceOptions);
  assert.equal(occurrence.schema,'storylines-ordinary-source-installed-execution-policy/1.5.0');
  assert.equal(occurrence.extraction_profile_identity.digest,'d927e0616204cb756c461ca7326cdd0d93b1b45b3708163da2a5288b21de9a29');
  assert.deepEqual(occurrence.source_audit_profile_identity,newPolicy.source_audit_profile_identity);
  const {createOrdinaryCandidateProofExecutionPolicy:createProof}=require('../lib/server/ordinary-source-execution-registry');
  const processing={version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'};
  const proof=createProof({...occurrenceOptions,candidate_proof_processing:processing});
  assert.equal(proof.schema,'storylines-ordinary-source-installed-execution-policy/1.6.0');
  assert.deepEqual(proof.candidate_proof_processing,processing);
  assert.deepEqual(proof.extraction_profile_identity,occurrence.extraction_profile_identity);
  assert.doesNotThrow(()=>createOrdinarySourceExecutionRegistry({directory:root,host_id:'development',installed_policy:proof}));
  for(const value of [null,{...processing,mode:'EVALUATION'},{...processing,extra:true}])
    assert.throws(()=>createProof({...occurrenceOptions,candidate_proof_processing:value}),/POLICY_INVALID/);
  assert.deepEqual(createOccurrence(occurrenceOptions),occurrence);
  for(const patch of [{extraction_profile_key:undefined},{extraction_profile_key:'phase2-proposal-origin/2.9'},
    {extraction_prompt_version:'1.3.0'},{source_audit_profile_key:undefined},
    {source_audit_profile_key:'phase2-concept-fit/2.1-six-candidate-96k'},
    {role_source_policy:{version:'ordinary-role-source-selection/1'}},{assessment_partition:'EVALUATION'}])
    assert.throws(()=>createOccurrence({...occurrenceOptions,...patch}),/POLICY_INVALID/);
  assert.throws(()=>createDevelopment(occurrenceOptions),/POLICY_INVALID/);
  assert.deepEqual(createDevelopment(expanded),newPolicy);
  const {createOrdinaryRecentMeetingExecutionPolicy:createRecent}=require('../lib/server/ordinary-source-execution-registry');
  const recentOptions={...occurrenceOptions,extraction_profile_key:'phase2-recent-meeting-occurrence/2.13',
    extraction_prompt_version:'1.5.0',candidate_proof_processing:processing};
  const recent=createRecent(recentOptions);
  assert.equal(recent.schema,'storylines-ordinary-source-installed-execution-policy/1.7.0');
  assert.equal(recent.extraction_profile_identity.digest,'7109e0806ae334d7b70496b7a97d0b51ace62b40fbce1a1a4287a6f0788581f6');
  assert.doesNotThrow(()=>createOrdinarySourceExecutionRegistry({directory:root,host_id:'development',installed_policy:recent}));
  for(const patch of [{extraction_prompt_version:'1.4.0'},{extraction_profile_key:'phase2-reported-occurrence/2.10'},
    {candidate_proof_processing:undefined},{candidate_proof_processing:{...processing,mode:'EVALUATION'}},
    {candidate_proof_processing:{...processing,extra:true}},{assessment_partition:'EVALUATION'},
    {assessment_partition:'PRODUCTION'},{role_source_policy:{version:'ordinary-role-source-selection/1'}},
    {source_audit_profile_key:'phase2-concept-fit/2.1-six-candidate-96k'}])
    assert.throws(()=>createRecent({...recentOptions,...patch}),/POLICY_INVALID/);
  assert.throws(()=>createProof(recentOptions),/POLICY_INVALID/);
  assert.deepEqual(createProof({...occurrenceOptions,candidate_proof_processing:processing}),proof);
});

function clone(value) {
  return structuredClone(value);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(stable(value));
}

function temporaryRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-execution-registry-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function durableIdentity(providerOptions) {
  return createCodexCliModelProvider(providerOptions).durableInvocationIdentity;
}

function installedPolicy(root, suffix = '', overrides = {}) {
  const codexHome = path.join(root, `codex-home${suffix}`);
  fs.mkdirSync(codexHome, { mode: 0o700 });
  const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high',
    binaryPath: process.execPath, parentEnv: { CODEX_HOME: codexHome },
    maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536,
    ...overrides };
  return createOrdinarySourceInstalledExecutionPolicy({
    policy_id: 'disclosure-process', version: '2.1.0',
    durable_invocation_identity: durableIdentity(providerOptions),
    provider_options: providerOptions
  });
}

function intake(policy, options = {}) {
  const transactionInput = options.transaction_input || {
    target_identity: '0000000001', transaction_anchor: {
      issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
      document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0
  };
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'synthetic-proxy', source_url: SOURCE_URL,
    request_nonce: options.request_nonce || '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => ({
    transaction_input: transactionInput,
    source_role: 'MERGER_PROXY_DEFINITIVE',
    expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic-source', version: '1.0.0', digest: 'a'.repeat(64) },
    execution_policy: policy.identity,
    ...(options.assessment_partition
      ? { assessment_partition: options.assessment_partition } : {})
  }) } });
}

test('installed execution can reuse an owner-controlled sign-in without copying credentials', t => {
  const root = temporaryRoot(t);
  const first = installedPolicy(root);
  const codexHome = first.provider_options.parentEnv.CODEX_HOME;
  const authFile = path.join(codexHome, 'auth.json');
  fs.writeFileSync(authFile, 'synthetic private credential', { mode: 0o600 });
  fs.chmodSync(codexHome, 0o755);
  const reconstruct = () => createOrdinarySourceInstalledExecutionPolicy({
    policy_id: first.policy_id, version: first.version,
    durable_invocation_identity: first.durable_invocation_identity,
    provider_options: first.provider_options
  });

  assert.deepEqual(reconstruct(), first);
  assert.equal(fs.statSync(codexHome).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(authFile, 'utf8'), 'synthetic private credential');
  fs.writeFileSync(authFile, 'synthetic refreshed credential');
  assert.deepEqual(reconstruct(), first);

  fs.chmodSync(authFile, 0o640);
  assert.throws(reconstruct, /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  fs.chmodSync(authFile, 0o600);
  fs.chmodSync(codexHome, 0o775);
  assert.throws(reconstruct, /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  fs.chmodSync(codexHome, 0o755);

  fs.renameSync(authFile, path.join(root, 'retained-auth.json'));
  assert.throws(reconstruct, /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  fs.symlinkSync(path.join(root, 'retained-auth.json'), authFile);
  assert.throws(reconstruct, /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  fs.unlinkSync(authFile);
  fs.linkSync(path.join(root, 'retained-auth.json'), authFile);
  assert.throws(reconstruct, /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
});

async function sourceBundleWithTransaction(transactionInput) {
  const rawBytes = Buffer.from(defaultHtml(), 'utf8');
  const core = createReleasedSharedSourceCore({ verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date('2026-09-05T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, { status: 200, headers: {
      'content-type': 'text/html', 'content-length': String(rawBytes.length)
    } }) });
  const transactionId = await core.registerTransaction(transactionInput);
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: SOURCE_URL, source_role: 'MERGER_PROXY_DEFINITIVE' }] });
  const admission = await core.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.admitted_source_id);
  const section = buildBackgroundSection({ document, canonicalBytes, rawBytes });
  return createLocalSourceBundle({ transactionId, admissionSetId,
    packageDocument: [...core.store.documents.values()][0], sourceUnits: section.source_units,
    orderedSection: section.ordered_section });
}

async function sourceBundle(options = {}) {
  const { governedRequest, ...fixtureOptions } = options;
  const source = await createBackgroundSourceFixture(fixtureOptions);
  const section = buildBackgroundSection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes });
  const packageDocument = [...source.core.store.documents.values()][0];
  const governedSourceDescriptor = governedRequest
    ? createOrdinaryGovernedSourceDescriptor({ scope: {
      ordinary_source_intake_id: governedRequest.ordinary_source_intake_id,
      request_digest: governedRequest.request_digest, transaction_id: source.transactionId,
      admission_set_id: source.admissionSetId,
      source_policy: clone(governedRequest.binding.source_policy),
      expected_source_roles: clone(governedRequest.binding.expected_source_roles),
      present_source_roles: [governedRequest.binding.source_role], source_gaps: [],
      status: 'SOURCE_SCOPE_SATISFIED'
    }, packageDocument, sourceUnits: section.source_units,
    orderedSection: section.ordered_section }) : undefined;
  return createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId,
    packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section,
    ...(governedRequest ? { governedSourceDescriptor } : {}) });
}

function resignGovernedBundle(bundle) {
  const descriptor = clone(bundle.governed_source_descriptor);
  delete descriptor.ordinary_governed_source_descriptor_id;
  bundle.governed_source_descriptor.ordinary_governed_source_descriptor_id
    = contentId('ordinary-governed-source-descriptor', descriptor);
  const body = clone(bundle);
  delete body.bundle_id;
  bundle.bundle_id = contentId('local-source-bundle', body);
  return bundle;
}

function journalId(request) {
  return contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: request.ordinary_source_intake_id
  });
}

function installInput(request, bundle) {
  return { intake_request: request, source_package_journal_id: journalId(request),
    source_bundle: bundle };
}

function selectPrompt(policy, version = '1.2.0') {
  return createOrdinarySourceInstalledExecutionPolicy({ policy_id: policy.policy_id,
    version: policy.version, durable_invocation_identity: policy.durable_invocation_identity,
    provider_options: policy.provider_options, extraction_prompt_version: version });
}

function developmentPolicy(legacy, roleVersion = 'ordinary-role-source-selection/1', expanded = false, occurrence = false, processing = false) {
  const api = require('../lib/server/ordinary-source-execution-registry');
  return (processing ? api.createOrdinaryCandidateProofExecutionPolicy : occurrence ? api.createOrdinaryReportedOccurrenceExecutionPolicy : api.createOrdinaryDevelopmentRoleSourceExecutionPolicy)({
    ...(processing?{candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{}),
    policy_id: 'development-role-context', version: '1.0.0',
    durable_invocation_identity: legacy.durable_invocation_identity, provider_options: legacy.provider_options,
    assessment_partition: 'DEVELOPMENT', extraction_prompt_version: occurrence ? '1.4.0' : '1.3.0',
    ...(occurrence ? { extraction_profile_key: api.REPORTED_OCCURRENCE_PROFILE_KEY } : {}),
    role_source_policy: { version: roleVersion },
    ...(expanded ? {source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'} : {})
  });
}

for (const [roleVersion,expanded,occurrence=false,processing=false] of [['ordinary-role-source-selection/1',false], ['ordinary-role-source-selection/2',false], ['ordinary-role-source-selection/2',true], ['ordinary-role-source-selection/2',true,true],['ordinary-role-source-selection/2',true,true,true]])
for (const roleText of [null, roleVersion.endsWith('/1') ? 'Jane was the Chief Executive Officer of Target.' : 'Jane was Group Managing Director of Target.']) {
  test('development registry binds exact source selection and private receipt on cold resolution: '+roleVersion+' '+Boolean(roleText)+' expanded='+expanded+' occurrence='+occurrence+' processing='+processing, async t => {
    const root = temporaryRoot(t), legacy = installedPolicy(root), policy = developmentPolicy(legacy, roleVersion, expanded, occurrence,processing);
    assert.equal(policy.schema, 'storylines-ordinary-source-installed-execution-policy/'+(processing?'1.6.0':occurrence?'1.5.0':expanded?'1.4.0':roleVersion.endsWith('/1') ? '1.2.0' : '1.3.0'));
    const request = intake(policy, { assessment_partition: 'DEVELOPMENT' });
    const bundle = await sourceBundle({ governedRequest: request,
      ...(roleText ? { html: defaultHtml().replace('The board met and discussed several paths.', roleText) } : {}) });
    const open = installed => createOrdinarySourceExecutionRegistry({ directory: root, host_id: 'source-host', installed_policy: installed });
    const installed = open(policy).install(installInput(request, bundle));
    const resolved = open(policy).resolve(installed.selection_key);
    assert.equal(resolved.execution.extraction_profile.version, occurrence ? '2.10.0' : '2.9.0');
    assert.equal(resolved.execution.source_audit_profile.limits.max_candidates_per_batch, 6);
    assert.equal(resolved.execution.source_audit_profile.limits.max_source_units_per_batch, expanded?16:12);
    assert.equal(resolved.execution.source_audit_profile.limits.max_batch_bytes,98304);
    if(expanded)assert.throws(()=>open(developmentPolicy(legacy,roleVersion)).resolve(installed.selection_key),/RECORD_INVALID/);
    assert.equal(resolved.execution.extraction_prompt_version, occurrence ? '1.4.0' : '1.3.0');
    assert.deepEqual(resolved.binding.role_source_selection, resolved.execution.role_source_selection);
    assert.equal(resolved.binding.role_source_selection.version, roleVersion);
    const job = require('../lib/storylines/ordinary-analysis-job').createOrdinaryAnalysisJob({
      request: { selection_key: installed.selection_key, request_nonce: '22222222-2222-4222-8222-222222222222' },
      catalogue: open(policy).selectionCatalogue });
    assert.equal(job.schema, processing ? 'storylines-ordinary-analysis-job/1.7.0' : occurrence ? 'storylines-ordinary-analysis-job/1.6.0' : 'storylines-ordinary-analysis-job/1.5.0');
    if(processing){assert.deepEqual(job.request.binding.candidate_proof_processing,policy.candidate_proof_processing);
      assert.deepEqual(resolved.execution.candidate_proof_processing,policy.candidate_proof_processing);}
    assert.deepEqual(job.request.binding.role_source_selection, resolved.binding.role_source_selection);
    assert.equal(resolved.binding.role_source_selection.persistent_source_evidence === null, !roleText);
    const file = path.join(root, installed.selection_key, 'execution.json');
    const record = JSON.parse(fs.readFileSync(file));
    assert.equal(record.role_source_receipt.state, roleText ? 'EVIDENCE_SELECTED' : 'NO_MATCH_ROLE_UNKNOWN');
    assert.deepEqual(open(policy).install(installInput(request, bundle)), installed);
    assert.throws(() => open(legacy).resolve(installed.selection_key), /RECORD_INVALID/);
    for (const mutate of [value => { delete value.binding.role_source_selection; },
      value => { value.binding.role_source_selection.version = roleVersion.endsWith('/1') ? 'ordinary-role-source-selection/2' : 'ordinary-role-source-selection/1'; },
      value => { value.binding.role_source_selection = null; },
      value => { delete value.role_source_receipt; },
      value => { value.role_source_receipt.state = 'INFERRED'; },
      value => { value.binding.role_source_selection.selection_id = 'role-source-retrieval:'+'0'.repeat(64); },
      value => { value.installed_policy.provider_settings_digest = ordinaryAnalysisProviderSettingsDigest(
        policy.durable_invocation_identity, { ...policy.provider_options, parserVersion: 'storylines-codex-cli-jsonl/1.0.0' }); }]) {
      const changed = clone(record); mutate(changed); delete changed.record_sha256;
      changed.record_sha256 = crypto.createHash('sha256').update(canonicalJson(changed)).digest('hex');
      fs.writeFileSync(file, canonicalJson(changed)+'\n');
      assert.throws(() => open(policy).resolve(installed.selection_key), /RECORD_INVALID|SELECTION_CHANGED/);
    }
  });
}

for (const [roleVersion,occurrence=false] of [['ordinary-role-source-selection/1'], ['ordinary-role-source-selection/2'], ['ordinary-role-source-selection/2',true]])
test('development registry refuses wrong partition before writes and overflow before any execution record: '+roleVersion+' occurrence='+occurrence, async t => {
  const root = temporaryRoot(t), policy = developmentPolicy(installedPolicy(root), roleVersion, occurrence, occurrence);
  const registry = createOrdinarySourceExecutionRegistry({ directory: root, host_id: 'source-host', installed_policy: policy });
  for (const partition of [undefined, 'EVALUATION']) {
    const request = intake(policy, { assessment_partition: partition });
    const bundle = await sourceBundle({ governedRequest: request });
    assert.throws(() => registry.install(installInput(request, bundle)), /PROMPT_SOURCE_UNSUPPORTED/);
    assert(!fs.existsSync(path.join(root, 'intake')));
  }
  const request = intake(policy, { assessment_partition: 'DEVELOPMENT' });
  const profile = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
  const text = Array.from({ length: profile.limits.max_context_items + 1 }, (_, i) => `Person ${i} was Chief Executive Officer.`).join('</p><p>');
  const bundle = await sourceBundle({ governedRequest: request,
    html: defaultHtml().replace('The board met and discussed several paths.', text) });
  assert.throws(() => registry.install(installInput(request, bundle)), /OVERFLOW_REFUSED/);
  const selection = `intake/${request.ordinary_source_intake_id.split(':')[1]}`;
  assert(!fs.existsSync(path.join(root, selection, 'execution.json')));
  assert.equal(registry.resolve(selection), null);
});

for (const promptVersion of ['1.2.0', '1.3.0']) test('new-source prompt selection survives installation, reopen and job creation: '+promptVersion, async t => {
  const root = temporaryRoot(t);
  const legacy = installedPolicy(root);
  const policy = selectPrompt(legacy, promptVersion);
  assert.equal(legacy.schema, 'storylines-ordinary-source-installed-execution-policy/1.0.0');
  assert.equal(Object.hasOwn(legacy, 'extraction_prompt_version'), false);
  assert.notEqual(policy.identity.digest, legacy.identity.digest);
  assert.deepEqual(policy, selectPrompt(legacy, promptVersion));
  const request = intake(policy, { assessment_partition: 'DEVELOPMENT' });
  const bundle = await sourceBundle({ governedRequest: request });
  const open = installed => createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: installed });
  const installed = open(policy).install(installInput(request, bundle));
  const reopened = open(policy);
  const result = reopened.resolve(installed.selection_key);
  assert.equal(result.binding.extraction_prompt_version, promptVersion);
  assert.equal(result.execution.extraction_prompt_version, promptVersion);
  assert.equal(result.binding.assessment_partition, 'DEVELOPMENT');
  assert.deepEqual(reopened.install(installInput(request, bundle)), installed);
  const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
  const job = createOrdinaryAnalysisJob({ request: {
    selection_key: installed.selection_key, request_nonce: '22222222-2222-4222-8222-222222222222'
  }, catalogue: reopened.selectionCatalogue });
  assert.equal(job.schema, 'storylines-ordinary-analysis-job/1.4.0');
  assert.equal(job.request.binding.extraction_prompt_version, promptVersion);
  assert.throws(() => open(selectPrompt(legacy, promptVersion === '1.2.0' ? '1.3.0' : '1.2.0')).resolve(installed.selection_key), /RECORD_INVALID/);
  assert.throws(() => open(legacy).resolve(installed.selection_key), /RECORD_INVALID/);
});

test('selected intake policy refuses an unclassified source before saving it', async t => {
  const root = temporaryRoot(t);
  const policy = selectPrompt(installedPolicy(root));
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const request = intake(policy);
  const bundle = await sourceBundle();
  assert.throws(() => registry.install(installInput(request, bundle)), /PROMPT_SOURCE_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(root, 'intake')), false);
});

const retainedStructuralBundle = path.resolve(__dirname,
  '../.extract-runs/ordinary-service-development/sources/metsera/local-source-bundle.json');
test('selected intake refuses a valid structural-range collection before saving a selection',
  { skip: !fs.existsSync(retainedStructuralBundle) }, t => {
  const root = temporaryRoot(t);
  const policy = selectPrompt(installedPolicy(root));
  const request = intake(policy, { assessment_partition: 'DEVELOPMENT' });
  const bundle = JSON.parse(fs.readFileSync(retainedStructuralBundle, 'utf8'));
  assert.ok(bundle.ordered_section.collection_version);
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  assert.throws(() => registry.install(installInput(request, bundle)), /PROMPT_SOURCE_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(root, 'intake')), false);
});

test('unsupported prompt versions and relabelled policies are refused without execution', t => {
  const root = temporaryRoot(t);
  const legacy = installedPolicy(root);
  for (const version of ['1.1.0', '1.4.0', '', null, 1.2]) {
    assert.throws(() => selectPrompt(legacy, version), /POLICY_INVALID/);
  }
  const selected = selectPrompt(legacy);
  for (const policy of [
    { ...legacy, extraction_prompt_version: '1.2.0' },
    { ...selected, extraction_prompt_version: '1.1.0' },
    { ...selected, identity: legacy.identity }
  ]) {
    assert.throws(() => createOrdinarySourceExecutionRegistry({ directory: root,
      host_id: 'source-host', installed_policy: policy }), /POLICY_INVALID/);
  }
});

async function installedRegistry(t) {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy);
  const bundle = await sourceBundle();
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install(installInput(request, bundle));
  const digest = request.ordinary_source_intake_id.split(':')[1];
  return { root, policy, request, bundle, registry, installed,
    selectionKey: `intake/${digest}`, entryDirectory: path.join(root, 'intake', digest),
    sourceFile: path.join(root, 'intake', digest, 'source', 'local-source-bundle.json'),
    recordFile: path.join(root, 'intake', digest, 'execution.json') };
}

test('single-source intake install and reopen refuse an added combined descriptor', async t => {
  const saved = await installedRegistry(t);
  const descriptor = path.join(path.dirname(saved.sourceFile), 'combined-source-bundle.json');
  fs.writeFileSync(descriptor, '{}\n', { mode: 0o600 });
  assert.throws(() => saved.registry.install(installInput(saved.request, saved.bundle)),
    /COMBINED_SOURCE_NOT_SUPPORTED/);
  assert.throws(() => saved.registry.resolve(saved.selectionKey),
    /COMBINED_SOURCE_NOT_SUPPORTED/);
  const reopened = createOrdinarySourceExecutionRegistry({ directory: saved.root,
    host_id: 'source-host', installed_policy: saved.policy });
  assert.throws(() => reopened.resolve(saved.selectionKey), /COMBINED_SOURCE_NOT_SUPPORTED/);
});

test('install creates one immutable intake-keyed selection and both synchronous projections', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy);
  const bundle = await sourceBundle();
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install(installInput(request, bundle));
  const selectionKey = `intake/${request.ordinary_source_intake_id.split(':')[1]}`;
  assert.equal(installed.selection_key, selectionKey);
  assert.deepEqual(registry.selectionCatalogue.resolve(selectionKey), installed.binding);
  const execution = registry.executionCatalogue.resolve(selectionKey);
  assert.equal(execution.directory,
    path.join(root, 'intake', request.ordinary_source_intake_id.split(':')[1], 'source'));
  assert.equal(execution.runner_version, installed.binding.runner_version);
  assert.equal(execution.extraction_profile.profile_id,
    installed.binding.extraction_profile_identity.profile_id);
  assert.equal(execution.source_audit_profile.profile_id,
    installed.binding.source_audit_profile_identity.profile_id);
  assert.deepEqual(registry.executionCatalogue.bindingFor(selectionKey), installed.binding);
  assert.equal(registry.executionCatalogue.assertSelectionCatalogue(registry.selectionCatalogue),
    registry.selectionCatalogue);
  const composedCatalogue = { resolve: key => key === selectionKey
    ? registry.selectionCatalogue.resolve(key) : { static: true },
  listSelections: () => [{ selection_key: 'existing-static', label: 'Existing static' },
    ...registry.selectionCatalogue.listSelections()] };
  assert.equal(registry.executionCatalogue.assertSelectionCatalogue(composedCatalogue),
    composedCatalogue);
  assert.throws(() => registry.executionCatalogue.assertSelectionCatalogue({
    resolve: () => ({ wrong: true }), listSelections: registry.selectionCatalogue.listSelections
  }), /ORDINARY_SOURCE_EXECUTION_REGISTRY_CATALOGUE_BINDING_MISMATCH/);
  assert.deepEqual(registry.selectionCatalogue.listSelections(), [{ selection_key: selectionKey,
    label: `Source intake ${request.ordinary_source_intake_id.split(':')[1].slice(0, 12)}` }]);
  assert.deepEqual(registry.resolve(selectionKey), { binding: installed.binding, execution });

  const reopened = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  assert.deepEqual(reopened.resolve(selectionKey), { binding: installed.binding, execution });
  const policyPin = value => crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
  const readPinned = (value, pin = policyPin(value)) => readPinnedOrdinarySourceSelection({
    directory: root, host_id: 'source-host', installed_policy: value,
    policy_sha256: pin, selection_key: selectionKey });
  const historicalRead = readPinned(policy);
  assert.deepEqual(historicalRead.binding, installed.binding);
  assert.equal(Object.hasOwn(historicalRead, 'execution'), false);
  assert.deepEqual(Object.keys(historicalRead).sort(), ['binding', 'record', 'source_directory']);
  assert.throws(() => readPinned(policy, '0'.repeat(64)), /POLICY_PIN_INVALID/);
  const badIdentity = clone(policy);
  badIdentity.identity.digest = '0'.repeat(64);
  assert.throws(() => readPinned(badIdentity), /POLICY_INVALID/);
  const unknownPolicy = clone(policy);
  unknownPolicy.schema = 'storylines-ordinary-source-installed-execution-policy/999.0.0';
  const { identity: ignoredUnknownIdentity, ...unknownBody } = unknownPolicy;
  unknownPolicy.identity.digest = contentId('ordinary-source-installed-execution-policy', unknownBody).split(':')[1];
  assert.throws(() => readPinned(unknownPolicy), /POLICY_INVALID/);
  assert.throws(() => createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: badIdentity }), /POLICY_INVALID/);
  assert.deepEqual(reopened.resolve(selectionKey), { binding: installed.binding, execution });
  execution.provider_options.model = 'changed';
  assert.equal(registry.executionCatalogue.resolve(selectionKey).provider_options.model, 'gpt-5.4');
  const record = path.join(root, 'intake', request.ordinary_source_intake_id.split(':')[1],
    'execution.json');
  const historicalDigest = ordinaryAnalysisProviderSettingsDigest(
    policy.durable_invocation_identity,
    { ...policy.provider_options, parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
  const historicalBody = clone(policy);
  delete historicalBody.identity;
  historicalBody.provider_settings_digest = historicalDigest;
  const historicalPolicy = { ...historicalBody, identity: { policy_id: policy.policy_id,
    version: policy.version,
    digest: contentId('ordinary-source-installed-execution-policy', historicalBody).split(':')[1] } };
  const historicalRecord = JSON.parse(fs.readFileSync(record, 'utf8'));
  historicalRecord.installed_policy = historicalPolicy;
  historicalRecord.intake_request = intake(historicalPolicy);
  historicalRecord.binding.provider_settings_digest = historicalDigest;
  const historicalRecordBody = clone(historicalRecord);
  delete historicalRecordBody.record_sha256;
  historicalRecord.record_sha256 = crypto.createHash('sha256')
    .update(canonicalJson(historicalRecordBody)).digest('hex');
  fs.writeFileSync(record, `${canonicalJson(historicalRecord)}\n`, { mode: 0o600 });
  const compatible = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy }).resolve(selectionKey);
  assert.equal(compatible.binding.provider_settings_digest, historicalDigest);
  assert.equal(compatible.execution.provider_options.model, policy.provider_options.model);
  const custom = clone(historicalRecord);
  custom.installed_policy.provider_settings_digest = ordinaryAnalysisProviderSettingsDigest(
    policy.durable_invocation_identity,
    { ...policy.provider_options, parserVersion: 'custom-parser/1.2.0' });
  const customPolicyBody = clone(custom.installed_policy);
  delete customPolicyBody.identity;
  custom.installed_policy.identity.digest = contentId(
    'ordinary-source-installed-execution-policy', customPolicyBody).split(':')[1];
  custom.intake_request = intake(custom.installed_policy);
  custom.binding.provider_settings_digest = custom.installed_policy.provider_settings_digest;
  const customRecordBody = clone(custom);
  delete customRecordBody.record_sha256;
  custom.record_sha256 = crypto.createHash('sha256').update(canonicalJson(customRecordBody)).digest('hex');
  fs.writeFileSync(record, `${canonicalJson(custom)}\n`, { mode: 0o600 });
  assert.throws(() => createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy }).resolve(selectionKey), /RECORD_INVALID/);
  assert.equal(fs.statSync(record).mode & 0o077, 0);
  assert.equal(fs.statSync(path.dirname(record)).mode & 0o077, 0);
  assert.equal(fs.statSync(path.join(path.dirname(record), 'source')).mode & 0o077, 0);
  assert.equal(fs.statSync(path.join(path.dirname(record), 'source',
    'local-source-bundle.json')).mode & 0o077, 0);
});

test('descriptor-bearing bundle installs once and remains bound on cold resolve', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy);
  const bundle = await sourceBundle({ governedRequest: request });
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install(installInput(request, bundle));
  assert.equal(bundle.schema, 'storylines-local-source-bundle/1.1.0');
  const saved = JSON.parse(fs.readFileSync(path.join(registry.resolve(installed.selection_key)
    .execution.directory, 'local-source-bundle.json')));
  assert.deepEqual(saved.governed_source_descriptor, bundle.governed_source_descriptor);
  const reopened = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  assert.deepEqual(reopened.resolve(installed.selection_key), registry.resolve(installed.selection_key));
});

test('registry rejects a valid re-addressed descriptor bound to another intake digest', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy);
  const bundle = structuredClone(await sourceBundle({ governedRequest: request }));
  bundle.governed_source_descriptor.request_digest = 'f'.repeat(64);
  resignGovernedBundle(bundle);
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  assert.throws(() => registry.install(installInput(request, bundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_BINDING_MISMATCH/);
});

test('install binds the saved server assessment partition into the dynamic job selection', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy, { assessment_partition: 'DEVELOPMENT' });
  const bundle = await sourceBundle();
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install(installInput(request, bundle));
  assert.equal(request.schema, 'storylines-ordinary-source-intake-request/1.1.0');
  assert.equal(installed.binding.assessment_partition, 'DEVELOPMENT');
  assert.equal(registry.resolve(installed.selection_key).binding.assessment_partition,
    'DEVELOPMENT');
  assert.equal(registry.resolve(installed.selection_key).execution.assessment_partition,
    'DEVELOPMENT');
});

test('policy binding is verified before the registry creates an intake path', async t => {
  const root = temporaryRoot(t);
  const requestedPolicy = installedPolicy(root, '-request');
  const activePolicy = installedPolicy(root, '-active');
  const request = intake(requestedPolicy);
  const bundle = await sourceBundle();
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: activePolicy });
  assert.throws(() => registry.install(installInput(request, bundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_BINDING_MISMATCH/);
  assert.equal(fs.existsSync(path.join(root, 'intake')), false);
});

test('journal and bundle validation finish before any intake path write', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const request = intake(policy);
  const bundle = await sourceBundle();
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  assert.throws(() => registry.install({ ...installInput(request, bundle),
    source_package_journal_id: `ordinary-source-package-journal:${'0'.repeat(64)}` }),
  /ORDINARY_SOURCE_EXECUTION_REGISTRY_INPUT_INVALID/);
  const invalidBundle = clone(bundle);
  invalidBundle.bundle_id = `local-source-bundle:${'0'.repeat(64)}`;
  assert.throws(() => registry.install(installInput(request, invalidBundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_INVALID/);
  const wrongTransaction = createOrdinarySourceIntakeRequest({ request: request.public,
    catalogue: { resolve: () => ({ ...clone(request.binding), transaction_input: {
      ...clone(request.binding.transaction_input), announced_transaction_ordinal: 1
    } }) } });
  assert.throws(() => registry.install(installInput(wrongTransaction, bundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_BINDING_MISMATCH/);
  const gappedBundle = createLocalSourceBundle({ transactionId: bundle.transaction_id,
    admissionSetId: bundle.admission_set_id, packageDocument: bundle.package_document,
    sourceUnits: bundle.source_units, orderedSection: bundle.ordered_section,
    sourceGaps: [{ code: 'SOURCE_SECTION_INCOMPLETE' }] });
  assert.throws(() => registry.install(installInput(request, gappedBundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_INVALID/);
  assert.equal(fs.existsSync(path.join(root, 'intake')), false);
});

test('transaction anchor remains distinct from the captured proxy identity', async t => {
  const root = temporaryRoot(t);
  const policy = installedPolicy(root);
  const transactionInput = { target_identity: '0000000001', transaction_anchor: {
    issuer_cik: '0000000001', accession_number: '0000000001-26-000002',
    document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 };
  const request = intake(policy, { transaction_input: transactionInput });
  const bundle = await sourceBundleWithTransaction(transactionInput);
  assert.notEqual(bundle.package_document.sec_identity.accession_number,
    transactionInput.transaction_anchor.accession_number);
  assert.notEqual(bundle.package_document.sec_identity.source_role,
    transactionInput.transaction_anchor.document_role);
  const registry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: policy });
  const installed = registry.install(installInput(request, bundle));
  assert.equal(registry.resolve(installed.selection_key).binding.source_bundle_id,
    bundle.bundle_id);
});

test('exact install retry is a no-op and conflicting immutable inputs do not overwrite it', async t => {
  const setup = await installedRegistry(t);
  const beforeRecord = fs.readFileSync(setup.recordFile);
  const beforeBundle = fs.readFileSync(setup.sourceFile);
  assert.deepEqual(setup.registry.install(installInput(setup.request, setup.bundle)), setup.installed);
  assert.deepEqual(fs.readFileSync(setup.recordFile), beforeRecord);
  assert.deepEqual(fs.readFileSync(setup.sourceFile), beforeBundle);

  const changedRequest = createOrdinarySourceIntakeRequest({ request: {
    ...setup.request.public, source_selection_key: 'different-public-source'
  }, catalogue: { resolve: () => ({ ...clone(setup.request.binding) }) } });
  assert.equal(changedRequest.ordinary_source_intake_id, setup.request.ordinary_source_intake_id);
  assert.throws(() => setup.registry.install(installInput(changedRequest, setup.bundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_CONFLICT/);
  assert.deepEqual(fs.readFileSync(setup.recordFile), beforeRecord);

  const changedBundle = await sourceBundle({ styledDivHeadings: true });
  assert.notEqual(changedBundle.bundle_id, setup.bundle.bundle_id);
  assert.throws(() => setup.registry.install(installInput(setup.request, changedBundle)),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_CONFLICT/);
  assert.deepEqual(fs.readFileSync(setup.sourceFile), beforeBundle);
});

test('resolve refuses changed record data even with a recomputed checksum', async t => {
  const setup = await installedRegistry(t);
  const record = JSON.parse(fs.readFileSync(setup.recordFile, 'utf8'));
  record.host_id = 'other-host';
  const body = clone(record);
  delete body.record_sha256;
  record.record_sha256 = crypto.createHash('sha256').update(canonicalJson(body)).digest('hex');
  fs.writeFileSync(setup.recordFile, `${canonicalJson(record)}\n`, { mode: 0o600 });
  assert.throws(() => setup.registry.resolve(setup.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);
});

test('resolve requires the exact installed host and policy', async t => {
  const setup = await installedRegistry(t);
  const otherHost = createOrdinarySourceExecutionRegistry({ directory: setup.root,
    host_id: 'other-host', installed_policy: setup.policy });
  assert.throws(() => otherHost.resolve(setup.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);
  const otherPolicy = installedPolicy(setup.root, '-replacement');
  const changedPolicy = createOrdinarySourceExecutionRegistry({ directory: setup.root,
    host_id: 'source-host', installed_policy: otherPolicy });
  assert.throws(() => changedPolicy.resolve(setup.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);
});

test('resolve binds exact private bundle bytes and refuses mode changes', async t => {
  const changed = await installedRegistry(t);
  fs.appendFileSync(changed.sourceFile, ' ');
  assert.throws(() => changed.registry.resolve(changed.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);

  const publicFile = await installedRegistry(t);
  fs.chmodSync(publicFile.sourceFile, 0o644);
  assert.throws(() => publicFile.registry.resolve(publicFile.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);
});

test('catalogue validation reuses only unchanged bundle verification and invalidates changed bytes',
  async t => {
    const setup = await installedRegistry(t);
    const originalParse = JSON.parse;
    let bundleParses = 0;
    JSON.parse = function countedParse(value, ...args) {
      if (typeof value === 'string' && value.includes('"bundle_id":"local-source-bundle:')
        && value.includes('"ordered_section":') && value.includes('"source_units":')) {
        bundleParses += 1;
      }
      return originalParse.call(this, value, ...args);
    };
    try {
      assert.equal(setup.registry.executionCatalogue.assertSelectionCatalogue(
        setup.registry.selectionCatalogue), setup.registry.selectionCatalogue);
      assert.equal(bundleParses, 0);
      const first = setup.registry.resolve(setup.selectionKey);
      first.execution.provider_options.model = 'changed-by-caller';
      assert.equal(setup.registry.resolve(setup.selectionKey).execution.provider_options.model,
        'gpt-5.4');
      assert.equal(bundleParses, 0);

      const exactBytes = fs.readFileSync(setup.sourceFile);
      const replacement = `${setup.sourceFile}.replacement`;
      fs.writeFileSync(replacement, exactBytes, { flag: 'wx', mode: 0o600 });
      fs.renameSync(replacement, setup.sourceFile);
      assert.equal(setup.registry.resolve(setup.selectionKey).binding.source_bundle_id,
        setup.bundle.bundle_id);
      assert.ok(bundleParses > 0);

      const secondRequest = intake(setup.policy,
        { request_nonce: '22222222-2222-4222-8222-222222222222' });
      const second = setup.registry.install(installInput(secondRequest, setup.bundle));
      const afterSecondInstall = bundleParses;
      assert.ok(afterSecondInstall >= 1);
      assert.deepEqual(setup.registry.selectionCatalogue.listSelections()
        .map(row => row.selection_key).sort(), [setup.selectionKey, second.selection_key].sort());
      assert.equal(bundleParses, afterSecondInstall);

      fs.appendFileSync(setup.sourceFile, ' ');
      assert.throws(() => setup.registry.resolve(setup.selectionKey),
        /ORDINARY_SOURCE_EXECUTION_REGISTRY_RECORD_INVALID/);
      assert.ok(bundleParses > afterSecondInstall);
    } finally {
      JSON.parse = originalParse;
    }
  });

test('resolve refuses intermediate symbolic links and arbitrary selection paths', async t => {
  const setup = await installedRegistry(t);
  const moved = `${setup.entryDirectory}.moved`;
  fs.renameSync(setup.entryDirectory, moved);
  fs.symlinkSync(moved, setup.entryDirectory);
  assert.throws(() => setup.registry.resolve(setup.selectionKey),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_PATH_UNSAFE/);
  assert.throws(() => setup.registry.resolve('../outside'),
    /ORDINARY_SOURCE_EXECUTION_REGISTRY_SELECTION_KEY_INVALID/);
  assert.equal(setup.registry.resolve(`intake/${'f'.repeat(64)}`), null);
});

test('installed policy is content-bound to exact executable settings and private auth directory', t => {
  const root = temporaryRoot(t);
  const first = installedPolicy(root, '-one');
  const second = installedPolicy(root, '-two', { maxInputBytes: 262145 });
  assert.notEqual(first.identity.digest, second.identity.digest);
  assert.notEqual(first.provider_settings_digest, second.provider_settings_digest);

  const changed = clone(first);
  changed.identity.digest = '0'.repeat(64);
  assert.throws(() => createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: changed }),
  /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);

  let policyGetterCalls = 0;
  const accessorPolicy = clone(first);
  const policyDigest = accessorPolicy.identity.digest;
  Object.defineProperty(accessorPolicy.identity, 'digest', { enumerable: true, get() {
    policyGetterCalls += 1;
    return policyDigest;
  } });
  assert.throws(() => createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: 'source-host', installed_policy: accessorPolicy }),
  /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  assert.equal(policyGetterCalls, 0);

  const weakened = clone(first);
  weakened.durable_invocation_identity.disabled_features.pop();
  assert.throws(() => createOrdinarySourceInstalledExecutionPolicy({
    policy_id: weakened.policy_id, version: weakened.version,
    durable_invocation_identity: weakened.durable_invocation_identity,
    provider_options: weakened.provider_options
  }), /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);

  let getterCalls = 0;
  const accessorIdentity = clone(first.durable_invocation_identity);
  Object.defineProperty(accessorIdentity, 'provider', { enumerable: true, get() {
    getterCalls += 1;
    return 'codex-cli';
  } });
  assert.throws(() => createOrdinarySourceInstalledExecutionPolicy({
    policy_id: first.policy_id, version: first.version,
    durable_invocation_identity: accessorIdentity, provider_options: first.provider_options
  }), /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
  assert.equal(getterCalls, 0);

  const binaryLink = path.join(root, 'node-link');
  fs.symlinkSync(process.execPath, binaryLink);
  const codexHome = path.join(root, 'codex-home-link-test');
  fs.mkdirSync(codexHome, { mode: 0o700 });
  assert.throws(() => createOrdinarySourceInstalledExecutionPolicy({
    policy_id: 'disclosure-process', version: '2.1.0',
    durable_invocation_identity: durableIdentity({ ...first.provider_options,
      binaryPath: binaryLink, parentEnv: { CODEX_HOME: codexHome } }),
    provider_options: { ...first.provider_options, binaryPath: binaryLink,
      parentEnv: { CODEX_HOME: codexHome } }
  }), /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);

  const realHome = path.join(root, 'real-home');
  const linkedHome = path.join(root, 'linked-home');
  fs.mkdirSync(realHome, { mode: 0o700 });
  fs.symlinkSync(realHome, linkedHome);
  assert.throws(() => createOrdinarySourceInstalledExecutionPolicy({
    policy_id: 'disclosure-process', version: '2.1.0',
    durable_invocation_identity: durableIdentity({ ...first.provider_options,
      parentEnv: { CODEX_HOME: linkedHome } }),
    provider_options: { ...first.provider_options,
      parentEnv: { CODEX_HOME: linkedHome } }
  }), /ORDINARY_SOURCE_EXECUTION_REGISTRY_POLICY_INVALID/);
});
