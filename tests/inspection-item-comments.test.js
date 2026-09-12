'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const { ReadScopeView } = require('../components/storylines/ReadScopeView');
const { createScopedItemCommentsClient }
  = require('../components/storylines/ScopedSaleProcessView');

const occurrenceId = `occurrence:${'1'.repeat(64)}`;
const candidateId = `candidate:${'2'.repeat(64)}`;
const runId = `analysis-run:${'3'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'4'.repeat(64)}`;
const evidenceId = `evidence-span:${'5'.repeat(64)}`;
const styles = new Proxy({}, { get: (_target, key) => String(key) });

function scopeView() {
  return {
    schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
    analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [],
    proposals: [{ candidate_id: candidateId, concept_id: 'bid.proposal', occurrence_id: occurrenceId,
      value: { bidder: 'Buyer', target: 'Target', proposal_date: '2026-09-12',
        consideration: '$10 cash' }, review_state: 'PROPOSED', disposition: 'review_queue',
      evidence_span_ids: [evidenceId], revisions: [] }],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [evidenceId]
  };
}

test('Inspection puts a separate exact-event comment control beside each saved proposal', () => {
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scopeView(), navigation: null, displayTitle: 'Inspection',
    evidenceLoader: async () => null, loadComments: async () => ({ comments: [], next_cursor: null }),
    saveComment: async () => null, commentStyles: styles
  }));
  assert.match(html, /aria-label="Comments for this item"/);
  assert.match(html, /<textarea[^>]*placeholder="What should we change or check\?"/);
  assert.match(html, />Load saved comments</);
  const panelTag = html.match(/<section[^>]*aria-label="Comments for this item"[^>]*>/)?.[0];
  assert.ok(panelTag);
  assert.doesNotMatch(panelTag, /\bhidden(?:=|\s|>)/);
  assert.match(html, /Notes on this saved item\. Comments do not accept, reject or change the facts\./);
  assert.match(html, new RegExp(`item-comments-${occurrenceId.split(':').at(-1)}`));
});

test('Inspection does not show a comment editor without the bound comment transport', () => {
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scopeView(), navigation: null, displayTitle: 'Inspection',
    evidenceLoader: async () => null
  }));
  assert.doesNotMatch(html, /aria-label="Comments for this item"/);
});

test('the deal container binds Inspection comments to its exact job, snapshot and account', async () => {
  const jobId = `ordinary-analysis-job:${'6'.repeat(64)}`;
  const accountId = `ordinary-chronological-account:${'7'.repeat(64)}`;
  let request;
  const client = createScopedItemCommentsClient({ jobId, account: {
    analysis_snapshot_id: snapshotId, ordinary_chronological_account_id: accountId,
    read_scope: { analysis_run_id: runId }
  }, fetcher: async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ job_id: jobId,
      analysis_snapshot_id: snapshotId, ordinary_chronological_account_id: accountId,
      occurrence_id: occurrenceId, storyline_release_id: null,
      comments: [], next_cursor: null }) };
  } });
  await client.loadComments({ occurrenceId });
  const url = new URL(request.url, 'https://review.example.com');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    job_id: jobId, analysis_snapshot_id: snapshotId,
    ordinary_chronological_account_id: accountId, occurrence_id: occurrenceId,
    storyline_release_id: '', after: '', limit: '20'
  });
  assert.deepEqual(request.options, { credentials: 'same-origin', cache: 'no-store' });
});
