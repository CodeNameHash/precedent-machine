const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runLocalStorylineAnalysis, readLocalStorylineStatus } = require('../lib/storylines/local-analysis-runner');
const { CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createLocalSourceBundle, loadLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { BID_EXTRACTION_PROFILE, ORDERED_SECTION_EXTRACTION_PROFILE,
  createFilePhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { argumentsFrom, main } = require('../scripts/run-local-storyline-analysis');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { migratePhase1AStore } = require('../scripts/migrate-phase1a-store');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');

const profile = { ...ORDERED_SECTION_EXTRACTION_PROFILE, profile_id: 'local-runner-test',
  concepts: { 'test.fact': { required_value_fields: ['label'] } } };

test('persistent source selection survives local cold status and zero-call reopen; omitted or changed selection refuses', async t => {
  const { directory, bundle } = await setup(t);
  const extractionProfile = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
  const unit = bundle.source_units[0];
  const selection = { version: require('../lib/storylines/persistent-source-evidence').VERSION,
    sources: [{ transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, unit[k]])) }] };
  const requests = [];
  const provider = createModelProvider({ provider: 'offline', model: 'none', complete: async request => {
    requests.push(request); return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const input = { directory, extractionProfile, extractionPromptVersion: '1.3.0', persistentSourceEvidence: selection, provider };
  const result = await runLocalStorylineAnalysis(input);
  assert.equal(result.status, 'ready');
  const saved = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const run = saved.getRun(result.analysis_run_id);
  const { contentId } = require('../lib/storylines/phase0-analysis');
  const identity = { source_bundle_id: bundle.bundle_id, extraction_profile: extractionProfile,
    extraction_prompt_version: '1.3.0', persistent_source_evidence: selection };
  assert.equal(run.idempotency_key, contentId('local-analysis-input', identity));
  const absent = { ...identity }; delete absent.persistent_source_evidence;
  assert.notEqual(run.idempotency_key, contentId('local-analysis-input', absent));
  assert(requests.length > 1);
  assert.equal(requests[0].section_context.prior_source_evidence, undefined);
  assert.equal(requests.at(-1).section_context.prior_source_evidence.sources[0].evidence.quotation, unit.text);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].status, 'ready');
  const count = provider.callCount;
  assert.equal((await runLocalStorylineAnalysis(input)).analysis_snapshot_id, result.analysis_snapshot_id);
  assert.equal(provider.callCount, count);
  await assert.rejects(runLocalStorylineAnalysis({ ...input, persistentSourceEvidence: undefined }), /SELECTION_CONFLICT/);
  const changed = structuredClone(selection); changed.sources[0].text_sha256 = '0'.repeat(64);
  await assert.rejects(runLocalStorylineAnalysis({ ...input, persistentSourceEvidence: changed }), /SELECTION_CONFLICT/);
  assert.equal(provider.callCount, count);
  assert.deepEqual(argumentsFrom(['--persistent-source-evidence', '/selection.json']), { 'persistent-source-evidence': '/selection.json' });
});

test('extraction-only boundary leaves source audit pending and normal resume still audits', async t => {
  const { directory } = await setup(t);
  const extractionProfile = require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
  const emptyProvider = () => createModelProvider({ provider: 'offline-test', model: 'empty',
    complete: async () => ({ candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile,
    provider: emptyProvider(), stopBeforeSourceAudit: true });
  assert.equal(result.status, 'partial');
  assert.equal(result.analysis_status, 'ready');
  assert.equal(result.source_audit_pending, true);
  assert.equal(fs.existsSync(path.join(directory, 'analysis', 'candidate-source-audit.json')), false);
  const cold = readLocalStorylineStatus({ directory }).runs[0];
  assert.equal(cold.saved_status, 'ready');
  assert.equal(cold.status, 'partial');
  assert.equal(cold.source_audit_pending, true);
  const resumed = await runLocalStorylineAnalysis({ directory, extractionProfile, provider: emptyProvider() });
  assert.equal(resumed.source_audit.status, 'ready');
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile,
    provider: emptyProvider(), stopBeforeSourceAudit: 'yes' }), /LOCAL_RUN_AUDIT_STOP_INVALID/);
});

for (const extractionProfile of [require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE,
  require('../lib/storylines/phase2-reported-calculation-profile').REPORTED_CALCULATION_PROCESS_PROFILE,
  require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
  require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE])
for (const extractionPromptVersion of ['1.2.0', '1.3.0', '1.4.0']) test(`process ${extractionProfile.version} ${extractionPromptVersion} new run selects concept-fit audit and cold reopens without calls`, async t => {
  const { directory } = await setup(t);
  const emptyProvider = () => createModelProvider({ provider: 'offline-test', model: 'empty',
    complete: async request => {
      assert.equal(request.prompt_template.version, extractionPromptVersion);
      assert.deepEqual(request.extraction_profile, extractionProfile);
      return { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile,
    extractionPromptVersion, provider: emptyProvider() });
  assert.equal(result.status, 'ready');
  assert.equal(result.source_audit.status, 'ready');
  const saved = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  assert.deepEqual(saved.getSnapshot(result.analysis_snapshot_id).extraction_profile, extractionProfile);
  const replay = emptyProvider();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile,
    extractionPromptVersion, provider: replay });
  assert.equal(reopened.source_audit.audit_run_id, result.source_audit.audit_run_id);
  assert.equal(replay.callCount, 0);
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile,
    extractionPromptVersion, sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
    provider: replay }), /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
});

test('currency prompt survives local cold status and reopens without transport',async t=>{
  const {directory}=await setup(t),requests=[];
  const result=await runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion:'1.3.0',
    provider:provider(request=>requests.push(request))});
  assert.equal(result.status,'ready');assert(requests.length>0);
  assert(requests.every(request=>request.prompt_template.version==='1.3.0'));
  assert.equal(readLocalStorylineStatus({directory,extractionPromptVersion:'1.3.0'}).runs[0].extraction_prompt_version,'1.3.0');
  const replay=provider();
  const reopened=await runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion:'1.3.0',provider:replay});
  assert.equal(reopened.analysis_snapshot_id,result.analysis_snapshot_id);assert.equal(replay.callCount,0);
  assert.throws(()=>readLocalStorylineStatus({directory,extractionPromptVersion:'1.2.0'}),/PROMPT_SELECTION_CONFLICT/);
  await assert.rejects(runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion:'1.2.0',provider:replay}),/PROMPT_SELECTION_CONFLICT/);
  assert.equal(replay.callCount,0);
});

test('explicit prompt selection reaches new requests and survives cold status and zero-call reopen', async t => {
  const {directory,bundle}=await setup(t,{governed:true}),requests=[];
  const result=await runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion:'1.2.0',
    provider:provider(request=>requests.push(request))});
  assert.equal(result.status,'ready');assert(requests.length>0);
  assert(requests.every(request=>request.prompt_template.version==='1.2.0'));
  const legacyDirectory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'storylines-local-prompt-legacy-')));
  t.after(()=>fs.rmSync(legacyDirectory,{recursive:true,force:true}));
  saveLocalSourceBundle({directory:legacyDirectory,bundle});const legacyRequests=[];
  await runLocalStorylineAnalysis({directory:legacyDirectory,extractionProfile:profile,provider:provider(request=>legacyRequests.push(request))});
  assert.deepEqual(requests[0],require('../lib/storylines/phase1a-field-support-prompt').reviseSectionFieldSupportRequest(legacyRequests[0]).request);
  const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const run=store.getRun(result.analysis_run_id);
  assert.equal(run.extraction_prompt_version,'1.2.0');
  assert.equal(run.extraction_prompt_start_input.extraction_prompt_version,'1.2.0');
  assert.equal(readLocalStorylineStatus({directory}).runs[0].analysis_run_id,result.analysis_run_id);
  assert.equal(readLocalStorylineStatus({directory}).runs[0].extraction_prompt_version,'1.2.0');
  assert.equal(readLocalStorylineStatus({directory,extractionPromptVersion:'1.2.0'}).runs[0].analysis_run_id,result.analysis_run_id);
  const replay=provider();const reopened=await runLocalStorylineAnalysis({directory,extractionProfile:profile,
    extractionPromptVersion:'1.2.0',provider:replay});
  assert.equal(reopened.analysis_snapshot_id,result.analysis_snapshot_id);assert.equal(replay.callCount,0);
  const before=fs.readFileSync(path.join(directory,'analysis/phase1a-analysis.json'));
  await assert.rejects(runLocalStorylineAnalysis({directory,extractionProfile:profile,provider:replay}),/PROMPT_SELECTION_CONFLICT/);
  assert.equal(replay.callCount,0);assert.deepEqual(fs.readFileSync(path.join(directory,'analysis/phase1a-analysis.json')),before);
});

test('omitted prompt retains original identity and an existing directory cannot silently opt in', async t => {
  const {directory,bundle}=await setup(t),requests=[];
  const result=await runLocalStorylineAnalysis({directory,extractionProfile:profile,provider:provider(request=>requests.push(request))});
  const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const run=store.getRun(result.analysis_run_id),{contentId}=require('../lib/storylines/phase0-analysis');
  assert.equal(Object.hasOwn(run,'extraction_prompt_version'),false);
  assert.equal(Object.hasOwn(readLocalStorylineStatus({directory}).runs[0],'extraction_prompt_version'),false);
  assert.throws(()=>readLocalStorylineStatus({directory,extractionPromptVersion:'1.2.0'}),/PROMPT_SELECTION_CONFLICT/);
  assert.equal(run.idempotency_key,contentId('local-analysis-input',{source_bundle_id:bundle.bundle_id,extraction_profile:profile}));
  assert(requests.every(request=>request.prompt_template.version==='1.0.0'));
  const calls=provider(),before=fs.readFileSync(path.join(directory,'analysis/phase1a-analysis.json'));
  await assert.rejects(runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion:'1.2.0',provider:calls}),/PROMPT_SELECTION_CONFLICT/);
  assert.equal(calls.callCount,0);assert.deepEqual(fs.readFileSync(path.join(directory,'analysis/phase1a-analysis.json')),before);
  const selected=require('../lib/storylines/phase1a-field-support-prompt').reviseSectionFieldSupportRequest(requests[0]).request;
  assert.equal(selected.prompt_template.version,'1.2.0');assert.notEqual(selected.request_digest,requests[0].request_digest);
});

test('invalid local prompt selectors fail before provider or analysis-store creation', async t => {
  const {directory}=await setup(t),calls=provider();
  for(const extractionPromptVersion of ['1.0.0','9',null,{},[]]){
    await assert.rejects(runLocalStorylineAnalysis({directory,extractionProfile:profile,extractionPromptVersion,provider:calls}),/PROMPT_VERSION_INVALID/);
    assert.throws(()=>readLocalStorylineStatus({directory,extractionPromptVersion}),/PROMPT_VERSION_INVALID/);
  }
  assert.equal(calls.callCount,0);assert.equal(fs.existsSync(path.join(directory,'analysis')),false);
});

test('cold status refuses orphan prompt metadata on a legacy run', async t => {
  for(const patch of [{extraction_prompt_binding:'injected'},{extraction_prompt_start_input:{}}]){
    const {directory}=await setup(t);
    const result=await runLocalStorylineAnalysis({directory,extractionProfile:profile,provider:provider()});
    const store=createFilePhase1AStore({directory:path.join(directory,'analysis')});
    store.updateRun(result.analysis_run_id,'ready',patch);
    assert.throws(()=>readLocalStorylineStatus({directory}),/STATUS_SCOPE_MISMATCH/);
  }
});

test('status refuses an explicit incompatible audit on ready non-process and partial process runs', async t => {
  for (const [extractionProfile, budget, expected] of [
    [profile, Infinity, /LOCAL_RUN_AUDIT_PROFILE_REQUIRES_PROCESS/],
    [PHASE2_PROCESS_PROFILE, 1, /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/]
  ]) {
    const { directory } = await setup(t);
    const result = await runLocalStorylineAnalysis({ directory, extractionProfile,
      provider: provider(), maxModelCalls: budget });
    assert.equal(result.status, budget === Infinity ? 'ready' : 'partial');
    const file = path.join(directory, 'analysis/phase1a-analysis.json');
    const before = fs.readFileSync(file);
    assert.throws(() => readLocalStorylineStatus({ directory,
      sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }), expected);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.equal(fs.existsSync(path.join(directory, 'analysis/candidate-source-audit.json')), false);
  }
});

async function setup(t, { storeFormat, governed = false, sourceGaps = [] } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const packageDocument = [...fixture.core.store.documents.values()][0];
  const role = packageDocument.sec_identity.source_role;
  const governedSourceDescriptor = governed
    ? createOrdinaryGovernedSourceDescriptor({ scope: {
      ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
      request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
      admission_set_id: fixture.admissionSetId,
      source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
      expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
      status: 'SOURCE_SCOPE_SATISFIED'
    }, packageDocument, sourceUnits: section.source_units,
    orderedSection: section.ordered_section }) : undefined;
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section,
    sourceGaps,
    ...(governed ? { governedSourceDescriptor } : {}) });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-local-runner-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  if (storeFormat) createFilePhase1AStore({ directory: path.join(directory, 'analysis'), format: storeFormat });
  return { directory, bundle, fixture, packageDocument, section };
}

test('governed source identity survives the run, saved snapshot and cold status read', async t => {
  const { directory, bundle } = await setup(t, { governed: true });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: provider() });
  assert.equal(result.status, 'ready');
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true });
  const run = store.getRun(result.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.deepEqual(run.governed_source_descriptor, bundle.governed_source_descriptor);
  assert.deepEqual(snapshot.governed_source_descriptor, bundle.governed_source_descriptor);
  assert.equal(snapshot.governed_source_descriptor.source_limits.whole_filing_complete, false);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].analysis_run_id,
    result.analysis_run_id);
  const replay = provider();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: replay });
  assert.equal(reopened.analysis_snapshot_id, result.analysis_snapshot_id);
  assert.equal(replay.callCount, 0);
});

test('Phase1A refuses an unbound descriptor mode and contradictory admitted gaps', async t => {
  const gap = { code: 'MISSING_REQUIRED_SOURCE_ROLE', source_role: 'MERGER_AGREEMENT' };
  const { directory, bundle, fixture, packageDocument, section }
    = await setup(t, { sourceGaps: [gap] });
  const role = packageDocument.sec_identity.source_role;
  const descriptor = createOrdinaryGovernedSourceDescriptor({ scope: {
    ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
    request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
    expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
    status: 'SOURCE_SCOPE_SATISFIED'
  }, packageDocument, sourceUnits: section.source_units,
  orderedSection: section.ordered_section });
  const { sourceCore } = loadLocalSourceBundle({ directory });
  const base = { transaction_id: bundle.transaction_id,
    admission_set_id: bundle.admission_set_id, idempotency_key: 'governed-hostile',
    governed_source_descriptor: descriptor };
  const nonOrdered = createPhase1AAnalysis({ sourceCore, provider: provider() });
  await assert.rejects(nonOrdered.startStorylineAnalysis({ ...base,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id }),
  /GOVERNED_SOURCE_DESCRIPTOR_REQUIRES_ORDERED_SECTION/);
  const ordered = createPhase1AAnalysis({ sourceCore, provider: provider(),
    extractionProfile: profile });
  await assert.rejects(ordered.startStorylineAnalysis({ ...base,
    extraction_profile_id: profile.profile_id, ordered_section: bundle.ordered_section }),
  /SOURCE_GAPS_MISMATCH/);
});

function provider(before = async () => {}) {
  return createModelProvider({ provider: 'offline-test', model: 'fixture', complete: async request => {
    await before(request);
    return { candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['test.fact'] } };
  } });
}

function processAndAuditProvider({ failAudit = false } = {}) {
  return createModelProvider({ provider: 'offline-test', model: 'process-audit-fixture', parameters: {
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose === 'candidate-source-audit') {
      if (failAudit) throw new Error('SOURCE_AUDIT_FIXTURE_FAILURE');
      return { audit_batch_id: request.audit_batch_id, findings: request.candidates.map(candidate => ({
        candidate_id: candidate.candidate_id,
        field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] }],
        source_findings: []
      })), audit_proposals: [] };
    }
    assert.equal(request.purpose, 'source-unit-extraction');
    return { candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['test.fact'] } };
  } });
}

function auditOutput(request) {
  return { audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: request.target_process_profile_binding,
    findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
        citations: [{ source_unit_id: candidate.source_unit_id,
          quotation: candidate.evidence.quotation }] }],
      source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'The passage states the fact.',
        citations: [{ source_unit_id: candidate.source_unit_id,
          quotation: candidate.evidence.quotation }] } })), audit_proposals: [] };
}

function reconnectJsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-local-audit-recovery' },
    { type: 'turn.started' },
    { type: 'error', message: 'Reconnecting... 2/5 (request timed out)' },
    { type: 'error', message: 'Reconnecting... 3/5 (request timed out)' },
    { type: 'error', message: 'Reconnecting... 4/5 (request timed out)' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

function localRecoveryProvider({ journal, transport, parserVersion, responseParser }) {
  const extraction = processAndAuditProvider();
  const cli = createCodexCliModelProvider({ journal, binaryPath: process.execPath,
    model: 'local-audit-recovery', reasoningEffort: 'medium', transport,
    ...(parserVersion ? { parserVersion } : {}), ...(responseParser ? { responseParser } : {}),
    nativeFinalReader: async (_file, _maximum, result) => {
      if (!result.stdout) return { state: 'MISSING', text: null };
      const message = result.stdout.split('\n').filter(Boolean).map(JSON.parse)
        .find(row => row.type === 'item.completed' && row.item?.type === 'agent_message');
      return { state: 'PRESENT', text: message.item.text };
    } });
  return { ...cli, async complete(request) {
    return request.purpose === 'candidate-source-audit'
      ? cli.complete(request) : extraction.complete(request);
  } };
}

test('process reading and grouped source audit share one call budget and resume without repeating completed work', async t => {
  const { directory, bundle } = await setup(t);
  const firstProvider = processAndAuditProvider();
  const first = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: firstProvider, maxModelCalls: bundle.source_units.length });
  assert.equal(first.analysis_status, 'ready');
  assert.equal(first.status, 'partial');
  assert.equal(first.paused, true);
  assert.equal(first.source_audit.status, 'partial');
  assert.equal(first.source_audit.completed_batches, 0);
  assert.equal(first.provider_requests_started, bundle.source_units.length);
  const file = path.join(directory, 'analysis/phase1a-analysis.json');
  const originalAnalysis = fs.readFileSync(file);
  const secondProvider = processAndAuditProvider();
  const second = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: secondProvider });
  assert.equal(second.status, 'ready');
  assert.equal(second.source_audit.target_scope, 'ORIGINAL_CANDIDATE_PROPOSALS');
  assert.equal(second.source_audit.completed_batches, second.source_audit.total_batches);
  assert.equal(secondProvider.callCount, second.source_audit.total_batches);
  assert.ok(secondProvider.callCount < bundle.source_units.length);
  assert.deepEqual(fs.readFileSync(file), originalAnalysis);
  assert.equal(Object.hasOwn(second.source_audit, 'audit'), false);
  const thirdProvider = processAndAuditProvider();
  const third = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: thirdProvider });
  assert.equal(third.source_audit.candidate_source_audit_id, second.source_audit.candidate_source_audit_id);
  assert.equal(thirdProvider.callCount, 0);
});

test('an audit failure remains separate from ready source reading and cannot silently retry', async t => {
  const { directory } = await setup(t);
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: processAndAuditProvider({ failAudit: true }) });
  assert.equal(result.status, 'partial');
  assert.equal(result.analysis_status, 'ready');
  assert.equal(result.source_audit.status, 'failed');
  assert.equal(result.paused, false);
  const retry = processAndAuditProvider();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: retry });
  assert.equal(reopened.source_audit.failure.code, 'SOURCE_AUDIT_FIXTURE_FAILURE');
  assert.equal(retry.callCount, 0);
});

test('local run passes one received-response recovery through without starting the next audit batch', async t => {
  const { directory } = await setup(t);
  const sourceAuditProfile = { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    limits: { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.limits, max_candidates_per_batch: 1 } };
  const responses = path.join(directory, 'cli-responses');
  fs.mkdirSync(responses, { mode: 0o700 });
  const journal = createFileCodexCliResponseJournal({ directory: responses });
  let transports = 0;
  const refusing = localRecoveryProvider({ journal,
    parserVersion: 'storylines-codex-cli-jsonl/1.0.0',
    responseParser: () => { throw new Error('CODEX_CLI_TURN_FAILED'); },
    transport: async input => {
      transports += 1;
      const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
      return { exitCode: 0, exitSignal: null, stderr: '',
        stdout: reconnectJsonl(auditOutput(request)) };
    } });
  const failed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile, provider: refusing });
  assert.equal(failed.analysis_status, 'ready');
  assert.equal(failed.source_audit.status, 'failed');
  assert.equal(transports, 1);
  const [saved] = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8')));

  const current = localRecoveryProvider({ journal, transport: async () => {
    transports += 1;
    throw new Error('TRANSPORT_FORBIDDEN');
  } });
  const recovered = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile, provider: current, maxModelCalls: 1,
    sourceAuditRecovery: { journal, received_attempt_id: saved.attempt_id } });
  assert.equal(recovered.analysis_status, 'ready');
  assert.equal(recovered.source_audit.status, 'partial');
  assert.equal(recovered.source_audit.completed_batches, 1);
  assert.ok(recovered.source_audit.total_batches > 1);
  assert.equal(recovered.source_audit.pause_reason, 'RECOVERY_BATCH_COMPLETED');
  assert.equal(recovered.paused, true);
  assert.equal(recovered.provider_requests_started, 0);
  assert.equal(transports, 1);
  assert.equal(current.liveCallCount, 0);
});

test('local run pauses after one explicit timeout retry without starting the next audit batch', async t => {
  const { directory } = await setup(t);
  const sourceAuditProfile = { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    limits: { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.limits,
      max_candidates_per_batch: 1 } };
  const responses = path.join(directory, 'cli-responses');
  fs.mkdirSync(responses, { mode: 0o700 });
  let transports = 0;
  const firstJournal = createFileCodexCliResponseJournal({ directory: responses });
  const timedOut = localRecoveryProvider({ journal: firstJournal, transport: async () => {
    transports += 1;
    const error = new Error('CODEX_CLI_TIMEOUT');
    error.transportResult = { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' };
    throw error;
  } });
  const failed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile, provider: timedOut });
  assert.equal(failed.source_audit.status, 'failed');
  const [attempt] = fs.readdirSync(responses).map(name => JSON.parse(
    fs.readFileSync(path.join(responses, name), 'utf8')));
  const retryJournal = createFileCodexCliResponseJournal({ directory: responses,
    retryFailedAttemptId: attempt.attempt_id });
  const retry = localRecoveryProvider({ journal: retryJournal, transport: async input => {
    transports += 1;
    const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
    return { exitCode: 0, exitSignal: null, stderr: '',
      stdout: reconnectJsonl(auditOutput(request)) };
  } });
  const recovered = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile, provider: retry,
    maxModelCalls: 1, sourceAuditRecovery: { journal: retryJournal,
      failed_attempt_id: attempt.attempt_id } });
  assert.equal(recovered.source_audit.status, 'partial');
  assert.equal(recovered.source_audit.completed_batches, 1);
  assert.ok(recovered.source_audit.total_batches > 1);
  assert.equal(recovered.source_audit.pause_reason, 'RECOVERY_BATCH_COMPLETED');
  assert.equal(recovered.paused, true);
  assert.equal(recovered.provider_requests_started, 1);
  assert.equal(transports, 2);
});

test('explicit audit selection keeps extraction and prior audits unchanged', async t => {
  const { directory } = await setup(t);
  const original = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: processAndAuditProvider() });
  const analysisPath = path.join(directory, 'analysis/phase1a-analysis.json');
  const analysisBytes = fs.readFileSync(analysisPath);
  const requests = [];
  const selectedProvider = processAndAuditProvider();
  const selected = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE,
    sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
    provider: { complete(request) { requests.push(request); return selectedProvider.complete(request); } } });
  assert.equal(selected.status, 'ready');
  assert.equal(selected.analysis_run_id, original.analysis_run_id);
  assert.equal(selected.analysis_snapshot_id, original.analysis_snapshot_id);
  assert.notEqual(selected.source_audit.audit_run_id, original.source_audit.audit_run_id);
  assert.ok(requests.length > 0);
  assert.ok(requests.every(request => request.purpose === 'candidate-source-audit'
    && request.source_audit_profile.contract_version === CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE.contract_version));
  assert.deepEqual(fs.readFileSync(analysisPath), analysisBytes);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].source_audit.audit_run_id,
    original.source_audit.audit_run_id);
  assert.equal(readLocalStorylineStatus({ directory,
    sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }).runs[0].source_audit.audit_run_id,
  selected.source_audit.audit_run_id);
  const auditPath = path.join(directory, 'analysis/candidate-source-audit.json');
  const auditBytes = fs.readFileSync(auditPath);
  const replay = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
    provider: { complete() { assert.fail('replay must not call a model'); } } });
  assert.equal(replay.source_audit.candidate_source_audit_id, selected.source_audit.candidate_source_audit_id);
  assert.deepEqual(fs.readFileSync(auditPath), auditBytes);
});

test('invalid audit selection fails before creating a lock or analysis store', async t => {
  const { directory } = await setup(t);
  const before = fs.readdirSync(directory).sort();
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    sourceAuditProfile: { ...CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE, version: 'unknown' },
    provider: provider() }), /SOURCE_AUDIT_PROFILE_VERSION_UNSUPPORTED/);
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE, provider: provider() }),
  /LOCAL_RUN_AUDIT_PROFILE_REQUIRES_PROCESS/);
  assert.deepEqual(fs.readdirSync(directory).sort(), before);
});

test('local run reads the full saved section and resumes after a bounded pause without repeating completed calls', async t => {
  const { directory, bundle } = await setup(t);
  const firstProvider = provider();
  const first = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: firstProvider, maxModelCalls: 1 });
  assert.equal(first.paused, true);
  assert.equal(first.completed_source_units, 1);
  assert.equal(first.provider_requests_started, 1);
  assert.equal(first.live_calls, null);
  assert.equal(first.replayed_calls, null);
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
  const secondProvider = provider();
  const completed = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: secondProvider });
  assert.equal(completed.status, 'ready');
  assert.equal(completed.analysis_run_id, first.analysis_run_id);
  assert.equal(completed.source_bundle_id, bundle.bundle_id);
  assert.equal(completed.completed_source_units, bundle.source_units.length);
  assert.equal(secondProvider.callCount, bundle.source_units.length - 1);
  const finalProvider = provider();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: finalProvider });
  assert.equal(reopened.analysis_snapshot_id, completed.analysis_snapshot_id);
  assert.equal(finalProvider.callCount, 0);
});

test('a migrated partial run cold-reopens and pauses before the next call', async t => {
  const { directory } = await setup(t, { storeFormat: 'legacy-v1' });
  const first = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: provider(), maxModelCalls: 1 });
  const analysisDirectory = path.join(directory, 'analysis');
  const originalSnapshot = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true })
    .getSnapshot(first.analysis_snapshot_id);
  assert.equal(migratePhase1AStore({ directory: analysisDirectory }).status, 'migrated');
  let calls = 0;
  const abort = new AbortController();
  abort.abort();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    signal: abort.signal, provider: { async complete() { calls += 1; throw new Error('MUST_NOT_RUN'); } } });
  const store = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
  assert.equal(calls, 0);
  assert.equal(reopened.paused, true);
  assert.equal(reopened.completed_source_units, 1);
  assert.deepEqual(store.getSnapshot(first.analysis_snapshot_id), originalSnapshot);
});

test('local run excludes a second writer while the first model call is active', async t => {
  const { directory } = await setup(t);
  let release;
  let began;
  const active = new Promise(resolve => { began = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const first = runLocalStorylineAnalysis({ directory, extractionProfile: profile, maxModelCalls: 1,
    provider: provider(async () => { began(); await hold; }) });
  await active;
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider() }), /LOCAL_RUN_LOCK_EXISTS/);
  release();
  await first;
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
});

test('runner and status resolve an ancestor alias but refuse a symlinked source directory', async t => {
  const { directory } = await setup(t);
  const aliases = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-run-aliases-')));
  t.after(() => fs.rmSync(aliases, { recursive: true, force: true }));
  const parentAlias = path.join(aliases, 'parent');
  fs.symlinkSync(path.dirname(directory), parentAlias);
  const throughParent = path.join(parentAlias, path.basename(directory));
  assert.notEqual(throughParent, fs.realpathSync(throughParent));
  const result = await runLocalStorylineAnalysis({ directory: throughParent,
    extractionProfile: profile, provider: provider(async () => {
      await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile,
        provider: provider(), maxModelCalls: 1 }), /LOCAL_RUN_LOCK_EXISTS/);
    }), maxModelCalls: 1 });
  assert.equal(result.status, 'partial');
  assert.deepEqual(readLocalStorylineStatus({ directory: throughParent }),
    readLocalStorylineStatus({ directory }));
  const directAlias = path.join(aliases, 'direct');
  fs.symlinkSync(directory, directAlias);
  await assert.rejects(runLocalStorylineAnalysis({ directory: directAlias,
    extractionProfile: profile, provider: provider(), maxModelCalls: 1 }), /LOCAL_RUN_LOCK_UNSAFE/);
  assert.throws(() => readLocalStorylineStatus({ directory: directAlias }), /LOCAL_RUN_LOCK_UNSAFE/);
});

test('SIGKILL after a journal reservation releases ownership but restart makes no transport', async t => {
  const { directory } = await setup(t);
  const modulePath = path.resolve(__dirname, '../lib/storylines/local-analysis-runner.js');
  const providerPath = path.resolve(__dirname, '../lib/storylines/codex-cli-model-provider.js');
  const journalPath = path.resolve(__dirname, '../lib/storylines/codex-cli-response-journal.js');
  const child = spawnSync(process.execPath, ['-e', `
    const {runLocalStorylineAnalysis}=require(${JSON.stringify(modulePath)});
    const {createCodexCliModelProvider}=require(${JSON.stringify(providerPath)});
    const {createFileCodexCliResponseJournal}=require(${JSON.stringify(journalPath)});
    const profile=${JSON.stringify(profile)};
    const journal=createFileCodexCliResponseJournal({directory:process.argv[1]+'/cli-responses'});
    const provider=createCodexCliModelProvider({journal,binaryPath:process.execPath,
      model:'lock-recovery',reasoningEffort:'medium',transport:async()=>{
        process.kill(process.pid,'SIGKILL');}});
    runLocalStorylineAnalysis({directory:process.argv[1],extractionProfile:profile,
      provider});
  `, directory], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
  assert.equal(readLocalStorylineStatus({ directory }).writer_lock_present, false);
  const journalDirectory = path.join(directory, 'cli-responses');
  const before = fs.readdirSync(journalDirectory).map(name => [name,
    fs.readFileSync(path.join(journalDirectory, name))]);
  let transportCalls = 0;
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  const reopenedProvider = createCodexCliModelProvider({ journal, binaryPath: process.execPath,
    model: 'lock-recovery', reasoningEffort: 'medium', transport: async () => {
      transportCalls += 1;
      throw new Error('MUST_NOT_TRANSPORT');
    } });
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: reopenedProvider }), /LOCAL_RUN_INTERRUPTED_PROCESS_REQUIRES_RECOVERY/);
  assert.equal(transportCalls, 0);
  assert.deepEqual(fs.readdirSync(journalDirectory).map(name => [name,
    fs.readFileSync(path.join(journalDirectory, name))]), before);
});

test('progress display errors cannot discard a completed model response', async t => {
  const { directory, bundle } = await setup(t);
  const calls = provider();
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: calls,
    onProgress: () => { throw new Error('display failed'); } });
  assert.equal(result.status, 'ready');
  assert.equal(calls.callCount, bundle.source_units.length);
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(),
    onProgress: async () => { throw new Error('async display failed'); } });
  assert.equal(reopened.analysis_snapshot_id, result.analysis_snapshot_id);
});

test('an interrupted running process is not silently retried', async t => {
  const { directory } = await setup(t);
  const paused = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(), maxModelCalls: 1 });
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  store.updateRun(paused.analysis_run_id, 'partial', { status: 'running' });
  const calls = provider();
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: calls }), /REQUIRES_RECOVERY/);
  assert.equal(calls.callCount, 0);
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
});

test('local command refuses unknown arguments and source preparation cannot overwrite a directory', async t => {
  assert.deepEqual(argumentsFrom(['--directory', '/tmp/example', '--max-model-calls', '2']),
    { directory: '/tmp/example', 'max-model-calls': '2' });
  assert.throws(() => argumentsFrom(['--directory']), /Missing value/);
  assert.throws(() => argumentsFrom(['--unsafe']), /Unknown option/);
  const { directory, bundle } = await setup(t);
  await assert.rejects(main(['--directory', directory, '--prepare-metsera']), /existing source is never replaced/);
  const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  assert.equal(loadLocalSourceBundle({ directory }).bundle.bundle_id, bundle.bundle_id);
});

test('async progress rejection is contained and a signalled model abort is a managed pause', async t => {
  const { directory } = await setup(t);
  const signal = new AbortController();
  const aborting = provider(async () => { signal.abort(); throw new Error('CODEX_CLI_ABORTED'); });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: aborting,
    signal: signal.signal, onProgress: async () => { throw new Error('async display failure'); } });
  assert.equal(result.paused, true);
  assert.equal(result.status, 'partial');
  await new Promise(resolve => setImmediate(resolve));
});

test('corrupt lock metadata cannot replace the analysis result or authorise deleting the lock', async t => {
  const { directory } = await setup(t);
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(),
    onProgress: () => fs.writeFileSync(path.join(directory, 'local-analysis.lock'), 'corrupt') });
  assert.equal(result.status, 'ready');
  assert.equal(fs.readFileSync(path.join(directory, 'local-analysis.lock'), 'utf8'), 'corrupt');
});
