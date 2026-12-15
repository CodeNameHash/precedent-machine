'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryItemCommentsRuntime }
  = require('../lib/server/ordinary-item-comments-runtime');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalOccurrencePage }
  = require('../lib/server/ordinary-chronological-account-pages');

const ids = {
  job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
  analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
  ordinary_chronological_account_id: `ordinary-chronological-account:${'c'.repeat(64)}`,
  occurrence_id: `occurrence:${'d'.repeat(64)}`,
  storyline_release_id: null
};

test('uppercase request UUID is refused before it can commit a non-replayable comment', async () => {
  let calls = 0;
  const runtime = createOrdinaryItemCommentsRuntime({ store: {
    list: async () => {}, append: async () => { calls += 1; }
  }, servingRuntime: { readChronologicalAccountPage: async () => { calls += 1; } },
  resultRuntime: { read: async () => { calls += 1; } } });
  await assert.rejects(runtime.append({ ...ids,
    comment_request_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', text: 'Note.',
    reviewer_id: 'reviewer-ben' }), /INPUT_INVALID/);
  assert.equal(calls, 0);
});

function ready(overrides = {}) {
  return { state: 'READY', ordinary_analysis_job_id: ids.job_id,
    analysis_run_id: `analysis-run:${'9'.repeat(64)}`,
    analysis_snapshot_id: ids.analysis_snapshot_id, result: {
      schema: 'storylines-ordinary-chronological-occurrence-page/1.0.0',
      ordinary_chronological_account_id: ids.ordinary_chronological_account_id,
      analysis_snapshot_id: ids.analysis_snapshot_id, occurrence_id: ids.occurrence_id,
      timing: {}, read_scope: { analysis_run_id: `analysis-run:${'9'.repeat(64)}` },
      total_records: 1, start_ordinal: 0,
      cursor: null, records: [{}], next_cursor: null }, ...overrides };
}

test('draft comments verify the exact saved occurrence and keep reviewer identity private', async () => {
  const calls = [];
  const runtime = createOrdinaryItemCommentsRuntime({
    store: {
      async list(input) { calls.push(['list', input]); return { comments: [], next_cursor: null }; },
      async append(input) { calls.push(['append', input]); return { comment_id: `ordinary-item-comment:${'e'.repeat(64)}`,
        comment_request_id: input.comment_request_id, text: input.text,
        created_at: '2026-09-12T17:30:00.000Z' }; }
    },
    servingRuntime: { readChronologicalAccountPage: async input => {
      calls.push(['draft', input]); return ready(); } },
    resultRuntime: { read: async () => { throw new Error('must not read release'); } }
  });
  const listed = await runtime.list({ ...ids, after: null, limit: 20 });
  assert.deepEqual(listed.comments, []);
  const saved = await runtime.append({ ...ids,
    comment_request_id: '11111111-1111-4111-8111-111111111111', text: '  Note.  ',
    reviewer_id: 'reviewer-ben' });
  assert.equal(saved.comment.text, 'Note.');
  assert.equal(JSON.stringify(saved).includes('reviewer-ben'), false);
  assert.equal(calls.filter(([kind]) => kind === 'draft').length, 2);
  assert.deepEqual(calls.find(([kind]) => kind === 'append')[1].text, 'Note.');
});

test('runtime refuses a mismatched account or snapshot before storage', async () => {
  let stores = 0;
  const runtime = createOrdinaryItemCommentsRuntime({ store: {
    async list() { stores += 1; return {}; }, async append() { stores += 1; return {}; }
  }, servingRuntime: { readChronologicalAccountPage: async () => ready({
    analysis_snapshot_id: `analysis-snapshot:${'f'.repeat(64)}` }) },
  resultRuntime: { read: async () => null } });
  await assert.rejects(runtime.list({ ...ids, after: null, limit: 20 }), /BINDING_MISMATCH/);
  assert.equal(stores, 0);
});

test('historical draft falls back to the result reader and still binds read scope', async () => {
  let resultReads = 0;
  const scope = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: `analysis-run:${'9'.repeat(64)}` },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
    analysis_snapshot_id: ids.analysis_snapshot_id, status: 'ready', release: null,
    facts: [], proposals: [{ candidate_id: `candidate:${'1'.repeat(64)}`,
      concept_id: 'contact.event', value: { contact_date: null },
      evidence_span_ids: [`evidence-span:${'2'.repeat(64)}`], review_state: 'PROPOSED',
      revisions: [{ candidate_id: `candidate:${'1'.repeat(64)}`,
        occurrence_id: ids.occurrence_id, revision_id: `revision:${'3'.repeat(64)}`,
        proposed_value: { contact_date: null } }] }], execution_coverage: null,
    trust: null, evidence_span_ids: [`evidence-span:${'2'.repeat(64)}`] };
  const page = selectOrdinaryChronologicalOccurrencePage(
    projectOrdinaryChronologicalAccount(scope), ids.occurrence_id);
  const runtime = createOrdinaryItemCommentsRuntime({ store: {
    async list() { return { comments: [], next_cursor: null }; }, async append() { return {}; }
  }, servingRuntime: { readChronologicalAccountPage: async () => ({
    state: 'HISTORICAL_NO_ATTACHMENT' }) }, resultRuntime: { read: async input => {
    resultReads += 1;
    assert.deepEqual(input, { job_id: ids.job_id });
    return ready({ result: scope });
  } } });
  await runtime.list({ ...ids,
    ordinary_chronological_account_id: page.ordinary_chronological_account_id,
    after: null, limit: 20 });
  assert.equal(resultReads, 1);
});

test('reviewed comments verify the named release and never open the draft attachment', async () => {
  const releaseId = `storyline-release:${'8'.repeat(64)}`;
  const scope = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { storyline_release_id: releaseId }, scope_kind: 'STORYLINE_RELEASE',
    transaction_id: 'transaction:test', analysis_snapshot_id: ids.analysis_snapshot_id,
    status: 'ready', release: {}, proposals: [], facts: [{
      revision_id: `revision:${'4'.repeat(64)}`, occurrence_id: ids.occurrence_id,
      concept_id: 'contact.event', value: { contact_date: null },
      evidence_span_ids: [`evidence-span:${'5'.repeat(64)}`]
    }], execution_coverage: null, trust: null,
    evidence_span_ids: [`evidence-span:${'5'.repeat(64)}`] };
  const page = selectOrdinaryChronologicalOccurrencePage(
    projectOrdinaryChronologicalAccount(scope), ids.occurrence_id);
  let selected;
  const runtime = createOrdinaryItemCommentsRuntime({ store: {
    async list() { return { comments: [], next_cursor: null }; }, async append() { return {}; }
  }, servingRuntime: { readChronologicalAccountPage: async () => {
    throw new Error('must not open draft');
  } }, resultRuntime: { read: async input => { selected = input;
    return ready({ result: scope }); } } });
  await runtime.list({ ...ids, storyline_release_id: releaseId,
    ordinary_chronological_account_id: page.ordinary_chronological_account_id,
    after: null, limit: 20 });
  assert.deepEqual(selected, { job_id: ids.job_id, storyline_release_id: releaseId });
});
