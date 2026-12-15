'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { MemoryStore } = require('@precedent-machine/shared-source-core');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { assertOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { assertOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');
const { createOrdinarySourceIntakeCoordinator }
  = require('../lib/storylines/ordinary-source-intake-coordinator');
const { assertOrdinarySourceIntakePublicRequest }
  = require('../lib/storylines/ordinary-source-intake-public-request');
const { createOrdinarySourcePackageJournal }
  = require('../lib/storylines/ordinary-source-package-journal');
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore }
  = require('../lib/storylines/released-shared-source-core');
const { assertOrdinarySourceCaptureChildOutput, runOrdinarySourceCapture }
  = require('../lib/server/ordinary-source-capture-runtime');
const { createOrdinarySourceExecutionRegistry,
  createOrdinarySourceInstalledExecutionPolicy }
  = require('../lib/server/ordinary-source-execution-registry');
const { createOrdinarySourceIntakeCompletion }
  = require('../lib/server/ordinary-source-intake-completion');
const { createOrdinarySourceIntakeDriver }
  = require('../lib/server/ordinary-source-intake-driver');
const { ORDINARY_SOURCE_PREPARATION_POLICY }
  = require('../lib/storylines/ordinary-source-preparation-policy');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { runLocalStorylineAnalysis }
  = require('../lib/storylines/local-analysis-runner');
const { defaultHtml } = require('./helpers/background-section-structure-fixture');

const START = Date.parse('2026-09-06T12:00:00.000Z');
const HOST = 'offline-source-host';
const WORKER = 'offline-source-worker';
const NONCE = '11111111-1111-4111-8111-111111111111';
const CLAIM_TOKEN = '22222222-2222-4222-8222-222222222222';

function clone(value) { return structuredClone(value); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

class RegistryStore extends MemoryStore {
  constructor() {
    super();
    this.documentsById = new Map();
  }
  async writeBatch(batch) {
    await super.writeBatch(batch);
    for (const document of batch.documents || []) {
      if (!this.documentsById.has(document.document_id)) {
        this.documentsById.set(document.document_id, clone(document));
      }
    }
  }
  async getDocument(id) { return clone(this.documentsById.get(id) || null); }
  async getAdmission(id) { return clone(this.admissions.get(id) || null); }
}

function createJournalStore() {
  const rows = new Map();
  return {
    async get(id) { return rows.has(id) ? clone(rows.get(id)) : null; },
    async putIfAbsent(id, record) { if (!rows.has(id)) rows.set(id, clone(record)); },
    async compareAndSwap(id, version, record) {
      if (rows.get(id)?.version !== version) throw new Error('STALE_JOURNAL');
      rows.set(id, clone(record));
    }
  };
}

function createBodyStorage() {
  const rows = new Map();
  return {
    async put({ key, bytes }) {
      const value = Buffer.from(bytes);
      if (rows.has(key)) assert.deepEqual(rows.get(key), value);
      else rows.set(key, value);
      return { key, sha256: sha256(value), byte_length: value.length };
    },
    async read({ key, sha256: digest, byteLength }) {
      const value = rows.get(key);
      if (!value) return null;
      assert.equal(sha256(value), digest);
      assert.equal(value.length, byteLength);
      return Buffer.from(value);
    }
  };
}

function createIntakeStore() {
  const jobs = new Map();
  let reservedSnapshot = null;
  return {
    async ensureJob(job) {
      assertOrdinarySourceIntakeJob(job);
      const current = jobs.get(job.ordinary_source_intake_id);
      if (current && (!isDeepStrictEqual(current.intake_request, job.intake_request)
        || current.host_id !== job.host_id)) throw new Error('INTAKE_CONFLICT');
      if (!current) jobs.set(job.ordinary_source_intake_id, clone(job));
      return clone(jobs.get(job.ordinary_source_intake_id));
    },
    async readJob(id) { return clone(jobs.get(id) || null); },
    async listHostIntakes({ host_id: hostId, status, after_intake_id: afterId, limit }) {
      assert.equal(hostId, HOST);
      assert.equal(limit, 1);
      const selected = [...jobs.values()].filter(job => job.host_id === hostId
        && job.status === status && (!afterId || job.ordinary_source_intake_id > afterId))
        .sort((left, right) => left.ordinary_source_intake_id
          .localeCompare(right.ordinary_source_intake_id));
      return { intakes: clone(selected.slice(0, 1)),
        next_after_intake_id: selected.length > 1
          ? selected[0].ordinary_source_intake_id : null };
    },
    async reserveNext(claim) {
      const job = [...jobs.values()].find(item => item.host_id === claim.host_id
        && item.status === 'QUEUED');
      if (!job) return null;
      Object.assign(job, { status: 'FETCH_RESERVED', version: 1,
        updated_at: claim.claimed_at, claim: clone(claim) });
      assertOrdinarySourceIntakeJob(job);
      reservedSnapshot = clone(job);
      return clone(job);
    },
    async findByClaimToken({ host_id: hostId, worker_id: workerId, claim_token: token }) {
      const job = [...jobs.values()].find(item => item.host_id === hostId
        && item.claim?.worker_id === workerId && item.claim?.claim_token === token);
      return clone(job || null);
    },
    async finish(input) {
      const job = jobs.get(input.ordinary_source_intake_id);
      assert.equal(job.claim.claim_token, input.claim_token);
      assert.equal(job.version, input.expected_version);
      Object.assign(job, { status: input.status, version: job.version + 1,
        updated_at: input.updated_at, outcome: clone(input.outcome) });
      if (input.status === 'ANALYSIS_ENQUEUED') job.analysis_job_id = input.analysis_job_id;
      assertOrdinarySourceIntakeJob(job);
      return clone(job);
    },
    reservedSnapshot: () => clone(reservedSnapshot)
  };
}

function createAnalysisStore() {
  const jobs = new Map();
  return {
    async ensureJob(job) {
      assertOrdinaryAnalysisJob(job);
      const current = jobs.get(job.ordinary_analysis_job_id);
      if (current && !isDeepStrictEqual(current.request, job.request)) {
        throw new Error('ANALYSIS_CONFLICT');
      }
      if (!current) jobs.set(job.ordinary_analysis_job_id, clone(job));
      return clone(jobs.get(job.ordinary_analysis_job_id));
    },
    async readJob(id) { return clone(jobs.get(id) || null); },
    jobs
  };
}

function temporaryRoot(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-intake-e2e-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

async function runSyntheticPublicIntake(t, html) {
  const root = temporaryRoot(t);
  const sourceUrl = 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/proxy.htm';
  const codexHome = path.join(root, 'codex-home');
  fs.mkdirSync(codexHome, { mode: 0o700 });
  const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high',
    binaryPath: process.execPath, parentEnv: { CODEX_HOME: codexHome },
    maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
  const provider = createCodexCliModelProvider(providerOptions);
  const policy = createOrdinarySourceInstalledExecutionPolicy({
    policy_id: 'disclosure-process', version: '2.1.0',
    durable_invocation_identity: provider.durableInvocationIdentity,
    provider_options: providerOptions });
  const binding = { transaction_input: { target_identity: '0000000001',
    transaction_anchor: { issuer_cik: '0000000001',
      accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' },
    announced_transaction_ordinal: 0 }, source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'synthetic-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' };
  const selectionRevision = contentId('ordinary-source-selection-revision', {
    source_selection_key: 'synthetic-background', label: 'Synthetic background', binding });
  const catalogue = { resolve: key => key === 'synthetic-background' ? clone(binding) : null,
    revision: key => key === 'synthetic-background' ? selectionRevision : null };
  const browserRequest = assertOrdinarySourceIntakePublicRequest({
    source_selection_key: 'synthetic-background', source_url: sourceUrl, request_nonce: NONCE,
    selection_revision: selectionRevision });
  const intakeStore = createIntakeStore();
  const coordinator = createOrdinarySourceIntakeCoordinator({ store: intakeStore,
    catalogue, host_id: HOST, clock: () => new Date(START - 1000).toISOString() });
  const queued = await coordinator.enqueue(browserRequest);
  const coreStore = new RegistryStore();
  const journalStore = createJournalStore();
  const bodyStorage = createBodyStorage();
  const analysisStore = createAnalysisStore();
  const executionRegistry = createOrdinarySourceExecutionRegistry({ directory: root,
    host_id: HOST, installed_policy: policy });
  const completion = createOrdinarySourceIntakeCompletion({ intakeStore, analysisStore,
    executionRegistry, clock: () => new Date(START).toISOString(),
    sourceContextFactory({ intake_request: intakeRequest, requested_at: requestedAt }) {
      return { journal: createOrdinarySourcePackageJournal({ core_store: coreStore,
        journal_store: journalStore, body_storage: bodyStorage,
        intake_request: intakeRequest, requested_at: requestedAt }),
      journalStore, coreStore };
    } });
  const sourceBytes = Buffer.from(html, 'utf8');
  let captureCalls = 0;
  const previewEnv = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-only' };
  const captureProcess = { async run(input) {
    captureCalls += 1;
    const output = await runOrdinarySourceCapture({ input, env: previewEnv,
      clock: () => new Date(START + 1000).toISOString(), dependencies: {
        intakeStore, journalStore, bodyStorage, coreStore,
        coreFactory(options) {
          return createReleasedSharedSourceCore({ ...options,
            verificationMode: OFFLINE_VERIFICATION_MODE,
            clock: () => new Date(START + 1000),
            lookup: async () => [{ address: '23.62.25.91', family: 4 }],
            transport: async () => new Response(sourceBytes, { status: 200, headers: {
              'content-type': 'text/html', 'content-length': String(sourceBytes.length)
            } })
          });
        }
      } });
    assertOrdinarySourceCaptureChildOutput(output, input);
  } };
  const driverOptions = { intakeStore, completion, captureProcess, host_id: HOST,
    worker_id: WORKER, clock: () => START, uuid: () => CLAIM_TOKEN };
  const first = await createOrdinarySourceIntakeDriver(driverOptions).runOneIteration();
  const completed = await intakeStore.readJob(queued.ordinary_source_intake_id);
  return { root, provider, intakeStore, analysisStore, executionRegistry, completion,
    driverOptions, first, completed, queued, captureCalls: () => captureCalls };
}

test('public intake accepts a new released-Core filing with one ordinary Background section', async t => {
  const result = await runSyntheticPublicIntake(t, defaultHtml());
  assert.deepEqual(result.first, { state: 'PROGRESSED',
    ordinary_source_intake_id: result.queued.ordinary_source_intake_id });
  assert.equal(result.completed.status, 'ANALYSIS_ENQUEUED');
  assert.equal(result.analysisStore.jobs.size, 1);
  assert.equal(result.provider.callCount, 0);
  const selectionKey = `intake/${result.queued.ordinary_source_intake_id.split(':')[1]}`;
  const selected = result.executionRegistry.resolve(selectionKey);
  const bundle = JSON.parse(fs.readFileSync(path.join(selected.execution.directory,
    'local-source-bundle.json'), 'utf8'));
  const selectedText = bundle.source_units.map(unit => unit.text).join('\n');
  assert.match(selectedText, /On 3 September, Café Alpha made an initial approach/);
  assert.match(selectedText, /The narrative continued after the page furniture/);
  assert.doesNotMatch(selectedText, /Summary text that is outside the full narrative/);
  assert.doesNotMatch(selectedText, /Material after the selected section/);
  assert.equal(Object.hasOwn(bundle.ordered_section, 'collection_version'), false);
  const reopened = createOrdinarySourceIntakeDriver(result.driverOptions);
  assert.deepEqual(await reopened.runOneIteration(),
    { state: 'IDLE', ordinary_source_intake_id: null });
  const terminal = await result.completion.completeSaved(result.intakeStore.reservedSnapshot());
  assert.equal(terminal.analysis_job_id, result.completed.analysis_job_id);
  assert.equal(result.captureCalls(), 1);
});

test('public intake keeps missing, ambiguous and empty Background structures unsupported', async t => {
  const cases = [
    ['missing', defaultHtml({ includeFullHeading: false })],
    ['ambiguous', defaultHtml({ duplicateFullHeading: true })],
    ['empty', `<!doctype html><html><body>
<p style="margin-top:18pt;margin-left:4%"><b><a name="background"></a>Background of the Merger</b></p>
<p style="margin-top:18pt;margin-left:4%"><b><i>Recommendation of the Board</i></b></p>
</body></html>`]
  ];
  for (const [name, html] of cases) {
    await t.test(name, async t => {
      const result = await runSyntheticPublicIntake(t, html);
      assert.deepEqual(result.first, { state: 'PROGRESSED',
        ordinary_source_intake_id: result.queued.ordinary_source_intake_id });
      assert.equal(result.completed.status, 'SOURCE_UNSUPPORTED');
      assert.deepEqual(result.completed.outcome,
        { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED' });
      assert.equal(result.analysisStore.jobs.size, 0);
      assert.equal(result.provider.callCount, 0);
      const selectionKey = `intake/${result.queued.ordinary_source_intake_id.split(':')[1]}`;
      assert.equal(result.executionRegistry.resolve(selectionKey), null);
      const terminal = await result.completion.completeSaved(result.intakeStore.reservedSnapshot());
      assert.equal(terminal.status, 'SOURCE_UNSUPPORTED');
      assert.equal(result.captureCalls(), 1);
    });
  }
});

test('offline intake reaches the real runner and restart performs no recapture', async t => {
    const root = temporaryRoot(t);
    const sourceDocument = {
      requested_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/proxy.htm',
      sec_identity: { issuer_cik: '0000000001', source_role: 'MERGER_PROXY_DEFINITIVE' },
      exact_response_bytes_base64: Buffer.from(defaultHtml(), 'utf8').toString('base64'),
      response_metadata: { headers: { 'content-type': 'text/html' } }
    };
    const sourceDocumentFixtureBefore = clone(sourceDocument);
    const sourceUrl = sourceDocument.requested_url;
    const codexHome = path.join(root, 'codex-home');
    fs.mkdirSync(codexHome, { mode: 0o700 });
    const providerOptions = { model: 'gpt-5.4', reasoningEffort: 'high',
      binaryPath: process.execPath, parentEnv: { CODEX_HOME: codexHome },
      maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 };
    const provider = createCodexCliModelProvider(providerOptions);
    const policy = createOrdinarySourceInstalledExecutionPolicy({
      policy_id: 'disclosure-process', version: '2.1.0',
      durable_invocation_identity: provider.durableInvocationIdentity,
      provider_options: providerOptions });
    const binding = { transaction_input: { target_identity: sourceDocument.sec_identity.issuer_cik,
      transaction_anchor: { issuer_cik: sourceDocument.sec_identity.issuer_cik,
        accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' },
      announced_transaction_ordinal: 0 }, source_role: sourceDocument.sec_identity.source_role,
    expected_source_roles: [sourceDocument.sec_identity.source_role],
    source_policy: clone(ORDINARY_SOURCE_PREPARATION_POLICY.identity),
    execution_policy: policy.identity, assessment_partition: 'DEVELOPMENT' };
    const selectionRevision = contentId('ordinary-source-selection-revision', {
      source_selection_key: 'synthetic-proxy', label: 'Synthetic proxy', binding });
    const catalogue = { resolve: key => key === 'synthetic-proxy' ? clone(binding) : null,
      revision: key => key === 'synthetic-proxy' ? selectionRevision : null };
    const browserRequest = assertOrdinarySourceIntakePublicRequest({
      source_selection_key: 'synthetic-proxy', source_url: sourceUrl, request_nonce: NONCE,
      selection_revision: selectionRevision });
    const intakeStore = createIntakeStore();
    const coordinator = createOrdinarySourceIntakeCoordinator({ store: intakeStore,
      catalogue, host_id: HOST, clock: () => new Date(START - 1000).toISOString() });
    const queued = await coordinator.enqueue(browserRequest);
    assert.equal(queued.status, 'QUEUED');
    assert.equal((await intakeStore.readJob(queued.ordinary_source_intake_id)).intake_request.schema,
      'storylines-ordinary-source-intake-request/1.2.0');

    const coreStore = new RegistryStore();
    const journalStore = createJournalStore();
    const bodyStorage = createBodyStorage();
    const analysisStore = createAnalysisStore();
    const executionRegistry = createOrdinarySourceExecutionRegistry({ directory: root,
      host_id: HOST, installed_policy: policy });
    const completion = createOrdinarySourceIntakeCompletion({ intakeStore, analysisStore,
      executionRegistry, clock: () => new Date(START).toISOString(),
      sourceContextFactory({ intake_request: intakeRequest, requested_at: requestedAt }) {
        return { journal: createOrdinarySourcePackageJournal({ core_store: coreStore,
          journal_store: journalStore, body_storage: bodyStorage,
          intake_request: intakeRequest, requested_at: requestedAt }),
        journalStore, coreStore };
      } });

    let captureCalls = 0;
    let coreConstructions = 0;
    let transportCalls = 0;
    const html = Buffer.from(sourceDocument.exact_response_bytes_base64, 'base64');
    const previewEnv = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-only' };
    const captureProcess = { async run(input) {
      captureCalls += 1;
      const output = await runOrdinarySourceCapture({ input, env: previewEnv,
        clock: () => new Date(START + 1000).toISOString(), dependencies: {
          intakeStore, journalStore, bodyStorage, coreStore,
          coreFactory(options) {
            coreConstructions += 1;
            return createReleasedSharedSourceCore({ ...options,
              verificationMode: OFFLINE_VERIFICATION_MODE,
              clock: () => new Date(START + 1000),
              lookup: async () => [{ address: '23.62.25.91', family: 4 }],
              transport: async () => {
                transportCalls += 1;
                return new Response(html, { status: 200, headers: {
                  ...sourceDocument.response_metadata.headers,
                  'content-length': String(html.length)
                } });
              }
            });
          }
        } });
      assertOrdinarySourceCaptureChildOutput(output, input);
    } };
    const driverOptions = { intakeStore, completion, captureProcess, host_id: HOST,
      worker_id: WORKER, clock: () => START, uuid: () => CLAIM_TOKEN };
    const first = await createOrdinarySourceIntakeDriver(driverOptions).runOneIteration();
    assert.deepEqual(first, { state: 'PROGRESSED',
      ordinary_source_intake_id: queued.ordinary_source_intake_id });
    const completed = await intakeStore.readJob(queued.ordinary_source_intake_id);
    assert.equal(completed.status, 'ANALYSIS_ENQUEUED');
    assert.equal(captureCalls, 1);
    assert.equal(coreConstructions, 1);
    assert.equal(transportCalls, 1);
    assert.equal(analysisStore.jobs.size, 1);
    assert.equal(provider.callCount, 0);
    assert.equal(provider.liveCallCount, 0);
    const analysis = [...analysisStore.jobs.values()][0];
    assert.equal(analysis.ordinary_analysis_job_id, completed.analysis_job_id);
    assert.equal(analysis.schema, 'storylines-ordinary-analysis-job/1.1.0');
    assert.equal(analysis.request.binding.assessment_partition, 'DEVELOPMENT');
    assert.equal(analysis.request.public.request_nonce, NONCE);
    assert.equal(analysis.request.public.selection_key,
      `intake/${queued.ordinary_source_intake_id.split(':')[1]}`);

    const selectionKey = analysis.request.public.selection_key;
    const selected = executionRegistry.resolve(selectionKey);
    assert.equal(selected.binding.source_bundle_id, analysis.request.binding.source_bundle_id);
    const sourcePackagePath = path.join(selected.execution.directory, 'local-source-bundle.json');
    const sourcePackageBytesBefore = fs.readFileSync(sourcePackagePath);
    const loadedSourceBefore = loadLocalSourceBundle({ directory: selected.execution.directory });
    const sourceBundleBefore = clone(loadedSourceBefore.bundle);
    const sourceDocumentBefore = clone(loadedSourceBefore.document);
    const rawSourceBefore = loadedSourceBefore.readRawBytes();
    const canonicalSourceBefore = loadedSourceBefore.readCanonicalBytes();
    const queuedAnalysisBefore = await analysisStore.readJob(analysis.ordinary_analysis_job_id);
    const registrySelectionBefore = clone(selected);
    const manifestBefore = buildOrderedSectionManifest({
      admission: {
        documents: [sourceDocumentBefore],
        sourceUnits: sourceBundleBefore.source_units,
        documentBytes: new Map([[sourceDocumentBefore.document_id, canonicalSourceBefore]])
      },
      admissionSetId: sourceBundleBefore.admission_set_id,
      orderedSection: sourceBundleBefore.ordered_section
    });
    let modelCalls = 0;
    let requestBeforeStop = null;
    const stopped = await runLocalStorylineAnalysis({
      directory: selected.execution.directory,
      extractionProfile: selected.execution.extraction_profile,
      sourceAuditProfile: selected.execution.source_audit_profile,
      provider: {
        model: 'offline-stop-before-model', liveCallCount: 0, replayCallCount: 0,
        async complete(request) {
          modelCalls += 1;
          requestBeforeStop = clone(request);
          throw new Error('OFFLINE_TEST_STOP');
        }
      },
      maxModelCalls: 1
    });
    assert.equal(modelCalls, 1);
    assert.equal(stopped.status, 'partial');
    assert.equal(stopped.failure.message, 'OFFLINE_TEST_STOP');
    assert.ok(requestBeforeStop);
    assert.equal(requestBeforeStop.section_manifest_id, manifestBefore.section_manifest_id);

    assert.deepEqual(fs.readFileSync(sourcePackagePath), sourcePackageBytesBefore);
    const loadedSourceAfter = loadLocalSourceBundle({ directory: selected.execution.directory });
    assert.deepEqual(loadedSourceAfter.bundle, sourceBundleBefore);
    assert.deepEqual(loadedSourceAfter.document, sourceDocumentBefore);
    assert.deepEqual(loadedSourceAfter.readRawBytes(), rawSourceBefore);
    assert.deepEqual(loadedSourceAfter.readCanonicalBytes(), canonicalSourceBefore);
    assert.deepEqual(await analysisStore.readJob(analysis.ordinary_analysis_job_id),
      queuedAnalysisBefore);
    assert.deepEqual(executionRegistry.resolve(selectionKey), registrySelectionBefore);

    const phase1aStore = createFilePhase1AStore({
      directory: path.join(selected.execution.directory, 'analysis'), readOnly: true
    });
    const savedRun = phase1aStore.getRun(stopped.analysis_run_id);
    assert.deepEqual(savedRun.section_manifest, manifestBefore);
    const failedModelRun = phase1aStore.listModelRuns(stopped.analysis_run_id)
      .find(record => record.status === 'FAILED');
    assert.ok(failedModelRun);
    assert.deepEqual(failedModelRun.request, requestBeforeStop);
    assert.equal(failedModelRun.request_digest, requestBeforeStop.request_digest);
    assert.equal(failedModelRun.prompt_template_digest,
      requestBeforeStop.prompt_template.digest);
    assert.deepEqual(sourceDocument, sourceDocumentFixtureBefore);
    const analysisPath = path.join(selected.execution.directory, 'analysis', 'phase1a-analysis.json');
    const analysisBytesBeforeRestart = fs.readFileSync(analysisPath);

    const reopened = createOrdinarySourceIntakeDriver(driverOptions);
    assert.deepEqual(await reopened.runOneIteration(),
      { state: 'IDLE', ordinary_source_intake_id: null });
    const terminal = await completion.completeSaved(intakeStore.reservedSnapshot());
    assert.equal(terminal.analysis_job_id, completed.analysis_job_id);
    assert.equal(captureCalls, 1);
    assert.equal(coreConstructions, 1);
    assert.equal(transportCalls, 1);
    assert.equal(analysisStore.jobs.size, 1);
    assert.deepEqual(fs.readFileSync(sourcePackagePath), sourcePackageBytesBefore);
    assert.deepEqual(fs.readFileSync(analysisPath), analysisBytesBeforeRestart);
    assert.deepEqual(executionRegistry.resolve(selectionKey), registrySelectionBefore);
    assert.deepEqual(await analysisStore.readJob(analysis.ordinary_analysis_job_id),
      queuedAnalysisBefore);
  });
