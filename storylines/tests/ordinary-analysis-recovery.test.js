const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisJob, createOrdinaryAnalysisRetryJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisCoordinator }
  = require('../lib/storylines/ordinary-analysis-coordinator');
const { recoveryStorageKey, clearConfirmedRecoveryIntent, retryFailedJob, loadRecoveryChain }
  = require('../lib/client/ordinary-analysis-client');

const binding = {
  host_id: 'ben-mac-studio',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64), assessment_partition: 'DEVELOPMENT'
};
const intakeId = `ordinary-source-intake:${'e'.repeat(64)}`;
const nonce = '22222222-2222-4222-8222-222222222222';

function failedParent() {
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: `intake/${'e'.repeat(64)}`,
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
  return { ...structuredClone(queued), status: 'FAILED', version: 2,
    updated_at: '2026-09-07T12:02:00.000Z', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
}

test('retry job is a linked immutable successor with the exact parent binding', () => {
  const parent = failedParent();
  const child = createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
    request_nonce: nonce, clock: () => '2026-09-07T12:03:00.000Z' });
  assert.equal(child.schema, 'storylines-ordinary-analysis-job/1.2.0');
  assert.equal(child.request.schema, 'storylines-ordinary-analysis-job-request/1.2.0');
  assert.deepEqual(child.request.public, { selection_key: parent.request.public.selection_key,
    request_nonce: nonce, retry_of_job_id: parent.ordinary_analysis_job_id });
  assert.deepEqual(child.request.binding, parent.request.binding);
  assert.equal(child.status, 'QUEUED');
  assert.equal(parent.status, 'FAILED');
});

test('coordinator returns one saved successor and discovers its server-owned chain', async () => {
  const parent = failedParent();
  let child = null;
  const store = {
    ensureJob() { throw new Error('NOT_USED'); }, readJob(id) {
      return structuredClone(id === parent.ordinary_analysis_job_id ? parent
        : child?.ordinary_analysis_job_id === id ? child : null);
    }, claimNext() {}, compareAndSwapClaim() {},
    retryFailedJob(value) {
      const proposed = createOrdinaryAnalysisRetryJob({ parent,
        ordinary_source_intake_id: value.ordinary_source_intake_id,
        request_nonce: value.request_nonce, clock: () => value.requested_at });
      if (!child) child = proposed;
      return structuredClone(child);
    },
    readJobSuccessor(id) {
      return structuredClone(child?.request.public.retry_of_job_id === id ? child : null);
    }
  };
  const coordinator = createOrdinaryAnalysisCoordinator({ store,
    catalogue: { resolve: () => structuredClone(binding) },
    clock: () => '2026-09-07T12:03:00.000Z' });
  const first = await coordinator.retryFailed({ ordinary_source_intake_id: intakeId,
    failed_job_id: parent.ordinary_analysis_job_id, request_nonce: nonce });
  const repeated = await coordinator.retryFailed({ ordinary_source_intake_id: intakeId,
    failed_job_id: parent.ordinary_analysis_job_id, request_nonce: nonce });
  assert.deepEqual(repeated, first);
  const chain = await coordinator.readRecoveryChain(parent.ordinary_analysis_job_id);
  assert.deepEqual(chain.map(row => row.ordinary_analysis_job_id),
    [parent.ordinary_analysis_job_id, first.ordinary_analysis_job_id]);
});

test('browser recovery sends only the intake, failed job and stable nonce', async () => {
  const parent = failedParent();
  const child = createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
    request_nonce: nonce, clock: () => '2026-09-07T12:03:00.000Z' });
  const publicChild = { ordinary_analysis_job_id: child.ordinary_analysis_job_id,
    selection_key: child.request.public.selection_key, retry_of_job_id: parent.ordinary_analysis_job_id,
    status: 'QUEUED', version: 0, created_at: child.created_at, updated_at: child.updated_at,
    outcome: null };
  const calls = [];
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) };
  const saved = await retryFailedJob({ ordinarySourceIntakeId: intakeId,
    failedJobId: parent.ordinary_analysis_job_id, storage, nonceFactory: () => nonce,
    fetcher: async (url, options) => { calls.push({ url, options }); return {
      ok: true, async json() { return structuredClone(publicChild); } }; } });
  assert.deepEqual(saved, publicChild);
  assert.equal(calls[0].url, '/api/storylines/analysis-jobs');
  assert.deepEqual(JSON.parse(calls[0].options.body), { action: 'RETRY_FAILED',
    ordinary_source_intake_id: intakeId, failed_job_id: parent.ordinary_analysis_job_id,
    request_nonce: nonce });
  const chain = await loadRecoveryChain({ root_job_id: parent.ordinary_analysis_job_id,
    selection_key: parent.request.public.selection_key }, async () => ({ ok: true,
    async json() { return { jobs: [{ ordinary_analysis_job_id: parent.ordinary_analysis_job_id,
      selection_key: parent.request.public.selection_key, status: 'FAILED', version: 2,
      created_at: parent.created_at, updated_at: parent.updated_at, outcome: parent.outcome },
    publicChild] }; } }));
  assert.equal(chain.at(-1).ordinary_analysis_job_id, child.ordinary_analysis_job_id);
  const wrongScope = { ...publicChild, selection_key: 'intake/wrong' };
  await assert.rejects(retryFailedJob({ ordinarySourceIntakeId: intakeId,
    failedJobId: parent.ordinary_analysis_job_id, storage,
    nonceFactory: () => '44444444-4444-4444-8444-444444444444',
    fetcher: async () => ({ ok: true, async json() { return wrongScope; } }) }),
  /SCOPE_MISMATCH/);
  assert.equal(memory.has(recoveryStorageKey(intakeId)), true);
});

test('browser recovery persists one nonce before POST and reuses it after a lost response', async () => {
  const parent = failedParent();
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) };
  const posted = [];
  const request = { ordinarySourceIntakeId: intakeId,
    failedJobId: parent.ordinary_analysis_job_id, storage,
    nonceFactory: () => nonce, fetcher: async (_url, options) => {
      posted.push(JSON.parse(options.body)); throw new Error('LOST_RESPONSE');
    } };
  await assert.rejects(retryFailedJob(request), /LOST_RESPONSE/);
  const storageKey = recoveryStorageKey(intakeId);
  assert.equal(memory.has(storageKey), true);
  await assert.rejects(retryFailedJob({ ...request,
    nonceFactory: () => '33333333-3333-4333-8333-333333333333' }), /LOST_RESPONSE/);
  assert.deepEqual(posted.map(value => value.request_nonce), [nonce, nonce]);
  let reached = false;
  const blockedStorage = { getItem() { return null; }, setItem() { throw new Error('QUOTA'); },
    removeItem() {} };
  await assert.rejects(retryFailedJob({ ...request, storage: blockedStorage,
    fetcher: async () => { reached = true; } }), /RETRY_STORAGE_UNAVAILABLE/);
  assert.equal(reached, false);
  const otherIntakeId = `ordinary-source-intake:${'a'.repeat(64)}`;
  await assert.rejects(retryFailedJob({ ...request, ordinarySourceIntakeId: otherIntakeId,
    nonceFactory: () => '33333333-3333-4333-8333-333333333333' }), /LOST_RESPONSE/);
  assert.equal(memory.has(storageKey), true);
  assert.equal(memory.has(recoveryStorageKey(otherIntakeId)), true);
  clearConfirmedRecoveryIntent(storage, intakeId,
    [{ ordinary_analysis_job_id: parent.ordinary_analysis_job_id },
    { ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}`,
      retry_of_job_id: parent.ordinary_analysis_job_id }]);
  assert.equal(memory.has(storageKey), false);
  assert.equal(memory.has(recoveryStorageKey(otherIntakeId)), true);
});
