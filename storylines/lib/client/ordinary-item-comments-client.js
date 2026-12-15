'use strict';

const ID = /^ordinary-item-comment:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
const identityKeys = ['job_id', 'analysis_snapshot_id', 'ordinary_chronological_account_id',
  'occurrence_id', 'storyline_release_id'];

function assertComment(comment) {
  if (!keys(comment, ['comment_id', 'comment_request_id', 'text', 'created_at'])
    || !ID.test(comment.comment_id || '') || !UUID.test(comment.comment_request_id || '')
    || typeof comment.text !== 'string' || !comment.text.trim() || comment.text.length > 5000
    || typeof comment.created_at !== 'string' || !Number.isFinite(Date.parse(comment.created_at))
    || new Date(comment.created_at).toISOString() !== comment.created_at) {
    throw new Error('ITEM_COMMENTS_RESPONSE_INVALID');
  }
  return comment;
}

function assertResponse(body, binding, kind, request = null) {
  const page = kind === 'page';
  if (!keys(body, [...identityKeys, ...(page ? ['comments', 'next_cursor'] : ['comment'])])
    || identityKeys.some(key => body[key] !== binding[key])) {
    throw new Error('ITEM_COMMENTS_RESPONSE_INVALID');
  }
  if (page) {
    if (!Array.isArray(body.comments) || body.comments.length > 20
      || new Set(body.comments.map(row => row?.comment_id)).size !== body.comments.length
      || (body.next_cursor !== null && (!ID.test(body.next_cursor || '')
        || body.next_cursor !== body.comments.at(-1)?.comment_id))) {
      throw new Error('ITEM_COMMENTS_RESPONSE_INVALID');
    }
    body.comments.forEach(assertComment);
  } else {
    assertComment(body.comment);
    if (body.comment.comment_request_id !== request.commentRequestId
      || body.comment.text !== request.text.trim()) throw new Error('ITEM_COMMENTS_RESPONSE_INVALID');
  }
  return body;
}

function createItemCommentsClient({ jobId, analysisSnapshotId, accountId,
  storylineReleaseId = null, fetcher = (...args) => fetch(...args) }) {
  function binding(occurrenceId) {
    for (const [value, prefix] of [[jobId, 'ordinary-analysis-job'],
      [analysisSnapshotId, 'analysis-snapshot'], [accountId, 'ordinary-chronological-account'],
      [occurrenceId, 'occurrence'], ...(storylineReleaseId === null ? []
        : [[storylineReleaseId, 'storyline-release']])]) {
      if (typeof value !== 'string' || !new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value)) {
        throw new Error('ITEM_COMMENTS_INPUT_INVALID');
      }
    }
    return { job_id: jobId, analysis_snapshot_id: analysisSnapshotId,
      ordinary_chronological_account_id: accountId, occurrence_id: occurrenceId,
      storyline_release_id: storylineReleaseId };
  }
  async function send(url, options, selected, kind, request) {
    let body;
    try {
      const response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...options });
      if (!response.ok) throw new Error('ITEM_COMMENTS_UNAVAILABLE');
      body = await response.json();
    } catch { throw new Error('ITEM_COMMENTS_UNAVAILABLE'); }
    return assertResponse(body, selected, kind, request);
  }
  return {
    async loadComments({ occurrenceId, after = null }) {
      const selected = binding(occurrenceId);
      if (after !== null && !ID.test(after || '')) throw new Error('ITEM_COMMENTS_INPUT_INVALID');
      const query = new URLSearchParams({ ...selected,
        storyline_release_id: storylineReleaseId || '', after: after || '', limit: '20' });
      return send('/api/storylines/item-comments?' + query, {}, selected, 'page');
    },
    async saveComment({ occurrenceId, commentRequestId, text }) {
      const selected = binding(occurrenceId);
      if (!UUID.test(commentRequestId || '') || typeof text !== 'string'
        || !text.trim() || text.trim().length > 5000) throw new Error('ITEM_COMMENTS_INPUT_INVALID');
      return send('/api/storylines/item-comments', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...selected, comment_request_id: commentRequestId, text }) },
      selected, 'comment', { commentRequestId, text });
    }
  };
}

module.exports = { createItemCommentsClient, assertResponse };
