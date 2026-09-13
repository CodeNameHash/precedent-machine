'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const { ReadScopeView } = require('../components/storylines/ReadScopeView');
const { backgroundIncludedRecordIds, createScopedItemCommentsClient }
  = require('../components/storylines/ScopedSaleProcessView');
const recordedAugust11 = require('./fixtures/ordinary-inspection-metsera-aug11.json');

const occurrenceId = `occurrence:${'1'.repeat(64)}`;
const candidateId = `candidate:${'2'.repeat(64)}`;
const runId = `analysis-run:${'3'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'4'.repeat(64)}`;
const evidenceId = `evidence-span:${'5'.repeat(64)}`;
const revisionId = `revision:${'8'.repeat(64)}`;
const outsideCandidateId = `candidate:${'a'.repeat(64)}`;
const outsideOccurrenceId = `occurrence:${'b'.repeat(64)}`;
const outsideEvidenceId = `evidence-span:${'c'.repeat(64)}`;
const outsideRevisionId = `revision:${'d'.repeat(64)}`;
const laterEvidenceId = `evidence-span:${'6'.repeat(64)}`;
const laterRevisionId = `revision:${'f'.repeat(64)}`;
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

test('product Inspection renders only records in the verified Background allow-list', () => {
  const scoped = scopeView();
  const relatedProposal = {
    kind: 'CANDIDATE', concept_id: 'bid.proposal', candidate_id: outsideCandidateId,
    evidence_span_id: outsideEvidenceId
  };
  scoped.proposals[0].value.related_proposal = relatedProposal;
  scoped.proposals[0].revisions[0].proposed_value.related_proposal = relatedProposal;
  scoped.proposals[0].revisions.push({ revision_id: laterRevisionId,
    candidate_id: candidateId, occurrence_id: occurrenceId, prior_revision_id: revisionId,
    proposed_value: { bidder: 'Outside later revision bidder', target: 'Target',
      proposal_date: '2026-09-14', consideration: '$77 cash' },
    evidence_span_id: laterEvidenceId, evidence_span_ids: [laterEvidenceId],
    review_state: 'PROPOSED', disposition: 'review_queue' });
  scoped.proposals.push({ candidate_id: outsideCandidateId, concept_id: 'bid.proposal',
    value: { bidder: 'Outside bidder', target: 'Outside target', proposal_date: '2026-09-13',
      consideration: '$99 cash' }, review_state: 'PROPOSED', disposition: 'review_queue',
    evidence_span_ids: [outsideEvidenceId], revisions: [{ revision_id: outsideRevisionId,
      candidate_id: outsideCandidateId, occurrence_id: outsideOccurrenceId,
      proposed_value: { bidder: 'Outside bidder', target: 'Outside target',
        proposal_date: '2026-09-13', consideration: '$99 cash' },
      review_state: 'PROPOSED', disposition: 'review_queue' }] });
  scoped.candidate_exclusions = [{ candidate_exclusion_id: `candidate-exclusion:${'e'.repeat(64)}`,
    concept_id: 'bid.proposal', raw_value: { bidder: 'Excluded outside bidder' },
    validation_error: 'OUTSIDE_TEST', evidence_span_id: outsideEvidenceId,
    evidence_span_ids: [outsideEvidenceId] }];
  scoped.execution_coverage.source_gaps = [{ code: 'SOURCE_SECTION_INCOMPLETE',
    source_role: 'LATER_DISCLOSURE', document_name: 'outside-later-disclosure.htm' }];
  scoped.trust.source_scope = { basis: 'SELECTED_STRUCTURAL_RANGES', state: 'PARTIAL',
    whole_filing_complete: false,
    selected_ranges: [{ range_id: 'background-range:test', range_key: 'BACKGROUND' }],
    excluded_ranges: [{ exclusion_id: 'outside-range:test',
      opening_heading: 'Unique outside filing section' }] };
  scoped.evidence_span_ids.push(outsideEvidenceId);
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scoped, navigation: null, displayTitle: 'Inspection',
    includedRecordIds: [candidateId], evidenceLoader: async () => null,
    linkedProposalsLoader: async () => { throw new Error('must not load'); },
    loadComments: async () => ({ comments: [], next_cursor: null }),
    saveComment: async () => null, commentStyles: styles
  }));
  assert.match(html, /Buyer acquisition proposal/);
  assert.match(html, /aria-label="Comments for this item"/);
  assert.equal((html.match(/Read checked evidence/g) || []).length, 1);
  assert.doesNotMatch(html,
    /Outside bidder|Outside target|Excluded outside bidder|Outside later revision bidder/);
  assert.doesNotMatch(html,
    /Show linked proposals|Excluded before candidate creation|Later proposed revisions/);
  assert.doesNotMatch(html,
    /Saved source gaps|Selected source ranges|outside-later-disclosure\.htm|Unique outside filing section/);
  assert.match(html, /limited to records verified for the Background section/);

  const adminHtml = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scoped, navigation: null, displayTitle: 'Inspection', evidenceLoader: async () => null
  }));
  assert.match(adminHtml, /Outside later revision bidder|Later proposed revisions/);
  assert.match(adminHtml, /Saved source gaps|outside-later-disclosure\.htm/);
  assert.match(adminHtml, /Selected source ranges|Unique outside filing section/);
});

test('product Inspection fails closed when the Background allow-list is malformed', () => {
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scopeView(), navigation: null, displayTitle: 'Inspection',
    includedRecordIds: [candidateId, candidateId], evidenceLoader: async () => null
  }));
  assert.match(html, /Saved view unavailable/);
  assert.doesNotMatch(html, /Buyer acquisition proposal|Read checked evidence/);
});

test('the product boundary accepts only a verified Background reading page record list', () => {
  assert.deepEqual(backgroundIncludedRecordIds({ schema: 'storylines-reading-page/1.3.0',
    timeline_scope: { basis: 'VERIFIED_BACKGROUND_RANGE',
      included_record_ids: [candidateId, outsideCandidateId] } }),
  [candidateId, outsideCandidateId]);
  assert.throws(() => backgroundIncludedRecordIds({ schema: 'storylines-reading-page/1.2.0' }),
    /BACKGROUND_RECORD_SCOPE_INVALID/);
  assert.throws(() => backgroundIncludedRecordIds({ schema: 'storylines-reading-page/1.3.0',
    timeline_scope: { basis: 'VERIFIED_BACKGROUND_RANGE',
      included_record_ids: [candidateId, candidateId] } }), /BACKGROUND_RECORD_SCOPE_INVALID/);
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
