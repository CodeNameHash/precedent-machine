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
const backgroundComplete = { ...complete, schema: 'storylines-reading-page/1.3.0',
  timeline_scope: { basis: 'VERIFIED_BACKGROUND_RANGE', qualification: 'SELECTED_BASE_FILING_ONLY',
    latest_disclosure_complete: false, outside_background_record_count: 1,
    unknown_scope_record_count: 0, included_record_ids: [`candidate:${'6'.repeat(64)}`],
    background_range: { range_id: 'range:background',
      start_byte: 10, end_byte: 20, text_sha256: 'a'.repeat(64) } },
  groups: complete.groups.map(group => ({ ...group,
    members: group.members.map(member => ({ ...member, scope_unknown: false })) })) };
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
      assert.equal(input.initialPage, null);
      assert.equal(input.timelineScope, 'background');
      assert.deepEqual(input.filter, { bidder: '', event: '', topic: '' });
      return backgroundComplete;
    } }), backgroundComplete);
  assert.equal(calls, 1);
  for (const result of [{ ...backgroundComplete, next_cursor: `reading-cursor:${'8'.repeat(64)}` },
    { ...backgroundComplete, groups: [] },
    { ...backgroundComplete, transaction_id: 'transaction:other' },
    { ...backgroundComplete, coverage: { ...draftCoverage, status: 'PARTIAL' } }]) {
    await assert.rejects(loadCompleteSubviewReadingPage({ jobId, account,
      initialReadingPage: base, loader: async () => result }), /DEAL_SUBVIEW_SCOPE_INVALID/);
  }
});

test('draft detail views discard an unscoped seed and require the verified Background page', async () => {
  const selected = await loadCompleteSubviewReadingPage({ jobId, account,
    initialReadingPage: complete, loader: async input => {
      assert.equal(input.initialPage, null);
      assert.equal(input.timelineScope, 'background');
      return backgroundComplete;
    } });
  assert.equal(selected, backgroundComplete);
  await assert.rejects(loadCompleteSubviewReadingPage({ jobId, account,
    initialReadingPage: complete, loader: async () => complete }), /DEAL_SUBVIEW_SCOPE_INVALID/);
});

test('the shared loader accepts a complete view larger than one valid transport page', async () => {
  const groups = ['7', '8'].map(character => ({
    group_id: `occurrence:${character.repeat(64)}`,
    members: [{ occurrence_id: `occurrence:${character.repeat(64)}`,
      has_review_issue: false, reading: { heading: character.repeat(130000), bullets: [] } }],
    topics: []
  }));
  groups.forEach(group => group.members.forEach(member => { member.scope_unknown = false; }));
  const timeline_scope = { ...backgroundComplete.timeline_scope,
    included_record_ids: ['7', '8'].map(character => `candidate:${character.repeat(64)}`) };
  const pageOne = { ...backgroundComplete, total_groups: 2, matching_groups: 2, total_records: 2,
    timeline_scope, groups: [groups[0]], next_cursor: base.next_cursor };
  const pageTwo = { ...backgroundComplete, total_groups: 2, matching_groups: 2, total_records: 2,
    timeline_scope, start_ordinal: 1, cursor: pageOne.next_cursor, groups: [groups[1]], next_cursor: null };
  const expected = { jobId, accountId, snapshotId, readScope: account.read_scope,
    filter: base.filter, timelineScope: 'background' };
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
      input.onPage({ ...backgroundComplete, transaction_id: 'transaction:other' });
      return backgroundComplete;
    } }), /DEAL_SUBVIEW_SCOPE_INVALID/);
});

test('empty-filter views reject missing groups and duplicate groups on both ready paths', async () => {
  const forged = [
    { ...backgroundComplete, total_groups: 2 },
    { ...backgroundComplete, total_groups: 2, matching_groups: 2,
      groups: [backgroundComplete.groups[0], structuredClone(backgroundComplete.groups[0])] }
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

test('a complete verified Background page renders a selected pure view without another read', () => {
  let reads = 0;
  function Renderer(props) {
    return React.createElement('main', { 'data-testid': 'proposal-history' },
      `${props.groups.length} saved group, complete ${props.complete}`);
  }
  const html = renderToStaticMarkup(React.createElement(DealSubviewContainer, {
    view: 'proposals', renderer: Renderer, jobId, account,
    initialReadingPage: backgroundComplete, styles: {}, onOpenTimeline() {},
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

test('the shared container passes bounded view state to the selected renderer', () => {
  let rendered;
  const filterState = { query: 'regulatory', topic: 'CVR efforts' };
  const onFilterStateChange = () => {};
  function Renderer(props) { rendered = props; return React.createElement('section'); }
  renderToStaticMarkup(React.createElement(DealSubviewContainer, {
    view: 'meetings', renderer: Renderer, rendererProps: { filterState, onFilterStateChange },
    jobId, account, initialReadingPage: backgroundComplete, styles: {},
    onOpenTimeline() {}, timelineHref() { return '/timeline'; }
  }));
  assert.equal(rendered.filterState, filterState);
  assert.equal(rendered.onFilterStateChange, onFilterStateChange);
});

test('reviewed subviews carry the exact reviewed-version notice without changing page trust', () => {
  const releaseId = `storyline-release:${'7'.repeat(64)}`;
  const reviewed = { ...backgroundComplete, read_scope: { storyline_release_id: releaseId },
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

test('reviewed detail loading also requires the mapped Background page', async () => {
  const releaseId = `storyline-release:${'7'.repeat(64)}`;
  const coverage = { status: 'COMPLETE', source_gaps_present: false, source_scope: null,
    qualification: 'REVIEWED_RELEASE' };
  const reviewedAccount = { ...account, read_scope: { storyline_release_id: releaseId }, coverage };
  const unscoped = { ...complete, read_scope: reviewedAccount.read_scope, coverage };
  const background = { ...backgroundComplete, read_scope: reviewedAccount.read_scope, coverage };
  assert.equal(await loadCompleteSubviewReadingPage({ jobId, account: reviewedAccount,
    initialReadingPage: unscoped, loader: async input => {
      assert.equal(input.initialPage, null);
      assert.equal(input.timelineScope, 'background');
      assert.deepEqual(input.readScope, { storyline_release_id: releaseId });
      return background;
    } }), background);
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

test('a verified Documents return anchor restores only its exact saved topic position', () => {
  const { restoreDocumentReturnAnchor, restoreSubviewReturnAnchor }
    = require('../components/storylines/DealSubviewContainer');
  let scrolled = 0;
  const exact = `#document-row-occurrence%3A${'a'.repeat(64)}`;
  const documentObject = { getElementById(id) {
    assert.match(id, /^(?:document-row|proposal-row|adviser-row|board-(?:meeting|record))-occurrence:[a-f0-9]{64}$/);
    return { scrollIntoView() { scrolled += 1; } };
  } };
  assert.equal(restoreDocumentReturnAnchor(documentObject, exact), true);
  assert.equal(scrolled, 1);
  assert.equal(restoreDocumentReturnAnchor(documentObject, '#document-row-other'), false);
  assert.equal(scrolled, 1);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#board-record-occurrence%3A${'b'.repeat(64)}`, 'meetings'), true);
  assert.equal(scrolled, 2);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#proposal-row-occurrence%3A${'c'.repeat(64)}`, 'proposals'), true);
  assert.equal(scrolled, 3);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#proposal-row-occurrence%3A${'c'.repeat(64)}`, 'meetings'), false);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#board-meeting-occurrence%3A${'d'.repeat(64)}`, 'documents'), false);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#adviser-row-occurrence%3A${'e'.repeat(64)}`, 'advisers'), true);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#adviser-row-occurrence%3A${'e'.repeat(63)}g`, 'advisers'), false);
  assert.equal(restoreSubviewReturnAnchor(documentObject,
    `#adviser-row-occurrence%3A${'e'.repeat(64)}-modified`, 'advisers'), false);
  assert.equal(scrolled, 4);
});
