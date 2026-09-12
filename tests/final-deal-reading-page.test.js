'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const { ChronologicalDealAccount, loadFirstOccurrenceEvidence,
  loadNextOccurrenceEvidencePage, noSourceNotice, retryOccurrenceEvidence }
  = require('../components/storylines/ChronologicalDealAccount');

const suffix = character => character.repeat(64);
const occurrenceId = `occurrence:${suffix('1')}`;
const evidenceId = `evidence-span:${suffix('2')}`;
const readScope = { analysis_run_id: `analysis-run:${suffix('3')}` };

function record(ordinal, evidenceSpanIds) {
  return { record_id: `candidate:${String(ordinal).padStart(64, '0')}`,
    record_kind: 'DRAFT_PROPOSAL', concept_id: 'bid.proposal', occurrence_id: occurrenceId,
    selected_revision_id: `revision:${String(ordinal).padStart(64, '0')}`,
    review_state: 'PROPOSED', qualification: 'UNQUALIFIED', exception_state: null,
    automation_outcome: 'EXCLUDED', value: { bidder: 'Recorded bidder',
      target: 'Recorded target', proposal_date: '2025-09-21', consideration: '$47.50 cash' },
    evidence_span_ids: evidenceSpanIds, later_revisions: [] };
}

function detailPage(records, { start = 0, cursor = null, next = null } = {}) {
  return { schema: 'storylines-ordinary-chronological-occurrence-page/1.0.0',
    ordinary_chronological_account_id: `ordinary-chronological-account:${suffix('4')}`,
    analysis_snapshot_id: `analysis-snapshot:${suffix('5')}`, read_scope: readScope,
    occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
      sort_key: '2025-09-21' }, total_records: 2, start_ordinal: start, cursor,
    records, next_cursor: next };
}

test('one Source action loads one detail page and stops when it has no source', async () => {
  const next = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const calls = [];
  const result = await loadFirstOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    readScope, detailLoader: async input => { calls.push(['detail', input.cursor]); return {
      result: detailPage([record(1, [])], { next }) }; },
    evidenceLoader: async input => { calls.push(['evidence', input.evidenceSpanId]);
      return { quotation: 'The exact recorded quotation.',
        context_text: 'The exact recorded quotation.' }; } });
  assert.deepEqual(calls, [['detail', null]]);
  assert.equal(result.detail.next_cursor, next);
  assert.equal(result.evidenceSpanId, null);
  assert.equal(result.evidence, null);
  assert.equal(result.evidenceError, null);
});

test('each later Source action loads only the next page and its first exact quotation', async () => {
  const second = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const third = `ordinary-chronological-occurrence-page-cursor:${suffix('7')}`;
  const calls = [];
  const loaders = { detailLoader: async input => {
    calls.push(['detail', input.cursor]);
    if (input.cursor === second) return { result: { ...detailPage([record(2, [])],
      { start: 1, cursor: second, next: third }), total_records: 3 } };
    return { result: { ...detailPage([record(3, [evidenceId])],
      { start: 2, cursor: third }), total_records: 3 } };
  }, evidenceLoader: async input => { calls.push(['evidence', input.evidenceSpanId]);
    return { quotation: 'The exact recorded quotation.',
      context_text: 'The exact recorded quotation.' }; }, readScope };
  const first = { ...detailPage([record(1, [])], { next: second }), total_records: 3 };
  const afterSecond = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId }, detail: first, ...loaders });
  assert.deepEqual(calls, [['detail', second]]);
  assert.equal(afterSecond.detail.records.length, 2);
  assert.equal(afterSecond.detail.next_cursor, third);
  assert.equal(afterSecond.evidenceSpanId, null);
  const afterThird = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId }, detail: afterSecond.detail, ...loaders });
  assert.deepEqual(calls, [['detail', second], ['detail', third], ['evidence', evidenceId]]);
  assert.equal(afterThird.detail.records.length, 3);
  assert.equal(afterThird.evidenceSpanId, evidenceId);
  assert.equal(afterThird.evidence.quotation, 'The exact recorded quotation.');
});

test('a failed later quotation retries that exact evidence without rereading detail', async () => {
  const next = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const calls = [];
  const failed = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId },
    detail: detailPage([record(1, [])], { next }), readScope,
    detailLoader: async input => { calls.push(['detail', input.cursor]); return {
      result: detailPage([record(2, [evidenceId])], { start: 1, cursor: next }) }; },
    evidenceLoader: async input => { calls.push(['evidence-failed', input.evidenceSpanId]);
      throw new Error('unavailable'); } });
  assert.equal(failed.evidenceSpanId, evidenceId);
  assert.equal(failed.evidence, null);
  assert.match(failed.evidenceError.message, /unavailable/);
  const retried = await retryOccurrenceEvidence({ evidenceSpanId: failed.evidenceSpanId,
    readScope, evidenceLoader: async input => {
      calls.push(['evidence-retried', input.evidenceSpanId]);
      return { quotation: 'The retried exact quotation.' };
    } });
  assert.deepEqual(calls, [['detail', next], ['evidence-failed', evidenceId],
    ['evidence-retried', evidenceId]]);
  assert.equal(retried.evidence.quotation, 'The retried exact quotation.');
});

test('a source-free later page does not deny an earlier exact quotation', () => {
  assert.equal(noSourceNotice({ hasReadyEvidence: true, nextCursor: null }),
    'No source is attached to the newly loaded records.');
  assert.doesNotMatch(noSourceNotice({ hasReadyEvidence: true, nextCursor: null }),
    /saved row/);
  const component = fs.readFileSync(require.resolve(
    '../components/storylines/ChronologicalDealAccount'), 'utf8');
  assert.match(component, /Open Inspection/);
  assert.doesNotMatch(component, /Open Review data/);
});

test('the reading page uses verified display metadata and keeps a generic fallback', () => {
  const account = { read_scope: readScope, total_records: 1, total_occurrences: 1,
    occurrences: [{ occurrence_id: occurrenceId,
      timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
        sort_key: '2025-09-21' }, record_count: 1, concept_id: 'bid.proposal',
      heading: 'Proposal', lead: 'Recorded bidder made a proposal to Recorded target.',
      qualifiers: [], summary_requires_details: true, evidence_count: 1,
      later_revision_count: 0, review_states: ['PROPOSED'], qualifications: [],
      automation_outcomes: ['EXCLUDED'] }], next_cursor: null,
    coverage: { status: 'COMPLETE', source_gaps_present: false, source_scope: null,
      qualification: 'UNQUALIFIED_DRAFT' } };
  const props = { account, busy: false, error: '', onLoadMore() {}, async detailLoader() {},
    async evidenceLoader() {}, onOpenInspection() {}, styles: new Proxy({}, {
      get: (_target, key) => String(key) }) };
  const labelled = renderToStaticMarkup(React.createElement(ChronologicalDealAccount,
    { ...props, displayMetadata: { sourceSelectionKey: 'saved-source',
      title: 'Metsera / Pfizer · Schedule 14D-9' } }));
  assert.match(labelled, /Metsera \/ Pfizer · Schedule 14D-9/);
  assert.doesNotMatch(labelled, /saved-source/);
  assert.match(labelled, />Details<.*>Source</s);
  assert.match(labelled, /aria-label="Show labelled details"/);
  assert.doesNotMatch(labelled, /Show labelled details and sources/);
  assert.match(labelled, /Details required: material fields appear in the labelled record\./);
  assert.match(labelled, /Machine draft/);
  assert.doesNotMatch(labelled, /Material qualifications are available|separate saved descriptions/);
  const fallback = renderToStaticMarkup(React.createElement(ChronologicalDealAccount, props));
  assert.match(fallback, />Deal account</);
});
