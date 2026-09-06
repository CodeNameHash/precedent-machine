'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { MemoryStore } = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore }
  = require('../lib/storylines/released-shared-source-core');
const { ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
  ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA, assertOrdinarySourceCaptureChildInput,
  assertOrdinarySourceCaptureChildOutput, runOrdinarySourceCapture }
  = require('../lib/server/ordinary-source-capture-runtime');

const URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/metsera.htm';
const TOKEN = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-09-06T10:01:00.000Z';
const DEADLINE = '2026-09-06T10:02:00.000Z';
const LEASE = '2026-09-06T10:03:00.000Z';
const ENV = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'private-test-key' };
const BINDING = {
  transaction_input: { target_identity: '0002040807', transaction_anchor: {
    issuer_cik: '0002040807', accession_number: '0001193125-25-210030',
    document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'metsera-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'disclosure', version: '2.1.0', digest: 'b'.repeat(64) }
};

function request() {
  return createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'metsera',
    source_url: URL, request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => structuredClone(BINDING) } });
}
function fixture() {
  const intake = request();
  const job = { schema: 'storylines-ordinary-source-intake-job/1.0.0',
    ordinary_source_intake_id: intake.ordinary_source_intake_id, intake_request: intake,
    host_id: 'preview-host', status: 'FETCH_RESERVED', version: 1,
    created_at: '2026-09-06T10:00:00.000Z', updated_at: '2026-09-06T10:00:30.000Z',
    claim: { claim_token: TOKEN, worker_id: 'capture-1', host_id: 'preview-host',
      claimed_at: '2026-09-06T10:00:30.000Z', lease_expires_at: LEASE }, outcome: null };
  const input = { schema: ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
    ordinary_source_intake_id: intake.ordinary_source_intake_id,
    request_digest: intake.request_digest, host_id: job.host_id,
    worker_id: job.claim.worker_id, claim_token: TOKEN, expected_version: 1,
    capture_deadline_at: DEADLINE };
  return { intake, job, input };
}
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

class RegistryStore extends MemoryStore {
  constructor() { super(); this.documentsById = new Map(); }
  async writeBatch(batch) {
    await super.writeBatch(batch);
    for (const document of batch.documents || []) {
      if (!this.documentsById.has(document.document_id)) {
        this.documentsById.set(document.document_id, structuredClone(document));
      }
    }
  }
  async getDocument(id) { return this.documentsById.get(id) || null; }
  async getAdmission(id) { return this.admissions.get(id) || null; }
}

function memoryDependencies(job, { saved = null, mutateSecond } = {}) {
  let reads = 0;
  let coreCalls = 0;
  let admitCalls = 0;
  const rows = new Map();
  if (saved) rows.set(saved.ordinary_source_package_journal_id, structuredClone(saved));
  const bodies = new Map();
  const coreStore = new RegistryStore();
  const dependencies = {
    intakeStore: { async findByClaimToken() {
      reads += 1;
      return structuredClone(reads === 2 && mutateSecond ? mutateSecond(job) : job);
    } },
    coreStore,
    bodyStorage: {
      async put({ key, bytes }) {
        bodies.set(key, Buffer.from(bytes));
        return { key, sha256: sha256(bytes), byte_length: bytes.length };
      },
      async read({ key }) { return Buffer.from(bodies.get(key)); }
    },
    journalStore: {
      async get(id) { return rows.has(id) ? structuredClone(rows.get(id)) : null; },
      async putIfAbsent(id, value) {
        if (!rows.has(id)) rows.set(id, structuredClone(value));
        return structuredClone(rows.get(id));
      },
      async compareAndSwap(id, version, value) {
        if (rows.get(id)?.version !== version) throw new Error('stale');
        rows.set(id, structuredClone(value));
        return structuredClone(value);
      }
    },
    coreFactory(options) {
      coreCalls += 1;
      assert.deepEqual(Object.keys(options), ['store']);
      const core = createReleasedSharedSourceCore({ ...options,
        verificationMode: OFFLINE_VERIFICATION_MODE,
        lookup: async () => [{ address: '8.8.8.8', family: 4 }],
        transport: async () => new Response('<html><body>Exact filing</body></html>', {
          status: 200, headers: { 'content-type': 'text/html' }
        }), clock: () => new Date(NOW) });
      return { ...core, async admitDealSources(value) {
        admitCalls += 1;
        return core.admitDealSources(value);
      } };
    }
  };
  return { dependencies, counts: () => ({ reads, coreCalls, admitCalls }), rows };
}

test('capture protocol validators reject added keys and output binding drift', () => {
  const { input } = fixture();
  assert.deepEqual(assertOrdinarySourceCaptureChildInput(input), input);
  assert.throws(() => assertOrdinarySourceCaptureChildInput({ ...input, extra: true }),
    /INPUT_INVALID/);
  assert.throws(() => assertOrdinarySourceCaptureChildInput({ ...input, host_id: 123 }),
    /INPUT_INVALID/);
  const output = { schema: ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA,
    state: 'ADMISSION_CONFIRMED', ordinary_source_intake_id: input.ordinary_source_intake_id,
    request_digest: input.request_digest,
    ordinary_source_package_journal_id: contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: input.ordinary_source_intake_id }),
    transaction_id: 'd'.repeat(64), admission_set_id: 'e'.repeat(64),
    document_ids: ['f'.repeat(64)], package_digest: '1'.repeat(64),
    confirmation: { basis: 'CORE_RETURN_AND_REGISTRY', admission_set_id: 'e'.repeat(64) } };
  assert.deepEqual(assertOrdinarySourceCaptureChildOutput(output, input), output);
  const reversed = Object.fromEntries(Object.entries(output).reverse());
  assert.deepEqual(Object.keys(assertOrdinarySourceCaptureChildOutput(reversed, input)),
    Object.keys(output));
  assert.throws(() => assertOrdinarySourceCaptureChildOutput({ ...output,
    ordinary_source_package_journal_id: `ordinary-source-package-journal:${'c'.repeat(64)}` }, input),
  /OUTPUT_INVALID/);
  let getterCalls = 0;
  const hostileDocuments = [];
  Object.defineProperty(hostileDocuments, 0, { enumerable: true,
    get() { getterCalls += 1; return 'f'.repeat(64); } });
  hostileDocuments.length = 1;
  assert.throws(() => assertOrdinarySourceCaptureChildOutput({ ...output,
    document_ids: hostileDocuments }, input), /OUTPUT_INVALID/);
  assert.equal(getterCalls, 0);
  assert.throws(() => assertOrdinarySourceCaptureChildOutput({ ...output,
    ordinary_source_intake_id: `ordinary-source-intake:${'0'.repeat(64)}` }, input),
  /OUTPUT_INVALID/);
});

test('one fresh claim performs one offline Core admission and confirms the journal', async () => {
  const { job, input } = fixture();
  const harness = memoryDependencies(job);
  const output = await runOrdinarySourceCapture({ input, env: ENV, clock: () => NOW,
    dependencies: harness.dependencies });
  assert.equal(output.state, 'ADMISSION_CONFIRMED');
  assert.equal(output.ordinary_source_intake_id, input.ordinary_source_intake_id);
  assert.deepEqual(harness.counts(), { reads: 2, coreCalls: 1, admitCalls: 1 });
  assert.equal([...harness.rows.values()][0].state, 'ADMISSION_CONFIRMED');
});

test('invalid claim and unsafe deadline construct no Core', async () => {
  const { job, input } = fixture();
  for (const [changedJob, changedInput, pattern] of [
    [{ ...job, status: 'RECOVERY_REQUIRED' }, input, /CLAIM_INVALID/],
    [job, { ...input, capture_deadline_at: '2026-09-06T10:02:45.000Z' }, /DEADLINE_INVALID/]
  ]) {
    const harness = memoryDependencies(changedJob);
    await assert.rejects(runOrdinarySourceCapture({ input: changedInput, env: ENV, clock: () => NOW,
      dependencies: harness.dependencies }), pattern);
    assert.equal(harness.counts().coreCalls, 0);
  }
});

test('any existing bound journal record refuses a fresh capture before Core construction', async () => {
  const { job, input } = fixture();
  const initial = memoryDependencies(job);
  await runOrdinarySourceCapture({ input, env: ENV, clock: () => NOW,
    dependencies: initial.dependencies });
  const saved = [...initial.rows.values()][0];
  const harness = memoryDependencies(job, { saved });
  await assert.rejects(runOrdinarySourceCapture({ input, env: ENV, clock: () => NOW,
    dependencies: harness.dependencies }), /RECOVERY_REQUIRED/);
  assert.equal(harness.counts().coreCalls, 0);
});

test('claim drift on the second read stops before the one admission call', async () => {
  const { job, input } = fixture();
  const harness = memoryDependencies(job, { mutateSecond: value => ({ ...value,
    claim: { ...value.claim, lease_expires_at: '2026-09-06T10:04:00.000Z' } }) });
  await assert.rejects(runOrdinarySourceCapture({ input, env: ENV, clock: () => NOW,
    dependencies: harness.dependencies }), /CAPTURE_UNCERTAIN/);
  assert.deepEqual(harness.counts(), { reads: 2, coreCalls: 1, admitCalls: 0 });
});

test('production configuration fails before claim lookup or Core construction', async () => {
  const { job, input } = fixture();
  const harness = memoryDependencies(job);
  await assert.rejects(runOrdinarySourceCapture({ input,
    env: { ...ENV, VERCEL_ENV: 'production' }, clock: () => NOW,
    dependencies: harness.dependencies }), /CONFIG_INVALID/);
  assert.deepEqual(harness.counts(), { reads: 0, coreCalls: 0, admitCalls: 0 });
});
