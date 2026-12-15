'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createBackgroundSourceFixture, defaultHtml } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinarySourceIntakeRequest } = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourceExecutionRegistry, createOrdinaryDevelopmentRoleSourceExecutionPolicy, createOrdinaryReportedOccurrenceExecutionPolicy, createOrdinaryCandidateProofExecutionPolicy } = require('../lib/server/ordinary-source-execution-registry');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisWorker } = require('../lib/storylines/ordinary-analysis-worker');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { sourceAuditExtractionContext } = require('../lib/storylines/source-audit-extraction-context');

class JobStore {
  constructor(job) {
    this.job = structuredClone(job);
    this.claimProviderUncertainAuditRetry = this.claimProviderUncertainAuditRetry.bind(this);
  }
  async ensureJob() { throw new Error('UNEXPECTED_ENQUEUE'); }
  async claimNext(input) {
    if (!['QUEUED', 'PAUSED'].includes(this.job.status)) return null;
    this.job = { ...this.job, status: 'RUNNING', version: this.job.version + 1,
      updated_at: input.claimed_at, outcome: null, claim: { claim_token: input.claim_token,
        worker_id: input.worker_id, host_id: input.host_id, provider_timeout_ms: input.provider_timeout_ms,
        claimed_at: input.claimed_at, lease_expires_at: input.lease_expires_at } };
    return structuredClone(this.job);
  }
  async readJob(id) { return id === this.job.ordinary_analysis_job_id ? structuredClone(this.job) : null; }
  async readJobByClaimToken(token) { return this.job.status === 'RUNNING' && token === this.job.claim.claim_token ? structuredClone(this.job) : null; }
  async compareAndSwapClaim(input) {
    assert.equal(input.expected_version, this.job.version);
    assert.equal(input.claim_token, this.job.claim.claim_token);
    this.job = { ...this.job, ...structuredClone(input.patch), version: this.job.version + 1 };
    return structuredClone(this.job);
  }
  async recoverNextExpired() { return null; }
  async recoverExpiredClaim() { throw new Error('NO_EXPIRED_CLAIM_IN_THIS_TEST'); }
  async claimAuditRetry() { throw new Error('EXPECTED_FINALISED_TIMEOUT_RECOVERY'); }
  async claimProviderUncertainAuditRetry(input) {
    assert.equal(input.expected_version, this.job.version);
    assert.equal(this.job.status, 'RECOVERY_REQUIRED');
    assert.deepEqual(input.expected_request, this.job.request);
    this.job = { ...this.job, status: 'RUNNING', version: this.job.version + 1,
      updated_at: input.claim.claimed_at, claim: structuredClone(input.claim), outcome: null };
    return structuredClone(this.job);
  }
}

const currentText = 'On October 6, 2026, Jane called Alex about the merger terms.';
const value = { contact_date: '2026-10-06', relative_time: null, actors: ['Jane', 'Alex'],
  contact_form: 'telephone call', subject: 'the merger terms', conditions: [], related_event_references: [] };

async function syntheticCli() {
  const fs = require('node:fs'), path = require('node:path');
  let stdin = ''; for await (const chunk of process.stdin) stdin += chunk;
  const request = JSON.parse(stdin.slice(stdin.lastIndexOf('REQUEST_JSON:') + 13));
  const root = __dirname;
  fs.appendFileSync(path.join(root, 'requests.jsonl'), JSON.stringify(request) + '\n');
  if (request.audit_batch_id && fs.existsSync(path.join(root, 'timeout-once'))) {
    fs.unlinkSync(path.join(root, 'timeout-once'));
    await new Promise(resolve => setTimeout(resolve, 60000));
  }
  const current = 'On October 6, 2026, Jane called Alex about the merger terms.';
  const value = { contact_date: '2026-10-06', relative_time: null, actors: ['Jane', 'Alex'],
    contact_form: 'telephone call', subject: 'the merger terms', conditions: [], related_event_references: [] };
  const proof=fs.existsSync(path.join(root,'proof-mode'));
  const proofText='The offer represented a 22% premium to the closing price and a 20.5% premium to the trailing VWAP and included a dividend.';
  const selected = request.source_unit?.text === current+(proof?' '+proofText:'');
  const pointers=(value,prefix='')=>value&&typeof value==='object'?Object.entries(value).flatMap(([key,v])=>pointers(v,prefix+'/'+key)):
    value===null?[]:[prefix];
  const output = request.audit_batch_id ? { audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: request.target_process_profile_binding,
    findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      field_support: (proof?pointers(candidate.value):['/contact_date', '/actors/0', '/actors/1', '/contact_form', '/subject']).map(json_pointer => ({
        json_pointer, origin: 'SAME_UNIT_CONTEXT', citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.concept_id==='contact.event'?current:proofText }] })),
      source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'The source reports this contact.',
        citations: [{ source_unit_id: candidate.source_unit_id, quotation: current }] } })), audit_proposals: [] }
    : { candidates: selected ? [{ concept_id: 'contact.event', value, quotation: 'Jane called Alex',
      field_evidence: Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }] : [],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: selected ? ['contact.event'] : [] } };
  const finalIndex = process.argv.indexOf('--output-last-message');
  if(proof&&selected&&!request.audit_batch_id)for(const invalid of [false,true]){
    const value={calculation_kind:'PREMIUM',subject:'Reported premium',inputs:[],formula:null,result_amount:invalid?'20.5':'22',result_unit:'PERCENT',
      result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],
      reported_result_text:proofText,reported_result_clause:invalid?'a 20.5% premium to the trailing VWAP':'The offer represented a 22% premium to the closing price',
      reported_comparison_text:invalid?'the trailing VWAP':'the closing price'};
    output.candidates.push({concept_id:'process.consideration_calculation',value,quotation:proofText,
      field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))});
    output.proposed_coverage.concept_ids=['contact.event','process.consideration_calculation'];
  }
  fs.writeFileSync(process.argv[finalIndex + 1], JSON.stringify(output));
  for (const row of [{ type: 'thread.started', thread_id: 'offline' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0,
      output_tokens: 1, reasoning_output_tokens: 0 } }]) process.stdout.write(JSON.stringify(row) + '\n');
}

for (const [selectionVersion,expanded,occurrence=false,processing=false,recent=false] of [['ordinary-role-source-selection/1',false],['ordinary-role-source-selection/2',false],['ordinary-role-source-selection/2',true],['ordinary-role-source-selection/2',true,true],['ordinary-role-source-selection/2',true,true,true],['ordinary-role-source-selection/2',true,true,true,true]])
for (const timeoutAudit of [false, true]) test(`development registry ${selectionVersion} expanded=${expanded} occurrence=${occurrence} processing=${processing} recent=${recent} carries exact role evidence through worker and ${timeoutAudit ? 'audit timeout recovery' : 'normal audit'}`, async t => {
  const selectedText=currentText+(processing?' The offer represented a 22% premium to the closing price and a 20.5% premium to the trailing VWAP and included a dividend.':'');
  const roleText = selectionVersion.endsWith('/1') ? 'Jane was Chief Executive Officer of Buyer.' : 'Jane was Group Managing Director of Buyer.';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-role-e2e-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'registry'), { mode: 0o700 });
  const home = path.join(root, 'auth'); fs.mkdirSync(home, { mode: 0o700 });
  const binary = path.join(root, 'synthetic-cli');
  fs.writeFileSync(binary, `#!${process.execPath}\n(${syntheticCli.toString()})().catch(error=>{console.error(error);process.exitCode=1;});\n`, { mode: 0o700 });
  if (timeoutAudit) fs.writeFileSync(path.join(root, 'timeout-once'), 'synthetic timeout');
  if(processing)fs.writeFileSync(path.join(root,'proof-mode'),'synthetic proof cases');
  const options = { model: 'gpt-5.4', reasoningEffort: 'high', binaryPath: binary,
    parentEnv: { CODEX_HOME: home }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const policy = (recent ? require('../lib/server/ordinary-source-execution-registry').createOrdinaryRecentMeetingExecutionPolicy : processing ? createOrdinaryCandidateProofExecutionPolicy : occurrence ? createOrdinaryReportedOccurrenceExecutionPolicy : createOrdinaryDevelopmentRoleSourceExecutionPolicy)({ policy_id: 'offline-role-e2e', version: '1.0.0',
    ...(processing?{candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{}),
    durable_invocation_identity: createCodexCliModelProvider(options).durableInvocationIdentity,
    provider_options: options, extraction_prompt_version: recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0', assessment_partition: 'DEVELOPMENT',
    ...(occurrence ? { extraction_profile_key: recent ? 'phase2-recent-meeting-occurrence/2.13' : 'phase2-reported-occurrence/2.10' } : {}),
    role_source_policy: { version: selectionVersion },
    ...(expanded?{source_audit_profile_key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'}:{}) });
  const roles=expanded?Array.from({length:9},(_,i)=>`Person ${i} was Group Managing Director of Buyer ${i}.`):[roleText];
  const source = await createBackgroundSourceFixture({ html: defaultHtml()
    .replace('On 3 September, Café Alpha made an initial approach.', roles.join('</p><p>'))
    .replace('The narrative continued after the page furniture.',
      `Another process discussion occurred.</p><p>The parties continued discussions.</p><p>${selectedText}${expanded?'</p><p>Further discussions occurred.</p><p>The process continued.':''}`) });
  const section = buildBackgroundSection(source);
  assert.equal(section.source_units.length, expanded?15:5);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units,
    orderedSection: section.ordered_section });
  const intake = createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'offline-source',
    source_url: 'https://www.sec.gov/Archives/edgar/data/0000000001/000000000126000001/example.htm',
    request_nonce: crypto.randomUUID() }, catalogue: { resolve: () => ({
      transaction_input: { target_identity: '0000000001', transaction_anchor: { issuer_cik: '0000000001',
        accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
      source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      source_policy: { policy_id: 'offline-source', version: '1.0.0', digest: 'a'.repeat(64) },
      execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' }) } });
  const open = () => createOrdinarySourceExecutionRegistry({ directory: path.join(root, 'registry'), host_id: 'offline-host', installed_policy: policy });
  const installed = open().install({ intake_request: intake, source_bundle: bundle,
    source_package_journal_id: contentId('ordinary-source-package-journal', { ordinary_source_intake_id: intake.ordinary_source_intake_id }) });
  const job = createOrdinaryAnalysisJob({ request: { selection_key: installed.selection_key, request_nonce: crypto.randomUUID() }, catalogue: open().selectionCatalogue });
  assert.equal(job.schema, recent ? 'storylines-ordinary-analysis-job/1.8.0' : processing ? 'storylines-ordinary-analysis-job/1.7.0' : occurrence ? 'storylines-ordinary-analysis-job/1.6.0' : 'storylines-ordinary-analysis-job/1.5.0');
  assert.equal(job.request.binding.role_source_selection.version, selectionVersion);
  if (recent) {
    const api = require('../lib/storylines/ordinary-analysis-job');
    const badBindings = [
      { ...job.request.binding, extraction_prompt_version: '1.4.0' },
      { ...job.request.binding, assessment_partition: 'EVALUATION' },
      { ...job.request.binding, role_source_selection: { ...job.request.binding.role_source_selection, version: 'ordinary-role-source-selection/1' } },
      { ...job.request.binding, source_audit_profile_identity: { ...job.request.binding.source_audit_profile_identity, digest: '0'.repeat(64) } },
      { ...job.request.binding, candidate_proof_processing: { ...policy.candidate_proof_processing, extra: true } }
    ];
    for (const key of ['candidate_proof_processing', 'role_source_selection']) {
      const missing = structuredClone(job.request.binding); delete missing[key]; badBindings.push(missing);
    }
    for (const binding of badBindings) assert.throws(() => api.createOrdinaryAnalysisJob({
      request: job.request.public, catalogue: { resolve: () => binding }
    }), /BINDING_INVALID/);
    const parent = { ...structuredClone(job), status: 'FAILED',
      outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
    const retry = api.createOrdinaryAnalysisRetryJob({ parent,
      ordinary_source_intake_id: intake.ordinary_source_intake_id, request_nonce: crypto.randomUUID() });
    assert.equal(retry.schema, job.schema);
    assert.deepEqual(retry.request.binding, job.request.binding);
    const downgraded = structuredClone(retry);
    downgraded.schema = 'storylines-ordinary-analysis-job/1.7.0';
    downgraded.request.schema = 'storylines-ordinary-analysis-job-request/1.7.0';
    downgraded.ordinary_analysis_job_id = contentId('ordinary-analysis-job', downgraded.request);
    assert.throws(() => api.assertOrdinaryAnalysisJob(downgraded), /JOB_INVALID/);
  }
  const store = new JobStore(job);
  const requests = () => fs.existsSync(path.join(root, 'requests.jsonl'))
    ? fs.readFileSync(path.join(root, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];
  const make = () => createOrdinaryAnalysisWorker({ store, catalogue: open().selectionCatalogue,
    executionCatalogue: open().executionCatalogue, hostId: 'offline-host', workerId: 'offline-worker',
    providerTimeoutMs: 10000, leaseMs: 120000, stateDirectory: path.join(root, 'worker'),
    ...(processing?{runAnalysis:async input=>{try{return await require('../lib/storylines/local-analysis-runner').runLocalStorylineAnalysis(input);}
      catch(error){t.diagnostic(error.stack);throw error;}}}:{}) });
  let result;
  for (let i = 0; i < (expanded ? 20 : 10); i++) {
    result = await make().runOneIteration();
    if (result.status !== 'PAUSED') break;
    const count = requests().length;
    assert.deepEqual(await make().runOneIteration(), result);
    assert.equal(requests().length, count);
    make().acknowledgeFinalised(result);
  }
  const execution = open().resolve(installed.selection_key).execution;
  if(processing&&result.status==='RECOVERY_REQUIRED'&&!requests().some(row=>row.audit_batch_id)){
    const status=require('../lib/storylines/local-analysis-runner').readLocalStorylineStatus({directory:execution.directory,
      sourceAuditProfile:execution.source_audit_profile,extractionPromptVersion:recent?'1.5.0':'1.4.0',candidateProofProcessing:policy.candidate_proof_processing});
    assert.fail(JSON.stringify(status));
  }
  if (timeoutAudit) {
    assert.equal(result.status, 'RECOVERY_REQUIRED', JSON.stringify(result));
    assert.equal(requests().filter(row => row.audit_batch_id).length, 1,
      'The intentional timeout must occur during audit, not during extraction startup.');
    const attempts = fs.readdirSync(path.join(execution.directory, 'cli-responses')).map(file => JSON.parse(fs.readFileSync(path.join(execution.directory, 'cli-responses', file))));
    const failed = attempts.filter(row => row.state === 'TRANSPORT_FAILED');
    assert.equal(failed.length, 1);
    result = await make().recoverTimedOutAudit({ ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      failed_attempt_id: failed[0].attempt_id, maxTotalReservedCalls: expanded?17:7 });
    const audits = requests().filter(row => row.audit_batch_id);
    assert.deepEqual(audits[0], audits[1]);
  }
  assert.equal(result.status, 'READY', JSON.stringify(result));
  const seen = requests().filter(row => !row.audit_batch_id), auditRequests = requests().filter(row => row.audit_batch_id);
  assert.equal(seen.length, expanded?15:5);
  const snapshot = createFilePhase1AStore({ directory: path.join(execution.directory, 'analysis'), readOnly: true }).getSnapshot(result.outcome.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, processing?3:1);
  if(processing){assert(snapshot.candidates.some(row=>row.reported_result_proof));
    assert(snapshot.candidates.some(row=>row.disposition==='review_queue'&&row.disposition_reason.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')));}
  const auditProfile = require('../lib/server/ordinary-analysis-profile-resolver')
    .resolveOrdinaryAnalysisProfilesForBinding(job.request.binding).sourceAuditProfile;
  const auditStore = require('../lib/storylines/phase1c-candidate-source-audit-store')
    .createFileCandidateSourceAuditStore({directory:path.join(execution.directory,'analysis'),readOnly:true});
  const comparisonInput = {analysis_snapshot:snapshot,store:auditStore,profile:auditProfile,
    ...(processing?{candidate_proof_context:require('../lib/server/saved-candidate-proof-context').loadSavedCandidateProofContext({directory:execution.directory,snapshot})}:{}),
    idempotency_key:require('../lib/storylines/local-analysis-runner').candidateSourceAuditInputKey(snapshot.analysis_snapshot_id,auditProfile),
    assessment_partition:'DEVELOPMENT'};
  const comparison = require('../lib/storylines/phase1c-candidate-source-audit-runner')
    .readCandidateSourceAuditFieldOriginComparisons(comparisonInput);
  assert.equal(comparison.audit_result.status,'ready');
  assert.equal(comparison.field_origin_comparison.completed_batch_count,1);
  assert.equal(comparison.field_origin_comparison.total_batch_count,1);
  assert.equal(comparison.field_origin_comparison.comparisons.length,1);
  assert.equal(comparison.field_origin_comparison.acceptance_effect,'NONE');
  assert.deepEqual(require('../lib/storylines/phase1c-candidate-source-audit-runner')
    .readCandidateSourceAuditFieldOriginComparisons(comparisonInput),comparison);
  assert.equal(snapshot.extraction_profile.version, recent ? '2.13.0' : occurrence ? '2.10.0' : '2.9.0');
  assert(seen.every(request => request.prompt_template.version === (recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0')));
  for (const original of section.source_units) {
    const saved = snapshot.source_units.find(unit => unit.source_unit_id === original.source_unit_id);
    assert.equal(saved.text, original.text);
    assert.equal(saved.text_sha256, original.text_sha256);
  }
  assert.deepEqual(snapshot.candidates[0].value, value);
  assert.deepEqual(sourceAuditExtractionContext(snapshot)(snapshot.candidates[0]), section.source_units.slice(0,roles.length).map(u=>u.source_unit_id));
  const units = auditRequests.at(-1).source_units;
  for(const text of roles)assert(units.some(unit=>unit.text===text));
  if(expanded){
    assert.equal(units.length,13);assert.equal(auditRequests.at(-1).source_audit_profile.limits.max_source_units_per_batch,16);
    const api=require('../lib/storylines/phase1c-candidate-source-audit');
    assert.throws(()=>api.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,
      profile:require('../lib/server/ordinary-analysis-profile-resolver').BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
      target_candidate_ids:snapshot.candidates.map(c=>c.candidate_id),rendered_prompt_byte_count:()=>1000}),/SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
  }
  assert(units.some(unit => unit.text === selectedText));
  assert.equal(auditRequests.at(-1).candidates.find(row=>row.concept_id==='contact.event').evidence.quotation, 'Jane called Alex');
  assert.equal(auditRequests.length, timeoutAudit ? 2 : 1);
  const requestCount = requests().length;
  assert.deepEqual(await make().runOneIteration(), result);
  assert.equal(requests().length, requestCount);
  for (const [index, request] of seen.entries()) {
    const delivered = request.section_context?.prior_source_evidence?.sources || [];
    assert.equal(delivered.some(row => row.evidence?.source_unit_id === section.source_units[0].source_unit_id), index > 0, JSON.stringify(delivered));
    assert(delivered.every(row => section.source_units.findIndex(unit => unit.source_unit_id === row.evidence?.source_unit_id) < index));
  }
  if(occurrence&&!recent){
    const profiles=require('../lib/server/ordinary-analysis-profile-resolver').resolveOrdinaryAnalysisProfilesForBinding(job.request.binding);
    const packages=require('../lib/server/ordinary-analysis-result-package'),outputDirectory=path.join(root,'private-result');
    const receipt=await packages.prepareOrdinaryAnalysisResultPackage({job:store.job,sourceDirectory:execution.directory,outputDirectory,...profiles});
    assert.equal(receipt.schema,'storylines-ordinary-analysis-result-package/'+(processing?'1.3.0':'1.2.0'));
    const fullRun=JSON.parse(fs.readFileSync(path.join(outputDirectory,'analysis/registered-full-run.json')));
    assert.equal(Object.keys(fullRun.unit_results).length,section.source_units.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outputDirectory,'analysis/registered-snapshot.json'))),snapshot);
    const reopened=await packages.reopenOrdinaryAnalysisResultPackage({job:store.job,directory:outputDirectory,receipt,...profiles});
    assert.equal(reopened.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(requests().length,requestCount);
  }
});
