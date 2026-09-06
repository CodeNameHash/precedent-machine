const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');

const workerModule = require('../lib/storylines/ordinary-analysis-worker');
const { LOCAL_ANALYSIS_RUNNER_VERSION, createOrdinaryAnalysisWorker,
  ordinaryAnalysisProfileIdentity, ordinaryAnalysisProviderSettingsDigest } = workerModule;

test('ordinary worker module exposes the bounded one-iteration boundary', () => {
  assert.equal(typeof createOrdinaryAnalysisWorker, 'function');
  assert.equal(typeof ordinaryAnalysisProfileIdentity, 'function');
  assert.equal(typeof ordinaryAnalysisProviderSettingsDigest, 'function');
});

function clone(value) { return JSON.parse(JSON.stringify(value)); }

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
  sourceAuditProfile = PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const directory = path.join(parent, 'analysis-input');
  saveLocalSourceBundle({ directory, bundle });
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
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(extractionProfile),
    source_audit_profile_identity: ordinaryAnalysisProfileIdentity(sourceAuditProfile),
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
    provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(identity, options), ...changedBinding };
  const catalogue = { resolve: () => clone(binding) };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue,
  clock: () => '2026-09-06T12:00:00.000Z' });
  const store = new MemoryJobStore(queued);
  const execution = { directory, extraction_profile: extractionProfile,
    source_audit_profile: sourceAuditProfile,
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION, durable_invocation_identity: clone(identity),
    provider_options: options };
  const make = overrides => createOrdinaryAnalysisWorker({ store, catalogue,
    executionCatalogue: { resolve: () => execution }, hostId: 'test-host', workerId: 'worker-one',
    providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory,
    clock: () => '2026-09-06T12:00:01.000Z',
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    afterStage, afterClaim, ...overrides });
  return { bundle, directory, execution, identity, make, parent, stateDirectory, store };
}

test('one native response produces a clean durable pause and a cold reopen makes no call', async t => {
  let transports = 0;
  const fixture = await setup(t, { transport: async () => {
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

test('a second process cannot enter and a crashed process lock is never cleared automatically', async t => {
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
