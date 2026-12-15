'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryNarrativeHandler }
  = require('../lib/server/ordinary-narrative-route');
const { createOrdinaryNarrativeClient }
  = require('../lib/client/ordinary-narrative-client');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { createOrdinaryNarrativeRuntime }
  = require('../lib/server/ordinary-narrative-runtime');
const { prepareGroundedNarrativeInput }
  = require('../lib/storylines/grounded-narrative-input');
const { generateGroundedNarrative }
  = require('../lib/storylines/grounded-narrative-generation');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createSupabaseOrdinaryNarrativeGenerationJobStore }
  = require('../lib/server/ordinary-narrative-generation-job-store');
const { createOrdinaryNarrativeGenerationDriver }
  = require('../lib/server/ordinary-narrative-generation-driver');
const { transitionOrdinaryNarrativeGenerationJob }
  = require('../lib/storylines/ordinary-narrative-generation-job');
const { createOrdinaryNarrativeGenerationLocalStorage }
  = require('../lib/server/ordinary-narrative-generation-worker-runtime');
const { createOrdinarySelectedReviewRuntimeFixture: setup }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: reviewer.reviewer_id,
    secret: 'test-only-narrative-browser-secret' }
]) };

async function publishRelease(f) {
  const job_id = f.saved.job.ordinary_analysis_job_id;
  const created = await f.runtime.createBatch({ job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' }, reviewer);
  const selected_review_batch_id = created.result.batch.selected_review_batch_id;
  const item = created.result.items[0];
  await f.runtime.appendDecision({ job_id, selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT',
    reason: 'Checked against the cited source.' }, reviewer);
  const summary = (await f.runtime.getPublicationSummary({ job_id,
    selected_review_batch_id }, reviewer)).result;
  return f.runtime.publishReviewedVersion({ job_id, selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id }, reviewer);
}

async function seedGenerated(f, reader, releaseId) {
  const input = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseId });
  const fact = input.facts[0];
  const generated = await generateGroundedNarrative({ input,
    generated_at: '2026-09-12T22:00:00.000Z', provider: { async complete() {
      return { provider: 'recorded-test', model: 'recorded-test-model', parameters: {},
        output: { assertions: [{ text: 'The accepted event occurred.', references: [{
          occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
          evidence_span_ids: fact.evidence_span_ids }] }] },
        usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0 } };
    } } });
  const runtime = createOrdinaryNarrativeRuntime({ store: f.memory, reviewer, reader,
    now: () => '2026-09-12T22:01:00.000Z' });
  return runtime.saveGenerated(releaseId, {
    request_id: '33333333-3333-4333-8333-333333333333',
    expected_narrative_head_id: null, storyline_release_id: releaseId,
    narrative_input: input, model_run: generated.model_run, draft: generated.draft });
}

function handlerFetcher(handler) {
  return async function fetcher(url, options = {}) {
    const parsed = new URL(url, 'https://preview.example');
    const suppliedHeaders = Object.fromEntries(Object.entries(options.headers || {})
      .map(([key, value]) => [key.toLowerCase(), value]));
    const req = { method: options.method || 'GET',
      query: Object.fromEntries(parsed.searchParams.entries()),
      headers: { authorization: `Basic ${Buffer.from(
        'test-user:test-only-narrative-browser-secret').toString('base64')}`,
      origin: 'https://preview.example', host: 'preview.example',
      'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin',
      ...suppliedHeaders },
    ...(options.body === undefined ? {} : { body: JSON.parse(options.body) }) };
    const res = { headers: {}, statusCode: null, body: null,
      setHeader(key, value) { this.headers[key] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; } };
    await handler(req, res);
    assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
    return { ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode,
      async json() { return structuredClone(res.body); } };
  };
}

test('client and handler read, edit, accept, reopen history and refuse a stale parent', async t => {
  const f = await setup(t);
  const published = await publishRelease(f);
  const releaseId = published.result.storyline_release_id;
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'),
    reviewStore: f.memory });
  const seeded = await seedGenerated(f, reader, releaseId);
  const scopeView = await reader.read({ storyline_release_id: releaseId });
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => f.runtime });
  const client = createOrdinaryNarrativeClient({
    jobId: f.saved.job.ordinary_analysis_job_id, scopeView,
    fetcher: handlerFetcher(handler) });

  const cold = await client.load();
  assert.equal(cold.narrative_head_id, seeded.revision.narrative_revision_id);
  assert.equal(cold.revisions.length, 1);
  const sourceReferences = cold.revisions[0].assertions[0].references;
  const edited = await client.save({ action: 'edit_narrative',
    requestId: '44444444-4444-4444-8444-444444444444',
    parentId: cold.narrative_head_id,
    assertions: [{ text: 'The accepted event took place.', references: sourceReferences }] });
  assert.equal(edited.revisions.length, 2);
  assert.equal(edited.revisions.at(-1).support_status, 'DRAFT');
  assert.deepEqual(edited.revisions.at(-1).assertions[0].references, sourceReferences);
  const accepted = await client.save({ action: 'accept_narrative',
    requestId: '55555555-5555-4555-8555-555555555555',
    parentId: edited.narrative_head_id });
  assert.equal(accepted.revisions.length, 3);
  assert.equal(accepted.revisions.at(-1).support_status, 'HUMAN_REVIEWED');
  assert.deepEqual((await client.load()).revisions, accepted.revisions);
  await assert.rejects(() => client.save({ action: 'accept_narrative',
    requestId: '66666666-6666-4666-8666-666666666666',
    parentId: cold.narrative_head_id }), /NARRATIVE_CHANGED/);
});

test('browser request reaches the durable worker and returns an editable saved draft', async t => {
  const f = await setup(t);
  const published = await publishRelease(f);
  const releaseId = published.result.storyline_release_id;
  const packageDirectory = path.join(f.saved.root, 'selected-review-runtime-package');
  const reader = createSavedStorylineReadScopeReader({ directory: packageDirectory,
    reviewStore: f.memory });
  const scopeView = await reader.read({ storyline_release_id: releaseId });
  const input = await prepareGroundedNarrativeInput({ reader, storyline_release_id: releaseId });
  const fact = input.facts[0];
  const output = { assertions: [{ text: 'The accepted event occurred.', references: [{
    occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
    evidence_span_ids: fact.evidence_span_ids }] }] };
  const enabled = f.createRuntime({ ...f.env, STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true' });
  const client = createOrdinaryNarrativeClient({ jobId: f.saved.job.ordinary_analysis_job_id,
    scopeView, fetcher: handlerFetcher(createOrdinaryNarrativeHandler({ env,
      runtimeProvider: () => enabled })) });
  const operationId = '77777777-7777-4777-8777-777777777777';
  const queued = await client.requestGeneration({ operationId,
    expectedNarrativeHeadId: null });
  assert.equal(queued.result.status, 'QUEUED');

  const root = path.join(f.saved.root, 'narrative-worker');
  fs.mkdirSync(root, { mode: 0o700 });
  const binary = path.join(f.saved.root, 'codex-fixture');
  fs.writeFileSync(binary, 'fixture', { mode: 0o700 });
  const codexHome = path.join(f.saved.root, 'codex-home');
  fs.mkdirSync(codexHome, { mode: 0o700 });
  const providerOptions = { model: 'gpt-6-astra', reasoningEffort: 'medium',
    binaryPath: binary, parentEnv: { CODEX_HOME: codexHome }, maxInputBytes: 131072,
    maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const lifecycle = [JSON.stringify({ type: 'thread.started', thread_id: 'fixture' }),
    JSON.stringify({ type: 'turn.started' }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message',
      text: JSON.stringify(output) } }),
    JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10,
      cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 5,
      reasoning_output_tokens: 0 } })].join('\n');
  let transportCalls = 0;
  const providerFactory = options => createCodexCliModelProvider({ ...options,
    transport: async () => { transportCalls++; return {
      exitCode: 0, stdout: lifecycle, stderr: '' }; },
    nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  const identity = providerFactory(providerOptions).durableInvocationIdentity;
  const execution = { provider_options: providerOptions,
    durable_invocation_identity: identity };
  const local = createOrdinaryNarrativeGenerationLocalStorage({ root,
    parentStore: { readJob: async () => structuredClone(f.saved.job) }, reviewStore: f.memory,
    resultDelivery: { open: async () => ({ receipt: f.receipt,
      analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
      verified_artifact: { snapshot: f.snapshot }, directory: packageDirectory,
      release() {} }) },
    executionCatalogue: { resolve: () => execution,
      bindingFor: () => structuredClone(f.saved.job.request.binding) },
    providerTimeoutMs: 600000, providerFactory });
  const queue = createSupabaseOrdinaryNarrativeGenerationJobStore({ client: f.client });
  const driver = createOrdinaryNarrativeGenerationDriver({ store: queue,
    workerId: 'worker', hostId: f.saved.job.request.binding.host_id,
    providerTimeoutMs: 600000,
    randomUUID: () => '88888888-8888-4888-8888-888888888888',
    clock: () => '2026-09-06T15:01:00.000Z', inspectUsage: local.inspectUsage,
    loadContext: local.loadContext, runGeneration: local.runGeneration,
    canRunWithoutReservation: local.canRunWithoutReservation });
  assert.equal((await driver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'PROGRESSED');
  assert.deepEqual(driver.inspect(), { total_durable_reserved_calls: 1,
    recovery_required: false });
  assert.equal(transportCalls, 1);
  assert.equal((await client.loadGenerationStatus()).result.status, 'READY');
  const generated = await client.load();
  assert.equal(generated.revisions.length, 1);
  assert.equal(generated.revisions[0].support_status, 'DRAFT');
  const edited = await client.save({ action: 'edit_narrative',
    requestId: '99999999-9999-4999-8999-999999999999',
    parentId: generated.narrative_head_id,
    assertions: [{ text: 'The accepted event took place.',
      references: generated.revisions[0].assertions[0].references }] });
  assert.equal(edited.revisions.length, 2);
  assert.equal((await client.load()).revisions.length, 2);

  const replayOperation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const replayQueuedStatus = await client.requestGeneration({ operationId: replayOperation,
    expectedNarrativeHeadId: edited.narrative_head_id });
  const replayQueued = f.getNarrativeJob(replayQueuedStatus.result.narrative_generation_job_id);
  const replayRunning = transitionOrdinaryNarrativeGenerationJob({ job: replayQueued,
    status: 'RUNNING', claim: {
      claim_token: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', worker_id: 'crashed-worker',
      host_id: f.saved.job.request.binding.host_id, provider_timeout_ms: 600000,
      claimed_at: '2026-09-06T15:00:00.000Z',
      lease_expires_at: '2026-09-06T15:11:00.000Z' },
    clock: () => '2026-09-06T15:00:00.000Z' });
  f.saveNarrativeJob(replayRunning);
  let refuseSave = true;
  const crashingReviewStore = {
    readByStorylineReleaseId: (...args) => f.memory.readByStorylineReleaseId(...args),
    async compareAndSwap(...args) {
      if (refuseSave) throw new Error('simulated crash before narrative save');
      return f.memory.compareAndSwap(...args);
    }
  };
  const replayRoot = path.join(f.saved.root, 'narrative-replay-worker');
  fs.mkdirSync(replayRoot, { mode: 0o700 });
  const replayLocal = createOrdinaryNarrativeGenerationLocalStorage({ root: replayRoot,
    parentStore: { readJob: async () => structuredClone(f.saved.job) },
    reviewStore: crashingReviewStore,
    resultDelivery: { open: async () => ({ receipt: f.receipt,
      analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
      verified_artifact: { snapshot: f.snapshot }, directory: packageDirectory,
      release() {} }) },
    executionCatalogue: { resolve: () => execution,
      bindingFor: () => structuredClone(f.saved.job.request.binding) },
    providerTimeoutMs: 600000, providerFactory });
  const crashedContext = await replayLocal.loadContext(replayRunning);
  await assert.rejects(replayLocal.runGeneration({ job: replayRunning,
    context: crashedContext, maxModelCalls: 1 }), /simulated crash before narrative save/);
  assert.deepEqual(replayLocal.inspectUsage(), { total_durable_reserved_calls: 1,
    recovery_required: false });
  assert.equal(transportCalls, 2);
  refuseSave = false;
  const replayDriver = createOrdinaryNarrativeGenerationDriver({ store: queue,
    workerId: 'recovery-worker', hostId: f.saved.job.request.binding.host_id,
    providerTimeoutMs: 600000,
    randomUUID: () => 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    clock: () => '2026-09-06T15:12:00.000Z', inspectUsage: replayLocal.inspectUsage,
    loadContext: replayLocal.loadContext, runGeneration: replayLocal.runGeneration,
    canRunWithoutReservation: replayLocal.canRunWithoutReservation });
  assert.equal((await replayDriver.runOneIteration({ maxTotalReservedCalls: 1 })).state,
    'PROGRESSED');
  assert.deepEqual(replayDriver.inspect(), { total_durable_reserved_calls: 1,
    recovery_required: false });
  assert.equal(transportCalls, 2);
  assert.equal((await client.loadGenerationStatus()).result.status, 'READY');
  assert.equal((await client.load()).revisions.length, 3);
});
