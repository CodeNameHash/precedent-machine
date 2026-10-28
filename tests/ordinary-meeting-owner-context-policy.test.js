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
const request=JSON.parse(input.slice(input.indexOf('REQUEST_JSON:')+'REQUEST_JSON:'.length));
const candidates=[];
const add=(concept_id,value,quotation)=>candidates.push({concept_id,value,quotation,
field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))});
if(request.sequence_index===0)add('meeting.occurrence',{meeting_date:'May 12, 2021',meeting_label:'Board meeting'},request.source_unit.text);
if(request.sequence_index===1){
const quote='On May 13, 2021, the Board met.';
add('meeting.occurrence',{meeting_date:'May 13, 2021',meeting_label:'Board meeting'},quote);
const prior=request.section_context.candidates.find(c=>c.concept_id==='meeting.occurrence'&&c.value.meeting_date==='May 12, 2021');
add('process.material_event',{actors:['Board'],conditions:[],description:'The Board discussed the prior day’s meeting.',event_date:'May 13, 2021',
meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:quote},occurrence_scope:'MEETING_DETAIL',
proposal_response_category:null,proposal_response_stated_reason:null,related_event_references:[{kind:'PRIOR_CONTEXT',
candidate_id:prior.candidate_id,concept_id:prior.concept_id,evidence_span_id:prior.evidence_span_id}],relative_time:null,
subject:'Discussion of the prior meeting'},request.source_unit.text);
candidates.at(-1).field_evidence.related_event_references={origin:'PRIOR_CONTEXT',evidence_span_ids:[prior.evidence_span_id]};
}
const output=JSON.stringify({candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[...new Set(candidates.map(c=>c.concept_id))]}});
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
    provider_options: options, extraction_profile_key: registry.MEETING_OWNER_CONTEXT_PROFILE_KEY,
    extraction_prompt_version: '1.5.0', assessment_partition: 'DEVELOPMENT',
    role_source_policy: { version: 'ordinary-role-source-selection/2' },
    source_audit_profile_key: registry.SIXTEEN_SOURCE_AUDIT_KEY,
    candidate_proof_processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } };
  return { root, input };
}
test('explicit parser policy preserves old identity and refuses unknown, downgraded and function settings', t => {
  const { root, input } = fixture(t);
  const oldInput = { ...input, extraction_profile_key: registry.RECENT_MEETING_PROFILE_KEY, provider_options: { ...input.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION } };
  const old = registry.createOrdinaryRecentMeetingParserExecutionPolicy(oldInput);
  const nextInput = { ...input, provider_options: { ...input.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION } };
  const next = registry.createOrdinaryMeetingOwnerContextExecutionPolicy(nextInput);
  assert.equal(next.schema, registry.MEETING_OWNER_CONTEXT_DEVELOPMENT_POLICY_SCHEMA);
  assert.equal(next.provider_settings_digest, old.provider_settings_digest);
  assert.notEqual(next.identity.digest, old.identity.digest);
  assert.deepEqual(registry.createOrdinaryRecentMeetingParserExecutionPolicy(oldInput), old);
  assert.deepEqual({ ...next, schema: old.schema, provider_options: old.provider_options,
    provider_settings_digest: old.provider_settings_digest, identity: old.identity,
    extraction_profile_key: old.extraction_profile_key, extraction_profile_identity: old.extraction_profile_identity }, old);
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
    assert.throws(() => registry.createOrdinaryMeetingOwnerContextExecutionPolicy(changed), /POLICY_INVALID/);
  }
  const downgraded = structuredClone(next); downgraded.schema = old.schema;
  const { identity, ...body } = downgraded;
  downgraded.identity = { ...identity, digest: contentId('ordinary-source-installed-execution-policy', body).split(':')[1] };
  assert.throws(() => registry.createOrdinarySourceExecutionRegistry({
    directory: path.join(root, 'registry'), host_id: 'local', installed_policy: downgraded }), /POLICY_INVALID/);
});
test('policy registry and real worker resolve the known startup parser with durable accepted evidence', async t => {
  const { root, input } = fixture(t);
  const policy = registry.createOrdinaryMeetingOwnerContextExecutionPolicy({
    ...input, provider_options: { ...input.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION } });
  const source = await require('./helpers/background-section-structure-fixture').createBackgroundSourceFixture({
    html: require('./helpers/background-section-structure-fixture').defaultHtml()
      .replace('On 3 September, Café Alpha made an initial approach.', 'On May 12, 2021, the Board met.')
      .replace('The board met and discussed several paths.', 'On May 13, 2021, the Board met. The Board discussed the prior day’s meeting.')
  });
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
  assert.equal(job.schema, 'storylines-ordinary-analysis-job/1.9.0');
  const jobApi = require('../lib/storylines/ordinary-analysis-job');
  for (const version of ['1.8.0', '1.7.0']) {
    const changed = structuredClone(job);
    changed.schema = `storylines-ordinary-analysis-job/${version}`;
    changed.request.schema = `storylines-ordinary-analysis-job-request/${version}`;
    changed.ordinary_analysis_job_id = contentId('ordinary-analysis-job', changed.request);
    assert.throws(() => jobApi.assertOrdinaryAnalysisJob(changed), /JOB_INVALID/);
  }
  const checkpoint = require('../lib/storylines/ordinary-analysis-pre-audit-checkpoint');
  assert.equal(checkpoint.completedExtractionCheckpointVersion(job.request.binding), checkpoint.OWNER_CONTEXT_VERSION);
  assert.equal(checkpoint.completedExtractionCheckpointVersion({
    extraction_profile_identity: { contract_version: 'storylines-process-extraction/2.13.0' }
  }), checkpoint.RECENT_VERSION);
  const execution = open().resolve(installed.selection_key).execution;
  assert.equal(workerApi.ordinaryAnalysisRuntimeProviderOptions(execution).responseParser, cli.parseCodexJsonLinesV1_2);
  assert.equal(job.request.binding.provider_settings_digest, policy.provider_settings_digest);
  const changedExecution = structuredClone(execution);
  changedExecution.extraction_profile.meeting_detail_version = '1.0.0';
  assert.throws(() => workerApi.ordinaryAnalysisRuntimeProviderOptions(changedExecution), /PARSER_POLICY_INVALID/);
  for (const parserVersion of [undefined, 'storylines-codex-cli-jsonl/1.1.0', 'unknown']) {
    assert.throws(() => workerApi.ordinaryAnalysisRuntimeProviderOptions({
      ...execution, provider_options: { ...execution.provider_options, parserVersion }
    }), /PARSER_POLICY_INVALID/);
  }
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
  make().acknowledgeFinalised(result);
  const second = await make().runOneIteration();
  assert.equal(second.status, 'PAUSED', JSON.stringify(second));
  const coldStore = require('../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(execution.directory, 'analysis'), readOnly: true });
  const resumed = coldStore.listRuns()[0];
  assert.equal(resumed.completed_source_unit_ids.length, 2);
  const all = Object.values(resumed.unit_results).flatMap(row => row.candidates);
  const detail = all.find(c => c.concept_id === 'process.material_event');
  const prior = all.find(c => c.concept_id === 'meeting.occurrence' && c.value.meeting_date === 'May 12, 2021');
  const owner = all.find(c => c.concept_id === 'meeting.occurrence' && c.value.meeting_date === 'May 13, 2021');
  assert.equal(detail.disposition, 'resolved');
  assert.equal(detail.value.meeting_reference.concept_id, 'meeting.occurrence');
  assert.equal(detail.value.meeting_reference.evidence_span_id, owner.evidence.evidence_span_id);
  assert.equal(detail.value.related_event_references[0].candidate_id, prior.candidate_id);
  assert.notEqual(owner.candidate_id, prior.candidate_id);
  assert.deepEqual(await make().runOneIteration(), second);
});
test('cold runtime configuration rebuilds the exact parser policy and refuses parser downgrade', t => {
  const { root, input } = fixture(t);
  const { durable_invocation_identity, ...config } = input;
  config.provider_options = { ...config.provider_options, parserVersion: registry.DEVELOPMENT_PARSER_VERSION };
  const policy = registry.createOrdinaryMeetingOwnerContextExecutionPolicy({ ...config, durable_invocation_identity });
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

test('job1.9 full snapshot and cold package preserve dedicated owner and historical meeting context', async t => {
  const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: extractionProfile }
    = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
  const { DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE: sourceAuditProfile }
    = require('../lib/server/ordinary-analysis-profile-resolver');
  const priorText = 'On May 12, 2021, the Board met.';
  const ownerText = 'On May 13, 2021, the Board met.';
  const detailText = `${ownerText} The Board discussed the prior day’s meeting.`;
  const proposal = (concept_id, value, quotation) => ({ concept_id, value, quotation,
    field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) });
  const saved = await require('./helpers/ordinary-analysis-result-fixture').createOrdinaryAnalysisResultFixture(t, {
    extractionProfile, sourceAuditProfile, extractionPromptVersion: '1.5.0',
    assessmentPartition: 'DEVELOPMENT', roleSourceSelection: true,
    roleSourceSelectionVersion: 'ordinary-role-source-selection/2',
    candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' },
    sourceText: `${priorText}</p><p>${detailText}`,
    extractionCandidateFactory: request => {
      if (request.source_unit.text === priorText) return [proposal('meeting.occurrence',
        { meeting_date: 'May 12, 2021', meeting_label: 'Board meeting' }, priorText)];
      if (request.source_unit.text !== detailText) return [];
      const prior = request.section_context.candidates.find(c => c.concept_id === 'meeting.occurrence');
      assert(prior);
      const detail = proposal('process.material_event', {
        actors: ['Board'], conditions: [], description: 'The Board discussed the prior day’s meeting.',
        event_date: 'May 13, 2021',
        meeting_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence', quotation: ownerText },
        occurrence_scope: 'MEETING_DETAIL', proposal_response_category: null,
        proposal_response_stated_reason: null, related_event_references: [{ kind: 'PRIOR_CONTEXT',
          candidate_id: prior.candidate_id, concept_id: prior.concept_id, evidence_span_id: prior.evidence_span_id }],
        relative_time: null, subject: 'Discussion of the prior meeting'
      }, detailText);
      detail.field_evidence.related_event_references = { origin: 'PRIOR_CONTEXT',
        evidence_span_ids: [prior.evidence_span_id] };
      return [proposal('meeting.occurrence', { meeting_date: 'May 13, 2021', meeting_label: 'Board meeting' }, ownerText), detail];
    }
  });
  assert.equal(saved.job.schema, 'storylines-ordinary-analysis-job/1.9.0');
  const api = require('../lib/server/ordinary-analysis-result-package');
  const directory = path.join(saved.root, 'owner-package');
  const receipt = await api.prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory, extractionProfile, sourceAuditProfile });
  assert.equal(receipt.schema, 'storylines-ordinary-analysis-result-package/1.5.0');
  const calls = saved.provider.callCount;
  const opened = await api.reopenOrdinaryAnalysisResultPackageWithArtifact({
    job: saved.job, directory, receipt, extractionProfile, sourceAuditProfile });
  const candidates = opened.verified_artifact.snapshot.candidates;
  const detail = candidates.find(c => c.concept_id === 'process.material_event');
  const prior = candidates.find(c => c.value.meeting_date === 'May 12, 2021');
  const owner = candidates.find(c => c.value.meeting_date === 'May 13, 2021');
  assert.equal(detail.value.related_event_references[0].candidate_id, prior.candidate_id);
  assert.equal(detail.value.meeting_reference.evidence_span_id, owner.evidence.evidence_span_id);
  assert.equal(detail.disposition, 'resolved');
  assert.equal(saved.provider.callCount, calls);
  for (const schema of ['storylines-ordinary-analysis-result-package/1.4.0',
    'storylines-ordinary-analysis-result-package/1.3.0']) {
    const { receipt_id, ...body } = { ...receipt, schema };
    const altered = { ...body, receipt_id: contentId('ordinary-analysis-result-package-receipt', body) };
    await assert.rejects(api.reopenOrdinaryAnalysisResultPackage({
      job: saved.job, directory, receipt: altered, extractionProfile, sourceAuditProfile
    }), /RESULT_PACKAGE_JOB_MISMATCH/);
  }
  const review = require('../lib/storylines/ordinary-selected-review-batch');
  const batch = review.prepareSelectedReviewBatch({ snapshot: opened.verified_artifact.snapshot,
    job: saved.job, receipt, audit: opened.verified_artifact.audit, draft: opened.verified_artifact.projection,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', selected_candidate_ids: [detail.candidate_id],
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'offline-reviewer',
    created_at: '2026-10-20T12:00:00.000Z' });
  assert.equal(batch.schema, 'storylines-ordinary-selected-review-batch/1.5.0');
  const changed = structuredClone(batch);
  changed.schema = 'storylines-ordinary-selected-review-batch/1.4.0';
  const { selected_review_batch_id, request_fingerprint, created_at, ...fingerprint } = changed;
  changed.request_fingerprint = contentId('ordinary-selected-review-request', fingerprint);
  const { selected_review_batch_id: omitted, ...body } = changed;
  changed.selected_review_batch_id = contentId('ordinary-selected-review-batch', body);
  assert.throws(() => review.assertSelectedReviewBatch(changed, opened.verified_artifact.snapshot), /INVALID/);
  const facts = await require('../lib/server/saved-combined-fact-account').readSavedCombinedFactAccount({
    directory, read_scope: { analysis_run_id: saved.job.outcome.analysis_run_id },
    reviewStore: { readByStorylineReleaseId: async () => null } });
  assert(facts.meeting_owner_policy_proof);
  assert(facts.records.some(row => row.record_ref.record_id === detail.candidate_id));
  const source_account = require('../lib/client/ordinary-chronological-account')
    .projectOrdinaryChronologicalAccount(opened.verified_artifact.projection);
  const prepared = require('../lib/server/combined-event-preparation').prepareCombinedEvents({
    fact_account: facts, source_account });
  assert.equal(prepared.event_account.events.length, 2);
});
