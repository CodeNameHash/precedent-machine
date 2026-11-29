'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryNarrativeClient, assertNarrativeHistory }
  = require('../lib/client/ordinary-narrative-client');
const makeId = (prefix, digit) => `${prefix}:${digit.repeat(64)}`;
const jobId = makeId('ordinary-analysis-job', '1');
const releaseId = makeId('storyline-release', '2');
const fact = { occurrence_id: makeId('occurrence', '3'), revision_id: makeId('revision', '4'),
  evidence_span_ids: [makeId('evidence-span', '5')] };
const scopeView = { scope_kind: 'STORYLINE_RELEASE', read_scope: { storyline_release_id: releaseId },
  analysis_snapshot_id: makeId('analysis-snapshot', '6'), transaction_id: 'transaction:test', facts: [fact] };
const binding = { jobId, scopeView };

test('support client makes one read for the exact revision and rejects rebound or private results', async () => {
  const revisionId = makeId('narrative-revision', '8'), calls = [];
  let body = { schema: 'storylines-narrative-support-view/1.0.0', storyline_release_id: releaseId,
    narrative_revision_id: revisionId, is_current_head: true,
    source_scope: 'SUPPLIED_ELIGIBLE_FACTS_ONLY', assessments: [] };
  const client = createOrdinaryNarrativeClient({ ...binding, fetcher: async (url, options) => {
    calls.push({ url, options }); return { ok: true, json: async () => body };
  } });
  assert.deepEqual(await client.loadSupport(revisionId), body);
  assert.deepEqual(Object.fromEntries(new URL(calls[0].url, 'https://example.test').searchParams), {
    job_id: jobId, storyline_release_id: releaseId, narrative_revision_id: revisionId, view: 'support' });
  assert.equal(calls[0].options.method, undefined);
  body = { ...body, narrative_revision_id: makeId('narrative-revision', '9') };
  await assert.rejects(client.loadSupport(revisionId), /SUPPORT_VIEW_INVALID/);
  body = { ...body, narrative_revision_id: revisionId, provider: 'private' };
  await assert.rejects(client.loadSupport(revisionId), /SUPPORT_VIEW_INVALID/);
  await assert.rejects(client.loadSupport('wrong'), /REQUEST_INVALID/);
  assert.equal(calls.length, 3);
});
const assertion = { assertion_id: makeId('narrative-assertion', '7'),
  text: 'Synthetic summary text.', references: [fact] };
const revision = { narrative_revision_id: makeId('narrative-revision', '8'),
  parent_narrative_revision_id: null, revision_kind: 'GENERATED', support_status: 'DRAFT',
  recorded_at: '2026-09-12T20:00:00.000Z', assertions: [assertion] };
function history(revisions = [revision]) {
  return structuredClone({ schema: 'storylines-ordinary-narrative/1.0.0', job_id: jobId,
    storyline_release_id: releaseId, analysis_snapshot_id: scopeView.analysis_snapshot_id,
    transaction_id: scopeView.transaction_id, narrative_head_id: revisions.at(-1)?.narrative_revision_id || null,
    revisions });
}

test('narrative read binds the job, release, snapshot, transaction and exact cited fact', async () => {
  const calls = [];
  const client = createOrdinaryNarrativeClient({ ...binding, fetcher: async (...args) => {
    calls.push(args); return { ok: true, json: async () => history() };
  } });
  assert.deepEqual(await client.load(), history());
  const target = new URL(calls[0][0], 'https://example.test');
  assert.equal(target.pathname, '/api/storylines/narrative');
  assert.deepEqual(Object.fromEntries(target.searchParams), { job_id: jobId, storyline_release_id: releaseId });
  assert.equal(calls[0][1].credentials, 'same-origin');
  assert.equal(calls[0][1].cache, 'no-store');
  assert.deepEqual(assertNarrativeHistory(history([]), binding).revisions, []);
});

test('narrative history rejects foreign source links, private provenance, false review labels and broken chains', () => {
  const mutations = [
    value => { value.job_id = makeId('ordinary-analysis-job', '9'); },
    value => { value.storyline_release_id = makeId('storyline-release', '9'); },
    value => { value.analysis_snapshot_id = makeId('analysis-snapshot', '9'); },
    value => { value.transaction_id = 'transaction:foreign'; },
    value => { value.model_run = {}; },
    value => { value.revisions[0].reviewer_id = 'private'; },
    value => { value.revisions[0].support_status = 'MACHINE_CHECKED'; },
    value => { value.revisions[0].support_status = 'HUMAN_REVIEWED'; },
    value => { value.revisions[0].parent_narrative_revision_id = revision.narrative_revision_id; },
    value => { value.narrative_head_id = null; },
    value => { value.revisions[0].assertions[0].references[0].revision_id = makeId('revision', '9'); },
    value => { value.revisions[0].assertions[0].references[0].evidence_span_ids = [makeId('evidence-span', '9')]; },
    value => { value.revisions[0].assertions[0].text = ''; }
  ];
  for (const mutate of mutations) {
    const value = history(); mutate(value);
    assert.throws(() => assertNarrativeHistory(value, binding), /NARRATIVE_RESPONSE_INVALID/);
  }
});

test('edit and explicit review send only the bound content and retain caller retry identity', async () => {
  const calls = [];
  const client = createOrdinaryNarrativeClient({ ...binding, fetcher: async (url, options) => {
    calls.push({ url, options }); return { ok: true, json: async () => history() };
  } });
  const request = { action: 'edit_narrative', requestId: '11111111-1111-4111-8111-111111111111',
    parentId: revision.narrative_revision_id, assertions: [{ text: 'Edited.', references: [fact] }] };
  await client.save(request); await client.save(request);
  assert.equal(calls[0].options.body, calls[1].options.body);
  assert.deepEqual(JSON.parse(calls[0].options.body), { action: 'edit_narrative',
    job_id: jobId, storyline_release_id: releaseId, request_id: request.requestId,
    expected_narrative_head_id: request.parentId, parent_narrative_revision_id: request.parentId,
    assertions: request.assertions });
  await client.save({ ...request, action: 'accept_narrative' });
  assert.equal(Object.hasOwn(JSON.parse(calls[2].options.body), 'assertions'), false);
  assert.throws(() => client.save({ ...request, action: 'generate_narrative' }), /NARRATIVE_REQUEST_INVALID/);
});

test('conflicts and unavailable requests remain failures, never empty history or accepted text', async () => {
  const conflicting = createOrdinaryNarrativeClient({ ...binding, fetcher: async () => ({
    ok: false, status: 409, json: async () => ({ error: 'narrative_changed' }) }) });
  await assert.rejects(conflicting.load(), /NARRATIVE_CHANGED/);
  const unavailable = createOrdinaryNarrativeClient({ ...binding, fetcher: async () => { throw new Error(); } });
  await assert.rejects(unavailable.load(), /NARRATIVE_UNAVAILABLE/);
});

test('generation request and status remain separate from narrative approval', async () => {
  const generation = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: scopeView.analysis_snapshot_id, result: {
      schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
      narrative_generation_job_id: makeId('ordinary-narrative-generation-job', '9'),
      status: 'QUEUED', version: 0, created_at: '2026-09-13T12:00:00.000Z',
      updated_at: '2026-09-13T12:00:00.000Z', narrative_revision_id: null } };
  const calls = [];
  const client = createOrdinaryNarrativeClient({ ...binding, fetcher: async (url, options) => {
    calls.push({ url, options }); return { ok: true, json: async () => generation };
  } });
  assert.deepEqual(await client.loadGenerationStatus(), generation);
  await client.requestGeneration({ operationId: '77777777-7777-4777-8777-777777777777',
    expectedNarrativeHeadId: null });
  assert.deepEqual(JSON.parse(calls[1].options.body), { action: 'generate_narrative',
    job_id: jobId, storyline_release_id: releaseId,
    operation_id: '77777777-7777-4777-8777-777777777777',
    expected_narrative_head_id: null });
  assert.equal(JSON.stringify(calls[1]).includes('accept'), false);
});

test('client accepts an exact no-eligible-facts status without treating it as a job', async () => {
  const unavailable = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: scopeView.analysis_snapshot_id, result: {
      schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
      narrative_generation_job_id: null, status: 'NO_ELIGIBLE_FACTS', version: 0,
      created_at: null, updated_at: null, narrative_revision_id: null } };
  const client = createOrdinaryNarrativeClient({ ...binding, fetcher: async () => ({
    ok: true, json: async () => unavailable }) });
  assert.deepEqual(await client.loadGenerationStatus(), unavailable);
});

module.exports = { binding, history };
