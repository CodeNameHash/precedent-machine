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
const recordedAugust11 = require('./fixtures/ordinary-inspection-metsera-aug11.json');

const occurrenceId = `occurrence:${'1'.repeat(64)}`;
const candidateId = `candidate:${'2'.repeat(64)}`;
const runId = `analysis-run:${'3'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'4'.repeat(64)}`;
const evidenceId = `evidence-span:${'5'.repeat(64)}`;
const revisionId = `revision:${'8'.repeat(64)}`;
const styles = new Proxy({}, { get: (_target, key) => String(key) });

function scopeView() {
  return {
    schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
    analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [],
    proposals: [{ candidate_id: candidateId, concept_id: 'bid.proposal',
      value: { bidder: 'Buyer', target: 'Target', proposal_date: '2026-09-12',
        consideration: '$10 cash' }, review_state: 'PROPOSED', disposition: 'review_queue',
      evidence_span_ids: [evidenceId], revisions: [{ revision_id: revisionId,
        candidate_id: candidateId, occurrence_id: occurrenceId,
        proposed_value: { bidder: 'Buyer', target: 'Target', proposal_date: '2026-09-12',
          consideration: '$10 cash' }, review_state: 'PROPOSED', disposition: 'review_queue' }] }],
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

test('Inspection refuses comment binding when the proposal has no valid base revision', () => {
  const malformed = scopeView();
  malformed.proposals[0].revisions[0].prior_revision_id = `revision:${'9'.repeat(64)}`;
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: malformed, navigation: null, displayTitle: 'Inspection',
    evidenceLoader: async () => null, loadComments: async () => ({ comments: [], next_cursor: null }),
    saveComment: async () => null, commentStyles: styles
  }));
  assert.doesNotMatch(html, /aria-label="Comments for this item"/);
  assert.doesNotMatch(html, /What should we change or check\?/);
});

test('Inspection renders comments for the exact captured August 11 proposal', () => {
  const recordedScope = scopeView();
  recordedScope.read_scope = { analysis_run_id: recordedAugust11.analysis_run_id };
  recordedScope.analysis_snapshot_id = recordedAugust11.analysis_snapshot_id;
  recordedScope.transaction_id = recordedAugust11.draft_page_set.target_page_common.transaction_id;
  recordedScope.proposals = [structuredClone(recordedAugust11.proposal)];
  recordedScope.evidence_span_ids = [...recordedAugust11.proposal.evidence_span_ids];
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: recordedScope, navigation: null, displayTitle: 'Inspection',
    evidenceLoader: async () => null,
    loadComments: async () => structuredClone(recordedAugust11.item_comments_response),
    saveComment: async () => null, commentStyles: styles
  }));
  assert.match(html, /aria-label="Comments for this item"/);
  assert.match(html, /<textarea[^>]*placeholder="What should we change or check\?"/);
  assert.match(html, new RegExp(`item-comments-${recordedAugust11.occurrence_id.split(':').at(-1)}`));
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
