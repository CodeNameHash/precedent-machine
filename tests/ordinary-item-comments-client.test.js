'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createItemCommentsClient }
  = require('../lib/client/ordinary-item-comments-client');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const snapshotId = id('analysis-snapshot', '2');
const accountId = id('ordinary-chronological-account', '3');
const occurrenceId = id('occurrence', '4');
const releaseId = id('storyline-release', '5');
const commentId = id('ordinary-item-comment', '6');
const requestId = '11111111-1111-4111-8111-111111111111';
const createdAt = '2026-09-12T17:30:00.000Z';

function comment(overrides = {}) {
  return { comment_id: commentId, comment_request_id: requestId,
    text: 'Check the stated date.', created_at: createdAt, ...overrides };
}

function binding(overrides = {}) {
  return { job_id: jobId, analysis_snapshot_id: snapshotId,
    ordinary_chronological_account_id: accountId, occurrence_id: occurrenceId,
    storyline_release_id: null, ...overrides };
}

function response(body, { ok = true } = {}) {
  return { ok, json: async () => structuredClone(body) };
}

test('a refresh read maps one exact saved occurrence and verifies its comments', async () => {
  const calls = [];
  const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
    accountId, fetcher: async (url, options) => {
      calls.push({ url, options });
      return response({ ...binding(), comments: [comment()], next_cursor: null });
    } });
  const page = await client.loadComments({ occurrenceId });
  assert.deepEqual(page.comments, [comment()]);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url, 'https://review.example.com');
  assert.equal(url.pathname, '/api/storylines/item-comments');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    job_id: jobId, analysis_snapshot_id: snapshotId,
    ordinary_chronological_account_id: accountId, occurrence_id: occurrenceId,
    storyline_release_id: '', after: '', limit: '20'
  });
  assert.deepEqual(calls[0].options, { credentials: 'same-origin', cache: 'no-store' });
});

test('a reviewed-release read preserves the exact release and cursor binding', async () => {
  const after = id('ordinary-item-comment', '7');
  let selectedUrl;
  const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
    accountId, storylineReleaseId: releaseId, fetcher: async url => {
      selectedUrl = new URL(url, 'https://review.example.com');
      return response({ ...binding({ storyline_release_id: releaseId }),
        comments: [comment()], next_cursor: commentId });
    } });
  await client.loadComments({ occurrenceId, after });
  assert.equal(selectedUrl.searchParams.get('storyline_release_id'), releaseId);
  assert.equal(selectedUrl.searchParams.get('after'), after);
});

test('save trims text and maps one idempotent request exactly once', async () => {
  const calls = [];
  const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
    accountId, fetcher: async (url, options) => {
      calls.push({ url, options });
      return response({ ...binding(), comment: comment() });
    } });
  const saved = await client.saveComment({ occurrenceId, commentRequestId: requestId,
    text: '  Check the stated date.  ' });
  assert.deepEqual(saved.comment, comment());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/storylines/item-comments');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    ...binding(), comment_request_id: requestId, text: '  Check the stated date.  '
  });
});

test('rebound envelopes and malformed comments never reach the caller', async () => {
  const validPage = { ...binding(), comments: [comment()], next_cursor: null };
  for (const body of [
    { ...validPage, job_id: id('ordinary-analysis-job', '9') },
    { ...validPage, analysis_snapshot_id: id('analysis-snapshot', '9') },
    { ...validPage, ordinary_chronological_account_id:
      id('ordinary-chronological-account', '9') },
    { ...validPage, occurrence_id: id('occurrence', '9') },
    { ...validPage, storyline_release_id: releaseId },
    { ...validPage, comments: [comment({ comment_id: id('evidence-span', '9') })] },
    { ...validPage, comments: [comment({ comment_request_id:
      '11111111-1111-1111-1111-111111111111' })] },
    { ...validPage, comments: [comment({ text: '   ' })] },
    { ...validPage, comments: [comment({ created_at: '12 September 2026' })] },
    { ...validPage, next_cursor: id('ordinary-item-comment', '9') },
    { ...validPage, comments: [comment(), comment()] },
    { ...validPage, unexpected: true }
  ]) {
    const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
      accountId, fetcher: async () => response(body) });
    await assert.rejects(client.loadComments({ occurrenceId }),
      /ITEM_COMMENTS_RESPONSE_INVALID/);
  }
});

test('a save response must match the exact request identity and trimmed text', async () => {
  for (const changed of [
    comment({ comment_request_id: '22222222-2222-4222-8222-222222222222' }),
    comment({ text: 'Different text.' })
  ]) {
    const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
      accountId, fetcher: async () => response({ ...binding(), comment: changed }) });
    await assert.rejects(client.saveComment({ occurrenceId,
      commentRequestId: requestId, text: 'Check the stated date.' }),
    /ITEM_COMMENTS_RESPONSE_INVALID/);
  }
});

test('invalid local identities, cursors and comment inputs fail before fetch', async () => {
  const cases = [
    { config: { jobId: 'bad', analysisSnapshotId: snapshotId, accountId },
      call: client => client.loadComments({ occurrenceId }) },
    { config: { jobId, analysisSnapshotId: 'bad', accountId },
      call: client => client.loadComments({ occurrenceId }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId: 'bad' },
      call: client => client.loadComments({ occurrenceId }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId,
      storylineReleaseId: 'bad' }, call: client => client.loadComments({ occurrenceId }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId },
      call: client => client.loadComments({ occurrenceId: 'bad' }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId },
      call: client => client.loadComments({ occurrenceId, after: 'bad' }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId },
      call: client => client.saveComment({ occurrenceId, commentRequestId: 'bad', text: 'x' }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId },
      call: client => client.saveComment({ occurrenceId, commentRequestId: requestId,
        text: '   ' }) },
    { config: { jobId, analysisSnapshotId: snapshotId, accountId },
      call: client => client.saveComment({ occurrenceId, commentRequestId: requestId,
        text: 'x'.repeat(5001) }) }
  ];
  for (const selected of cases) {
    let calls = 0;
    const client = createItemCommentsClient({ ...selected.config,
      fetcher: async () => { calls += 1; return response({}); } });
    await assert.rejects(selected.call(client), /ITEM_COMMENTS_INPUT_INVALID/);
    assert.equal(calls, 0);
  }
});

test('transport failures have one stable public error', async () => {
  for (const fetcher of [async () => { throw new Error('private transport'); },
    async () => response({ private: 'body' }, { ok: false })]) {
    const client = createItemCommentsClient({ jobId, analysisSnapshotId: snapshotId,
      accountId, fetcher });
    await assert.rejects(client.loadComments({ occurrenceId }),
      /^Error: ITEM_COMMENTS_UNAVAILABLE$/);
  }
});
