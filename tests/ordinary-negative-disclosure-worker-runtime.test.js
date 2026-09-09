'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryAnalysisWorkerExecutionCatalogue }
  = require('../lib/server/ordinary-analysis-worker-runtime');
const { createOrdinaryNegativeDisclosureWorkerRuntime,
  inspectOrdinaryNegativeDisclosureStorage }
  = require('../lib/server/ordinary-negative-disclosure-worker-runtime');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { createOrdinaryAnalysisServiceRuntime }
  = require('../lib/server/ordinary-analysis-service-runtime');

async function sourceFixture(root) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = path.join(root, 'source');
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

test('disabled runtime leaves clients, catalogues and storage untouched', () => {
  let calls = 0;
  const runtime = createOrdinaryNegativeDisclosureWorkerRuntime({ env: {},
    queueClientFactory() { calls += 1; throw new Error('unused'); },
    storageClientFactory() { calls += 1; throw new Error('unused'); } });
  assert.equal(runtime.negativeDisclosureDriver, null);
  assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  assert.equal(calls, 0);
});

test('enabled runtime reuses the ordinary queue settings and derives private local storage', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-runtime-')));
  try {
    const auth = path.join(root, 'auth');
    const state = path.join(root, 'state');
    const cache = path.join(root, 'cache');
    fs.mkdirSync(auth, { mode: 0o700 });
    fs.mkdirSync(state, { mode: 0o700 });
    fs.mkdirSync(cache, { mode: 0o700 });
    const binary = path.join(root, 'codex');
    fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const { directory } = await sourceFixture(root);
    const executionRows = [{ selection_key: 'metsera-disclosure-2.1', directory,
      assessment_partition: 'DEVELOPMENT', extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: binary,
      codex_home: auth, model: 'gpt-6-astra', reasoning_effort: 'medium',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
    const execution = createOrdinaryAnalysisWorkerExecutionCatalogue(
      JSON.stringify(executionRows), { hostId: 'host-one' });
    const selections = [{ selection_key: executionRows[0].selection_key, label: 'Metsera',
      binding: execution.bindingFor(executionRows[0].selection_key) }];
    let queueCalls = 0;
    let storageInput;
    const queueClient = { rpc() { throw new Error('NETWORK_MUST_NOT_RUN'); },
      from() { throw new Error('NETWORK_MUST_NOT_RUN'); } };
    const env = { STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true',
      STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-secret',
      STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host-one', STORYLINES_ANALYSIS_WORKER_ID: 'worker-one',
      STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
      STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cache,
      STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '600000',
      STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
      STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(executionRows) };
    const runtime = createOrdinaryNegativeDisclosureWorkerRuntime({ env,
      queueClientFactory(url, key, options) {
        queueCalls += 1;
        assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
        assert.equal(key, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
        assert.deepEqual(options.auth, { persistSession: false, autoRefreshToken: false,
          detectSessionInUrl: false });
        return queueClient;
      },
      storageClientFactory() {
        return { storage: { getBucket() {}, from() {
          return { download() {}, upload() {} };
        } } };
      },
      localStorageFactory(input) {
        storageInput = input;
        return { inspectAuditUsage: () => ({ total_durable_reserved_calls: 4,
          recovery_required: false }), loadJobContext: async () => ({}),
        runAudit: async () => ({}) };
      } });
    assert.equal(queueCalls, 1);
    assert.equal(storageInput.root, path.join(state, 'ordinary-negative-disclosure'));
    assert.equal(fs.statSync(storageInput.root).mode & 0o077, 0);
    assert.deepEqual(runtime.negativeDisclosureDriver.inspect(), {
      total_durable_reserved_calls: 4, recovery_required: false });
    assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('storage inspection treats an uncleared audit batch claim as recovery', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-inspect-')));
  try {
    const jobs = path.join(root, 'jobs');
    const job = path.join(jobs, 'a'.repeat(64));
    const audit = path.join(job, 'audit');
    const journalDirectory = path.join(job, 'cli-responses');
    fs.mkdirSync(audit, { recursive: true, mode: 0o700 });
    fs.mkdirSync(journalDirectory, { mode: 0o700 });
    const auditStore = createFileCandidateSourceAuditStore({ directory: audit });
    auditStore.putRun({ audit_run_id: `candidate-source-audit-run:${'b'.repeat(64)}`,
      idempotency_key: 'fixture', version: 1, batch_claims: {
        [`candidate-source-audit-batch:${'c'.repeat(64)}`]: { claim_id: 'fixture' }
      } });
    assert.deepEqual(inspectOrdinaryNegativeDisclosureStorage(jobs), {
      total_durable_reserved_calls: 0, recovery_required: true });
    const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
    const prepared = journal.prepareAttempt({ request_digest: 'd'.repeat(64),
      provider_invocation: { provider: 'fixture' } });
    journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: '', final_response: null,
      final_response_state: 'MISSING', exit_code: 0, exit_signal: null,
      exit_classification: null });
    assert.deepEqual(inspectOrdinaryNegativeDisclosureStorage(jobs), {
      total_durable_reserved_calls: 1, recovery_required: true });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('storage inspection refuses symlinked job directories and oversized records', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-inspect-')));
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-outside-')));
  try {
    const jobs = path.join(root, 'jobs');
    fs.mkdirSync(jobs, { mode: 0o700 });
    fs.symlinkSync(outside, path.join(jobs, 'a'.repeat(64)));
    assert.throws(() => inspectOrdinaryNegativeDisclosureStorage(jobs),
      /ORDINARY_NEGATIVE_DISCLOSURE_WORKER_RUNTIME_STORAGE_INVALID/);
    fs.unlinkSync(path.join(jobs, 'a'.repeat(64)));
    const job = path.join(jobs, 'b'.repeat(64));
    const journal = path.join(job, 'cli-responses');
    fs.mkdirSync(journal, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(journal, `${'c'.repeat(64)}.json`),
      Buffer.alloc((3 * 1024 * 1024) + 1), { mode: 0o600 });
    assert.throws(() => inspectOrdinaryNegativeDisclosureStorage(jobs),
      /ORDINARY_NEGATIVE_DISCLOSURE_WORKER_RUNTIME_STORAGE_INVALID/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('enabled runtime rejects missing exact worker settings before clients run', () => {
  let calls = 0;
  assert.throws(() => createOrdinaryNegativeDisclosureWorkerRuntime({
    env: { STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' },
    queueClientFactory() { calls += 1; }, storageClientFactory() { calls += 1; }
  }), /ORDINARY_NEGATIVE_DISCLOSURE_WORKER_RUNTIME_CONFIG_INVALID/);
  assert.equal(calls, 0);
});

test('actual service constructor accepts the enabled negative runtime with shared clients', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-service-')));
  try {
    const auth = path.join(root, 'auth');
    const state = path.join(root, 'state');
    const cache = path.join(root, 'cache');
    [auth, state, cache].forEach(directory => fs.mkdirSync(directory, { mode: 0o700 }));
    const binary = path.join(root, 'codex');
    fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const { directory } = await sourceFixture(root);
    const rows = [{ selection_key: 'metsera-disclosure-2.1', directory,
      assessment_partition: 'DEVELOPMENT', extraction_profile_key: 'phase2-disclosure/2.1',
      source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: binary,
      codex_home: auth, model: 'gpt-6-astra', reasoning_effort: 'medium',
      max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
    const execution = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify(rows),
      { hostId: 'host-one' });
    const selections = [{ selection_key: rows[0].selection_key, label: 'Metsera',
      binding: execution.bindingFor(rows[0].selection_key) }];
    const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-secret',
      STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections),
      STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(rows),
      STORYLINES_ANALYSIS_WORKER_HOST_ID: 'host-one', STORYLINES_ANALYSIS_WORKER_ID: 'worker-one',
      STORYLINES_ANALYSIS_WORKER_STATE_DIR: state,
      STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS: '600000',
      STORYLINES_ANALYSIS_WORKER_LEASE_MS: '660000',
      STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cache,
      STORYLINES_ANALYSIS_SERVICE_MAX_TOTAL_RESERVED_CALLS: '1',
      STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS: '1',
      STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' };
    const combinedClient = { rpc() { throw new Error('NETWORK_MUST_NOT_RUN'); },
      from() { throw new Error('NETWORK_MUST_NOT_RUN'); }, storage: {
        getBucket() {}, from() { return { download() {}, upload() {} }; }
      } };
    let serviceInput;
    const runtime = createOrdinaryAnalysisServiceRuntime({ env,
      fetchImpl: async () => { throw new Error('NETWORK_MUST_NOT_RUN'); },
      clientFactory: () => combinedClient,
      workerRuntimeFactory: () => ({ withExclusiveSession: async callback => callback({}) }),
      publisherFactory: () => ({ publish: async () => ({}) }),
      reconcilerFactory: () => ({ reconcile: async () => ({}) }),
      serviceRunner: input => { serviceInput = input; return { status: 'ok' }; } });
    assert.deepEqual(runtime.checkConfig(), { status: 'CONFIG_OK' });
    assert.deepEqual(runtime.run(), { status: 'ok' });
    assert.equal(typeof serviceInput.negativeDisclosureDriver.inspect, 'function');
    assert.deepEqual(serviceInput.negativeDisclosureDriver.inspect(), {
      total_durable_reserved_calls: 0, recovery_required: false });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
