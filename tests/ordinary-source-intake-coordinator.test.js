'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySourceIntakeCoordinator }
  = require('../lib/storylines/ordinary-source-intake-coordinator');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');

const at = '2026-09-06T12:00:00.000Z';
const selectionRevision = `ordinary-source-selection-revision:${'c'.repeat(64)}`;
const legacyPublicRequest = {
  source_selection_key: 'test-proxy',
  source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
  request_nonce: '11111111-1111-4111-8111-111111111111'
};
const publicRequest = { ...legacyPublicRequest, selection_revision: selectionRevision };
const binding = {
  transaction_input: { target_identity: '0000000001', transaction_anchor: {
    issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  assessment_partition: 'DEVELOPMENT',
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'execution', version: '1.0.0', digest: 'b'.repeat(64) }
};
const catalogue = { resolve: key => key === 'test-proxy' ? structuredClone(binding) : null,
  revision: key => key === 'test-proxy' ? selectionRevision : null };
function queued(request = publicRequest, host = 'local-test') {
  return structuredClone(createOrdinarySourceIntakeJob({
    intake_request: createOrdinarySourceIntakeRequest({ request, catalogue }),
    host_id: host, clock: () => at
  }));
}
function runtime(store, options = {}) {
  return createOrdinarySourceIntakeCoordinator({ store, catalogue,
    host_id: 'local-test', clock: () => at, ...options });
}

test('enqueue preserves one request and returns only the public progress fields', async () => {
  let saved = null;
  let calls = 0;
  const coordinator = runtime({ ensureJob: async job => { calls += 1; saved ??= job; return saved; },
    readJob: async () => saved });
  const result = await coordinator.enqueue(publicRequest);
  assert.deepEqual(await coordinator.enqueue(publicRequest), result);
  assert.equal(calls, 1);
  assert.deepEqual(await coordinator.read(result.ordinary_source_intake_id), result);
  assert.deepEqual(Object.keys(result).sort(), ['ordinary_source_intake_id', 'source_selection_key',
    'source_url', 'selection_revision', 'status', 'version', 'created_at', 'updated_at', 'outcome'].sort());
  assert.equal(result.status, 'QUEUED');
  assert.deepEqual(saved.intake_request.binding, binding);
  assert.equal(JSON.stringify(result).includes(publicRequest.request_nonce), false);
  assert.equal(Object.isFrozen(coordinator), true);
});

test('accepted revised request replays its saved binding after catalogue drift and refuses rebound bytes', async () => {
  const revision = selectionRevision;
  const request = publicRequest;
  let saved = null;
  let resolutions = 0;
  const firstCatalogue = { resolve() { resolutions += 1; return structuredClone(binding); },
    revision: () => revision };
  const store = { ensureJob: async job => { saved ??= job; return saved; },
    readJob: async () => saved };
  const coordinator = createOrdinarySourceIntakeCoordinator({ store, catalogue: firstCatalogue,
    host_id: 'local-test', clock: () => at });
  const first = await coordinator.enqueue(request);
  assert.equal(resolutions, 1);
  firstCatalogue.resolve = () => { throw new Error('changed catalogue must not be read'); };
  firstCatalogue.revision = () => `ordinary-source-selection-revision:${'d'.repeat(64)}`;
  assert.deepEqual(await coordinator.enqueue(request), first);
  assert.equal(resolutions, 1);
  await assert.rejects(coordinator.enqueue({ ...request,
    selection_revision: `ordinary-source-selection-revision:${'e'.repeat(64)}` }), /REQUEST_REBOUND/);
});

test('legacy requests reopen only when already saved and cannot create a new intake', async () => {
  const legacyJob = createOrdinarySourceIntakeJob({ intake_request: createOrdinarySourceIntakeRequest({
    request: legacyPublicRequest, catalogue: { resolve: catalogue.resolve } }), host_id: 'local-test',
  clock: () => at });
  let saved = legacyJob;
  let writes = 0;
  const coordinator = runtime({ readJob: async () => saved,
    ensureJob: async () => { writes += 1; return saved; } });
  const reopened = await coordinator.enqueue(legacyPublicRequest);
  assert.equal(reopened.ordinary_source_intake_id, legacyJob.ordinary_source_intake_id);
  assert.equal(Object.hasOwn(reopened, 'selection_revision'), false);
  assert.equal(writes, 0);
  saved = null;
  await assert.rejects(coordinator.enqueue({ ...legacyPublicRequest,
    request_nonce: '22222222-2222-4222-8222-222222222222' }), /SELECTION_REVISION_REQUIRED/);
  assert.equal(writes, 0);
});

test('invalid browser data is rejected before time or storage access', async () => {
  let calls = 0;
  const coordinator = runtime({ ensureJob: async () => { calls += 1; }, readJob: async () => null },
    { clock: () => { calls += 1; return at; } });
  for (const input of [null, {}, { ...publicRequest, source_selection_key: 'unknown' },
    { ...publicRequest, source_url: 'https://localhost/private' },
    { ...publicRequest, host_id: 'attacker' }, { ...publicRequest, binding }]) {
    await assert.rejects(coordinator.enqueue(input));
  }
  assert.equal(calls, 0);
});

test('enqueue rejects valid records belonging to another request, binding or host', async () => {
  const wrongBinding = { resolve: () => ({ ...binding, expected_source_roles:
    [...binding.expected_source_roles, 'MERGER_AGREEMENT'] }), revision: () => selectionRevision };
  const drift = structuredClone(createOrdinarySourceIntakeJob({
    intake_request: createOrdinarySourceIntakeRequest({ request: publicRequest, catalogue: wrongBinding }),
    host_id: 'local-test', clock: () => at }));
  for (const value of [queued({ ...publicRequest,
    request_nonce: '22222222-2222-4222-8222-222222222222' }), queued(publicRequest, 'another-host'), drift]) {
    const coordinator = runtime({ ensureJob: async () => value, readJob: async () => null });
    await assert.rejects(coordinator.enqueue(publicRequest), /STORED_JOB_BINDING_MISMATCH/);
  }
});

test('read distinguishes missing records and refuses wrong identity, host or malformed state', async () => {
  const expected = queued();
  let saved = null;
  let reads = 0;
  const coordinator = runtime({ ensureJob: async job => job,
    readJob: async () => { reads += 1; return saved; } });
  assert.equal(await coordinator.read(expected.ordinary_source_intake_id), null);
  await assert.rejects(coordinator.read('not-an-intake'), /ID_INVALID/);
  assert.equal(reads, 1);
  for (const value of [undefined, {}, { ...expected, version: 3 },
    queued(publicRequest, 'another-host'), queued({ ...publicRequest,
      request_nonce: '22222222-2222-4222-8222-222222222222' })]) {
    saved = value;
    await assert.rejects(coordinator.read(expected.ordinary_source_intake_id), /STORED_JOB_/);
  }
});

test('linked analysis and recovery statuses expose no worker claim or private policy', async () => {
  let saved = { ...queued(), status: 'FETCH_RESERVED', version: 1,
    claim: { claim_token: '22222222-2222-4222-8222-222222222222', worker_id: 'private-worker',
      host_id: 'local-test', claimed_at: at, lease_expires_at: '2026-09-06T12:10:00.000Z' } };
  const coordinator = runtime({ ensureJob: async () => saved, readJob: async () => saved });
  for (const status of ['FETCH_RESERVED', 'RECOVERY_REQUIRED', 'ANALYSIS_ENQUEUED']) {
    saved = { ...saved, status, version: status === 'FETCH_RESERVED' ? 1 : 2,
      outcome: status === 'RECOVERY_REQUIRED' ? { code: 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN' } : null,
      ...(status === 'ANALYSIS_ENQUEUED' ? { analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}` } : {}) };
    const result = await coordinator.read(saved.ordinary_source_intake_id);
    assert.equal(result.status, status);
    assert.equal(JSON.stringify(result).includes('private-worker'), false);
    assert.equal(Object.hasOwn(result, 'binding'), false);
    assert.equal(Object.hasOwn(result, 'claim'), false);
    assert.equal(Object.hasOwn(result, 'analysis_job_id'), status === 'ANALYSIS_ENQUEUED');
    if (result.outcome) {
      result.outcome.code = 'changed';
      assert.notEqual(saved.outcome.code, 'changed');
    }
  }
});
