'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runOrdinaryAnalysisServiceSupervisor, runServiceThroughMain, settingsIdentity }
  = require('../lib/server/ordinary-analysis-service-supervisor');
const { main: serviceMain } = require('../lib/server/ordinary-analysis-service-cli');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');
const { createOrdinaryAnalysisWorker, LOCAL_ANALYSIS_RUNNER_VERSION,
  ordinaryAnalysisProfileIdentity, ordinaryAnalysisProviderSettingsDigest }
  = require('../lib/storylines/ordinary-analysis-worker');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

function env(ceiling = '4', marker = 'one') {
  return { STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: ceiling, MARKER: marker };
}
function stopped(reason, used = 0) {
  return { status: 'STOPPED', reason, iterations: 1,
    total_durable_reserved_calls: used, last_job_id: null };
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }

class IntegrationJobStore {
  constructor(job) { this.job = clone(job); }
  async ensureJob() { throw new Error('ENSURE_FORBIDDEN'); }
  async claimNext(input) {
    if (!['QUEUED', 'PAUSED'].includes(this.job.status)) return null;
    this.job = { ...this.job, status: 'RUNNING', version: this.job.version + 1,
      updated_at: input.claimed_at, claim: { claim_token: input.claim_token,
        worker_id: input.worker_id, host_id: input.host_id,
        provider_timeout_ms: input.provider_timeout_ms, claimed_at: input.claimed_at,
        lease_expires_at: input.lease_expires_at }, outcome: null };
    return clone(this.job);
  }
  async readJob(id) { return id === this.job.ordinary_analysis_job_id ? clone(this.job) : null; }
  async readJobByClaimToken(token) {
    return this.job.claim?.claim_token === token ? clone(this.job) : null;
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

test('iteration limits continue only under the same immutable settings and remaining budget', async () => {
  const calls = [];
  const results = [stopped('ITERATION_LIMIT', 1), stopped('ITERATION_LIMIT', 3),
    stopped('RESERVATION_LIMIT', 4)];
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async input => { calls.push(input); return results.shift(); }, wait: async () => {} });
  assert.equal(result.reason, 'RESERVATION_LIMIT');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(row => row.settings_identity), [calls[0].settings_identity,
    calls[0].settings_identity, calls[0].settings_identity]);
  assert.equal(results.length, 0);
});

test('an iteration-limited session with no call progress waits before another session', async () => {
  const waits = [];
  const results = [stopped('ITERATION_LIMIT', 0), stopped('RESERVATION_LIMIT', 0)];
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async () => results.shift(), wait: async ms => { waits.push(ms); } });
  assert.equal(result.reason, 'RESERVATION_LIMIT');
  assert.deepEqual(waits, [1000]);
});

test('the default no-progress backoff stops promptly on an operator signal', async () => {
  const controller = new AbortController();
  let calls = 0;
  const started = Date.now();
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    signal: controller.signal, runService: async () => {
      calls += 1;
      setTimeout(() => controller.abort(), 10);
      return stopped('ITERATION_LIMIT', 0);
    } });
  assert.equal(result.reason, 'SIGNAL');
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 500);
});

test('a settings change stops before another service session', async () => {
  let reads = 0; let calls = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => env('4', ++reads <= 2 ? 'one' : 'two'),
    runService: async () => { calls += 1; return stopped('ITERATION_LIMIT', 1); }, wait: async () => {} });
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(calls, 1);
});

for (const reason of ['RECOVERY_REQUIRED', 'FAILED', 'SOURCE_RECOVERY_REQUIRED',
  'RECOVERY_REPLAYED', 'PRE_AUDIT_CHECKPOINT_APPLIED', 'SIGNAL', 'RESERVATION_LIMIT']) {
  test(`${reason} never restarts automatically`, async () => {
    let calls = 0;
    const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
      runService: async () => { calls += 1; return stopped(reason, reason === 'RESERVATION_LIMIT' ? 4 : 1); },
      wait: async () => {} });
    assert.equal(result.reason, reason);
    assert.equal(calls, 1);
  });
}

test('one crash may restart into existing recovery state without changing authority', async () => {
  let calls = 0;
  const waits = [];
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async input => {
      calls += 1;
      if (calls === 1) throw new Error('PROCESS_CRASH_AFTER_RESERVATION');
      assert.equal(input.absolute_call_ceiling, 4);
      return stopped('RECOVERY_REQUIRED', 1);
    }, wait: async ms => { waits.push(ms); }, maxCrashRestarts: 1 });
  assert.equal(result.reason, 'RECOVERY_REQUIRED');
  assert.equal(calls, 2);
  assert.deepEqual(waits, [1000]);
});

test('actual main, service and worker preserve a reserved call across a supervisor crash', async t => {
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-worker-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'source');
  const stateDirectory = path.join(root, 'state');
  saveLocalSourceBundle({ directory, bundle });
  let transports = 0;
  const providerOptions = { binaryPath: '/bin/false', parentEnv: { HOME: root },
    transportIdentity: 'supervisor-crash-transport/1.0.0',
    nativeFinalReaderIdentity: 'supervisor-crash-native-final/1.0.0',
    transport: async () => { transports += 1; throw new Error('TRANSPORT_CRASH'); },
    nativeFinalReader: async () => ({ state: 'ABSENT' }) };
  const invocation = createCodexCliModelProvider(providerOptions).durableInvocationIdentity;
  const binding = { host_id: 'test-host', source_bundle_id: bundle.bundle_id,
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(DISCLOSURE_PROCESS_PROFILE),
    source_audit_profile_identity:
      ordinaryAnalysisProfileIdentity(PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE),
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
    provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(invocation, providerOptions) };
  const catalogue = { resolve: key => key === 'fixture' ? clone(binding) : null };
  const execution = { directory, extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    source_audit_profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
    durable_invocation_identity: clone(invocation), provider_options: providerOptions };
  const job = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue,
  clock: () => '2026-09-06T12:00:00.000Z' });
  const jobStore = new IntegrationJobStore(job);
  let token = 0;
  let healthBegins = 0;
  let healthCloses = 0;
  let healthDirectTerminals = 0;
  const makeWorker = () => createOrdinaryAnalysisWorker({ store: jobStore, catalogue,
    executionCatalogue: { resolve: () => execution }, hostId: 'test-host', workerId: 'worker-one',
    providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory,
    clock: () => '2026-09-06T12:00:01.000Z',
    randomUUID: () => `00000000-0000-4000-8000-${String(++token).padStart(12, '0')}` });
  let sessions = 0;
  const errors = [];
  const mainImpl = (argv, options) => serviceMain(argv, { ...options, runtimeFactory: () => ({
    checkConfig: () => ({ status: 'CONFIG_OK' }),
    async run({ signal, healthLifecycle }) {
      let result;
      try {
        result = await runOrdinaryAnalysisService({ worker: makeWorker(),
          publisher: { publish() { throw new Error('PUBLISH_FORBIDDEN'); } },
          maxTotalReservedCalls: 4, maxIterations: 1, signal, healthLifecycle,
          reconciler: { async reconcile() {
            return jobStore.job.status === 'RECOVERY_REQUIRED'
              ? { state: 'BLOCKED', ordinary_analysis_job_id: jobStore.job.ordinary_analysis_job_id }
              : { state: 'CLEAR', ordinary_analysis_job_id: null };
          } },
          wait: async () => {} });
      } catch (error) { errors.push(error.message); throw error; }
      sessions += 1;
      if (sessions === 1) throw new Error('PROCESS_CRASH_AFTER_DURABLE_RESERVATION');
      return result;
    }
  }) });
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: input => runServiceThroughMain({ ...input, mainImpl }), wait: async () => {},
    healthLifecycleFactory: () => ({
      async begin() {
        healthBegins += 1;
        return { observe() {}, async close() { healthCloses += 1; } };
      },
      async recordTerminal() { healthDirectTerminals += 1; }
    }) });
  assert.equal(result.reason, 'RECOVERY_REQUIRED', JSON.stringify({ sessions, transports, errors,
    job_status: jobStore.job.status }));
  assert.equal(result.total_durable_reserved_calls, 1);
  assert.equal(sessions, 2);
  assert.equal(transports, 1);
  assert.equal(healthBegins, 2);
  assert.equal(healthCloses, 2);
  assert.equal(healthDirectTerminals, 0);
  assert.equal(jobStore.job.status, 'RECOVERY_REQUIRED');
});

test('a crash cannot restart under changed settings', async () => {
  let reads = 0; let calls = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => env('4', ++reads <= 2 ? 'one' : 'two'),
    runService: async () => { calls += 1; throw new Error('crash'); }, wait: async () => {} });
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(calls, 1);
});

test('settings are rechecked after crash backoff immediately before restart', async () => {
  let changed = false; let calls = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({
    loadSettings: () => env('4', changed ? 'two' : 'one'),
    runService: async () => { calls += 1; throw new Error('crash'); },
    wait: async () => { changed = true; } });
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(calls, 1);
});

test('safe service result is persisted when the following settings read fails', async () => {
  let reads = 0;
  const store = require('../lib/server/ordinary-analysis-service-supervisor')
    .createMemorySupervisorStore();
  const expected = stopped('FAILED', 2);
  const result = await runOrdinaryAnalysisServiceSupervisor({ store,
    loadSettings() { reads += 1; if (reads > 2) throw new Error('unavailable'); return env(); },
    runService: async () => expected, wait: async () => {} });
  assert.deepEqual(result, expected);
  assert.equal(store.read().stop_reason, 'FAILED');
});

test('cumulative usage cannot move backwards across service sessions', async () => {
  const results = [stopped('ITERATION_LIMIT', 3), stopped('ITERATION_LIMIT', 2)];
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env('4'),
    runService: async () => results.shift(), wait: async () => {} });
  assert.equal(result.reason, 'MALFORMED_SERVICE_RESULT');
  assert.equal(result.total_durable_reserved_calls, null);
});

test('a second crash and malformed results stop without invented observations', async () => {
  let crashes = 0;
  const failed = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async () => { crashes += 1; throw new Error('crash'); }, wait: async () => {},
    maxCrashRestarts: 1 });
  assert.equal(failed.reason, 'CRASH_RESTART_EXHAUSTED');
  assert.equal(failed.total_durable_reserved_calls, null);
  assert.equal(crashes, 2);
  let malformedCalls = 0;
  const malformed = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async () => { malformedCalls += 1; return { status: 'STOPPED' }; }, wait: async () => {} });
  assert.equal(malformed.reason, 'MALFORMED_SERVICE_RESULT');
  assert.equal(malformed.total_durable_reserved_calls, null);
  assert.equal(malformedCalls, 1);
});

test('operator abort and a reached ceiling stop before another session', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const aborted = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    runService: async () => { calls += 1; }, signal: controller.signal, wait: async () => {} });
  assert.equal(aborted.reason, 'SIGNAL'); assert.equal(calls, 0);
  const ceiling = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env('1'),
    runService: async () => stopped('ITERATION_LIMIT', 1), wait: async () => {} });
  assert.equal(ceiling.reason, 'ITERATION_LIMIT');
});

test('an abort during a failed service call is a terminal signal, not a crash retry', async () => {
  const controller = new AbortController(); let calls = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env(),
    signal: controller.signal, runService: async () => { calls += 1; controller.abort(); throw new Error('abort'); },
    wait: async () => {} });
  assert.equal(result.reason, 'SIGNAL');
  assert.equal(result.total_durable_reserved_calls, null);
  assert.equal(calls, 1);
});

test('main adapter refuses an abort that races with signal registration', async () => {
  const controller = new AbortController();
  const signal = { get aborted() { return controller.signal.aborted; }, addEventListener(...args) {
    controller.signal.addEventListener(...args);
    controller.abort();
  }, removeEventListener(...args) { controller.signal.removeEventListener(...args); } };
  let calls = 0;
  await assert.rejects(runServiceThroughMain({ env: env(), signal,
    mainImpl: async () => { calls += 1; } }), /SUPERVISOR_SIGNALLED/);
  assert.equal(calls, 0);
});

test('a fresh supervisor preserves a prior deliberate stop', async () => {
  const store = require('../lib/server/ordinary-analysis-service-supervisor')
    .createMemorySupervisorStore();
  let calls = 0;
  const options = { loadSettings: () => env(), store, wait: async () => {},
    runService: async () => { calls += 1; return stopped('FAILED', 1); } };
  const first = await runOrdinaryAnalysisServiceSupervisor(options);
  const reopened = await runOrdinaryAnalysisServiceSupervisor(options);
  assert.deepEqual(reopened, first);
  assert.equal(calls, 1);
});

test('a cold running record cannot continue after configuration drift', async () => {
  const store = require('../lib/server/ordinary-analysis-service-supervisor')
    .createMemorySupervisorStore({ schema: 'storylines-ordinary-analysis-service-supervisor/1.0.0',
      settings_identity: settingsIdentity(env('4', 'old')), state: 'RUNNING',
      stop_reason: null, service_result: null });
  let calls = 0;
  const result = await runOrdinaryAnalysisServiceSupervisor({ loadSettings: () => env('4', 'new'), store,
    runService: async () => { calls += 1; }, wait: async () => {} });
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(calls, 0);
});

test('settings identity is deterministic, closed and does not expose values', () => {
  const first = settingsIdentity({ B: 'secret', A: 'value' });
  const second = settingsIdentity({ A: 'value', B: 'secret' });
  assert.equal(first, second);
  assert.match(first, /^ordinary-analysis-service-settings:[a-f0-9]{64}$/);
  assert.equal(first.includes('secret'), false);
  assert.notEqual(first, `ordinary-analysis-service-settings:${createHash('sha256').update('x').digest('hex')}`);
  assert.throws(() => settingsIdentity({ A: 1 }), /SUPERVISOR_SETTINGS_INVALID/);
});
