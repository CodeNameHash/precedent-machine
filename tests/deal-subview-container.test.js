'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { DealSubviewContainer, loadCompleteSubviewReadingPage, verifiedReadingBinding }
  = require('../components/storylines/DealSubviewContainer');
const { decodeReadingPage, loadAllReadingPages }
  = require('../lib/client/ordinary-reading-client');

const jobId = `ordinary-analysis-job:${'1'.repeat(64)}`;
const accountId = `ordinary-chronological-account:${'2'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'3'.repeat(64)}`;
const runId = `analysis-run:${'4'.repeat(64)}`;
const transactionId = 'transaction:test';
const draftCoverage = { status: 'COMPLETE', source_gaps_present: false,
  source_scope: { state: 'PARTIAL', whole_filing_complete: false },
  qualification: 'UNQUALIFIED_DRAFT' };
const base = { schema: 'storylines-reading-page/1.2.0',
  ordinary_chronological_account_id: accountId, analysis_snapshot_id: snapshotId,
  transaction_id: transactionId, read_scope: { analysis_run_id: runId },
  coverage: draftCoverage, filter: { bidder: '', event: '', topic: '' }, filter_options: {
    bidders: [], events: [] }, total_groups: 1, matching_groups: 1, total_records: 1,
  start_ordinal: 0, cursor: null, groups: [], next_cursor: `reading-cursor:${'5'.repeat(64)}` };
const complete = { ...base, groups: [{ group_id: `occurrence:${'6'.repeat(64)}`,
  members: [{ occurrence_id: `occurrence:${'6'.repeat(64)}`, has_review_issue: false,
    reading: { heading: 'Proposal', bullets: [] } }], topics: [] }], next_cursor: null };
const account = { ordinary_chronological_account_id: accountId,
  analysis_snapshot_id: snapshotId, transaction_id: transactionId,
  read_scope: { analysis_run_id: runId }, coverage: draftCoverage };

test('one verified binding retains the exact saved job, account and read scope', () => {
  assert.deepEqual(verifiedReadingBinding({ jobId, account, initialReadingPage: base }), {
    jobId, accountId, snapshotId, transactionId, readScope: { analysis_run_id: runId },
    coverage: draftCoverage });
  for (const changed of [
    { ...base, transaction_id: 'transaction:other' },
    { ...base, read_scope: { analysis_run_id: `analysis-run:${'7'.repeat(64)}` } },
    { ...base, filter: { bidder: 'Other', event: '', topic: '' } },
    { ...base, coverage: { ...draftCoverage, qualification: 'OTHER' } }
  ]) assert.throws(() => verifiedReadingBinding({ jobId, account,
    initialReadingPage: changed }), /DEAL_SUBVIEW_SCOPE_INVALID/);
});

test('the shared loader exposes only a complete verified reading page', async () => {
  let calls = 0;
  assert.equal(await loadCompleteSubviewReadingPage({ jobId, account,
    initialReadingPage: base, loader: async input => {
      calls += 1;
      assert.equal(input.initialPage, base);
      assert.deepEqual(input.filter, { bidder: '', event: '', topic: '' });
      return complete;
    } }), complete);
  assert.equal(calls, 1);
  for (const result of [{ ...complete, next_cursor: `reading-cursor:${'8'.repeat(64)}` },
    { ...complete, groups: [] }, { ...complete, transaction_id: 'transaction:other' },
    { ...complete, coverage: { ...draftCoverage, status: 'PARTIAL' } }]) {
    await assert.rejects(loadCompleteSubviewReadingPage({ jobId, account,
      initialReadingPage: base, loader: async () => result }), /DEAL_SUBVIEW_SCOPE_INVALID/);
  }
});

test('the shared loader accepts a complete view larger than one valid transport page', async () => {
  const groups = ['7', '8'].map(character => ({
    group_id: `occurrence:${character.repeat(64)}`,
    members: [{ occurrence_id: `occurrence:${character.repeat(64)}`,
      has_review_issue: false, reading: { heading: character.repeat(130000), bullets: [] } }],
    topics: []
  }));
  const pageOne = { ...base, total_groups: 2, matching_groups: 2, total_records: 2,
    groups: [groups[0]] };
  const pageTwo = { ...base, total_groups: 2, matching_groups: 2, total_records: 2,
    start_ordinal: 1, cursor: pageOne.next_cursor, groups: [groups[1]], next_cursor: null };
  const expected = { jobId, accountId, snapshotId, readScope: account.read_scope,
    filter: base.filter };
  for (const page of [pageOne, pageTwo]) {
    assert.doesNotThrow(() => decodeReadingPage({ job_id: jobId, result: page },
      { ...expected, cursor: page.cursor }));
  }
  const combined = await loadCompleteSubviewReadingPage({ jobId, account,
    loader: input => loadAllReadingPages({ ...input, loader: async ({ cursor }) => {
      const page = cursor === null ? pageOne : pageTwo;
      return decodeReadingPage({ job_id: jobId, result: page }, { ...expected, cursor });
    } }) });
  assert.equal(combined.groups.length, 2);
  assert.ok(Buffer.byteLength(JSON.stringify(combined), 'utf8') > 250000);
});

test('a foreign intermediate page cannot be hidden behind a valid final page', async () => {
  await assert.rejects(loadCompleteSubviewReadingPage({ jobId, account,
    initialReadingPage: base, loader: async input => {
      input.onPage({ ...base, transaction_id: 'transaction:other' });
      return complete;
    } }), /DEAL_SUBVIEW_SCOPE_INVALID/);
});

test('empty-filter views reject missing groups and duplicate groups on both ready paths', async () => {
  const forged = [
    { ...complete, total_groups: 2 },
    { ...complete, total_groups: 2, matching_groups: 2,
      groups: [complete.groups[0], structuredClone(complete.groups[0])] }
  ];
  for (const result of forged) {
    await assert.rejects(loadCompleteSubviewReadingPage({ jobId, account,
      initialReadingPage: base, loader: async () => result }), /DEAL_SUBVIEW_SCOPE_INVALID/);
    assert.throws(() => renderToStaticMarkup(React.createElement(DealSubviewContainer, {
      view: 'documents', renderer() { throw new Error('MUST_NOT_RENDER'); }, jobId, account,
      initialReadingPage: result, styles: {}, onOpenTimeline() {}, timelineHref() { return '/'; }
    })), /DEAL_SUBVIEW_SCOPE_INVALID/);
  }
});

test('a complete server page renders a selected pure view without another read', () => {
  let reads = 0;
  function Renderer(props) {
    return React.createElement('main', { 'data-testid': 'proposal-history' },
      `${props.groups.length} saved group, complete ${props.complete}`);
  }
  const html = renderToStaticMarkup(React.createElement(DealSubviewContainer, {
    view: 'proposals', renderer: Renderer, jobId, account,
    initialReadingPage: complete, styles: {}, onOpenTimeline() {},
    timelineHref() { return '/timeline'; },
    completePageLoader: async () => { reads += 1; }
  }));
  assert.match(html, /data-testid="proposal-history"/);
  assert.match(html, /1 saved group, complete true/);
  assert.match(html, /Saved machine draft/);
  assert.match(html, /have not been accepted as facts/);
  assert.match(html, /Source coverage is partial/);
  assert.equal(reads, 0);
});

test('reviewed subviews carry the exact reviewed-version notice without changing page trust', () => {
  const releaseId = `storyline-release:${'7'.repeat(64)}`;
  const reviewed = { ...complete, read_scope: { storyline_release_id: releaseId },
    coverage: { status: 'COMPLETE', source_gaps_present: false, source_scope: null,
      qualification: 'REVIEWED_RELEASE' } };
  function Renderer() { return React.createElement('div', null, 'Reviewed rows'); }
  const html = renderToStaticMarkup(React.createElement(DealSubviewContainer, {
    view: 'advisers', renderer: Renderer, jobId, initialReadingPage: reviewed,
    styles: {}, onOpenTimeline() {}, timelineHref() { return '/timeline'; }
  }));
  assert.match(html, /Saved reviewed version/);
  assert.match(html, /Only facts accepted in that version can appear here/);
  assert.doesNotMatch(html, /Source coverage is partial/);
});

test('an incomplete server page is not rendered as a complete subview', () => {
  function Renderer() { return React.createElement('main', null, 'must not render'); }
  const html = renderToStaticMarkup(React.createElement(DealSubviewContainer, {
    view: 'documents', renderer: Renderer, jobId, account, initialReadingPage: base,
    styles: {}, onOpenTimeline() {}, timelineHref() { return '/timeline'; },
    completePageLoader: async () => complete
  }));
  assert.match(html, /Loading the saved deal view/);
  assert.doesNotMatch(html, /must not render/);
});
