'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { OUTCOME_CODES } = require('../lib/storylines/ordinary-source-intake-job');
const { planOrdinaryAnalysisDraftPages } = require('../lib/server/ordinary-analysis-draft-pages');
const client = require('../lib/client/ordinary-source-intake-client');

const selectionRevision = `ordinary-source-selection-revision:${'d'.repeat(64)}`;
const publicRequest = { source_selection_key: 'test-proxy',
  source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
  request_nonce: '11111111-1111-4111-8111-111111111111', selection_revision: selectionRevision };
const expectedId = contentId('ordinary-source-intake', { request_nonce: publicRequest.request_nonce });
const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const runId = `analysis-run:${'b'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
const selection = { source_selection_key: publicRequest.source_selection_key, label: 'Test proxy',
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  selection_revision: selectionRevision };

function storage() {
  const values = new Map([['storylines:ordinary-analysis-request:v1', 'prepared source stays unchanged']]);
  return { values, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
}
function pending(store = storage()) {
  const request = client.persistNewIntakeRequest(store, { source_selection_key: publicRequest.source_selection_key,
    source_url: publicRequest.source_url, selection_revision: selectionRevision },
  () => publicRequest.request_nonce);
  return { store, request };
}
function progress(patch = {}) {
  return { ordinary_source_intake_id: expectedId, source_selection_key: publicRequest.source_selection_key,
    source_url: publicRequest.source_url, selection_revision: selectionRevision, status: 'QUEUED', version: 0,
    created_at: '2026-09-06T12:00:00.000Z', updated_at: '2026-09-06T12:00:00.000Z',
    outcome: null, ...patch };
}
function linked() { return progress({ status: 'ANALYSIS_ENQUEUED', version: 2, analysis_job_id: jobId }); }
function analysis(patch = {}) {
  return { ordinary_analysis_job_id: jobId, selection_key: `intake/${expectedId.split(':')[1]}`,
    status: 'READY', version: 2, created_at: '2026-09-06T12:00:00.000Z',
    updated_at: '2026-09-06T12:01:00.000Z', outcome: {
      analysis_run_id: runId, analysis_snapshot_id: snapshotId,
      completed_source_units: 1, total_source_units: 1 }, ...patch };
}
function ready() {
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN', transaction_id: 'd'.repeat(64),
      analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [], proposals: [],
      execution_coverage: null, trust: null, evidence_span_ids: [] } };
}
function readyPage() { return planOrdinaryAnalysisDraftPages(ready()).pages[0]; }
function response(body, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => structuredClone(body) };
}

test('browser Web Crypto reproduces the server nonce-derived identity exactly', async () => {
  for (const request_nonce of [publicRequest.request_nonce,
    'abcdefab-cdef-4abc-8def-abcdefabcdef', 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF']) {
    const request = { ...publicRequest, request_nonce };
    assert.equal(await client.deriveIntakeId(request, webcrypto),
      contentId('ordinary-source-intake', { request_nonce }));
  }
  assert.equal(await client.deriveIntakeId({ ...publicRequest, source_selection_key: 'another-source',
    source_url: publicRequest.source_url.replace('source.htm', 'other.htm') }, webcrypto), expectedId);
  await assert.rejects(client.deriveIntakeId(publicRequest, null), /IDENTITY_UNAVAILABLE/);
});

test('source request storage remains separate and fails without replacing saved bytes', () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  assert.deepEqual(client.readStoredIntakeRequest(store), request);
  assert.equal(store.values.get('storylines:ordinary-analysis-request:v1'), 'prepared source stays unchanged');
  assert.throws(() => client.getBrowserStorage({ get localStorage() { throw new Error('denied'); } }),
    /STORAGE_READ_FAILED/);
  const blocked = { ...store, setItem() { throw new Error('quota'); } };
  assert.throws(() => pending(blocked), /STORAGE_WRITE_FAILED/);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
  assert.throws(() => client.readStoredIntakeRequest({ getItem() { throw new Error('blocked'); } }),
    /STORAGE_READ_FAILED/);
  assert.throws(() => client.removeStoredIntakeRequest({ removeItem() { throw new Error('blocked'); } }),
    /STORAGE_REMOVE_FAILED/);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
  client.removeStoredIntakeRequest(store);
  assert.equal(client.readStoredIntakeRequest(store), null);
  assert.equal(store.values.get('storylines:ordinary-analysis-request:v1'), 'prepared source stays unchanged');
});

test('legacy saved request reopens without a display revision but every new request requires one', () => {
  const legacy = { schema: 'storylines-ordinary-source-intake-browser-request/1.0.0',
    source_selection_key: publicRequest.source_selection_key, source_url: publicRequest.source_url,
    request_nonce: publicRequest.request_nonce, intake_id: expectedId };
  assert.deepEqual(client.parseStoredIntakeRequest(JSON.stringify(legacy)), legacy);
  assert.throws(() => client.persistNewIntakeRequest(storage(), {
    source_selection_key: publicRequest.source_selection_key, source_url: publicRequest.source_url
  }, () => publicRequest.request_nonce), /INPUT_INVALID/);
});

test('a late acknowledgement cannot overwrite a different request saved by another tab', async () => {
  const { store, request } = pending();
  let replacement;
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => {
      replacement = client.persistNewIntakeRequest(store, { source_selection_key: 'another-choice',
        source_url: publicRequest.source_url, selection_revision: selectionRevision },
      () => '22222222-2222-4222-8222-222222222222');
      return response(progress(), 202);
    } }), /STATE_CHANGED/);
  assert.deepEqual(client.readStoredIntakeRequest(store), replacement);
  let calls = 0;
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => { calls += 1; } }), /STATE_CHANGED/);
  assert.equal(calls, 0);
});

test('invalid saved state or URL cannot mint a new nonce or reach a request', async () => {
  const { store, request } = pending();
  for (const invalid of ['{', JSON.stringify({ ...request, private_policy: {} }),
    JSON.stringify({ ...request, source_url: 'https://attacker.example' }),
    JSON.stringify({ ...request, request_nonce: [] }), JSON.stringify({ ...request, intake_id: 12 }),
    JSON.stringify({ ...request, schema: 'storylines-ordinary-analysis-browser-request/1.0.0' })]) {
    assert.throws(() => client.parseStoredIntakeRequest(invalid), /STATE_INVALID/);
  }
  let nonces = 0;
  assert.throws(() => client.persistNewIntakeRequest(store, { source_selection_key: 'test-proxy',
    source_url: `${publicRequest.source_url}#section` }, () => { nonces += 1; return publicRequest.request_nonce; }),
  /INPUT_INVALID/);
  assert.equal(nonces, 0);
  let calls = 0;
  await assert.rejects(client.pollIntakeRequest({ ...request,
    intake_id: `ordinary-source-intake:${'f'.repeat(64)}` }, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => { calls += 1; } }), /STATE_INVALID/);
  assert.equal(calls, 0);
});

test('a lost submission retries the exact persisted request and acknowledges only its bound reply', async () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  const payloads = [];
  let first = true;
  const fetcher = async (url, options) => {
    assert.equal(url, '/api/storylines/source-intakes');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(store.getItem(client.STORAGE_KEY), original);
    payloads.push(options.body);
    if (first) { first = false; throw new Error('reply lost after commit'); }
    return response(progress(), 202);
  };
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto, fetcher }),
    /REQUEST_UNAVAILABLE/);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
  const result = await client.pollIntakeRequest(client.readStoredIntakeRequest(store), {
    storage: store, cryptoProvider: webcrypto, fetcher });
  assert.equal(result.request.intake_id, expectedId);
  assert.equal(result.again, true);
  assert.deepEqual(payloads, [JSON.stringify(publicRequest), JSON.stringify(publicRequest)]);
  assert.equal(client.readStoredIntakeRequest(store).request_nonce, request.request_nonce);
  assert.equal(store.values.get('storylines:ordinary-analysis-request:v1'), 'prepared source stays unchanged');
});

test('bad replies and failed acknowledgement storage preserve the original pending request', async () => {
  for (const reply of [progress({ source_url: publicRequest.source_url.replace('source.htm', 'other.htm') }),
    progress({ selection_revision: `ordinary-source-selection-revision:${'e'.repeat(64)}` }),
    progress({ ordinary_source_intake_id: `ordinary-source-intake:${'f'.repeat(64)}` }),
    progress({ claim: 'private' })]) {
    const { store, request } = pending();
    const original = store.getItem(client.STORAGE_KEY);
    await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
      fetcher: async () => response(reply, 202) }), /RESPONSE_INVALID/);
    assert.equal(store.getItem(client.STORAGE_KEY), original);
  }
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  let calls = 0;
  await assert.rejects(client.pollIntakeRequest(request, {
    storage: { ...store, setItem() { throw new Error('quota'); } }, cryptoProvider: webcrypto,
    fetcher: async () => { calls += 1; return response(linked(), 202); } }), /STORAGE_WRITE_FAILED/);
  assert.equal(calls, 1);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
  const result = await client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => { calls += 1; return response(linked(), 202); } });
  assert.equal(result.request.intake_id, expectedId);
  assert.equal(result.analysisJob, null, 'acknowledgement is returned before downstream analysis reads');
  assert.equal(result.again, true);
  assert.equal(calls, 2);
});

test('an acknowledged historical intake reads its linked job and saved result without current choices or any POST', async () => {
  const { store, request } = pending();
  const saved = { ...request, intake_id: expectedId };
  const calls = [];
  const result = await client.pollIntakeRequest(saved, { storage: store, cryptoProvider: webcrypto,
    fetcher: async (url, options) => {
      calls.push(url); assert.equal(options.method, undefined);
      if (url.startsWith('/api/storylines/source-intakes?')) return response(linked());
      if (url.startsWith('/api/storylines/analysis-jobs?')) return response({ jobs: [analysis()] });
      assert.equal(url, `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)}&draft_page=1`);
      return response(readyPage());
    } });
  assert.equal(result.again, false);
  assert.deepEqual(result.draftPage, readyPage());
  assert.equal(calls.length, 3);
  assert.equal(calls[0], `/api/storylines/source-intakes?intake_id=${encodeURIComponent(expectedId)}`);
  assert.equal(calls.includes('/api/storylines/source-intakes'), false);
});

test('the linked job must belong to this intake before the result or evidence path is used', async () => {
  const { store, request } = pending();
  let calls = 0;
  await assert.rejects(client.pollIntakeRequest({ ...request, intake_id: expectedId }, {
    storage: store, cryptoProvider: webcrypto, fetcher: async url => {
      calls += 1;
      if (url.startsWith('/api/storylines/source-intakes?')) return response(linked());
      assert.equal(url, `/api/storylines/analysis-jobs?root_job_id=${encodeURIComponent(jobId)}`);
      return response({ jobs: [analysis({ selection_key: 'prepared-source' })] });
    } }), /JOB_SCOPE_MISMATCH/);
  assert.equal(calls, 2);
});

test('pending delivery continues checking while failed, unsupported and recovery states stop', async () => {
  const { store, request } = pending();
  const saved = { ...request, intake_id: expectedId };
  for (const [status, codes] of Object.entries(OUTCOME_CODES)) {
    for (const code of codes) {
      const result = await client.pollIntakeRequest(saved, { storage: store, cryptoProvider: webcrypto,
        fetcher: async () => response(progress({ status, version: 2, outcome: { code } })) });
      assert.equal(result.again, false);
      assert.equal(result.draftPage, null);
    }
  }
  const result = await client.pollIntakeRequest(saved, { storage: store, cryptoProvider: webcrypto,
    fetcher: async url => {
      if (url.startsWith('/api/storylines/source-intakes?')) return response(linked());
      if (url.startsWith('/api/storylines/analysis-jobs?')) return response({ jobs: [analysis()] });
      return response({ status: 'pending', ordinary_analysis_job_id: jobId,
        analysis_status: 'READY', reason: 'RESULT_NOT_DELIVERED' }, 202);
    } });
  assert.equal(result.again, true);
  assert.equal(result.draftPage, null);
  assert.match(result.message, /not been delivered/);
});

test('source choices and progress reject malformed scope, status and private fields', () => {
  assert.deepEqual(client.sourceChoicesResponse({ selections: [selection] }), [selection]);
  for (const selections of [[{ ...selection, binding: {} }], [selection, selection],
    [{ ...selection, source_selection_key: 12 }], [{ ...selection, expected_source_roles: [] }]]) {
    assert.throws(() => client.sourceChoicesResponse({ selections }), /CHOICES_INVALID/);
  }
  const { request } = pending();
  for (const value of [progress({ status: '__proto__' }), progress({ version: 1 }),
    progress({ updated_at: '2026-02-30T00:00:00.000Z' }), progress({ request_nonce: publicRequest.request_nonce }),
    progress({ status: 'FAILED', version: 2, outcome: { code: 'private diagnostic' } }),
    progress({ analysis_job_id: jobId }), progress({ source_selection_key: 'another-source' })]) {
    assert.throws(() => client.intakeResponse(value, request, expectedId), /RESPONSE_INVALID/);
  }
});

test('abort after a response prevents stale acknowledgement writes and aborts the request signal', async () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  const controller = new AbortController();
  let signal;
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    signal: controller.signal, fetcher: async (_url, options) => {
      signal = options.signal;
      return { status: 202, ok: true, json: async () => { controller.abort(); return progress(); } };
    } }), /CANCELLED/);
  assert.equal(signal.aborted, true);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
});

test('request deadline covers body reading even when the fetch implementation ignores cancellation', async () => {
  let signal;
  const fetcher = client.createIntakeFetcher({ timeout_ms: 5, fetcher: async (_url, options) => {
    signal = options.signal;
    return { status: 200, ok: true, json: async () => new Promise(() => {}) };
  } });
  await assert.rejects(fetcher('/offline'), /REQUEST_UNAVAILABLE/);
  assert.equal(signal.aborted, true);
});

test('unknown source choices preserve the saved request and cannot silently create a new identity', async () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => response({ error: 'selection_unavailable' }, 422) }), /SELECTION_UNAVAILABLE/);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
});

test('confirmed catalogue drift reloads choices and only explicit replacement creates a new nonce', async () => {
  const { store, request } = pending();
  const originalBytes = store.getItem(client.STORAGE_KEY);
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => response({ error: 'selection_changed' }, 409) }), /SELECTION_CHANGED/);
  assert.equal(store.getItem(client.STORAGE_KEY), originalBytes);
  const nextRevision = `ordinary-source-selection-revision:${'e'.repeat(64)}`;
  const nextChoice = { ...selection, label: 'Updated source', selection_revision: nextRevision };
  const choices = await client.loadSourceChoices(async (url, options) => {
    assert.equal(url, '/api/storylines/source-intakes');
    assert.deepEqual(options, { credentials: 'same-origin' });
    return response({ selections: [nextChoice] });
  });
  const nextNonce = '22222222-2222-4222-8222-222222222222';
  const replacement = client.persistNewIntakeRequest(store, {
    source_selection_key: nextChoice.source_selection_key, source_url: publicRequest.source_url,
    selection_revision: choices[0].selection_revision
  }, () => nextNonce);
  assert.notEqual(replacement.request_nonce, request.request_nonce);
  const nextId = contentId('ordinary-source-intake', { request_nonce: nextNonce });
  const accepted = { ...progress(), ordinary_source_intake_id: nextId,
    selection_revision: nextRevision };
  const result = await client.pollIntakeRequest(replacement, { storage: store,
    cryptoProvider: webcrypto, fetcher: async (_url, options) => {
      assert.equal(options.body, JSON.stringify({ source_selection_key: nextChoice.source_selection_key,
        source_url: publicRequest.source_url, request_nonce: nextNonce,
        selection_revision: nextRevision }));
      return response(accepted, 202);
    } });
  assert.equal(result.request.intake_id, nextId);
});

test('same-nonce request conflict remains distinct and preserves the pending request', async () => {
  const { store, request } = pending();
  const originalBytes = store.getItem(client.STORAGE_KEY);
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    fetcher: async () => response({ error: 'request_changed' }, 409) }), /REQUEST_CHANGED/);
  assert.equal(store.getItem(client.STORAGE_KEY), originalBytes);
});

test('lost response followed by a removed choice recovers one matching saved intake before analysis reads', async () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  const calls = [];
  let committed = false;
  const fetcher = async (url, options) => {
    calls.push({ url, method: options.method || 'GET', body: options.body });
    if (options.method === 'POST') {
      assert.equal(options.body, JSON.stringify(publicRequest));
      assert.equal(store.getItem(client.STORAGE_KEY), original);
      if (!committed) { committed = true; throw new Error('reply lost after commit'); }
      return response({ error: 'selection_unavailable' }, 422);
    }
    assert.equal(url, `/api/storylines/source-intakes?intake_id=${encodeURIComponent(expectedId)}`);
    return response(linked());
  };
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto, fetcher }),
    /REQUEST_UNAVAILABLE/);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
  const result = await client.pollIntakeRequest(client.readStoredIntakeRequest(store), {
    storage: store, cryptoProvider: webcrypto, fetcher });
  assert.equal(result.request.intake_id, expectedId);
  assert.equal(result.request.request_nonce, publicRequest.request_nonce);
  assert.equal(result.intake.status, 'ANALYSIS_ENQUEUED');
  assert.equal(result.analysisJob, null);
  assert.equal(result.again, true);
  assert.deepEqual(calls.map(call => call.method), ['POST', 'POST', 'GET']);
  assert.equal(calls.some(call => call.url.includes('analysis-jobs')), false);
});

test('removed-choice readback misses, timeout and changed rows retain the pending identity without another POST', async () => {
  for (const scenario of ['missing', 'error', 'timeout', 'wrong-id', 'wrong-url', 'wrong-choice', 'wrong-state']) {
    const { store, request } = pending();
    const original = store.getItem(client.STORAGE_KEY);
    const calls = [];
    let readSignal;
    const fetcher = async (url, options) => {
      calls.push({ url, method: options.method || 'GET' });
      if (options.method === 'POST') return response({ error: 'selection_unavailable' }, 422);
      readSignal = options.signal;
      assert.equal(url, `/api/storylines/source-intakes?intake_id=${encodeURIComponent(expectedId)}`);
      if (scenario === 'missing') return response({ error: 'intake_not_found' }, 404);
      if (scenario === 'error') throw new Error('private read error');
      if (scenario === 'timeout') return { status: 200, ok: true, json: () => new Promise(() => {}) };
      const patches = {
        'wrong-id': { ordinary_source_intake_id: `ordinary-source-intake:${'f'.repeat(64)}` },
        'wrong-url': { source_url: publicRequest.source_url.replace('source.htm', 'other.htm') },
        'wrong-choice': { source_selection_key: 'another-choice' },
        'wrong-state': { status: 'FETCH_RESERVED', version: 0 }
      };
      return response(progress(patches[scenario]));
    };
    await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
      timeout_ms: 5, fetcher }), /SELECTION_UNAVAILABLE|RESPONSE_INVALID/);
    assert.deepEqual(calls.map(call => call.method), ['POST', 'GET']);
    assert.equal(store.getItem(client.STORAGE_KEY), original);
    if (scenario === 'timeout') assert.equal(readSignal.aborted, true);
  }
});

test('aborting removed-choice readback prevents acknowledgement and preserves the saved request', async () => {
  const { store, request } = pending();
  const original = store.getItem(client.STORAGE_KEY);
  const controller = new AbortController();
  const calls = [];
  await assert.rejects(client.pollIntakeRequest(request, { storage: store, cryptoProvider: webcrypto,
    signal: controller.signal, fetcher: async (_url, options) => {
      calls.push(options.method || 'GET');
      if (options.method === 'POST') return response({ error: 'selection_unavailable' }, 422);
      return { status: 200, ok: true, json: async () => { controller.abort(); return progress(); } };
    } }), /CANCELLED/);
  assert.deepEqual(calls, ['POST', 'GET']);
  assert.equal(store.getItem(client.STORAGE_KEY), original);
});
