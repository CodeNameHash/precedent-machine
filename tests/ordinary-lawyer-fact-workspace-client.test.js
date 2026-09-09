'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { createOrdinaryLawyerFactWorkspaceClient }
  = require('../lib/client/ordinary-lawyer-fact-workspace-client');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const job = id('ordinary-analysis-job', '1');
const batch = id('ordinary-selected-review-batch', '2');
const snapshot = id('analysis-snapshot', '3');
const unitId = id('source-unit', '4');
const head = id('lawyer-authored-fact', '5');
const otherHead = id('lawyer-authored-fact', '6');
const text = 'On 3 September, Café met the Board.';
const bytes = Buffer.byteLength(text, 'utf8');
const hash = createHash('sha256').update(text, 'utf8').digest('hex');
const metadata = { document_id: 'document-1', source_unit_id: unitId,
  start_byte: 100, end_byte: 100 + bytes, text_sha256: hash };
const input = { job_id: job, analysis_snapshot_id: snapshot,
  selected_review_batch_id: batch, lawyer_fact_head_id: head, source_unit: metadata };
function response(overrides = {}) {
  return { status: 200, json: async () => ({ state: 'READY', ordinary_analysis_job_id: job,
    analysis_snapshot_id: snapshot, result: { analysis_snapshot_id: snapshot,
      selected_review_batch_id: batch, source_unit: { ...metadata, text } }, ...overrides }) };
}
function fact(overrides = {}) {
  return { lawyer_fact_id: head, effect: 'ADD_MISSING_FACT', prior_lawyer_fact_id: null,
    reclassified_source: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    occurrence_id: id('occurrence', '7'), authored_revision_id: id('lawyer-authored-revision', '8'),
    prior_authored_revision_id: null, primary_evidence_span_id: id('evidence-span', '9'),
    evidence_span_ids: [id('evidence-span', '9')], reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: 'Accepted source-backed fact.', review_state: 'ACCEPTED',
    evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: id('evidence-span', '9'),
      evidence_span_ids: [id('evidence-span', '9')] }, ...overrides };
}
function workspaceResponse(overrides = {}) {
  return { status: 200, json: async () => ({ state: 'READY', ordinary_analysis_job_id: job,
    analysis_snapshot_id: snapshot, result: {
      schema: 'storylines-lawyer-fact-authoring-workspace-public/1.0.0',
      analysis_snapshot_id: snapshot, selected_review_batch_id: batch,
      lawyer_fact_head_id: head, lawyer_authored_facts: [fact()], source_units: [metadata],
      ...overrides } }) };
}

test('workspace read returns safe accepted facts and metadata without bulk source text', async () => {
  const calls = [];
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async (url, options) => { calls.push({ url, options }); return workspaceResponse(); } });
  const workspace = await client.loadWorkspace({ job_id: job, analysis_snapshot_id: snapshot,
    selected_review_batch_id: batch });
  assert.equal(workspace.lawyer_fact_head_id, head);
  assert.deepEqual(workspace.lawyer_authored_facts, [fact()]);
  assert.deepEqual(workspace.source_units, [metadata]);
  assert.equal(Object.hasOwn(workspace.source_units[0], 'text'), false);
  assert.equal(Object.hasOwn(workspace.lawyer_authored_facts[0], 'reviewer_id'), false);
  const url = new URL(calls[0].url, 'https://local.test');
  assert.deepEqual(Object.fromEntries(url.searchParams), { view: 'authoring_workspace',
    job_id: job, selected_review_batch_id: batch });
  assert.equal(calls[0].options.credentials, 'same-origin');
});

test('workspace rows use the exact closed safe fact contract', async () => {
  const invalidFacts = [
    { ...fact(), reviewer_id: 'lawyer-ben' },
    fact({ value: { entity_name: 'Metsera', reviewer_id: 'lawyer-ben' } }),
    fact({ effect: 'RECLASSIFY_FINDING', reclassified_source: null }),
    fact({ effect: 'REVISE_AUTHORED_FACT', prior_lawyer_fact_id: null }),
    fact({ evidence_span_ids: [id('evidence-span', 'a')] }),
    fact({ evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: id('evidence-span', 'a'),
      evidence_span_ids: [id('evidence-span', 'a')] } }),
    fact({ review_state: 'PROPOSED' })
  ];
  for (const invalid of invalidFacts) {
    const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
      fetcher: async () => workspaceResponse({ lawyer_authored_facts: [invalid] }) });
    await assert.rejects(client.loadWorkspace({ job_id: job, analysis_snapshot_id: snapshot,
      selected_review_batch_id: batch }), /RESPONSE_INVALID/);
  }
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => workspaceResponse({ source_units: [{ ...metadata, text }] }) });
  await assert.rejects(client.loadWorkspace({ job_id: job, analysis_snapshot_id: snapshot,
    selected_review_batch_id: batch }), /RESPONSE_INVALID/);

  const rangeSelection = { kind: 'SOURCE_RANGE', document_id: metadata.document_id,
    source_unit_id: metadata.source_unit_id, start_byte: metadata.start_byte,
    end_byte: metadata.start_byte + 10 };
  const rangeClient = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => workspaceResponse({ lawyer_authored_facts: [fact({
      evidence_selection: rangeSelection })] }) });
  assert.deepEqual((await rangeClient.loadWorkspace({ job_id: job, analysis_snapshot_id: snapshot,
    selected_review_batch_id: batch })).lawyer_authored_facts[0].evidence_selection, rangeSelection);
});

test('construction is lazy and one head caches one exact expanded source', async () => {
  const calls = [];
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async (url, options) => { calls.push({ url, options }); return response(); } });
  assert.equal(calls.length, 0);
  const first = await client.loadSourceUnit(input);
  const second = await client.loadSourceUnit(input);
  assert.deepEqual(first, { ...metadata, text });
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url, 'https://local.test');
  assert.equal(url.pathname, '/api/storylines/selected-review');
  assert.deepEqual(Object.fromEntries(url.searchParams), { view: 'authoring_source', job_id: job,
    selected_review_batch_id: batch, source_unit_id: unitId });
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.deepEqual(calls[0].options.headers, { Accept: 'application/json' });
});

test('concurrent expansion shares one request but a changed lawyer-fact head fetches again', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => { calls++; await gate; return response(); } });
  const first = client.loadSourceUnit(input);
  const second = client.loadSourceUnit(input);
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await first, await second);
  await client.loadSourceUnit({ ...input, lawyer_fact_head_id: otherHead });
  assert.equal(calls, 2);
  await client.loadSourceUnit(input);
  assert.equal(calls, 3);
});

test('a late old-head completion cannot clear or replace the current-head cache', async () => {
  let releaseOld;
  const oldGate = new Promise(resolve => { releaseOld = resolve; });
  let calls = 0;
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => {
      calls++;
      if (calls === 1) await oldGate;
      return response();
    } });
  const old = client.loadSourceUnit(input);
  await client.loadSourceUnit({ ...input, lawyer_fact_head_id: otherHead });
  releaseOld();
  await old;
  await client.loadSourceUnit({ ...input, lawyer_fact_head_id: otherHead });
  assert.equal(calls, 2);
});

test('a late evicted rejection cannot delete a newer promise with the same key', async () => {
  let rejectOld;
  const oldGate = new Promise((_resolve, reject) => { rejectOld = reject; });
  let releaseNew;
  const newGate = new Promise(resolve => { releaseNew = resolve; });
  let calls = 0;
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => {
      calls++;
      if (calls === 1) return oldGate;
      if (calls === 3) { await newGate; return response(); }
      return response();
    } });
  const old = client.loadSourceUnit(input);
  await client.loadSourceUnit({ ...input, lawyer_fact_head_id: otherHead });
  const current = client.loadSourceUnit(input);
  rejectOld(new Error('late old failure'));
  await assert.rejects(old, /REQUEST_FAILED/);
  releaseNew();
  await current;
  await client.loadSourceUnit(input);
  assert.equal(calls, 3);
});

test('response binds the job, snapshot, batch, unit metadata, UTF-8 length and hash', async () => {
  const cases = [
    () => response({ ordinary_analysis_job_id: id('ordinary-analysis-job', 'a') }),
    () => response({ analysis_snapshot_id: id('analysis-snapshot', 'a') }),
    () => response({ result: { analysis_snapshot_id: id('analysis-snapshot', 'a'),
      selected_review_batch_id: batch, source_unit: { ...metadata, text } } }),
    () => response({ result: { analysis_snapshot_id: snapshot,
      selected_review_batch_id: id('ordinary-selected-review-batch', 'a'),
      source_unit: { ...metadata, text } } }),
    () => response({ result: { analysis_snapshot_id: snapshot, selected_review_batch_id: batch,
      source_unit: { ...metadata, source_unit_id: id('source-unit', 'a'), text } } }),
    () => response({ result: { analysis_snapshot_id: snapshot, selected_review_batch_id: batch,
      source_unit: { ...metadata, end_byte: metadata.end_byte + 1, text } } }),
    () => response({ result: { analysis_snapshot_id: snapshot, selected_review_batch_id: batch,
      source_unit: { ...metadata, text_sha256: 'a'.repeat(64), text } } }),
    () => response({ result: { analysis_snapshot_id: snapshot, selected_review_batch_id: batch,
      source_unit: { ...metadata, text: `${text}x` } } }),
    () => ({ status: 200, json: async () => ({ ...await response().json(), extra: true }) })
  ];
  for (const makeResponse of cases) {
    let calls = 0;
    const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
      fetcher: async () => { calls++; return makeResponse(); } });
    await assert.rejects(client.loadSourceUnit(input), /RESPONSE_INVALID/);
    await assert.rejects(client.loadSourceUnit(input), /RESPONSE_INVALID/);
    assert.equal(calls, 2, 'a refused response is not cached');
  }
});

test('invalid input never fetches and unavailable reads can be retried', async () => {
  let calls = 0;
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto,
    fetcher: async () => { calls++; return { status: 503, json: async () => ({ error: 'unavailable' }) }; } });
  assert.throws(() => client.loadSourceUnit({ ...input, source_unit: { ...metadata,
    end_byte: metadata.start_byte } }), /INPUT_INVALID/);
  assert.equal(calls, 0);
  await assert.rejects(client.loadSourceUnit(input), /REQUEST_FAILED/);
  await assert.rejects(client.loadSourceUnit(input), /REQUEST_FAILED/);
  assert.equal(calls, 2);
});

test('timeout covers a stalled response body and never poisons the cache', async () => {
  let calls = 0;
  const client = createOrdinaryLawyerFactWorkspaceClient({ cryptoProvider: webcrypto, timeout_ms: 5,
    fetcher: async () => { calls++; return { status: 200, json: () => new Promise(() => {}) }; } });
  await assert.rejects(client.loadSourceUnit(input), /REQUEST_FAILED/);
  await assert.rejects(client.loadSourceUnit(input), /REQUEST_FAILED/);
  assert.equal(calls, 2);
});
