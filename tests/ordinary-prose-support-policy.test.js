'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const registry = require('../lib/server/ordinary-source-execution-registry');
const profiles = require('../lib/server/ordinary-analysis-profile-resolver');
const jobs = require('../lib/storylines/ordinary-analysis-job');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE: auditProfile } = require('../lib/storylines/phase1c-candidate-source-audit');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: extractionProfile } = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
const { ordinaryAnalysisProfileIdentity } = require('../lib/storylines/ordinary-analysis-worker');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function policyInput(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prose-policy-binding-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binary = path.join(root, 'synthetic'), auth = path.join(root, 'auth');
  fs.writeFileSync(binary, '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  fs.mkdirSync(auth, { mode: 0o700 });
  fs.writeFileSync(path.join(auth, 'auth.json'), '{}', { mode: 0o600 });
  const provider_options = { model: 'synthetic', reasoningEffort: 'medium', binaryPath: binary,
    parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536,
    parserVersion: registry.DEVELOPMENT_PARSER_VERSION };
  return { policy_id: 'prose-support-test', version: '1', provider_options,
    durable_invocation_identity: require('../lib/storylines/codex-cli-model-provider')
      .createCodexCliModelProvider(provider_options).durableInvocationIdentity,
    extraction_profile_key: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY, extraction_prompt_version: '1.5.0',
    assessment_partition: 'DEVELOPMENT', role_source_policy: { version: 'ordinary-role-source-selection/2' },
    source_audit_profile_key: registry.PROSE_SUPPORT_AUDIT_KEY,
    candidate_proof_processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } };
}
test('explicit prose policy and job bind only the new exact DEVELOPMENT pair', t => {
  const input = policyInput(t), next = registry.createOrdinaryProseSupportExecutionPolicy(input);
  const oldInput = { ...input, source_audit_profile_key: registry.SIXTEEN_SOURCE_AUDIT_KEY };
  const old = registry.createOrdinaryMeetingOwnerContextExecutionPolicy(oldInput);
  assert.equal(next.schema, registry.PROSE_SUPPORT_DEVELOPMENT_POLICY_SCHEMA);
  assert.deepEqual(next.source_audit_profile_identity, ordinaryAnalysisProfileIdentity(auditProfile));
  assert.deepEqual(registry.createOrdinaryMeetingOwnerContextExecutionPolicy(oldInput), old);
  assert.deepEqual(profiles.resolveOrdinaryAnalysisProfiles({ extractionProfileKey: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY,
    sourceAuditProfileKey: registry.PROSE_SUPPORT_AUDIT_KEY, assessmentPartition: 'DEVELOPMENT' }),
  { extractionProfile, sourceAuditProfile: auditProfile });
  assert.equal(profiles.resolveOrdinaryAnalysisProfiles({ extractionProfileKey: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY,
    sourceAuditProfileKey: registry.PROSE_SUPPORT_AUDIT_KEY, assessmentPartition: 'EVALUATION' }), null);
  for (const change of [
    value => { value.assessment_partition = 'EVALUATION'; },
    value => { value.source_audit_profile_key = registry.SIXTEEN_SOURCE_AUDIT_KEY; },
    value => { value.extraction_prompt_version = '1.4.0'; },
    value => { value.extraction_profile_key = registry.RECENT_MEETING_PROFILE_KEY; },
    value => { value.provider_options.parserVersion = 'storylines-codex-cli-jsonl/1.1.0'; }
  ]) {
    const changed = structuredClone(input); change(changed);
    assert.throws(() => registry.createOrdinaryProseSupportExecutionPolicy(changed), /POLICY_INVALID/);
  }
  const binding = { host_id: 'test', source_bundle_id: 'local-source-bundle:' + 'a'.repeat(64),
    extraction_profile_identity: next.extraction_profile_identity, source_audit_profile_identity: next.source_audit_profile_identity,
    runner_version: next.runner_version, provider_settings_digest: next.provider_settings_digest,
    extraction_prompt_version: '1.5.0', assessment_partition: 'DEVELOPMENT',
    candidate_proof_processing: input.candidate_proof_processing,
    role_source_selection: { version: 'ordinary-role-source-selection/2',
      selection_id: 'role-source-retrieval:' + 'b'.repeat(64), persistent_source_evidence: null } };
  const create = value => jobs.createOrdinaryAnalysisJob({ request: { selection_key: 'test', request_nonce: crypto.randomUUID() },
    catalogue: { resolve: () => value } });
  const job = create(binding);
  assert.equal(job.schema, jobs.JOB_SCHEMA_V1_10);
  for (const change of [
    value => { value.source_audit_profile_identity.digest = 'c'.repeat(64); },
    value => { value.extraction_prompt_version = '1.4.0'; },
    value => { value.assessment_partition = 'EVALUATION'; },
    value => { value.extraction_profile_identity.version = '2.13.0'; }
  ]) {
    const changed = structuredClone(binding); change(changed);
    assert.throws(() => create(changed), /BINDING_INVALID/);
  }
  const downgraded = structuredClone(job);
  downgraded.schema = jobs.JOB_SCHEMA_V1_9; downgraded.request.schema = jobs.REQUEST_SCHEMA_V1_9;
  downgraded.ordinary_analysis_job_id = contentId('ordinary-analysis-job', downgraded.request);
  assert.throws(() => jobs.assertOrdinaryAnalysisJob(downgraded), /JOB_INVALID/);
  assert.equal(create({ ...binding, source_audit_profile_identity: old.source_audit_profile_identity }).schema, jobs.JOB_SCHEMA_V1_9);
  const { durable_invocation_identity, ...config } = input;
  const runtime = require('../lib/server/ordinary-source-worker-runtime');
  fs.mkdirSync(path.join(path.dirname(input.provider_options.binaryPath), 'registry'), { mode: 0o700 });
  const options = { env: { STORYLINES_SOURCE_EXECUTION_POLICY_JSON: JSON.stringify(config),
    STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]',
    STORYLINES_SOURCE_EXECUTION_REGISTRY_DIR: path.join(path.dirname(input.provider_options.binaryPath), 'registry'),
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'local' },
    catalogueFactory: () => ({ listSelections: () => [{ source_selection_key: 'source' }],
      resolve: () => ({ assessment_partition: 'DEVELOPMENT', execution_policy: next.identity }) }),
    registryFactory: args => {
      assert.deepEqual(args.installed_policy, next);
      return registry.createOrdinarySourceExecutionRegistry(args);
    } };
  assert(runtime.createOrdinarySourceRecoveryCatalogues(options).executionCatalogue);
});

test('explicit local ordinary choice cold-resumes through actual worker and audit with original producer records', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-prose-policy-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fixture = require('./helpers/background-section-structure-fixture');
  const source = await fixture.createBackgroundSourceFixture({ html: fixture.defaultHtml().replace(
    '<p>The board met and discussed several paths.</p>',
    '<p>The board met and discussed several paths.</p><p>The advisers discussed alternatives.</p><p>The directors reviewed the process.</p><p>The parties continued discussions.</p>') });
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundle = require('../lib/storylines/local-source-bundle').createLocalSourceBundle({
    transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const sourceDirectory = path.join(root, 'source');
  require('../lib/storylines/local-source-bundle').saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'synthetic-cli'), calls = path.join(root, 'calls.jsonl');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs');(async()=>{let text='';for await(const chunk of process.stdin)text+=chunk;
const request=JSON.parse(text.slice(text.lastIndexOf('REQUEST_JSON:')+13));
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({request,prompt:text})+'\\n');
const pointers=(value,prefix='')=>value==null?[]:typeof value!=='object'||['CANDIDATE','PRIOR_CONTEXT','SOURCE_ANCHOR'].includes(value.kind)?[prefix||'/']:Object.entries(value).flatMap(([key,item])=>pointers(item,prefix+'/'+key.replaceAll('~','~0').replaceAll('/','~1')));
const value=request.source_unit?{contact_date:null,relative_time:null,actors:['The parties'],contact_form:null,subject:request.source_unit.text,conditions:[],related_event_references:[]}:null;
const candidates=value?[{concept_id:'contact.event',value,quotation:request.source_unit.text,field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}]:[];
const output=request.purpose==='candidate-source-audit'?{audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
findings:request.candidates.map(candidate=>({candidate_id:candidate.candidate_id,field_support:pointers(candidate.value).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]})),source_findings:[],concept_fit:{state:'UNCERTAIN',reason:'Synthetic test only, no semantic conclusion.',citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]}})),audit_proposals:[]}:
{candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:['contact.event']}};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
for(const row of [{type:'thread.started',thread_id:'offline'},{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])console.log(JSON.stringify(row));})();
`, { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
  for (const choice of [
    { executionProfile: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY, sourceAuditProfile: registry.SIXTEEN_SOURCE_AUDIT_KEY },
    { executionProfile: 'phase2-recent-meeting-occurrence/2.13', sourceAuditProfile: registry.PROSE_SUPPORT_AUDIT_KEY }
  ]) await assert.rejects(harness.prepare(choice), /EXPLICIT_AUDIT_PROFILE_INVALID/);
  const prepared = await harness.prepare({ directory: path.join(root, 'run'), sourceDirectory,
    executionProfile: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY, sourceAuditProfile: registry.PROSE_SUPPORT_AUDIT_KEY,
    sourceAdmission: { transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic', version: '1', digest: 'a'.repeat(64) }, assessment_partition: 'DEVELOPMENT' },
    providerOptions: { model: 'synthetic-no-model', reasoningEffort: 'medium', binaryPath: binary,
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 },
    providerTimeoutMs: 5000, leaseMs: 120000 });
  const copied = require(path.join(prepared.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const initial = await copied.verify(prepared.directory, prepared.frozen_sha256);
  assert.equal(initial.config.schema, 'local-ordinary-development/3');
  assert.equal(initial.job.schema, jobs.JOB_SCHEMA_V1_10);
  let batch = await copied.execute(prepared.directory, prepared.frozen_sha256, 1), n = 1;
  assert.equal(batch.result.status, 'PAUSED');
  while (batch.result.status !== 'READY' && n < 5) {
    assert.equal(batch.result.status, 'PAUSED', JSON.stringify(batch));
    const prior = sha(fs.readFileSync(path.join(prepared.directory, 'batches', String(n), 'result.json')));
    batch = await copied.execute(prepared.directory, prepared.frozen_sha256, ++n, prior);
  }
  assert.equal(batch.result.status, 'READY', JSON.stringify(batch));
  const logged = fs.readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  const audits = logged.filter(row => row.request.purpose === 'candidate-source-audit');
  assert(audits.length > 0);
  for (const row of audits) {
    assert.deepEqual(row.request.source_audit_profile, auditProfile);
    assert.equal(row.request.prompt.prompt_id, 'storylines-candidate-source-audit-prose-support');
    assert.match(row.prompt, /Every assertion must be supported/);
  }
  const final = await copied.verify(prepared.directory, prepared.frozen_sha256);
  const execution = final.catalogues.resolve(final.config.selection_key).execution;
  const status = await require(path.join(prepared.runtime, 'lib/storylines/local-analysis-runner'))
    .readLocalStorylineStatus({ directory: execution.directory, extractionProfile, sourceAuditProfile: auditProfile,
      candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } });
  assert.equal(status.runs[0].status, 'ready');
  const before = fs.readFileSync(calls);
  const store = require(path.join(prepared.runtime, 'lib/storylines/phase1a-store'))
    .createFilePhase1AStore({ directory: path.join(execution.directory, 'analysis'), readOnly: true });
  const result = await require(path.join(prepared.runtime, 'lib/server/phase1c-saved-source-audit'))
    .readSavedCandidateSourceAudit({ directory: execution.directory,
      sourceAuditProfile: auditProfile, snapshot: store.getSnapshot(final.job.outcome.analysis_snapshot_id) });
  assert.equal(result.status, 'ready');
  assert(fs.readFileSync(calls).equals(before));
  const parent = { ...structuredClone(final.job), status: 'FAILED',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  const retry = jobs.createOrdinaryAnalysisRetryJob({ parent,
    ordinary_source_intake_id: 'ordinary-source-intake:' + final.config.selection_key.slice('intake/'.length),
    request_nonce: crypto.randomUUID() });
  assert.equal(retry.schema, jobs.JOB_SCHEMA_V1_10);
  assert.throws(() => require('../lib/storylines/ordinary-analysis-pre-audit-checkpoint')
    .prepareCompletedExtractionCheckpoint({ directory: execution.directory, parent, retry,
      binding: parent.request.binding, verifiedSourceBundleId: parent.request.binding.source_bundle_id,
      verifiedStatus: status }), /ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED/);
  assert(fs.readFileSync(calls).equals(before));
});
