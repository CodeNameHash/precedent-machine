const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { readLocalStorylineStatus, runLocalStorylineAnalysis }
  = require('../lib/storylines/local-analysis-runner');
const { runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { SOURCES, oneDocumentBundle, writeCombinedFixture }
  = require('./helpers/combined-local-source-fixture');
const { createOrdinarySourceIntakeDriver }
  = require('../lib/server/ordinary-source-intake-driver');

const workerModule = require('../lib/storylines/ordinary-analysis-worker');
const { LOCAL_ANALYSIS_RUNNER_VERSION, createOrdinaryAnalysisWorker,
  ordinaryAnalysisProfileIdentity, ordinaryAnalysisProviderSettingsDigest,
  isHistoricalParserBinding } = workerModule;

test('ordinary worker module exposes the bounded one-iteration boundary', () => {
  assert.equal(typeof createOrdinaryAnalysisWorker, 'function');
  assert.equal(typeof ordinaryAnalysisProfileIdentity, 'function');
  assert.equal(typeof ordinaryAnalysisProviderSettingsDigest, 'function');
  const invocation = { provider: 'codex-cli', requested_model: 'model' };
  const options = { model: 'model' };
  const historical = ordinaryAnalysisProviderSettingsDigest(invocation,
    { ...options, parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
  assert.equal(isHistoricalParserBinding(historical, invocation, options), true);
  assert.equal(isHistoricalParserBinding(historical, invocation,
    { ...options, parserVersion: 'storylines-codex-cli-jsonl/1.2.0' }), false);
  assert.equal(isHistoricalParserBinding(historical, invocation,
    { ...options, responseParser() {} }), false);
});

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function reseal(state) {
  const { record_sha256: omitted, ...body } = state;
  return { ...body, record_sha256: require('node:crypto').createHash('sha256')
    .update(JSON.stringify(stable(body))).digest('hex') };
}

class MemoryJobStore {
  constructor(job) { this.job = clone(job); this.claimCalls = 0; this.tokenReads = 0; }
  async ensureJob() { throw new Error('unused'); }
  async claimNext(input) {
    this.claimCalls += 1;
    if (!['QUEUED', 'PAUSED'].includes(this.job.status)) return null;
    this.job = { ...this.job, status: 'RUNNING', version: this.job.version + 1, updated_at: input.claimed_at,
      claim: { claim_token: input.claim_token, worker_id: input.worker_id, host_id: input.host_id,
        provider_timeout_ms: input.provider_timeout_ms, claimed_at: input.claimed_at,
        lease_expires_at: input.lease_expires_at }, outcome: null };
    return clone(this.job);
  }
  async readJob(id) { return this.job.ordinary_analysis_job_id === id ? clone(this.job) : null; }
  async readJobByClaimToken(token) {
    this.tokenReads += 1;
    return this.job.status === 'RUNNING' && this.job.claim.claim_token === token ? clone(this.job) : null;
  }
  async compareAndSwapClaim(input) {
    if (this.job.version !== input.expected_version || this.job.claim?.claim_token !== input.claim_token) {
      throw new Error('STALE');
    }
    this.job = { ...this.job, ...clone(input.patch), version: this.job.version + 1 };
    return clone(this.job);
  }
  async recoverNextExpired() { return null; }
}

function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-fixture' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

async function setup(t, { transport, afterStage, afterClaim, changedBinding = {},
  providerOptions = {}, extractionProfile = DISCLOSURE_PROCESS_PROFILE,
  sourceAuditProfile = PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
  assessmentPartition = null, combinedFixture = null, extractionPromptVersion,
  roleSourceSelection = false, roleSourceSelectionVersion, candidateProofProcessing, sourceText } = {}) {
  const fixture = await createBackgroundSourceFixture(sourceText ? {html:require('./helpers/background-section-structure-fixture')
    .defaultHtml().replace('The board met and discussed several paths.',sourceText)} : {});
  const section = buildBackgroundSection(fixture);
  const bundle = combinedFixture?.primary.bundle || createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const directory = path.join(parent, 'analysis-input');
  const combined = combinedFixture
    ? await writeCombinedFixture(directory, combinedFixture.primary, combinedFixture.prior) : null;
  if (!combinedFixture) saveLocalSourceBundle({ directory, bundle });
  const role = roleSourceSelection ? require('../lib/storylines/ordinary-role-source-selection')
    .deriveOrdinaryRoleSourceSelection({directory,extractionProfile,extractionPromptVersion,assessmentPartition,
      ...(roleSourceSelectionVersion ? {selectionVersion:roleSourceSelectionVersion} : {})}).binding : null;
  const stateDirectory = path.join(parent, 'worker-state');
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const options = { binaryPath: '/bin/false', parentEnv: { HOME: parent },
    transportIdentity: 'offline-test-transport/1.0.0',
    nativeFinalReaderIdentity: 'offline-test-native-final/1.0.0',
    transport: transport || (async () => ({ exitCode: 0, exitSignal: null,
      stdout: jsonl(output), stderr: '' })),
    nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }),
    ...providerOptions };
  const identity = createCodexCliModelProvider(options).durableInvocationIdentity;
  const binding = { host_id: 'test-host', source_bundle_id: bundle.bundle_id,
    ...(combined ? { combined_source_bundle_id: combined.combined_source_bundle_id } : {}),
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(extractionProfile),
    source_audit_profile_identity: ordinaryAnalysisProfileIdentity(sourceAuditProfile),
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
    provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(identity, options),
    ...(assessmentPartition === null ? {} : { assessment_partition: assessmentPartition }),
    ...(extractionPromptVersion === undefined ? {} : { extraction_prompt_version: extractionPromptVersion }),
    ...(role ? {role_source_selection:role} : {}),
    ...(candidateProofProcessing ? {candidate_proof_processing:candidateProofProcessing} : {}),
    ...changedBinding };
  const catalogue = { resolve: () => clone(binding) };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue,
  clock: () => '2026-09-06T12:00:00.000Z' });
  const store = new MemoryJobStore(queued);
  const execution = { directory, extraction_profile: extractionProfile,
    source_audit_profile: sourceAuditProfile,
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION, durable_invocation_identity: clone(identity),
    provider_options: options,
    ...(assessmentPartition === null ? {} : { assessment_partition: assessmentPartition }),
    ...(extractionPromptVersion === undefined ? {} : { extraction_prompt_version: extractionPromptVersion }),
    ...(role ? {role_source_selection:role} : {}),
    ...(candidateProofProcessing ? {candidate_proof_processing:candidateProofProcessing} : {}) };
  const make = overrides => createOrdinaryAnalysisWorker({ store, catalogue,
    executionCatalogue: { resolve: () => execution }, hostId: 'test-host', workerId: 'worker-one',
    providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory,
    clock: () => '2026-09-06T12:00:01.000Z',
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    afterStage, afterClaim, ...overrides });
  return { bundle, combined, directory, execution, identity, make, parent, stateDirectory, store };
}

for (const promptVersion of ['1.2.0', '1.3.0']) test('selected prompt reaches the local runner and refuses a changed execution: '+promptVersion, async t => {
  let transports = 0;
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT', extractionPromptVersion: promptVersion,
    transport: async () => { transports += 1; assert.fail('this test must remain offline'); } });
  let runners = 0;
  const worker = fixture.make({ runAnalysis: async input => {
    runners += 1; assert.equal(input.extractionPromptVersion, promptVersion);
    return { status: 'partial', analysis_status: 'partial', paused: true,
      completed_source_units: 0, total_source_units: fixture.bundle.source_units.length,
      interrupted_call_requires_recovery: false };
  } });
  const result = await worker.runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(runners, 1); assert.equal(transports, 0);
  const drift = await setup(t, { assessmentPartition: 'DEVELOPMENT', extractionPromptVersion: promptVersion,
    transport: async () => { transports += 1; assert.fail('must refuse before transport'); } });
  drift.execution.extraction_prompt_version = promptVersion === '1.2.0' ? '1.3.0' : '1.2.0';
  const refused = await drift.make().runOneIteration();
  assert.equal(refused.status, 'FAILED');
  assert.equal(refused.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('development role selection reaches normal runner and cold status refuses changed evidence',async t=>{
 for(const sourceText of ['Jane was Chief Executive Officer.','Representatives met.']){
  const options={assessmentPartition:'DEVELOPMENT',extractionPromptVersion:'1.3.0',roleSourceSelection:true,sourceText,
   extractionProfile:require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,sourceAuditProfile:PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE};
  const fixture=await setup(t,options);let runners=0;
  const expected=fixture.execution.role_source_selection.persistent_source_evidence;
  const result=await fixture.make({runAnalysis:async input=>{runners++;assert.deepEqual(input.persistentSourceEvidence,expected===null?undefined:expected);assert.equal(Object.hasOwn(input,'persistentSourceEvidence'),expected!==null);return {status:'partial',analysis_status:'partial',paused:true,completed_source_units:0,total_source_units:fixture.bundle.source_units.length,interrupted_call_requires_recovery:false};}}).runOneIteration();
  assert.equal(result.status,'PAUSED');assert.equal(runners,1);
  const drift=await setup(t,options);const refused=await drift.make({readStatus:()=>({writer_lock_present:false,runs:[{saved_status:'ready',status:'ready',extraction_prompt_version:'1.3.0',persistent_source_evidence:{version:'forged'}}]}),runAnalysis:()=>assert.fail('changed cold selection must not run')}).runOneIteration();
  assert.equal(refused.status,'RECOVERY_REQUIRED');
 }
});

test('new role-source retry refuses historical-parser compatibility',async t=>{
 const fixture=await setup(t,{assessmentPartition:'DEVELOPMENT',extractionPromptVersion:'1.3.0',roleSourceSelection:true,
  extractionProfile:require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,sourceAuditProfile:PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE});
 const job=fixture.store.job;job.request.public.retry_of_job_id='ordinary-analysis-job:'+'a'.repeat(64);
 job.request.binding.provider_settings_digest=ordinaryAnalysisProviderSettingsDigest(fixture.identity,{...fixture.execution.provider_options,parserVersion:'storylines-codex-cli-jsonl/1.0.0'});
 assert(isHistoricalParserBinding(job.request.binding.provider_settings_digest,fixture.identity,fixture.execution.provider_options));
 job.ordinary_analysis_job_id=contentId('ordinary-analysis-job',job.request);
 const result=await fixture.make({catalogue:{resolve:()=>clone(job.request.binding)},runAnalysis:()=>assert.fail('new selection must not use historical parser')}).runOneIteration();
 assert.equal(result.status,'FAILED');assert.equal(result.outcome.code,'ORDINARY_ANALYSIS_BINDING_DRIFT');
});

test('worker refuses saved status from a different prompt before running or claiming READY', async t => {
  for (const selected of [false, true]) {
    const fixture = await setup(t, selected ? { assessmentPartition: 'DEVELOPMENT',
      extractionPromptVersion: '1.2.0' } : {});
    let runners = 0;
    const result = await fixture.make({
      readStatus(input) {
        assert.equal(input.extractionPromptVersion, selected ? '1.2.0' : undefined);
        return { writer_lock_present: false, runs: [{ saved_status: 'ready', status: 'ready',
          ...(selected ? {} : { extraction_prompt_version: '1.2.0' }) }] };
      },
      runAnalysis() { runners += 1; assert.fail('wrong prompt must not run'); }
    }).runOneIteration();
    assert.equal(result.status, 'RECOVERY_REQUIRED');
    assert.equal(runners, 0);
  }
});

for (const extractionPromptVersion of [undefined, '1.2.0']) {
test(`one native response produces a clean durable pause and a cold reopen makes no call (${extractionPromptVersion || 'legacy'})`, async t => {
  let transports = 0;
  const fixture = await setup(t, {
    ...(extractionPromptVersion ? { assessmentPartition: 'DEVELOPMENT', extractionPromptVersion } : {}),
    transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const first = await fixture.make().runOneIteration();
  assert.equal(first.status, 'PAUSED');
  assert.equal(first.outcome.completed_source_units, 1);
  assert.equal(transports, 1);
  assert.equal(fixture.store.claimCalls, 1);
  const stateFile = path.join(fixture.stateDirectory, 'ordinary-analysis-worker-state.json');
  assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);
  const journalFiles = fs.readdirSync(path.join(fixture.directory, 'cli-responses'));
  const rawResponse = fs.readFileSync(path.join(fixture.directory, 'cli-responses', journalFiles[0]));
  const reopened = await fixture.make().runOneIteration();
  assert.deepEqual(reopened, first);
  assert.equal(transports, 1);
  assert.deepEqual(fs.readFileSync(path.join(fixture.directory, 'cli-responses', journalFiles[0])), rawResponse);
});
}

for (const selectionMode of [undefined, '1.2.0', 'ROLE_SOURCE', 'ROLE_NO_MATCH']) {
const roleMode=['ROLE_SOURCE','ROLE_NO_MATCH'].includes(selectionMode);
const extractionPromptVersion=roleMode?'1.3.0':selectionMode;
test(`timed-out audit recovery reconciles one lifecycle and reserves only one bounded retry (${selectionMode || 'legacy'})`, async t => {
  const fixture = await setup(t, extractionPromptVersion ? {
    assessmentPartition: 'DEVELOPMENT', extractionPromptVersion,
    ...(roleMode?{roleSourceSelection:true,sourceText:selectionMode==='ROLE_SOURCE'?'Jane was Chief Executive Officer.':'Representatives met.',
      extractionProfile:require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
      sourceAuditProfile:PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE}:{}) } : {});
  const worker = fixture.make();
  const stateFile = worker.stateFile;
  const baseClaim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'worker-one', host_id: 'test-host', provider_timeout_ms: 60_000,
    claimed_at: '2026-09-06T11:50:00.000Z', lease_expires_at: '2026-09-06T11:52:00.000Z' };
  fixture.store.job = { ...fixture.store.job, status: 'RUNNING', version: 5,
    updated_at: baseClaim.claimed_at, claim: baseClaim, outcome: null };
  const original = reseal({ schema: 'storylines-ordinary-analysis-worker-state/1.2.0',
    host_id: 'test-host', worker_id: 'worker-one', provider_timeout_ms: 60_000,
    lease_ms: 120_000, phase: 'RECOVERY_REQUIRED', claim_intent: {
      claim_token: baseClaim.claim_token, provider_timeout_ms: 60_000,
      claimed_at: baseClaim.claimed_at, lease_expires_at: baseClaim.lease_expires_at },
    job: clone(fixture.store.job), call: { durable_invocation_identity: clone(fixture.identity),
      reserved_calls: 1 }, recovery: null, continuation: null,
    result: { status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: fixture.store.job.ordinary_analysis_job_id, version: 5 } });
  fs.writeFileSync(stateFile, JSON.stringify(original), { mode: 0o600 });
  fixture.store.recoverExpiredClaim = async input => {
    assert.equal(input.expected_version, 5);
    fixture.store.job = { ...fixture.store.job, status: 'RECOVERY_REQUIRED', version: 6,
      updated_at: '2026-09-06T12:00:00.000Z', claim: null,
      outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
    return clone(fixture.store.job);
  };
  fixture.store.claimAuditRetry = async input => {
    assert.equal(input.expected_version, 6);
    fixture.store.job = { ...fixture.store.job, status: 'RUNNING', version: 7,
      updated_at: input.claim.claimed_at, claim: { ...input.claim,
        worker_id: 'worker-one' }, outcome: null };
    return clone(fixture.store.job);
  };
  let providerCalls = 0;
  let recoveryClock = '2026-09-06T12:00:01.000Z';
  let retryAttempt = null;
  const journal = { inspectExplicitRetry: () => ({ parent: { state: 'TRANSPORT_FAILED',
    attempt_id: `codex-cli-attempt:${'1'.repeat(64)}`,
    provider_invocation_digest: '8'.repeat(64),
    transport_failure: { failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM',
      final_response_state: 'MISSING' } },
  retry_attempt_id: `codex-cli-attempt:${'2'.repeat(64)}`, retry_attempt: retryAttempt }) };
  const recovery = { audit_run_id: `candidate-source-audit-run:${'3'.repeat(64)}`,
    audit_batch_id: `candidate-source-audit-batch:${'4'.repeat(64)}`,
    model_request_digest: `model-request:${'5'.repeat(64)}`,
    failed_model_run_id: `candidate-source-audit-model-run:${'6'.repeat(64)}`,
    provider_request_digest: '7'.repeat(64), provider_invocation_digest: '8'.repeat(64),
    provider_invocation: {},
    retry_attempt_id: `codex-cli-attempt:${'2'.repeat(64)}`, journal };
  const recoveryOverrides = {
    clock: () => recoveryClock,
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    prepareAuditTimeoutRecovery: () => recovery,
    createProvider: () => ({ durableInvocationIdentity: clone(fixture.identity),
      describeRequestIdentity: () => ({}), async complete() {
        if (retryAttempt === null) {
          providerCalls += 1;
          retryAttempt = { state: 'RECEIVED' };
        }
        return {};
      } }),
    runAnalysis: async ({ provider, maxModelCalls, sourceAuditRecovery, extractionPromptVersion: forwarded, persistentSourceEvidence }) => {
      assert.equal(forwarded, extractionPromptVersion);
      assert.deepEqual(persistentSourceEvidence,fixture.execution.role_source_selection?.persistent_source_evidence ?? undefined);
      assert.equal(maxModelCalls, 1);
      assert.equal(sourceAuditRecovery.failed_attempt_id,
        `codex-cli-attempt:${'1'.repeat(64)}`);
      await provider.complete({});
      return { status: 'partial', analysis_status: 'ready', paused: true,
        completed_source_units: 1, total_source_units: 2,
        interrupted_call_requires_recovery: false, source_audit: { status: 'partial' } };
    }
  };
  const recoveredWorker = fixture.make(recoveryOverrides);
  const request = {
    ordinary_analysis_job_id: fixture.store.job.ordinary_analysis_job_id,
    failed_attempt_id: `codex-cli-attempt:${'1'.repeat(64)}`,
    maxTotalReservedCalls: 1 };
  const beforeRefusal = fs.readFileSync(stateFile);
  for (const invalid of [
    { ...request, ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` },
    { ...request, failed_attempt_id: `codex-cli-attempt:${'f'.repeat(64)}` },
    { ...request, maxTotalReservedCalls: -1 },
    { ...request, extra: true }
  ]) await assert.rejects(recoveredWorker.recoverTimedOutAudit(invalid),
    /AUDIT_RETRY_(INPUT|STATE|PROOF)_INVALID|SESSION_OPTIONS_INVALID/);
  const wrongSignal = { ...recovery, journal: { inspectExplicitRetry: () => ({
    ...journal.inspectExplicitRetry(), parent: { ...journal.inspectExplicitRetry().parent,
      transport_failure: { ...journal.inspectExplicitRetry().parent.transport_failure,
        exit_signal: 'SIGKILL' } } }) } };
  await assert.rejects(fixture.make({ ...recoveryOverrides,
    prepareAuditTimeoutRecovery: () => wrongSignal }).recoverTimedOutAudit(request),
  /AUDIT_RETRY_PROOF_INVALID/);
  assert.deepEqual(fs.readFileSync(stateFile), beforeRefusal);
  assert.equal(fixture.store.job.version, 5);
  let reconciliationCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterStage: phase => {
    if (phase === 'FINALISED' && reconciliationCrash) {
      reconciliationCrash = false;
      throw new Error('CRASH_AFTER_RECONCILIATION_PERSIST');
    }
  } }).recoverTimedOutAudit(request), /CRASH_AFTER_RECONCILIATION_PERSIST/);
  let archiveCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterStage: phase => {
    if (phase === 'AUDIT_RETRY_RECONCILED' && archiveCrash) {
      archiveCrash = false;
      throw new Error('CRASH_AFTER_RECONCILIATION_ARCHIVE');
    }
  } }).recoverTimedOutAudit(request), /CRASH_AFTER_RECONCILIATION_ARCHIVE/);
  await assert.rejects(recoveredWorker.recoverTimedOutAudit(request),
    /ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED/);
  assert.equal(providerCalls, 0);
  assert.equal((await recoveredWorker.withExclusiveSession(session => session.inspect()))
    .total_durable_reserved_calls, 1);
  let intentCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterStage: phase => {
    if (phase === 'AUDIT_RETRY_CLAIM_INTENT' && intentCrash) {
      intentCrash = false;
      throw new Error('CRASH_AFTER_RETRY_INTENT');
    }
  } }).recoverTimedOutAudit({ ...request, maxTotalReservedCalls: 2 }),
  /CRASH_AFTER_RETRY_INTENT/);
  let claimCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterClaim: () => {
    recoveryClock = '2026-09-06T12:00:31.000Z';
    if (claimCrash) { claimCrash = false; throw new Error('CRASH_AFTER_DATABASE_CLAIM'); }
  } }).recoverTimedOutAudit({ ...request, maxTotalReservedCalls: 2 }),
  /CRASH_AFTER_DATABASE_CLAIM/);
  let renewCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterRenew: () => {
    if (renewCrash) { renewCrash = false; throw new Error('CRASH_AFTER_DATABASE_RENEWAL'); }
  } }).recoverTimedOutAudit({ ...request, maxTotalReservedCalls: 2 }),
  /CRASH_AFTER_DATABASE_RENEWAL/);
  let receiptCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterAnalysis: () => {
    if (receiptCrash) { receiptCrash = false; throw new Error('CRASH_AFTER_RECEIVED'); }
  } }).recoverTimedOutAudit({ ...request, maxTotalReservedCalls: 2 }),
  /CRASH_AFTER_RECEIVED/);
  const result = await recoveredWorker.recoverTimedOutAudit({ ...request,
    maxTotalReservedCalls: 2 });
  assert.equal(result.status, 'PAUSED');
  assert.equal(providerCalls, 1);
  const inspection = await recoveredWorker.withExclusiveSession(session => session.inspect());
  assert.equal(inspection.total_durable_reserved_calls, 2);
  assert.equal(inspection.phase, 'FINALISED');
  assert.deepEqual(await recoveredWorker.runOneIteration(), result);
  const savedFinalState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const savedFinalJob = clone(fixture.store.job);
  const resumable = [
    reseal({ ...savedFinalState, phase: 'AUDIT_RETRY_CLAIM_INTENT',
      job: clone(savedFinalState.audit_timeout_recovery.recovered_job), call: null, result: null }),
    reseal({ ...savedFinalState, phase: 'AUDIT_RETRY_CLAIMED', call: null, result: null }),
    reseal({ ...savedFinalState, phase: 'CALL_RESERVED', result: null }),
    reseal({ ...savedFinalState, phase: 'RUNNER_RETURNED',
      result: { status: savedFinalState.result.status, outcome: clone(savedFinalState.result.outcome) } }),
    savedFinalState,
    reseal({ ...savedFinalState, phase: 'RECOVERY_REQUIRED', result: {
      status: 'RECOVERY_REQUIRED', outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: savedFinalState.job.ordinary_analysis_job_id,
      version: savedFinalState.job.version } })
  ];
  for (const saved of resumable) for (const changed of [
    { ...request, ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` },
    { ...request, failed_attempt_id: `codex-cli-attempt:${'f'.repeat(64)}` }
  ]) {
    fs.writeFileSync(stateFile, JSON.stringify(saved), { mode: 0o600 });
    const before = fs.readFileSync(stateFile);
    let storeCalls = 0;
    const methods = ['readJob', 'recoverExpiredClaim', 'claimAuditRetry', 'compareAndSwapClaim'];
    const originals = Object.fromEntries(methods.map(name => [name, fixture.store[name]]));
    for (const name of methods) fixture.store[name] = async () => { storeCalls += 1; throw new Error('STORE_MUST_NOT_RUN'); };
    await assert.rejects(recoveredWorker.recoverTimedOutAudit(changed),
      /AUDIT_RETRY_(STATE|PROOF)_INVALID/);
    assert.equal(storeCalls, 0);
    assert.deepEqual(fs.readFileSync(stateFile), before);
    Object.assign(fixture.store, originals);
  }
  fs.writeFileSync(stateFile, JSON.stringify(savedFinalState), { mode: 0o600 });
  for (const retryState of ['PENDING', 'TRANSPORT_FAILED', 'RECEIVED']) {
    retryAttempt = { state: retryState };
    const claimed = reseal({ ...savedFinalState, phase: 'AUDIT_RETRY_CLAIMED',
      result: null, call: null });
    fs.writeFileSync(stateFile, JSON.stringify(claimed), { mode: 0o600 });
    fixture.store.job = clone(claimed.job);
    await assert.rejects(recoveredWorker.recoverTimedOutAudit({ ...request,
      maxTotalReservedCalls: 2 }), /AUDIT_RETRY_STATE_INVALID/);
  }
  for (const badResult of [
    { ...savedFinalState.result,
      ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` },
    { ...savedFinalState.result, version: savedFinalState.result.version + 1 }
  ]) {
    fs.writeFileSync(stateFile, JSON.stringify(reseal({ ...savedFinalState,
      result: badResult })), { mode: 0o600 });
    await assert.rejects(recoveredWorker.withExclusiveSession(session => session.inspect()),
      /WORKER_STATE_INVALID/);
  }
  for (const tampered of [
    reseal({ ...savedFinalState, call: null }),
    reseal({ ...savedFinalState, audit_timeout_recovery: {
      ...savedFinalState.audit_timeout_recovery,
      reconciliation_record_sha256: 'f'.repeat(64) } }),
    reseal({ ...savedFinalState, audit_timeout_recovery: {
      ...savedFinalState.audit_timeout_recovery,
      prior_worker_record_sha256: 'f'.repeat(64) } })
  ]) {
    fs.writeFileSync(stateFile, JSON.stringify(tampered), { mode: 0o600 });
    const before = fs.readFileSync(stateFile);
    await assert.rejects(recoveredWorker.recoverTimedOutAudit({ ...request,
      maxTotalReservedCalls: 2 }), /(?:WORKER_STATE|AUDIT_RETRY_STATE)_INVALID/);
    assert.deepEqual(fs.readFileSync(stateFile), before);
  }
  for (const retryState of ['PENDING', 'TRANSPORT_FAILED']) {
    retryAttempt = { state: retryState };
    const reserved = reseal({ ...savedFinalState, phase: 'CALL_RESERVED',
      job: clone(savedFinalState.job), result: null });
    fs.writeFileSync(stateFile, JSON.stringify(reserved), { mode: 0o600 });
    fixture.store.job = clone(savedFinalState.job);
    const contained = await recoveredWorker.recoverTimedOutAudit({ ...request,
      maxTotalReservedCalls: 2 });
    assert.equal(contained.status, 'RECOVERY_REQUIRED');
    assert.equal(providerCalls, 1);
  }
  retryAttempt = { state: 'RECEIVED' };
  fixture.store.job = savedFinalJob;
  fs.writeFileSync(stateFile, JSON.stringify(savedFinalState), { mode: 0o600 });
  assert.equal(fs.readdirSync(fixture.stateDirectory)
    .filter(name => name.endsWith('.completed')).length, 1);
  recoveredWorker.acknowledgeFinalised(result);
  assert.deepEqual(await recoveredWorker.withExclusiveSession(session => session.inspect()), {
    phase: null, terminal_result: null, active_record_reserved_call: false,
    total_durable_reserved_calls: 2 });
});

}

test('timed-out audit recovery accepts the exact already-finalised provider-uncertain pair', async t => {
  const fixture = await setup(t);
  const baseClaim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'worker-one', host_id: 'test-host', provider_timeout_ms: 60_000,
    claimed_at: '2026-09-06T11:50:00.000Z', lease_expires_at: '2026-09-06T11:52:00.000Z' };
  const running = { ...fixture.store.job, status: 'RUNNING', version: 29,
    updated_at: baseClaim.claimed_at, claim: baseClaim, outcome: null };
  fixture.store.job = { ...running, status: 'RECOVERY_REQUIRED', version: 30,
    updated_at: '2026-09-06T11:55:01.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
  fixture.store.recoverExpiredClaim = async () => { throw new Error('RECOVERY_MUST_NOT_RUN'); };
  fixture.store.claimAuditRetry = async () => { throw new Error('LEGACY_CLAIM_MUST_NOT_RUN'); };
  const original = reseal({ schema: 'storylines-ordinary-analysis-worker-state/1.2.0',
    host_id: 'test-host', worker_id: 'worker-one', provider_timeout_ms: 60_000,
    lease_ms: 120_000, phase: 'FINALISED', claim_intent: {
      claim_token: baseClaim.claim_token, provider_timeout_ms: 60_000,
      claimed_at: baseClaim.claimed_at, lease_expires_at: baseClaim.lease_expires_at },
    job: running, call: { durable_invocation_identity: clone(fixture.identity), reserved_calls: 1 },
    recovery: null, continuation: null, result: { status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: running.ordinary_analysis_job_id, version: 30 } });
  let retryAttempt = null;
  const journal = { inspectExplicitRetry: () => ({ parent: { state: 'TRANSPORT_FAILED',
    attempt_id: `codex-cli-attempt:${'1'.repeat(64)}`,
    provider_invocation_digest: '8'.repeat(64),
    transport_failure: { failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM',
      final_response_state: 'MISSING' } }, retry_attempt_id:
      `codex-cli-attempt:${'2'.repeat(64)}`, retry_attempt: retryAttempt }) };
  const recovery = { audit_run_id: `candidate-source-audit-run:${'3'.repeat(64)}`,
    audit_batch_id: `candidate-source-audit-batch:${'4'.repeat(64)}`,
    model_request_digest: `model-request:${'5'.repeat(64)}`,
    failed_model_run_id: `candidate-source-audit-model-run:${'6'.repeat(64)}`,
    provider_request_digest: '7'.repeat(64), provider_invocation_digest: '8'.repeat(64),
    provider_invocation: {}, retry_attempt_id: `codex-cli-attempt:${'2'.repeat(64)}`, journal };
  let providerCalls = 0;
  fixture.store.claimProviderUncertainAuditRetry = async input => {
    assert.equal(input.expected_version, 30);
    fixture.store.job = { ...fixture.store.job, status: 'RUNNING', version: 31,
      updated_at: input.claim.claimed_at, claim: input.claim, outcome: null };
    return clone(fixture.store.job);
  };
  const recoveryOverrides = { clock: () => '2026-09-06T11:55:02.000Z',
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    prepareAuditTimeoutRecovery: () => recovery,
    createProvider: () => ({ durableInvocationIdentity: clone(fixture.identity),
      describeRequestIdentity: () => ({}), async complete() {
        providerCalls += 1; retryAttempt = { state: 'RECEIVED' }; return {};
      } }),
    runAnalysis: async ({ provider }) => {
      await provider.complete({});
      return { status: 'partial', analysis_status: 'ready', paused: true,
        completed_source_units: 1, total_source_units: 2,
        interrupted_call_requires_recovery: false, source_audit: { status: 'partial' } };
    } };
  let proofCrash = true;
  const crashing = fixture.make({ ...recoveryOverrides, afterStage: phase => {
    if (phase === 'FINALISED' && proofCrash) {
      proofCrash = false;
      throw new Error('CRASH_AFTER_PROVIDER_FINALISED_PROOF');
    }
  } });
  fs.writeFileSync(crashing.stateFile, JSON.stringify(original), { mode: 0o600 });
  const request = { ordinary_analysis_job_id: running.ordinary_analysis_job_id,
    failed_attempt_id: `codex-cli-attempt:${'1'.repeat(64)}`,
    maxTotalReservedCalls: 2 };
  await assert.rejects(crashing.recoverTimedOutAudit(request),
    /CRASH_AFTER_PROVIDER_FINALISED_PROOF/);
  assert.equal(providerCalls, 0);
  let archiveCrash = true;
  await assert.rejects(fixture.make({ ...recoveryOverrides, afterStage: phase => {
    if (phase === 'AUDIT_RETRY_RECONCILED' && archiveCrash) {
      archiveCrash = false;
      throw new Error('CRASH_AFTER_PROVIDER_FINALISED_ARCHIVE');
    }
  } }).recoverTimedOutAudit(request), /CRASH_AFTER_PROVIDER_FINALISED_ARCHIVE/);
  assert.equal(providerCalls, 0);
  const worker = fixture.make(recoveryOverrides);
  const result = await worker.recoverTimedOutAudit(request);
  assert.equal(result.status, 'PAUSED');
  assert.equal(providerCalls, 1);
  const saved = JSON.parse(fs.readFileSync(worker.stateFile, 'utf8'));
  fs.writeFileSync(worker.stateFile, JSON.stringify(reseal({ ...saved,
    audit_timeout_recovery: { ...saved.audit_timeout_recovery,
      kind: 'LEASE_RECONCILIATION' } })), { mode: 0o600 });
  await assert.rejects(worker.withExclusiveSession(session => session.inspect()),
    /WORKER_STATE_INVALID/);
});

test('timed-out audit recovery uses the real local runner and status reader once across an audit-save crash', async t => {
  let mode = 'TIMEOUT';
  let transports = 0;
  const auditProfile = { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, limits: {
    ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.limits, max_candidates_per_batch: 1 } };
  const transport = async input => {
    transports += 1;
    if (mode === 'TIMEOUT') {
      const error = new Error('CODEX_CLI_TIMEOUT');
      error.transportResult = { stdout: '', stderr: '', exitCode: null, exitSignal: 'SIGTERM' };
      throw error;
    }
    if (mode === 'FORBIDDEN') throw new Error('TRANSPORT_MUST_NOT_RUN');
    const request = JSON.parse(input.stdin.slice(input.stdin.lastIndexOf('REQUEST_JSON:') + 13));
    const output = { audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION',
          citations: [{ source_unit_id: candidate.source_unit_id,
            quotation: candidate.evidence.quotation }] }], source_findings: [],
        concept_fit: { state: 'SUPPORTED', reason: 'The passage states the fact.',
          citations: [{ source_unit_id: candidate.source_unit_id,
            quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  };
  const fixture = await setup(t, { extractionProfile: PHASE2_PROCESS_PROFILE,
    sourceAuditProfile: auditProfile, providerOptions: { transport,
      nativeFinalReader: async (_file, _maximum, result) => {
        if (!result.stdout) return { state: 'MISSING', text: null };
        const message = result.stdout.split('\n').filter(Boolean).map(JSON.parse)
          .find(row => row.type === 'item.completed');
        return { state: 'PRESENT', text: message.item.text };
      } } });
  const extraction = createModelProvider({ provider: 'fixture', model: 'fixture',
    complete: async request => ({ candidates: [{ concept_id: 'test.fact',
      value: { label: request.source_unit.text }, quotation: request.source_unit.text,
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['test.fact'] } }) });
  const extracted = await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile: auditProfile,
    provider: extraction, maxModelCalls: fixture.bundle.source_units.length });
  assert.equal(extracted.source_audit.completed_batches, 0);
  const cliDirectory = path.join(fixture.directory, 'cli-responses');
  fs.mkdirSync(cliDirectory, { mode: 0o700 });
  const oldJournal = createFileCodexCliResponseJournal({ directory: cliDirectory });
  const oldFailed = await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: PHASE2_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: createCodexCliModelProvider({ ...fixture.execution.provider_options,
      journal: oldJournal }) });
  assert.equal(oldFailed.source_audit.status, 'failed');
  const [oldFailedAttempt] = fs.readdirSync(cliDirectory).map(name =>
    JSON.parse(fs.readFileSync(path.join(cliDirectory, name), 'utf8')));
  const journal = createFileCodexCliResponseJournal({ directory: cliDirectory });
  const failed = await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, sourceAuditProfile: auditProfile,
    provider: createCodexCliModelProvider({ ...fixture.execution.provider_options, journal }) });
  assert.equal(failed.source_audit.status, 'failed');
  const failedAttempt = fs.readdirSync(cliDirectory).map(name =>
    JSON.parse(fs.readFileSync(path.join(cliDirectory, name), 'utf8')))
    .find(row => row.attempt_id !== oldFailedAttempt.attempt_id);
  assert.equal(failedAttempt.state, 'TRANSPORT_FAILED');

  const stateFile = fixture.make().stateFile;
  const baseClaim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'worker-one', host_id: 'test-host', provider_timeout_ms: 60_000,
    claimed_at: '2026-09-06T11:50:00.000Z', lease_expires_at: '2026-09-06T11:52:00.000Z' };
  fixture.store.job = { ...fixture.store.job, status: 'RUNNING', version: 5,
    updated_at: baseClaim.claimed_at, claim: baseClaim, outcome: null };
  fs.writeFileSync(stateFile, JSON.stringify(reseal({
    schema: 'storylines-ordinary-analysis-worker-state/1.2.0', host_id: 'test-host',
    worker_id: 'worker-one', provider_timeout_ms: 60_000, lease_ms: 120_000,
    phase: 'RECOVERY_REQUIRED', claim_intent: { claim_token: baseClaim.claim_token,
      provider_timeout_ms: 60_000, claimed_at: baseClaim.claimed_at,
      lease_expires_at: baseClaim.lease_expires_at }, job: clone(fixture.store.job),
    call: { durable_invocation_identity: clone(fixture.identity), reserved_calls: 1 },
    recovery: null, continuation: null, result: { status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: fixture.store.job.ordinary_analysis_job_id, version: 5 }
  })), { mode: 0o600 });
  fixture.store.recoverExpiredClaim = async () => {
    fixture.store.job = { ...fixture.store.job, status: 'RECOVERY_REQUIRED', version: 6,
      claim: null, outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
    return clone(fixture.store.job);
  };
  fixture.store.claimAuditRetry = async input => {
    fixture.store.job = { ...fixture.store.job, status: 'RUNNING', version: 7,
      claim: { ...input.claim, worker_id: 'worker-one' }, outcome: null };
    return clone(fixture.store.job);
  };
  mode = 'SUCCESS';
  let crash = true;
  const make = () => fixture.make({
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    afterAnalysis: () => { if (crash) { crash = false; throw new Error('CRASH_AFTER_AUDIT_SAVE'); } }
  });
  const request = { ordinary_analysis_job_id: fixture.store.job.ordinary_analysis_job_id,
    failed_attempt_id: failedAttempt.attempt_id, maxTotalReservedCalls: 2 };
  const unrelatedJournal = createFileCodexCliResponseJournal({ directory: cliDirectory });
  const unrelatedAttempt = unrelatedJournal.prepareAttempt({ request_digest: 'f'.repeat(64),
    provider_invocation: failedAttempt.provider_invocation });
  unrelatedJournal.recordTransportFailure({ attempt_id: unrelatedAttempt.attempt_id,
    failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM' });
  const stateBeforeWrongAttempt = fs.readFileSync(stateFile);
  const jobBeforeWrongAttempt = clone(fixture.store.job);
  await assert.rejects(make().recoverTimedOutAudit({ ...request,
    failed_attempt_id: oldFailedAttempt.attempt_id }), /AUDIT_RETRY_PROOF_INVALID/);
  assert.deepEqual(fs.readFileSync(stateFile), stateBeforeWrongAttempt);
  assert.deepEqual(fixture.store.job, jobBeforeWrongAttempt);
  assert.equal(transports, 2);
  await assert.rejects(make().recoverTimedOutAudit({ ...request,
    failed_attempt_id: unrelatedAttempt.attempt_id }), /AUDIT_RETRY_PROOF_INVALID/);
  assert.deepEqual(fs.readFileSync(stateFile), stateBeforeWrongAttempt);
  assert.deepEqual(fixture.store.job, jobBeforeWrongAttempt);
  assert.equal(transports, 2);
  await assert.rejects(make().recoverTimedOutAudit(request), /CRASH_AFTER_AUDIT_SAVE/);
  const afterCrash = readLocalStorylineStatus({ directory: fixture.directory,
    sourceAuditProfile: auditProfile }).runs[0];
  assert.equal(afterCrash.source_audit.completed_batches, 1);
  assert.ok(afterCrash.source_audit.total_batches > 1);
  const auditFile = path.join(fixture.directory, 'analysis/candidate-source-audit.json');
  const correctAuditBytes = fs.readFileSync(auditFile);
  const changedAudit = JSON.parse(correctAuditBytes);
  const completedId = Object.keys(changedAudit.model_runs).find(id =>
    changedAudit.model_runs[id].status === 'COMPLETED');
  changedAudit.model_runs[completedId].raw_response.usage.output_tokens += 1;
  fs.writeFileSync(auditFile, `${JSON.stringify(changedAudit)}\n`, { mode: 0o600 });
  mode = 'FORBIDDEN';
  await assert.rejects(make().recoverTimedOutAudit(request), /AUDIT_RETRY_PROOF_INVALID/);
  assert.equal(transports, 3);
  fs.writeFileSync(auditFile, correctAuditBytes, { mode: 0o600 });
  mode = 'FORBIDDEN';
  const result = await make().recoverTimedOutAudit(request);
  assert.equal(result.status, 'PAUSED');
  assert.equal(transports, 3);
  const reopened = readLocalStorylineStatus({ directory: fixture.directory,
    sourceAuditProfile: auditProfile }).runs[0];
  assert.equal(reopened.source_audit.completed_batches, 1);
  assert.equal(reopened.source_audit.total_batches, afterCrash.source_audit.total_batches);
});

test('a failed job successor replays saved work with an aborted provider and pauses', async t => {
  for (const historical of [true, false]) await t.test(
    historical ? 'historical parser transition' : 'same parser proof', async () => {
  let transports = 0;
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT', transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const first = await fixture.make().runOneIteration();
  assert.equal(first.status, 'PAUSED');
  const parent = { ...clone(fixture.store.job), status: 'FAILED', outcome: {
    code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  if (historical) {
    parent.request.binding.provider_settings_digest = ordinaryAnalysisProviderSettingsDigest(
      fixture.execution.durable_invocation_identity,
      { ...fixture.execution.provider_options,
        parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
  }
  parent.ordinary_analysis_job_id = contentId('ordinary-analysis-job', parent.request);
  const childRequest = { schema: 'storylines-ordinary-analysis-job-request/1.2.0',
    public: { selection_key: parent.request.public.selection_key,
      request_nonce: '22222222-2222-4222-8222-222222222222',
      retry_of_job_id: parent.ordinary_analysis_job_id }, binding: clone(parent.request.binding) };
  const child = { schema: 'storylines-ordinary-analysis-job/1.2.0',
    ordinary_analysis_job_id: contentId('ordinary-analysis-job', childRequest), request: childRequest,
    status: 'QUEUED', version: 0, created_at: '2026-09-06T12:00:02.000Z',
    updated_at: '2026-09-06T12:00:02.000Z', claim: null, outcome: null };
  const stateFile = path.join(fixture.stateDirectory, 'ordinary-analysis-worker-state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  fs.writeFileSync(stateFile, `${JSON.stringify(reseal({ ...state,
    job: { ...state.job, ordinary_analysis_job_id: parent.ordinary_analysis_job_id,
      request: clone(parent.request) },
    result: { ...state.result, ordinary_analysis_job_id: parent.ordinary_analysis_job_id,
      status: 'FAILED', outcome: clone(parent.outcome) } }))}\n`);
  fixture.store.parent = parent;
  fixture.store.successor = clone(child);
  fixture.store.readJob = async id => clone(id === parent.ordinary_analysis_job_id
    ? fixture.store.parent : id === child.ordinary_analysis_job_id ? fixture.store.successor : null);
  fixture.store.readJobSuccessor = async id => clone(id === parent.ordinary_analysis_job_id
    ? fixture.store.successor : null);
  fixture.store.claimNext = async input => {
    fixture.store.claimCalls += 1;
    const current = fixture.store.successor;
    fixture.store.successor = { ...current, status: 'RUNNING', version: current.version + 1,
      updated_at: input.claimed_at, claim: { claim_token: input.claim_token,
        worker_id: input.worker_id, host_id: input.host_id,
        provider_timeout_ms: input.provider_timeout_ms, claimed_at: input.claimed_at,
        lease_expires_at: input.lease_expires_at }, outcome: null };
    return clone(fixture.store.successor);
  };
  fixture.store.compareAndSwapClaim = async input => {
    fixture.store.successor = { ...fixture.store.successor, ...clone(input.patch),
      version: fixture.store.successor.version + 1 };
    return clone(fixture.store.successor);
  };
  const proof = { analysis_run_id: `analysis-run:${'9'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'8'.repeat(64)}`,
    completed_source_units: 1, failed_source_unit_id: fixture.bundle.source_units[1].source_unit_id,
    model_run_id: `model-run:${'7'.repeat(64)}`,
    request_digest: '5'.repeat(64),
    prior_parser_version: historical ? 'storylines-codex-cli-jsonl/1.0.0'
      : 'storylines-codex-cli-jsonl/1.1.0',
    target_parser_version: 'storylines-codex-cli-jsonl/1.1.0',
    compatibility_basis: historical
      ? 'storylines-codex-cli-parser-compatibility/1.0-to-1.1'
      : 'storylines-codex-cli-parser-compatibility/same-version',
    journal_attempt_id: `codex-cli-attempt:${'6'.repeat(64)}` };
  await assert.rejects(fixture.make({ afterRenew() { throw new Error('CRASH_BEFORE_REPLAY'); },
    prepareRecovery() { assert.fail('proof must follow durable renewal recovery'); } }).runOneIteration(),
  /CRASH_BEFORE_REPLAY/);
  assert.equal(transports, 1, 'crash and reclaim do not use transport before replay proof');
  let recoveryState = 'PENDING';
  let recoveryProofValid = true;
  const checkpointFor = runResult => {
    const body = { version: 'storylines-ordinary-analysis-replay-checkpoint/1.0.0',
      analysis_run_id: proof.analysis_run_id,
      analysis_snapshot_id: `analysis-snapshot:${'4'.repeat(64)}`,
      completed_source_units: runResult.completed_source_units,
      total_source_units: runResult.total_source_units,
      applied_source_unit_id: proof.failed_source_unit_id,
      producer_model_run_id: proof.model_run_id, state: 'PAUSED' };
    return { applied_checkpoint_id: contentId('ordinary-analysis-replay-checkpoint', body), ...body };
  };
  const recoveryOverrides = { prepareRecovery: () => proof,
    inspectRecovery: () => recoveryState === 'PENDING' ? { state: 'PENDING' } : {
      state: 'APPLIED', run_result: { analysis_run_id: proof.analysis_run_id, paused: true,
        completed_source_units: 2, total_source_units: fixture.bundle.source_units.length } },
    verifyRecovery: ({ proof: supplied, runResult }) => {
      if (!recoveryProofValid) throw new Error('SAVED_PROOF_CHANGED');
      assert.deepEqual({ ...supplied, execution_transition: undefined,
        applied_checkpoint: undefined }, { ...proof, execution_transition: undefined,
        applied_checkpoint: undefined });
      assert.equal(runResult.completed_source_units, 2); return true;
    }, createRecoveryCheckpoint: ({ runResult }) => checkpointFor(runResult),
    verifyRecoveryCheckpoint: () => recoveryProofValid,
    verifyRecoveryProof: () => recoveryProofValid,
    runAnalysis: async ({ signal }) => {
      assert.equal(signal.aborted, true);
      recoveryState = 'APPLIED';
      return { status: 'partial', paused: true, analysis_run_id: proof.analysis_run_id,
        completed_source_units: 2,
        total_source_units: fixture.bundle.source_units.length };
    } };
  await assert.rejects(fixture.make({ ...recoveryOverrides,
    afterAnalysis() { throw new Error('CRASH_AFTER_DURABLE_REPLAY'); } }).runOneIteration(),
  /CRASH_AFTER_DURABLE_REPLAY/);
  let recoveryRecord = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(recoveryRecord.phase, 'RECOVERY_REPLAY_RESERVED');
  assert.deepEqual({ ...recoveryRecord.recovery, execution_transition: undefined },
    { ...proof, execution_transition: undefined });
  if (historical) {
    assert.equal(recoveryRecord.recovery.execution_transition.retry_job_id,
      child.ordinary_analysis_job_id);
    assert.equal(recoveryRecord.recovery.execution_transition.retry_of_job_id,
      parent.ordinary_analysis_job_id);
    const { execution_transition_id: transitionId, ...transitionBody }
      = recoveryRecord.recovery.execution_transition;
    assert.equal(transitionId,
      contentId('ordinary-analysis-execution-transition', transitionBody));
  } else assert.equal(Object.hasOwn(recoveryRecord.recovery, 'execution_transition'), false);
  await assert.rejects(fixture.make({ ...recoveryOverrides,
    runAnalysis() { assert.fail('applied replay must not run again'); },
    afterStage(phase) { if (phase === 'RUNNER_RETURNED') throw new Error('CRASH_AFTER_RUNNER_SAVE'); }
  }).runOneIteration(), /CRASH_AFTER_RUNNER_SAVE/);
  recoveryRecord = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(recoveryRecord.phase, 'RUNNER_RETURNED');
  const runningBeforeFinalise = clone(fixture.store.successor);
  fixture.store.successor = { ...runningBeforeFinalise,
    status: recoveryRecord.result.status, version: recoveryRecord.job.version + 1,
    claim: null, outcome: clone(recoveryRecord.result.outcome) };
  recoveryProofValid = false;
  const committedBeforeColdRestart = await fixture.make({ ...recoveryOverrides,
    runAnalysis() { assert.fail('committed finalise must use exact readback'); }
  }).runOneIteration();
  assert.equal(committedBeforeColdRestart.status, 'PAUSED');
  fixture.store.successor = runningBeforeFinalise;
  fs.writeFileSync(stateFile, `${JSON.stringify(recoveryRecord)}\n`);
  recoveryProofValid = false;
  const refusedAtColdRunnerBoundary = await fixture.make({ ...recoveryOverrides,
    runAnalysis() { assert.fail('saved runner result must not run during cold verification'); }
  }).runOneIteration();
  assert.equal(refusedAtColdRunnerBoundary.status, 'RECOVERY_REQUIRED');
  assert.equal(fixture.store.successor.status, 'RUNNING',
    'changed proof is refused without finalising the child');
  fs.writeFileSync(stateFile, `${JSON.stringify(recoveryRecord)}\n`);
  recoveryProofValid = true;
  const recovered = await fixture.make({ ...recoveryOverrides,
    runAnalysis() { assert.fail('saved runner result must finalise without replay'); } }).runOneIteration();
  assert.equal(recovered.status, 'PAUSED');
  assert.equal(recovered.outcome.completed_source_units, 2);
  assert.equal(transports, 1, 'the retry iteration made no new transport call');
  assert.equal(fixture.store.parent.status, 'FAILED');
  fixture.make().acknowledgeFinalised(recovered);
  if (!historical) {
    const savedChild = clone(fixture.store.successor);
    const archive = fs.readdirSync(fixture.stateDirectory)
      .filter(name => name.endsWith('.completed')).find(name =>
        JSON.parse(fs.readFileSync(path.join(fixture.stateDirectory, name)))
          .result?.recovery_replayed === true);
    const archivePath = path.join(fixture.stateDirectory, archive);
    const archiveBytes = fs.readFileSync(archivePath);
    fs.unlinkSync(archivePath);
    const missingRefused = await fixture.make().runOneIteration();
    assert.equal(missingRefused.status, 'FAILED');
    assert.equal(missingRefused.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
    assert.equal(transports, 1, 'missing same-parser proof refuses before transport');
    fixture.store.successor = clone(savedChild);
    fs.unlinkSync(stateFile);
    fs.writeFileSync(archivePath, archiveBytes, { mode: 0o600 });
    const duplicate = JSON.parse(archiveBytes);
    duplicate.claim_intent.claim_token = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    duplicate.job.claim.claim_token = duplicate.claim_intent.claim_token;
    const sealedDuplicate = reseal(duplicate);
    const duplicatePath = path.join(fixture.stateDirectory,
      `ordinary-analysis-worker-state.json.${sealedDuplicate.record_sha256}.completed`);
    fs.writeFileSync(duplicatePath, `${JSON.stringify(sealedDuplicate)}\n`, { mode: 0o600 });
    const duplicateRefused = await fixture.make().runOneIteration();
    assert.equal(duplicateRefused.status, 'FAILED');
    assert.equal(duplicateRefused.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
    assert.equal(transports, 1, 'duplicate replay archives refuse before transport');
    fixture.store.successor = clone(savedChild);
    fs.unlinkSync(stateFile);
    fs.unlinkSync(duplicatePath);
    const falseCount = JSON.parse(archiveBytes);
    falseCount.result.outcome.completed_source_units += 1;
    const sealedFalseCount = reseal(falseCount);
    const falseCountPath = path.join(fixture.stateDirectory,
      `ordinary-analysis-worker-state.json.${sealedFalseCount.record_sha256}.completed`);
    fs.unlinkSync(archivePath);
    fs.writeFileSync(falseCountPath, `${JSON.stringify(sealedFalseCount)}\n`, { mode: 0o600 });
    const countRefused = await fixture.make().runOneIteration();
    assert.equal(countRefused.status, 'FAILED');
    assert.equal(countRefused.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
    assert.equal(transports, 1, 'false archived counts refuse before transport');
    fixture.store.successor = clone(savedChild);
    fs.unlinkSync(stateFile);
    fs.unlinkSync(falseCountPath);
    fs.writeFileSync(archivePath, archiveBytes, { mode: 0o600 });
    const invalid = JSON.parse(archiveBytes);
    invalid.recovery = null;
    const sealedInvalid = reseal(invalid);
    const invalidPath = path.join(fixture.stateDirectory,
      `ordinary-analysis-worker-state.json.${sealedInvalid.record_sha256}.completed`);
    fs.unlinkSync(archivePath);
    fs.writeFileSync(invalidPath, `${JSON.stringify(sealedInvalid)}\n`, { mode: 0o600 });
    await assert.rejects(fixture.make().runOneIteration(), /WORKER_ARCHIVE_INVALID/);
    assert.equal(transports, 1, 'null same-parser proof refuses before transport');
    fixture.store.successor = savedChild;
    if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
    fs.unlinkSync(invalidPath);
    fs.writeFileSync(archivePath, archiveBytes, { mode: 0o600 });
  }
  const continued = await fixture.make({ prepareRecovery() { assert.fail('replay is complete'); },
    verifyRecovery: recoveryOverrides.verifyRecovery,
    verifyRecoveryCheckpoint: recoveryOverrides.verifyRecoveryCheckpoint,
    verifyRecoveryProof: recoveryOverrides.verifyRecoveryProof,
    runAnalysis: async ({ signal }) => {
      assert.equal(signal.aborted, false);
      return { status: 'partial', paused: true, analysis_run_id: proof.analysis_run_id,
        completed_source_units: 3, total_source_units: fixture.bundle.source_units.length };
    } }).runOneIteration();
  assert.equal(continued.status, 'PAUSED');
  assert.equal(continued.outcome.completed_source_units, 3);
  fixture.make().acknowledgeFinalised(continued);
  const journalDirectory = path.join(fixture.directory, 'cli-responses');
  const nativeJournal = path.join(journalDirectory,
    fs.readdirSync(journalDirectory).find(name => name.endsWith('.json')));
  fs.unlinkSync(nativeJournal);
  const refused = await fixture.make({
    runAnalysis() { assert.fail('missing native proof must refuse before the runner'); }
  }).runOneIteration();
  assert.equal(refused.status, 'FAILED');
  assert.equal(refused.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 1, 'later continuation rechecks native proof before transport');
  });
});

function preAuditProof(parent, retry, binding) {
  const body = { version: require('../lib/storylines/ordinary-analysis-pre-audit-checkpoint')
    .completedExtractionCheckpointVersion(binding),
    checkpoint_kind: 'COMPLETED_EXTRACTION_PRE_AUDIT',
    parent_job_id: parent.ordinary_analysis_job_id, parent_job_version: parent.version,
    parent_outcome: clone(parent.outcome), retry_job_id: retry.ordinary_analysis_job_id,
    binding: clone(binding), verified_source_bundle_id: binding.source_bundle_id,
    verified_status_digest: `ordinary-analysis-verified-status:${'5'.repeat(64)}`,
    analysis_run_id: `analysis-run:${'9'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'8'.repeat(64)}`,
    completed_source_units: 229, total_source_units: 229, reconciliation_batch_count: 42,
    audit_run_id: `candidate-source-audit-run:${'7'.repeat(64)}`,
    audit_binding_digest: 'audit-binding:test',
    audit_base_snapshot_digest: 'audit-snapshot:test',
    audit_state_digest: `ordinary-analysis-pre-audit-state:${'6'.repeat(64)}`,
    audit_model_run_count: 0, model_response_replayed: false };
  return { checkpoint_id: contentId('ordinary-analysis-pre-audit-checkpoint', body), ...body };
}

function installPreAuditSuccessor(fixture, failedParent = null) {
  const queued = clone(fixture.store.job);
  const parent = failedParent ? clone(failedParent) : { ...queued, status: 'FAILED', version: 747,
    updated_at: '2026-09-06T12:00:00.000Z',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  const recent = parent.schema === 'storylines-ordinary-analysis-job/1.8.0';
  const request = { schema: recent ? 'storylines-ordinary-analysis-job-request/1.8.0' : 'storylines-ordinary-analysis-job-request/1.2.0',
    public: { selection_key: parent.request.public.selection_key,
      request_nonce: '22222222-2222-4222-8222-222222222222',
      retry_of_job_id: parent.ordinary_analysis_job_id }, binding: clone(parent.request.binding) };
  const retry = { schema: recent ? 'storylines-ordinary-analysis-job/1.8.0' : 'storylines-ordinary-analysis-job/1.2.0',
    ordinary_analysis_job_id: contentId('ordinary-analysis-job', request), request,
    status: 'QUEUED', version: 0, created_at: '2026-09-06T12:00:02.000Z',
    updated_at: '2026-09-06T12:00:02.000Z', claim: null, outcome: null };
  fixture.store.job = clone(retry);
  const readJob = fixture.store.readJob.bind(fixture.store);
  fixture.store.readJob = async id => id === parent.ordinary_analysis_job_id
    ? clone(parent) : readJob(id);
  fixture.store.readJobSuccessor = async id => id === parent.ordinary_analysis_job_id
    ? clone(fixture.store.job) : null;
  return { parent, retry };
}

for (const recent of [false,true]) test('completed extraction checkpoint pauses with no provider, journal, reservation or transport recent='+recent, async t => {
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT',
    ...(recent ? {extractionProfile:require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,
      sourceAuditProfile:require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE,
      extractionPromptVersion:'1.5.0',roleSourceSelection:true,roleSourceSelectionVersion:'ordinary-role-source-selection/2',
      candidateProofProcessing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}} : {}) });
  const { parent } = installPreAuditSuccessor(fixture);
  let providers = 0;
  let prepared = 0;
  let verified = 0;
  let runners = 0;
  const proof = preAuditProof(parent, fixture.store.job, fixture.store.job.request.binding);
  const overrides = {
    readStatus: () => ({ writer_lock_present: false, runs: [{ saved_status: 'ready',
      processed_source_units: 229, total_source_units: 229,
      ...(recent ? {extraction_prompt_version:'1.5.0',
        candidate_proof_processing:fixture.execution.candidate_proof_processing,
        ...(fixture.execution.role_source_selection.persistent_source_evidence
          ? {persistent_source_evidence:fixture.execution.role_source_selection.persistent_source_evidence} : {})} : {}),
      source_audit: { status: 'partial' } }] }),
    preparePreAuditCheckpoint(input) {
      prepared += 1;
      assert.equal(input.parent.version, 747);
      assert.equal(input.retry.ordinary_analysis_job_id, fixture.store.job.ordinary_analysis_job_id);
      return clone(proof);
    },
    verifyPreAuditCheckpoint(input) {
      verified += 1; assert.deepEqual(input.checkpoint, proof); return true;
    },
    verifyAppliedPreAuditCheckpoint(input) {
      verified += 1; assert.deepEqual(input.checkpoint, proof); return true;
    },
    createProvider() { providers += 1; throw new Error('PROVIDER_MUST_NOT_CREATE'); },
    runAnalysis() { runners += 1; throw new Error('RUNNER_MUST_NOT_RUN'); }
  };
  const first = await fixture.make(overrides).withExclusiveSession(async session => {
    assert.equal(await session.canRunWithoutReservation(), false);
    return session.runOneIteration({ maxTotalReservedCalls: 0 });
  });
  assert.equal(first.status, 'PAUSED');
  assert.equal(first.pre_audit_checkpoint_applied, true);
  assert.equal(Object.hasOwn(first, 'recovery_replayed'), false);
  assert.deepEqual(first.outcome, { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 229, total_source_units: 229 });
  assert.equal(prepared, 1);
  assert.ok(verified >= 1);
  assert.equal(providers, 0);
  assert.equal(runners, 0);
  assert.equal(fs.existsSync(path.join(fixture.directory, 'cli-responses')), false);
  const state = JSON.parse(fs.readFileSync(fixture.make().stateFile, 'utf8'));
  assert.equal(state.phase, 'FINALISED');
  assert.equal(state.call, null);
  assert.deepEqual(state.continuation, proof);
  for (const mutate of [
    value => { value.retry_job_id = `ordinary-analysis-job:${'4'.repeat(64)}`; },
    value => { value.binding.provider_settings_digest = '4'.repeat(64); },
    value => { value.analysis_snapshot_id = `analysis-snapshot:${'4'.repeat(64)}`; },
    value => { value.completed_source_units += 1; value.total_source_units += 1; },
    value => { value.version = recent ? 'storylines-ordinary-analysis-pre-audit-checkpoint/1.0.0'
      : 'storylines-ordinary-analysis-pre-audit-checkpoint/1.2.0'; }
  ]) {
    const invalid = clone(state);
    mutate(invalid.continuation);
    const { checkpoint_id: omitted, ...body } = invalid.continuation;
    invalid.continuation.checkpoint_id = contentId(
      'ordinary-analysis-pre-audit-checkpoint', body);
    fs.writeFileSync(fixture.make().stateFile, `${JSON.stringify(reseal(invalid))}\n`);
    await assert.rejects(fixture.make(overrides).runOneIteration(),
      /(?:STATE_BINDING_MISMATCH|WORKER_STATE_INVALID)/);
    assert.equal(providers, 0);
  }
  fs.writeFileSync(fixture.make().stateFile, `${JSON.stringify(state)}\n`);

  fixture.make(overrides).acknowledgeFinalised(first);
  const continued = await fixture.make({ ...overrides,
    createProvider() { providers += 1; return {
      durableInvocationIdentity: clone(fixture.execution.durable_invocation_identity) }; },
    runAnalysis() { runners += 1; return { status: 'partial', analysis_status: 'partial',
      paused: true, completed_source_units: 229, total_source_units: 229,
      interrupted_call_requires_recovery: false, source_audit: { status: 'partial' } }; }
  }).runOneIteration();
  assert.equal(continued.status, 'PAUSED');
  assert.equal(Object.hasOwn(continued, 'pre_audit_checkpoint_applied'), false);
  assert.equal(providers, 1);
  assert.equal(runners, 1);
});

test('completed failed archive proves checkpoint eligibility at the service call ceiling', async t => {
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT' });
  const failed = await fixture.make({ runAnalysis() { throw new Error('RUN_FAILED'); } })
    .runOneIteration();
  assert.equal(failed.status, 'FAILED');
  fixture.make().acknowledgeFinalised(failed);
  const { parent } = installPreAuditSuccessor(fixture, fixture.store.job);
  const proof = preAuditProof(parent, fixture.store.job, fixture.store.job.request.binding);
  const overrides = {
    readStatus: () => ({ writer_lock_present: false, runs: [{ saved_status: 'ready',
      processed_source_units: 229, total_source_units: 229,
      source_audit: { status: 'partial' } }] }),
    preparePreAuditCheckpoint: () => clone(proof),
    verifyPreAuditCheckpoint: () => true,
    createProvider() { throw new Error('PROVIDER_MUST_NOT_CREATE'); },
    runAnalysis() { throw new Error('RUNNER_MUST_NOT_RUN'); }
  };
  const retryWorker = fixture.make({ ...overrides,
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  const result = await retryWorker.withExclusiveSession(async session => {
    assert.equal(await session.canRunWithoutReservation(), true);
    return session.runOneIteration({ maxTotalReservedCalls: 0 });
  });
  assert.equal(result.status, 'PAUSED');
  assert.equal(result.pre_audit_checkpoint_applied, true);
  assert.equal((await retryWorker.withExclusiveSession(session => session.inspect()))
    .total_durable_reserved_calls, 0);
});

test('pre-audit checkpoint restarts before finalise and survives finalise response loss', async t => {
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT' });
  const { parent } = installPreAuditSuccessor(fixture);
  const proof = preAuditProof(parent, fixture.store.job, fixture.store.job.request.binding);
  let crash = true;
  let providers = 0;
  const overrides = { readStatus: () => ({ writer_lock_present: false, runs: [{
    saved_status: 'ready', processed_source_units: 229, total_source_units: 229,
    source_audit: { status: 'partial' } }] }),
  preparePreAuditCheckpoint: () => clone(proof), verifyPreAuditCheckpoint: () => true,
  createProvider() { providers += 1; throw new Error('PROVIDER_MUST_NOT_CREATE'); },
  afterStage: async phase => {
    if (phase === 'PRE_AUDIT_CHECKPOINT_RESERVED' && crash) {
      crash = false; throw new Error('CRASH');
    }
  } };
  await assert.rejects(fixture.make(overrides).runOneIteration(), /CRASH/);
  assert.equal(JSON.parse(fs.readFileSync(fixture.make().stateFile)).phase,
    'PRE_AUDIT_CHECKPOINT_RESERVED');
  const compare = fixture.store.compareAndSwapClaim.bind(fixture.store);
  let lost = true;
  fixture.store.compareAndSwapClaim = async input => {
    const result = await compare(input);
    if (lost) { lost = false; throw new Error('LOST_FINALISE_RESPONSE'); }
    return result;
  };
  const recovered = await fixture.make(overrides).runOneIteration();
  assert.equal(recovered.status, 'PAUSED');
  assert.equal(recovered.pre_audit_checkpoint_applied, true);
  assert.equal(providers, 0);
});

test('lease loss after checkpoint is fail-closed and makes no provider call', async t => {
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT' });
  const { parent } = installPreAuditSuccessor(fixture);
  const proof = preAuditProof(parent, fixture.store.job, fixture.store.job.request.binding);
  let providers = 0;
  const worker = fixture.make({
    readStatus: () => ({ writer_lock_present: false, runs: [{ saved_status: 'ready',
      processed_source_units: 229, total_source_units: 229,
      source_audit: { status: 'partial' } }] }),
    preparePreAuditCheckpoint: () => clone(proof), verifyPreAuditCheckpoint: () => true,
    createProvider() { providers += 1; throw new Error('PROVIDER_MUST_NOT_CREATE'); },
    afterStage: async phase => {
      if (phase === 'PRE_AUDIT_CHECKPOINT_RESERVED') {
        fixture.store.job = { ...fixture.store.job, status: 'RECOVERY_REQUIRED',
          version: fixture.store.job.version + 1, claim: null,
          outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
        throw new Error('LEASE_LOST');
      }
    }
  });
  await assert.rejects(worker.runOneIteration(), /LEASE_LOST/);
  const result = await fixture.make({ verifyPreAuditCheckpoint: () => true,
    createProvider() { providers += 1; throw new Error('PROVIDER_MUST_NOT_CREATE'); } })
    .runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  assert.equal(providers, 0);
});

test('worker reopens legacy 1.0 and prior 1.1 state but confines checkpoints to 1.2', async t => {
  const fixture = await setup(t);
  const result = await fixture.make().runOneIteration();
  const file = fixture.make().stateFile;
  const current = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(current.schema, 'storylines-ordinary-analysis-worker-state/1.2.0');
  for (const schema of ['storylines-ordinary-analysis-worker-state/1.0.0',
    'storylines-ordinary-analysis-worker-state/1.1.0']) {
    const prior = { ...current, schema };
    delete prior.continuation;
    if (schema.endsWith('/1.0.0')) delete prior.recovery;
    fs.writeFileSync(file, `${JSON.stringify(reseal(prior))}\n`);
    assert.deepEqual(await fixture.make().runOneIteration(), result);
  }
  for (const schema of ['storylines-ordinary-analysis-worker-state/1.0.0',
    'storylines-ordinary-analysis-worker-state/1.1.0']) {
    const invalid = { ...current, schema, continuation: preAuditProof(
      { ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
        version: 2, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
      { ordinary_analysis_job_id: `ordinary-analysis-job:${'2'.repeat(64)}` }, {} ) };
    if (schema.endsWith('/1.0.0')) delete invalid.recovery;
    fs.writeFileSync(file, `${JSON.stringify(reseal(invalid))}\n`);
    await assert.rejects(fixture.make().runOneIteration(), /WORKER_STATE_INVALID/);
  }
});

test('active legacy and prior claims upgrade atomically before a zero-call checkpoint', async t => {
  for (const schema of ['storylines-ordinary-analysis-worker-state/1.0.0',
    'storylines-ordinary-analysis-worker-state/1.1.0']) {
    const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT' });
    const { parent } = installPreAuditSuccessor(fixture);
    const proof = preAuditProof(parent, fixture.store.job, fixture.store.job.request.binding);
    let crash = true;
    const base = { readStatus: () => ({ writer_lock_present: false, runs: [{
      saved_status: 'ready', processed_source_units: 229, total_source_units: 229,
      source_audit: { status: 'partial' } }] }),
    preparePreAuditCheckpoint: () => clone(proof), verifyPreAuditCheckpoint: () => true,
    createProvider() { throw new Error('PROVIDER_MUST_NOT_CREATE'); },
    afterStage: async phase => {
      if (phase === 'CLAIMED' && crash) { crash = false; throw new Error('CRASH'); }
    } };
    await assert.rejects(fixture.make(base).runOneIteration(), /CRASH/);
    const file = fixture.make().stateFile;
    const active = JSON.parse(fs.readFileSync(file));
    active.schema = schema;
    delete active.continuation;
    if (schema.endsWith('/1.0.0')) delete active.recovery;
    fs.writeFileSync(file, `${JSON.stringify(reseal(active))}\n`);
    const result = await fixture.make(base).runOneIteration();
    assert.equal(result.status, 'PAUSED');
    assert.equal(result.pre_audit_checkpoint_applied, true);
    const upgraded = JSON.parse(fs.readFileSync(file));
    assert.equal(upgraded.schema, 'storylines-ordinary-analysis-worker-state/1.2.0');
    assert.deepEqual(upgraded.continuation, proof);
    assert.equal(upgraded.call, null);
  }
});

test('READY requires the exact saved extraction and selected source-audit result', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  const offline = createModelProvider({ provider: 'offline-test', model: 'ready-fixture',
    complete: async () => ({ candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) });
  const prepared = await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, provider: offline });
  assert.equal(prepared.status, 'ready');
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'READY');
  assert.equal(result.outcome.analysis_run_id, prepared.analysis_run_id);
  assert.equal(result.outcome.analysis_snapshot_id, prepared.analysis_snapshot_id);
  assert.equal(result.outcome.candidate_source_audit_id,
    prepared.source_audit.candidate_source_audit_id);
  assert.equal(result.outcome.completed_source_units, fixture.bundle.source_units.length);
  assert.equal(transports, 0);
});

test('one exact queued saved READY result can run at the durable reservation ceiling', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    throw new Error('TRANSPORT_MUST_NOT_RUN');
  } });
  const offline = createModelProvider({ provider: 'offline-test', model: 'ready-fixture',
    complete: async () => ({ candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) });
  const prepared = await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, provider: offline });
  assert.equal(prepared.status, 'ready');
  fixture.store.listHostJobs = async ({ host_id, status, after_job_id, limit }) => {
    assert.equal(host_id, 'test-host');
    assert.equal(after_job_id, null);
    assert.equal(limit, 2);
    return { jobs: status === 'QUEUED' ? [clone(fixture.store.job)] : [],
      next_after_job_id: null };
  };
  const worker = fixture.make();
  assert.equal(await worker.withExclusiveSession(session =>
    session.canRunWithoutReservation()), true);
  const result = await worker.withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: 0 }));
  assert.equal(result.status, 'READY');
  assert.equal(result.outcome.analysis_run_id, prepared.analysis_run_id);
  assert.equal(result.outcome.candidate_source_audit_id,
    prepared.source_audit.candidate_source_audit_id);
  assert.equal(transports, 0);
  const state = JSON.parse(fs.readFileSync(worker.stateFile));
  assert.equal(state.call, null);
});

test('saved READY preflight fails closed and the final guard still refuses changed files', async t => {
  const fixture = await setup(t);
  const offline = createModelProvider({ provider: 'offline-test', model: 'ready-fixture',
    complete: async () => ({ candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) });
  await runLocalStorylineAnalysis({ directory: fixture.directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, provider: offline });
  const queued = () => clone(fixture.store.job);
  fixture.store.listHostJobs = async ({ status }) => ({
    jobs: status === 'QUEUED' ? [queued()] : [], next_after_job_id: null });
  const exactStatus = readLocalStorylineStatus({ directory: fixture.directory,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE });
  for (const changedStatus of [
    { ...clone(exactStatus), writer_lock_present: true },
    { ...clone(exactStatus), runs: [...clone(exactStatus.runs), {
      analysis_run_id: `analysis-run:${'3'.repeat(64)}`,
      analysis_snapshot_id: null, saved_status: 'running', processed_source_units: 0,
      total_source_units: 1, paused: false, failure_code: null, model_cost_usd: null }] }
  ]) {
    assert.equal(await fixture.make({ readStatus: () => changedStatus })
      .withExclusiveSession(session => session.canRunWithoutReservation()), false);
  }
  const exactProfile = fixture.execution.extraction_profile;
  fixture.execution.extraction_profile = PHASE2_PROCESS_PROFILE;
  assert.equal(await fixture.make({ readStatus: () => exactStatus })
    .withExclusiveSession(session => session.canRunWithoutReservation()), false);
  fixture.execution.extraction_profile = exactProfile;
  const worker = fixture.make({ runAnalysis: async ({ provider }) => {
    await provider.complete({ purpose: 'must-be-refused-after-preflight' });
  } });
  assert.equal(await worker.withExclusiveSession(session =>
    session.canRunWithoutReservation()), true);
  let transports = 0;
  fixture.execution.provider_options.transport = async () => { transports += 1; };
  await assert.rejects(worker.withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: 0 })), /DURABLE_CALL_LIMIT_REACHED/);
  assert.equal(transports, 0);

  const cases = [
    { queued: [], paused: [] },
    { queued: [queued(), queued()], paused: [] },
    { queued: [], paused: [{ ...queued(), status: 'PAUSED', outcome: {
      code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
      total_source_units: 2 } }] }
  ];
  for (const value of cases) {
    const next = await setup(t);
    next.store.listHostJobs = async ({ status }) => ({
      jobs: clone(status === 'QUEUED' ? value.queued : value.paused),
      next_after_job_id: null });
    assert.equal(await next.make().withExclusiveSession(session =>
      session.canRunWithoutReservation()), false);
  }
  for (const sourceAudit of [
    { status: 'partial', candidate_source_audit_id: null },
    { status: 'ready', candidate_source_audit_id: null }
  ]) {
    const next = await setup(t);
    next.store.listHostJobs = async ({ status }) => ({
      jobs: status === 'QUEUED' ? [clone(next.store.job)] : [], next_after_job_id: null });
    const readStatus = () => ({ source_bundle_id: next.bundle.bundle_id,
      writer_lock_present: false, runs: [{ analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
        analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`, saved_status: 'ready',
        processed_source_units: 1, total_source_units: 1, source_audit: sourceAudit }] });
    assert.equal(await next.make({ readStatus }).withExclusiveSession(session =>
      session.canRunWithoutReservation()), false);
  }
  const drifted = await setup(t);
  drifted.store.listHostJobs = async ({ status }) => ({
    jobs: status === 'QUEUED' ? [{ ...clone(drifted.store.job), request: {
      ...clone(drifted.store.job.request), binding: {
        ...clone(drifted.store.job.request.binding), source_bundle_id:
          `local-source-bundle:${'0'.repeat(64)}` } } }] : [], next_after_job_id: null });
  assert.equal(await drifted.make().withExclusiveSession(session =>
    session.canRunWithoutReservation()), false);
  const withoutList = await setup(t);
  assert.equal(await withoutList.make().withExclusiveSession(session =>
    session.canRunWithoutReservation()), false);
});

test('a crash after claim is recovered only by the persisted exact token', async t => {
  let crash = true;
  const fixture = await setup(t, { afterClaim: async () => {
    if (crash) { crash = false; throw new Error('CRASH_AFTER_CLAIM'); }
  } });
  await assert.rejects(fixture.make().runOneIteration(), /CRASH_AFTER_CLAIM/);
  assert.equal(fixture.store.claimCalls, 1);
  const result = await fixture.make({ afterClaim: async () => {} }).runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(fixture.store.claimCalls, 1);
  assert.equal(fixture.store.tokenReads, 1);
});

test('a crash after the runner result finalises on reopen without a second call', async t => {
  let transports = 0;
  let crash = true;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  }, afterStage: async phase => {
    if (phase === 'RUNNER_RETURNED' && crash) { crash = false; throw new Error('CRASH_AFTER_RUNNER'); }
  } });
  await assert.rejects(fixture.make().runOneIteration(), /CRASH_AFTER_RUNNER/);
  assert.equal(fixture.store.job.status, 'RUNNING');
  const result = await fixture.make({ afterStage: async () => {} }).runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(transports, 1);
});

test('binding or provider identity drift fails before transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  fixture.execution.durable_invocation_identity.requested_model = 'changed-model';
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('changed assessment partition is binding drift before transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT',
    transport: async () => { transports += 1; } });
  fixture.execution.assessment_partition = 'EVALUATION';
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('a combined job runs one ordinary worker call and reopens the saved pause without another call', async t => {
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  let transports = 0;
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const fixture = await setup(t, { combinedFixture: { primary, prior },
    assessmentPartition: 'DEVELOPMENT', extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    transport: async () => { transports += 1;
      return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' }; } });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(result.outcome.completed_source_units, 1);
  assert.equal(transports, 1);
  const status = readLocalStorylineStatus({ directory: fixture.directory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(status.combined_source_bundle_id, fixture.combined.combined_source_bundle_id);
  assert.deepEqual(await fixture.make().runOneIteration(), result);
  assert.equal(transports, 1);
});

test('a valid replacement supporting passage cannot alter a queued combined job', async t => {
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  let transports = 0;
  const fixture = await setup(t, { combinedFixture: { primary, prior },
    assessmentPartition: 'DEVELOPMENT', transport: async () => { transports += 1; } });
  const { loadCombinedLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  const initial = await loadCombinedLocalSourceBundle({ directory: fixture.directory });
  assert.equal(initial.combinedSourceBundle.combined_source_bundle_id,
    fixture.store.job.request.binding.combined_source_bundle_id);
  const body = structuredClone(fixture.combined);
  delete body.combined_source_bundle_id;
  const unit = prior.bundle.source_units[1];
  assert.ok(unit);
  body.prior_source_evidence.sources[0] = {
    transaction_id: body.transaction_id, admission_set_id: body.admission_set_id,
    document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256 };
  const changed = { combined_source_bundle_id: contentId('combined-local-source-bundle', body), ...body };
  fs.writeFileSync(path.join(fixture.directory, 'combined-source-bundle.json'), JSON.stringify(changed)+'\n');
  const replacement = await loadCombinedLocalSourceBundle({ directory: fixture.directory });
  assert.equal(replacement.bundle.bundle_id, initial.bundle.bundle_id);
  assert.notEqual(replacement.combinedSourceBundle.combined_source_bundle_id,
    initial.combinedSourceBundle.combined_source_bundle_id);
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('a queued combined source binding cannot run with its descriptor missing', async t => {
  let transports = 0;
  const fixture = await setup(t, { assessmentPartition: 'DEVELOPMENT',
    changedBinding: { combined_source_bundle_id: `combined-local-source-bundle:${'e'.repeat(64)}` },
    transport: async () => { transports += 1; } });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('a descriptor introduced after claim cannot change a single-source job input', async t => {
  let transports = 0;
  let directory;
  const fixture = await setup(t, { transport: async () => { transports += 1; },
    afterClaim: async () => fs.writeFileSync(path.join(directory, 'combined-source-bundle.json'), '{}') });
  directory = fixture.directory;
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('source drift during runner preparation is refused before the provider call', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  const result = await fixture.make({ runAnalysis: async ({ provider }) => {
    fs.writeFileSync(path.join(fixture.directory, 'combined-source-bundle.json'), '{}');
    await provider.complete({});
  } }).runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('present invalid assessment partition is never treated as a legacy omission', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  fixture.execution.assessment_partition = '';
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('lost finalise reply is accepted only through exact terminal readback', async t => {
  const fixture = await setup(t);
  const original = fixture.store.compareAndSwapClaim.bind(fixture.store);
  let calls = 0;
  fixture.store.compareAndSwapClaim = async input => {
    const result = await original(input);
    calls += 1;
    if (calls === 2) throw new Error('LOST_FINALISE_REPLY');
    return result;
  };
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(fixture.store.job.status, 'PAUSED');
  assert.equal(fixture.store.job.version, 3);
});

test('lost renewal reply uses exact readback and never repeats renewal or transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const original = fixture.store.compareAndSwapClaim.bind(fixture.store);
  let swaps = 0;
  fixture.store.compareAndSwapClaim = async input => {
    const result = await original(input);
    swaps += 1;
    if (swaps === 1) throw new Error('LOST_RENEW_REPLY');
    return result;
  };
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(swaps, 2);
  assert.equal(transports, 1);
  assert.equal(fixture.store.job.version, 3);
});

test('crash after renewal RPC recovers its exact version without repeating renewal', async t => {
  const fixture = await setup(t);
  const original = fixture.store.compareAndSwapClaim.bind(fixture.store);
  let swaps = 0;
  fixture.store.compareAndSwapClaim = async input => { swaps += 1; return original(input); };
  let crash = true;
  await assert.rejects(fixture.make({ afterRenew: async () => {
    if (crash) { crash = false; throw new Error('CRASH_AFTER_RENEW'); }
  } }).runOneIteration(), /CRASH_AFTER_RENEW/);
  assert.equal(swaps, 1);
  assert.equal(fixture.store.job.status, 'RUNNING');
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'PAUSED');
  assert.equal(swaps, 2);
  assert.equal(fixture.store.job.version, 3);
});

test('a reserved call with no journal response becomes recovery without transport or retry', async t => {
  let transports = 0;
  let stop = true;
  const fixture = await setup(t, { transport: async () => { transports += 1; },
    afterStage: async phase => {
      if (phase === 'CALL_RESERVED' && stop) {
        stop = false;
        throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      }
  } });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  assert.equal(transports, 0);
  assert.equal(fixture.store.claimCalls, 1);
  assert.deepEqual(await fixture.make({ afterStage: async () => {} }).runOneIteration(), result);
  assert.equal(transports, 0);
});

test('a durable transport failure becomes recovery and is never retried', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    throw new Error('fixture transport failed');
  } });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  assert.equal(transports, 1);
  assert.deepEqual(await fixture.make().runOneIteration(), result);
  assert.equal(transports, 1);
  const journalFile = fs.readdirSync(path.join(fixture.directory, 'cli-responses'))[0];
  assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.directory, 'cli-responses', journalFile), 'utf8')).state,
    'TRANSPORT_FAILED');
});

test('an existing local writer lock requires recovery before provider creation', async t => {
  let created = 0;
  const fixture = await setup(t);
  fs.writeFileSync(path.join(fixture.directory, 'local-analysis.lock'),
    JSON.stringify({ lock_id: 'another-writer', pid: process.pid }), { mode: 0o600 });
  const result = await fixture.make({ createProvider() { created += 1; } }).runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_LOCK_ACTIVE');
  assert.equal(created, 0);
});

test('a saved RUNNING analysis requires recovery and is never cleared or resumed', async t => {
  let created = 0;
  const fixture = await setup(t);
  const result = await fixture.make({ createProvider() { created += 1; }, readStatus: () => ({
    writer_lock_present: false, runs: [{ saved_status: 'running' }] }) }).runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE');
  assert.equal(created, 0);
});

test('an expired unknown claim intent is exposed without another claim', async t => {
  let stop = true;
  const fixture = await setup(t, { afterStage: async phase => {
    if (phase === 'CLAIM_INTENT' && stop) { stop = false; throw new Error('CRASH_BEFORE_CLAIM'); }
  } });
  await assert.rejects(fixture.make().runOneIteration(), /CRASH_BEFORE_CLAIM/);
  assert.equal(fixture.store.claimCalls, 0);
  const result = await fixture.make({ afterStage: async () => {} }).runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  assert.equal(fixture.store.claimCalls, 0);
});

test('lease bounds and incomplete READY projections fail closed', async t => {
  const fixture = await setup(t);
  assert.throws(() => createOrdinaryAnalysisWorker({ store: fixture.store, catalogue: { resolve() {} },
    executionCatalogue: { resolve() {} }, hostId: 'test-host', workerId: 'worker-one',
    providerTimeoutMs: 60_000, leaseMs: 90_000,
    stateDirectory: path.join(fixture.parent, 'bad-lease') }), /ORDINARY_ANALYSIS_WORKER_LEASE_INVALID/);
  const result = await fixture.make({ runAnalysis: async () => ({ status: 'ready', analysis_status: 'ready',
    analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
    completed_source_units: fixture.bundle.source_units.length,
    total_source_units: fixture.bundle.source_units.length,
    paused: false, source_audit: { status: 'not_run', candidate_source_audit_id: null } }) }).runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_RUN_FAILED');
});

test('exact acknowledgement archives the result before the next paused iteration', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const firstWorker = fixture.make();
  const first = await firstWorker.runOneIteration();
  assert.throws(() => firstWorker.acknowledgeFinalised({ ...first, version: first.version + 1 }),
    /ACKNOWLEDGEMENT_INVALID/);
  const archive = firstWorker.acknowledgeFinalised(first);
  assert.equal(fs.existsSync(archive), true);
  assert.equal(fs.existsSync(firstWorker.stateFile), false);
  const second = await fixture.make().runOneIteration();
  assert.equal(second.status, 'PAUSED');
  assert.equal(fixture.store.claimCalls, 2);
  assert.equal(transports, 2);
});

test('a failed terminal with no call archives locally without changing the remote failed job', async t => {
  let runnerCalls = 0;
  const fixture = await setup(t);
  const worker = fixture.make({ runAnalysis: async () => {
    runnerCalls += 1;
    return { status: 'FAILED', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  } });
  const failed = await worker.runOneIteration();
  assert.equal(failed.status, 'FAILED');
  assert.deepEqual(failed.outcome, { code: 'ORDINARY_ANALYSIS_RUN_FAILED' });
  assert.equal(runnerCalls, 1);
  const remoteFailed = clone(fixture.store.job);
  assert.equal(remoteFailed.status, 'FAILED');
  const stateFile = worker.stateFile;
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(saved.phase, 'FINALISED');
  assert.equal(saved.call, null);
  const inspection = await worker.withExclusiveSession(session => session.inspect());
  assert.equal(inspection.phase, 'FINALISED');
  assert.equal(inspection.active_record_reserved_call, false);
  assert.equal(inspection.total_durable_reserved_calls, 0);
  const archive = worker.acknowledgeFinalised(failed);
  assert.equal(fs.existsSync(stateFile), false);
  assert.equal(fs.existsSync(archive), true);
  assert.deepEqual(fixture.store.job, remoteFailed);
  const archivedInspection = await fixture.make().withExclusiveSession(session => session.inspect());
  assert.equal(archivedInspection.phase, null);
  assert.equal(archivedInspection.total_durable_reserved_calls, 0);
  assert.equal(runnerCalls, 1);

  const secondFixture = await setup(t);
  const secondWorker = secondFixture.make({ runAnalysis: async () => ({
    status: 'FAILED', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' }
  }) });
  const secondFailed = await secondWorker.runOneIteration();
  const before = fs.readFileSync(secondWorker.stateFile);
  assert.throws(() => secondWorker.acknowledgeFinalised({ ...secondFailed,
    outcome: { code: 'ORDINARY_ANALYSIS_INPUT_INVALID' } }), /ACKNOWLEDGEMENT_INVALID/);
  assert.deepEqual(fs.readFileSync(secondWorker.stateFile), before);
  assert.equal(fs.readdirSync(secondFixture.stateDirectory).filter(name => name.endsWith('.completed')).length, 0);
});

test('successive idle acknowledgements preserve distinct iterations before later work', async t => {
  let emptyClaims = 2;
  const fixture = await setup(t);
  const claimNext = fixture.store.claimNext.bind(fixture.store);
  fixture.store.claimNext = async input => {
    if (emptyClaims > 0) {
      emptyClaims -= 1;
      fixture.store.claimCalls += 1;
      return null;
    }
    return claimNext(input);
  };

  const firstWorker = fixture.make();
  const first = await firstWorker.runOneIteration();
  assert.equal(first.status, 'IDLE');
  const firstArchive = firstWorker.acknowledgeFinalised(first);

  const secondWorker = fixture.make({
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  });
  const second = await secondWorker.runOneIteration();
  assert.equal(second.status, 'IDLE');
  const secondArchive = secondWorker.acknowledgeFinalised(second);
  assert.notEqual(secondArchive, firstArchive);
  assert.equal(fs.existsSync(firstArchive), true);
  assert.equal(fs.existsSync(secondArchive), true);

  const third = await fixture.make({
    randomUUID: () => 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  }).runOneIteration();
  assert.equal(third.status, 'PAUSED');
  assert.equal(fixture.store.claimCalls, 3);
});

test('recomputed malicious worker state is rejected before claim or transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  const result = await fixture.make().runOneIteration();
  const file = path.join(fixture.stateDirectory, 'ordinary-analysis-worker-state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.result = { status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null };
  const { record_sha256: omitted, ...body } = state;
  const stable = value => Array.isArray(value) ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  state.record_sha256 = require('node:crypto').createHash('sha256')
    .update(JSON.stringify(stable(body))).digest('hex');
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await assert.rejects(fixture.make().runOneIteration(), /ORDINARY_ANALYSIS_WORKER_STATE_INVALID/);
  assert.equal(fixture.store.claimCalls, 1);
  assert.equal(transports, 1);
  assert.equal(result.status, 'RECOVERY_REQUIRED');
});

test('changed provider safety controls are binding drift before provider use', async t => {
  let created = 0;
  const fixture = await setup(t);
  fixture.execution.provider_options.maxInputBytes = 32 * 1024;
  const result = await fixture.make({ createProvider() { created += 1; } }).runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(created, 0);
});

test('individually valid but incompatible extraction and audit profiles fail before provider creation', async t => {
  let created = 0;
  const fixture = await setup(t, { sourceAuditProfile: CANDIDATE_SOURCE_AUDIT_PROFILE });
  const result = await fixture.make({ createProvider() { created += 1; } }).runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(created, 0);
});

test('changed authentication or binary identity fails before transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => { transports += 1; } });
  fixture.execution.provider_options.parentEnv = { HOME: path.join(fixture.parent, 'changed-auth') };
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 0);
});

test('lease loss after durable receipt cannot apply the response or finalise under stale ownership', async t => {
  let fixture;
  fixture = await setup(t, { transport: async () => {
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const response = { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
    fixture.store.job.claim.claim_token = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    return response;
  } });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  const journalFile = fs.readdirSync(path.join(fixture.directory, 'cli-responses'))[0];
  assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.directory, 'cli-responses', journalFile), 'utf8')).state,
    'RECEIVED');
  assert.equal(fixture.store.job.status, 'RUNNING');
});

test('the exclusive iteration lock refuses a concurrent worker before another claim', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const fixture = await setup(t, { afterStage: async phase => {
    if (phase === 'CLAIM_INTENT') { entered(); await held; }
  } });
  const first = fixture.make().runOneIteration();
  await started;
  await assert.rejects(fixture.make({ afterStage: async () => {} }).runOneIteration(),
    /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  assert.equal(fixture.store.claimCalls, 0);
  release();
  assert.equal((await first).status, 'PAUSED');
  assert.equal(fixture.store.claimCalls, 1);
});

test('an unproved legacy worker sentinel is never cleared automatically', async t => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-lock-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const stateDirectory = path.join(parent, 'state');
  fs.mkdirSync(stateDirectory, { mode: 0o700 });
  const lock = path.join(stateDirectory, 'ordinary-analysis-worker.lock');
  const child = spawnSync(process.execPath, ['-e', `
    const fs=require('node:fs');
    const descriptor=fs.openSync(${JSON.stringify(lock)},'wx',0o600);
    fs.writeFileSync(descriptor,JSON.stringify({owner:'child-owner',pid:process.pid}));
    fs.fsyncSync(descriptor);fs.closeSync(descriptor);
  `], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const store = { ensureJob() {}, claimNext() { throw new Error('must not claim'); }, readJob() {},
    readJobByClaimToken() {}, compareAndSwapClaim() {} };
  const second = createOrdinaryAnalysisWorker({ store, catalogue: { resolve() {} },
    executionCatalogue: { resolve() {} }, hostId: 'test-host', workerId: 'parent',
    providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory });
  await assert.rejects(second.runOneIteration(), /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  await assert.rejects(second.runOneIteration(), /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
});

test('a recomputed saved call identity cannot authorise replay or transport', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  await fixture.make().runOneIteration();
  const file = path.join(fixture.stateDirectory, 'ordinary-analysis-worker-state.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  state.phase = 'CALL_RESERVED';
  state.result = null;
  state.call.durable_invocation_identity.requested_model = 'forged-model';
  fixture.store.job = clone(state.job);
  const { record_sha256: omitted, ...body } = state;
  const stable = value => Array.isArray(value) ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  state.record_sha256 = require('node:crypto').createHash('sha256')
    .update(JSON.stringify(stable(body))).digest('hex');
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  const result = await fixture.make().runOneIteration();
  assert.equal(result.status, 'FAILED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_BINDING_DRIFT');
  assert.equal(transports, 1);
});

test('lease abort during transport is recovery, never a clean pause or retry', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: input => new Promise((resolve, reject) => {
    transports += 1;
    if (input.signal.aborted) { reject(new Error('CODEX_CLI_ABORTED')); return; }
    input.signal.addEventListener('abort', () => reject(new Error('CODEX_CLI_ABORTED')), { once: true });
  }) });
  const settings = { providerTimeoutMs: 1, leaseMs: 30_002 };
  const result = await fixture.make(settings).runOneIteration();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  assert.equal(fixture.store.job.status, 'RECOVERY_REQUIRED');
  assert.equal(transports, 1);
  assert.deepEqual(await fixture.make(settings).runOneIteration(), result);
  assert.equal(transports, 1);
});

test('host recovery exposes an expired unknown claim as recovery and never requeues it', async t => {
  const fixture = await setup(t);
  const recovered = { ...clone(fixture.store.job), status: 'RECOVERY_REQUIRED', version: 2,
    updated_at: '2026-09-06T12:10:00.000Z', claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
  fixture.store.recoverNextExpired = async input => {
    assert.deepEqual(input, { host_id: 'test-host' });
    return clone(recovered);
  };
  const result = await fixture.make().recoverExpiredHostClaim();
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(result.outcome.code, 'ORDINARY_ANALYSIS_LEASE_EXPIRED');
  assert.equal(fixture.store.claimCalls, 0);
});

test('an exclusive session holds the existing worker lock across owned work and waits', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let entered;
  const active = new Promise(resolve => { entered = resolve; });
  const events = [];
  const sessionRun = worker.withExclusiveSession(async session => {
    events.push('session');
    const result = await session.runOneIteration();
    events.push(result.status);
    entered();
    await held;
    return session.acknowledgeFinalised(result);
  });
  await active;
  await assert.rejects(worker.runOneIteration(), /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  await assert.rejects(fixture.make().recoverExpiredHostClaim(),
    /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory,
    'ordinary-analysis-worker.kernel-lock-v1')), true);
  release();
  const archive = await sessionRun;
  assert.deepEqual(events, ['session', 'PAUSED']);
  assert.equal(fs.existsSync(archive), true);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory,
    'ordinary-analysis-worker.kernel-lock-v1')), true);
});

test('an unconfirmed source child retains the existing lock across graceful stop and restart', async t => {
  const fixture = await setup(t);
  let session;
  await fixture.make().withExclusiveSession(async current => {
    session = current;
    current.quarantineSourceCapture();
    await assert.rejects(current.runOneIteration(), /SOURCE_CAPTURE_QUARANTINED$/);
    assert.throws(() => current.inspect(), /SOURCE_CAPTURE_QUARANTINED$/);
  });
  const lock = path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock');
  assert.equal(fs.existsSync(lock), true);
  const savedLock = fs.readFileSync(lock);
  assert.equal(fixture.store.claimCalls, 0);
  const restarted = fixture.make();
  await assert.rejects(restarted.runOneIteration(), /LOCK/);
  let entered = false;
  await assert.rejects(restarted.withExclusiveSession(() => { entered = true; }), /LOCK/);
  assert.equal(entered, false);
  assert.equal(fixture.store.claimCalls, 0);
  assert.deepEqual(fs.readFileSync(lock), savedLock);
  assert.throws(() => session.quarantineSourceCapture(), /SESSION_CLOSED$/);
});

test('source quarantine also retains the lock when its session callback fails', async t => {
  const fixture = await setup(t);
  await assert.rejects(fixture.make().withExclusiveSession(current => {
    current.quarantineSourceCapture();
    throw new Error('SOURCE_PROCESS_UNCONFIRMED');
  }), /SOURCE_PROCESS_UNCONFIRMED$/);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), true);
  assert.equal(fixture.store.claimCalls, 0);
});

test('failed source-quarantine marker creation leaves a durable kernel-file block', async t => {
  const fixture = await setup(t);
  await assert.rejects(fixture.make().withExclusiveSession(current => {
    fs.chmodSync(fixture.stateDirectory, 0o500);
    try { current.quarantineSourceCapture(); }
    finally { fs.chmodSync(fixture.stateDirectory, 0o700); }
  }), /ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE/);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), false);
  assert.ok(fs.statSync(path.join(fixture.stateDirectory,
    'ordinary-analysis-worker.kernel-lock-v1')).size > 0);
  let entered = false;
  await assert.rejects(fixture.make().withExclusiveSession(() => { entered = true; }),
    /ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE/);
  assert.equal(entered, false);
  assert.equal(fixture.store.claimCalls, 0);
});

test('the actual service retains the lock after an unreaped source, including a source-disabled restart', async t => {
  const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');
  const fixture = await setup(t);
  let sourceCalls = 0;
  const options = { worker: fixture.make(), publisher: { publish() { assert.fail('NO_PUBLISH'); } },
    maxTotalReservedCalls: 1, maxIterations: 1,
    sourceIntakeDriver: { runOneIteration() {
      sourceCalls += 1;
      throw new Error('ORDINARY_SOURCE_INTAKE_DRIVER_CAPTURE_NOT_REAPED');
    } } };
  assert.equal((await runOrdinaryAnalysisService(options)).reason, 'SOURCE_RECOVERY_REQUIRED');
  const restarted = { ...options, worker: fixture.make() };
  delete restarted.sourceIntakeDriver;
  await assert.rejects(runOrdinaryAnalysisService(restarted), /SESSION_FAILED$/);
  assert.equal(sourceCalls, 1);
  assert.equal(fixture.store.claimCalls, 0);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), true);
});

test('a proved pre-capture reserve failure clears the source guard for a real-worker restart', async t => {
  const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');
  const fixture = await setup(t);
  let captures = 0;
  const sourceIntakeDriver = createOrdinarySourceIntakeDriver({
    intakeStore: {
      async listHostIntakes() { return { intakes: [], next_after_intake_id: null }; },
      async readJob() { assert.fail('NO_READ'); },
      async reserveNext() { throw new Error('LOST_RESERVE_RESPONSE'); }
    },
    completion: { async completeSaved() { assert.fail('NO_COMPLETION'); } },
    captureProcess: { async run() { captures += 1; } },
    host_id: 'test-host', worker_id: 'source-worker', clock: () => Date.parse('2026-09-08T12:00:00.000Z'),
    uuid: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  });
  const options = { worker: fixture.make(), publisher: { publish() { assert.fail('NO_PUBLISH'); } },
    maxTotalReservedCalls: 1, maxIterations: 1, sourceIntakeDriver };
  assert.equal((await runOrdinaryAnalysisService(options)).reason, 'SOURCE_RECOVERY_REQUIRED');
  assert.equal(captures, 0);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), false);

  const restarted = { ...options, worker: fixture.make() };
  delete restarted.sourceIntakeDriver;
  assert.notEqual((await runOrdinaryAnalysisService(restarted)).reason, 'SOURCE_RECOVERY_REQUIRED');
});

test('source guard completion refuses and preserves a replaced path without following it', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  const guard = path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock');
  const target = path.join(fixture.stateDirectory, 'replacement-target');
  fs.writeFileSync(target, 'PRIVATE');
  await assert.rejects(worker.withExclusiveSession(current => {
    current.beginSourceCapture();
    fs.unlinkSync(guard);
    fs.symlinkSync(target, guard);
    current.completeSourceCapture();
  }), /ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE/);
  assert.equal(fs.lstatSync(guard).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'PRIVATE');
});

test('exclusive session releases on return and error and expires its capabilities', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  let expired;
  assert.equal(await worker.withExclusiveSession(session => {
    expired = session;
    assert.deepEqual(Object.keys(session).sort(), ['acknowledgeFinalised',
      'beginSourceCapture', 'canRunWithoutReservation', 'completeSourceCapture', 'inspect',
      'quarantineSourceCapture', 'recoverExpiredHostClaim', 'runOneIteration']);
    return 'done';
  }), 'done');
  await assert.rejects(expired.runOneIteration(), /ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED/);
  assert.throws(() => expired.acknowledgeFinalised({}), /ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED/);
  assert.throws(() => expired.inspect(), /ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED/);
  await assert.rejects(expired.recoverExpiredHostClaim(), /ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED/);
  await assert.rejects(worker.withExclusiveSession(async () => {
    throw new Error('CALLBACK_FAILED');
  }), /CALLBACK_FAILED/);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), false);
  assert.equal((await worker.runOneIteration()).status, 'PAUSED');
});

test('a detached owned operation keeps the session lock until settlement and reports misuse', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const fixture = await setup(t, { afterStage: async phase => {
    if (phase === 'CLAIM_INTENT') { entered(); await held; }
  } });
  const worker = fixture.make();
  let capability;
  const sessionResult = worker.withExclusiveSession(session => {
    capability = session;
    session.runOneIteration();
    return 'callback-returned';
  });
  await started;
  assert.throws(() => capability.inspect(), /ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED/);
  await assert.rejects(fixture.make({ afterStage: async () => {} }).runOneIteration(),
    /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  release();
  await assert.rejects(sessionResult, /ORDINARY_ANALYSIS_WORKER_SESSION_OPERATION_DETACHED/);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock')), false);
  assert.equal((await fixture.make({ afterStage: async () => {} }).runOneIteration()).status, 'PAUSED');

  let releaseRecovery;
  const heldRecovery = new Promise(resolve => { releaseRecovery = resolve; });
  let enteredRecovery;
  const recoveryStarted = new Promise(resolve => { enteredRecovery = resolve; });
  fixture.store.recoverNextExpired = async () => {
    enteredRecovery();
    await heldRecovery;
    throw new Error('RECOVERY_FAILED');
  };
  const recoveryWorker = fixture.make({ afterStage: async () => {} });
  const detachedRecovery = recoveryWorker.withExclusiveSession(session => {
    session.recoverExpiredHostClaim();
    return 'callback-returned';
  });
  await recoveryStarted;
  await assert.rejects(fixture.make().runOneIteration(), /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  releaseRecovery();
  await assert.rejects(detachedRecovery, error =>
    /ORDINARY_ANALYSIS_WORKER_SESSION_OPERATION_DETACHED/.test(error.message)
      && error.cause?.message === 'RECOVERY_FAILED');
});

test('exclusive session preserves falsy callback failures and releases its lock', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  for (const failure of [null, undefined, 0, false]) {
    let rejected = false;
    try { await worker.withExclusiveSession(() => { throw failure; }); }
    catch (error) { rejected = true; assert.equal(error, failure); }
    assert.equal(rejected, true);
    assert.equal((await worker.withExclusiveSession(session => session.inspect())).phase, null);
  }
});

test('session inspection counts durable reservations across cold restart and uncertain calls', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const first = fixture.make();
  const firstResult = await first.runOneIteration();
  assert.equal(firstResult.status, 'PAUSED');
  const current = await first.withExclusiveSession(session => session.inspect());
  assert.deepEqual(current, { phase: 'FINALISED', terminal_result: firstResult,
    active_record_reserved_call: true, total_durable_reserved_calls: 1 });
  assert.equal(current.total_durable_reserved_calls, 1);
  const activeState = JSON.parse(fs.readFileSync(first.stateFile, 'utf8'));
  const duplicateArchive = `${first.stateFile}.${activeState.record_sha256}.completed`;
  fs.copyFileSync(first.stateFile, duplicateArchive);
  assert.equal((await first.withExclusiveSession(session => session.inspect()))
    .total_durable_reserved_calls, 1);
  fs.unlinkSync(duplicateArchive);
  first.acknowledgeFinalised(firstResult);
  const reopened = fixture.make();
  const archived = await reopened.withExclusiveSession(session => session.inspect());
  assert.deepEqual(archived, { phase: null, terminal_result: null,
    active_record_reserved_call: false, total_durable_reserved_calls: 1 });
  assert.equal(transports, 1);

  const uncertain = await setup(t, { afterStage: async phase => {
    if (phase === 'CALL_RESERVED') throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
  } });
  const recovery = await uncertain.make().runOneIteration();
  assert.equal(recovery.status, 'RECOVERY_REQUIRED');
  const uncertainInspection = await uncertain.make().withExclusiveSession(session => session.inspect());
  assert.equal(uncertainInspection.phase, 'FINALISED');
  assert.deepEqual(uncertainInspection.terminal_result, recovery);
  assert.equal(uncertainInspection.active_record_reserved_call, true);
  assert.equal(uncertainInspection.total_durable_reserved_calls, 1);
});

test('session inspection accepts an older completed timeout tuple with the configured lease margin', async t => {
  const fixture = await setup(t);
  const oldWorker = fixture.make({ providerTimeoutMs: 300_000, leaseMs: 360_000 });
  const result = await oldWorker.runOneIteration();
  const archive = oldWorker.acknowledgeFinalised(result);
  const before = fs.readFileSync(archive);

  const inspection = await fixture.make({ providerTimeoutMs: 600_000, leaseMs: 660_000 })
    .withExclusiveSession(session => session.inspect());

  assert.deepEqual(inspection, { phase: null, terminal_result: null,
    active_record_reserved_call: false, total_durable_reserved_calls: 1 });
  assert.deepEqual(fs.readFileSync(archive), before);

  const currentWorker = fixture.make({ providerTimeoutMs: 600_000, leaseMs: 660_000,
    randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  const currentResult = await currentWorker.runOneIteration();
  currentWorker.acknowledgeFinalised(currentResult);
  assert.equal((await currentWorker.withExclusiveSession(session => session.inspect()))
    .total_durable_reserved_calls, 2);
  assert.deepEqual(fs.readFileSync(archive), before);
});

test('session inspection keeps active and completed timeout migration bounds strict', async t => {
  const fixture = await setup(t);
  const oldWorker = fixture.make({ providerTimeoutMs: 300_000, leaseMs: 360_000 });
  const result = await oldWorker.runOneIteration();
  const archive = oldWorker.acknowledgeFinalised(result);
  const oldState = JSON.parse(fs.readFileSync(archive, 'utf8'));
  const currentWorker = fixture.make({ providerTimeoutMs: 600_000, leaseMs: 660_000 });

  fs.copyFileSync(archive, currentWorker.stateFile);
  await assert.rejects(currentWorker.withExclusiveSession(session => session.inspect()),
    /ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH/);
  fs.unlinkSync(currentWorker.stateFile);

  for (const [providerTimeoutMs, leaseMs] of [[700_000, 760_000], [300_000, 370_000]]) {
    fs.unlinkSync(archive);
    const changed = reseal({ ...oldState, provider_timeout_ms: providerTimeoutMs, lease_ms: leaseMs,
      claim_intent: { ...oldState.claim_intent, provider_timeout_ms: providerTimeoutMs },
      job: { ...oldState.job, claim: { ...oldState.job.claim,
        provider_timeout_ms: providerTimeoutMs } } });
    const changedArchive = `${currentWorker.stateFile}.${changed.record_sha256}.completed`;
    fs.writeFileSync(changedArchive, `${JSON.stringify(changed)}\n`, { mode: 0o600 });
    await assert.rejects(currentWorker.withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH/);
    fs.unlinkSync(changedArchive);
    fs.writeFileSync(archive, `${JSON.stringify(oldState)}\n`, { mode: 0o600 });
  }
});

test('session call ceiling refuses a new durable reservation and retains CLAIMED state', async t => {
  let transports = 0;
  const empty = await setup(t, { transport: async () => { transports += 1; } });
  await assert.rejects(empty.make().withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: 0 })),
  /ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED/);
  assert.equal(transports, 0);
  const emptyInspection = await empty.make().withExclusiveSession(session => session.inspect());
  assert.equal(emptyInspection.phase, 'CLAIMED');
  assert.equal(emptyInspection.active_record_reserved_call, false);
  assert.equal(emptyInspection.total_durable_reserved_calls, 0);

  const capped = await setup(t, { transport: async () => {
    transports += 1;
    const output = { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { exitCode: 0, exitSignal: null, stdout: jsonl(output), stderr: '' };
  } });
  const first = capped.make();
  const paused = await first.runOneIteration();
  first.acknowledgeFinalised(paused);
  const before = transports;
  await assert.rejects(capped.make({ randomUUID: () =>
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }).withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: 1 })),
  /ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED/);
  assert.equal(transports, before);
  const inspection = await capped.make().withExclusiveSession(session => session.inspect());
  assert.equal(inspection.phase, 'CLAIMED');
  assert.equal(inspection.active_record_reserved_call, false);
  assert.equal(inspection.total_durable_reserved_calls, 1);
  await assert.rejects(capped.make().withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: Infinity })), /SESSION_OPTIONS_INVALID/);
});

test('a saved CALL_RESERVED zero-call continuation remains allowed at the ceiling', async t => {
  const fixture = await setup(t);
  let captured;
  let providerCalls = 0;
  let runnerCalls = 0;
  const overrides = {
    afterStage: async (phase, state) => {
      if (phase === 'CALL_RESERVED' && !captured) captured = clone(state);
    },
    createProvider: () => ({
      durableInvocationIdentity: clone(fixture.execution.durable_invocation_identity),
      async complete() { providerCalls += 1; return {}; }
    }),
    runAnalysis: async ({ provider }) => {
      runnerCalls += 1;
      if (runnerCalls === 1) await provider.complete({});
      return { status: 'partial', analysis_status: 'partial', paused: true,
        completed_source_units: runnerCalls, total_source_units: 10,
        interrupted_call_requires_recovery: false, source_audit: { status: 'not_run' } };
    }
  };
  const first = await fixture.make(overrides).runOneIteration();
  assert.equal(first.status, 'PAUSED');
  assert.equal(providerCalls, 1);
  assert.equal(captured.phase, 'CALL_RESERVED');
  fixture.store.job = clone(captured.job);
  fs.writeFileSync(fixture.make().stateFile, `${JSON.stringify(captured)}\n`, { mode: 0o600 });
  const replayed = await fixture.make(overrides).withExclusiveSession(session =>
    session.runOneIteration({ maxTotalReservedCalls: 1 }));
  assert.equal(replayed.status, 'PAUSED');
  assert.equal(providerCalls, 1);
  assert.equal(runnerCalls, 2);
});

test('terminal records cannot hide or change the exact one-call reservation', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  await worker.runOneIteration();
  const original = JSON.parse(fs.readFileSync(worker.stateFile, 'utf8'));
  assert.equal(original.call.reserved_calls, 1);
  const invalidCalls = [{ ...original.call, reserved_calls: 0 },
    { ...original.call, reserved_calls: 2 }, { ...original.call, reserved_calls: '1' },
    { reserved_calls: 0 }, { ...original.call, extra: true }];
  for (const phase of ['FINALISED', 'RECOVERY_REQUIRED']) {
    for (const call of invalidCalls) {
      const state = reseal({ ...original, phase, call,
        ...(phase === 'RECOVERY_REQUIRED' ? { result: { status: 'RECOVERY_REQUIRED',
          outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
          ordinary_analysis_job_id: original.job.ordinary_analysis_job_id,
          version: original.job.version } } : {}) });
      fs.writeFileSync(worker.stateFile, JSON.stringify(state), { mode: 0o600 });
      await assert.rejects(worker.withExclusiveSession(session => session.inspect()), /STATE_INVALID/);
    }
  }
  const idle = reseal({ ...original, job: null, result: {
    status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null } });
  fs.writeFileSync(worker.stateFile, JSON.stringify(idle), { mode: 0o600 });
  await assert.rejects(worker.withExclusiveSession(session => session.inspect()), /STATE_INVALID/);
  fs.unlinkSync(worker.stateFile);
  for (const call of invalidCalls) {
    const state = reseal({ ...original, call });
    const archive = `${worker.stateFile}.${state.record_sha256}.completed`;
    fs.writeFileSync(archive, JSON.stringify(state), { mode: 0o600 });
    await assert.rejects(worker.withExclusiveSession(session => session.inspect()), /ARCHIVE_INVALID/);
    fs.unlinkSync(archive);
  }
});

test('saved terminal claims must match their original intent and worker', async t => {
  const fixture = await setup(t);
  const worker = fixture.make();
  await worker.runOneIteration();
  const original = JSON.parse(fs.readFileSync(worker.stateFile, 'utf8'));
  const invalid = [
    { ...original, claim_intent: { ...original.claim_intent,
      claim_token: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } },
    { ...original, claim_intent: { ...original.claim_intent, lease_expires_at: 'invalid' } },
    { ...original, job: { ...original.job,
      claim: { ...original.job.claim, worker_id: 'changed-worker' } } }
  ];
  for (const value of invalid) {
    const state = reseal(value);
    fs.writeFileSync(worker.stateFile, JSON.stringify(state), { mode: 0o600 });
    await assert.rejects(worker.withExclusiveSession(session => session.inspect()), /STATE_INVALID/);
    fs.unlinkSync(worker.stateFile);
    const archive = `${worker.stateFile}.${state.record_sha256}.completed`;
    fs.writeFileSync(archive, JSON.stringify(state), { mode: 0o600 });
    await assert.rejects(worker.withExclusiveSession(session => session.inspect()), /ARCHIVE_INVALID/);
    fs.unlinkSync(archive);
  }
});

test('session inspection refuses unsafe or conflicting completed lifecycle records', async t => {
  async function completedFixture() {
    const fixture = await setup(t);
    const worker = fixture.make();
    const result = await worker.runOneIteration();
    const archive = worker.acknowledgeFinalised(result);
    return { fixture, archive, state: JSON.parse(fs.readFileSync(archive, 'utf8')) };
  }

  {
    const { fixture, archive } = await completedFixture();
    fs.writeFileSync(archive, '{', { mode: 0o600 });
    await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_INVALID/);
  }
  {
    const { fixture, archive } = await completedFixture();
    const target = `${archive}.target`;
    fs.renameSync(archive, target);
    fs.symlinkSync(target, archive);
    await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE/);
  }
  {
    const { fixture, archive } = await completedFixture();
    const originalOpen = fs.openSync;
    let swapped = false;
    fs.openSync = function openWithFifoSwap(target, flags, ...rest) {
      if (!swapped && target === archive && (flags & fs.constants.O_RDONLY) === fs.constants.O_RDONLY) {
        swapped = true;
        fs.unlinkSync(archive);
        const made = spawnSync('mkfifo', [archive], { encoding: 'utf8' });
        assert.equal(made.status, 0, made.stderr);
        fs.chmodSync(archive, 0o600);
      }
      return originalOpen.call(this, target, flags, ...rest);
    };
    try {
      await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
        /ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE/);
    } finally { fs.openSync = originalOpen; }
    assert.equal(swapped, true);
  }
  {
    const { fixture, archive } = await completedFixture();
    fs.renameSync(archive, archive.replace(/[a-f0-9]{64}\.completed$/,
      `${'f'.repeat(64)}.completed`));
    await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_FILENAME_INVALID/);
  }
  {
    const { fixture, archive, state } = await completedFixture();
    fs.unlinkSync(archive);
    const changed = reseal({ ...state, worker_id: 'changed-worker',
      job: { ...state.job, claim: { ...state.job.claim, worker_id: 'changed-worker' } } });
    fs.writeFileSync(`${fixture.make().stateFile}.${changed.record_sha256}.completed`,
      `${JSON.stringify(changed)}\n`, { mode: 0o600 });
    await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH/);
  }
  {
    const { fixture, archive, state } = await completedFixture();
    const conflict = reseal({ ...state, result: { ...state.result,
      outcome: { ...state.result.outcome, completed_source_units: 0 } } });
    fs.writeFileSync(`${fixture.make().stateFile}.${conflict.record_sha256}.completed`,
      `${JSON.stringify(conflict)}\n`, { mode: 0o600 });
    await assert.rejects(fixture.make().withExclusiveSession(session => session.inspect()),
      /ORDINARY_ANALYSIS_WORKER_ARCHIVE_CONFLICT/);
    assert.equal(fs.existsSync(archive), true);
  }
});

test('a hard process exit releases exclusive session ownership for a clean restart', async t => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-session-crash-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const stateDirectory = path.join(parent, 'state');
  const modulePath = path.resolve(__dirname, '../lib/storylines/ordinary-analysis-worker.js');
  const child = spawnSync(process.execPath, ['-e', `
    const { createOrdinaryAnalysisWorker } = require(${JSON.stringify(modulePath)});
    const store = { ensureJob(){}, claimNext(){}, readJob(){}, readJobByClaimToken(){}, compareAndSwapClaim(){} };
    const worker = createOrdinaryAnalysisWorker({ store, catalogue:{resolve(){}},
      executionCatalogue:{resolve(){}}, hostId:'host', workerId:'worker', providerTimeoutMs:60000,
      leaseMs:120000, stateDirectory:${JSON.stringify(stateDirectory)} });
    worker.withExclusiveSession(() => process.kill(process.pid, 'SIGKILL'));
  `], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(fs.existsSync(path.join(stateDirectory, 'ordinary-analysis-worker.lock')), false);
  const worker = createOrdinaryAnalysisWorker({
    store: { ensureJob() {}, claimNext() {}, readJob() {}, readJobByClaimToken() {}, compareAndSwapClaim() {} },
    catalogue: { resolve() {} }, executionCatalogue: { resolve() {} }, hostId: 'host', workerId: 'worker',
    providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory
  });
  await worker.withExclusiveSession(() => {});
  assert.equal(fs.existsSync(path.join(stateDirectory,
    'ordinary-analysis-worker.kernel-lock-v1')), true);
});
