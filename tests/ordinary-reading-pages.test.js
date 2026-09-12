'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readingGroups, selectReadingPage } = require('../lib/server/ordinary-reading-pages');
const { decodeReadingPage, loadAllReadingPages } = require('../lib/client/ordinary-reading-client');
const { selectOrdinaryChronologicalAccountPage } = require('../lib/server/ordinary-chronological-account-pages');
const { projectOrdinaryChronologicalAccount } = require('../lib/client/ordinary-chronological-account');
const id = (kind, number) => kind + ':' + number.toString(16).padStart(64, '0');
function occurrence(number, concept, value, date = '2025-08-15') {
  return { occurrence_id: id('occurrence', number), timing: { state: 'EXACT_DATE',
    field: 'event_date', label: date, sort_key: date }, records: [{
    record_id: id('candidate', number), occurrence_id: id('occurrence', number),
    concept_id: concept, value, record_kind: 'DRAFT_PROPOSAL',
    selected_revision_id: id('revision', number), evidence_span_ids: [id('evidence-span', number)],
    later_revisions: [], review_state: 'PROPOSED', qualification: 'UNQUALIFIED',
    exception_state: null, automation_outcome: 'EXCLUDED' }] };
}
function account(rows) {
  return { schema: 'storylines-ordinary-chronological-account/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: id('analysis-run', 1) },
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: id('analysis-snapshot', 1),
    record_count: rows.length, occurrence_count: rows.length, dated_occurrences: rows,
    uncertain_occurrences: [], coverage: { status: 'COMPLETE', source_gaps_present: false,
      source_scope: null, qualification: 'UNQUALIFIED_DRAFT' } };
}
const ref = number => ({ kind: 'CANDIDATE', candidate_id: id('candidate', number),
  concept_id: 'meeting.occurrence', evidence_span_id: id('evidence-span', number) });

test('reading cards preserve a source-check flag without changing canonical identity', () => {
  const row = occurrence(1, 'process.signing', { agreement_name: 'Three NDAs' });
  row.records[0].exception_state = 'FLAGGED';
  const source = account([row]);
  const before = structuredClone(source);
  const page = selectReadingPage(source);
  assert.equal(page.groups[0].members[0].has_review_issue, true);
  assert.equal(page.ordinary_chronological_account_id,
    selectOrdinaryChronologicalAccountPage(source).ordinary_chronological_account_id);
  assert.deepEqual(source, before);
  const clean = account([occurrence(2, 'process.signing', { agreement_name: 'NDA' })]);
  assert.equal(selectReadingPage(clean).groups[0].members[0].has_review_issue, false);
  const invalid = structuredClone(page);
  delete invalid.groups[0].members[0].has_review_issue;
  assert.throws(() => decodeReadingPage({ job_id: 'job', result: invalid }, {
    jobId: 'job', accountId: page.ordinary_chronological_account_id,
    snapshotId: page.analysis_snapshot_id, readScope: page.read_scope
  }), /READING_PAGE_INVALID/);
});

function reviewed(rows) {
  const facts = rows.flatMap(row => row.records.map(record => ({
    candidate_id: record.record_id, revision_id: record.selected_revision_id,
    occurrence_id: record.occurrence_id, concept_id: record.concept_id,
    evidence_span_ids: record.evidence_span_ids, value: record.value
  })));
  const scope = { schema: 'storylines-read-scope/1.0.0', scope_kind: 'STORYLINE_RELEASE',
    read_scope: { storyline_release_id: id('storyline-release', 1) }, status: 'ready',
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: id('analysis-snapshot', 1),
    facts, proposals: [], release: {} };
  return { facts, account: projectOrdinaryChronologicalAccount(scope) };
}

test('reviewed links use the exact candidate-to-accepted-revision mapping without rebinding comments', () => {
  const source = reviewed([
    occurrence(1, 'meeting.occurrence', { meeting_date: '2025-08-15', meeting_label: 'Board meeting' }),
    occurrence(2, 'governance.decision', { decision_date: '2025-08-15',
      decision_action: 'Approved forecasts', related_event_references: [ref(1)] })
  ]);
  const before = structuredClone(source);
  assert.equal(source.account.dated_occurrences[0].records[0].record_id, id('revision', 1));
  const page = selectReadingPage(source.account, {}, source.facts);
  assert.equal(page.groups.length, 1);
  assert.deepEqual(page.groups[0].members.map(row => row.occurrence_id),
    [id('occurrence', 1), id('occurrence', 2)]);
  assert.equal(page.ordinary_chronological_account_id,
    selectOrdinaryChronologicalAccountPage(source.account).ordinary_chronological_account_id);
  assert.deepEqual(source, before);
});

test('reviewed candidate links cannot fall back to an unrelated or ambiguous source match', () => {
  const rows = [
    occurrence(1, 'meeting.occurrence', { meeting_date: '2025-08-15', meeting_label: 'First meeting' }),
    occurrence(2, 'governance.decision', { decision_date: '2025-08-15',
      decision_action: 'Approved', related_event_references: [ref(1)] }),
    occurrence(3, 'meeting.occurrence', { meeting_date: '2025-08-15', meeting_label: 'Second meeting' })
  ];
  rows[2].records[0].evidence_span_ids = [id('evidence-span', 1)];
  const source = reviewed(rows);
  assert.equal(readingGroups(source.account, source.facts).length, 2);
  for (const changed of [{ ...ref(1), candidate_id: id('candidate', 99) },
    { ...ref(1), evidence_span_id: id('evidence-span', 99) },
    { ...ref(1), concept_id: 'bid.proposal' },
    { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence', evidence_span_id: id('evidence-span', 1) }]) {
    const next = structuredClone(source);
    next.account.dated_occurrences[1].records[0].value.related_event_references = [changed];
    assert.equal(readingGroups(next.account, next.facts).length, 3);
  }
  assert.throws(() => readingGroups(source.account, [...source.facts, source.facts[0]]),
    /REFERENCE_MAPPING_INVALID/);
  assert.throws(() => readingGroups(source.account, [{ ...source.facts[0], revision_id: id('revision', 99) }]),
    /REFERENCE_MAPPING_INVALID/);
});

test('explicit meeting children group without changing source records or comment identity', () => {
  const rows = [occurrence(1, 'meeting.occurrence', { meeting_date: '2025-08-15', meeting_label: 'Board meeting' }),
    occurrence(2, 'governance.decision', { decision_body: 'Board', decision_action: 'Approved forecasts',
      relative_time: 'Following discussion', related_event_references: [ref(1)] }),
    occurrence(3, 'adviser.advice', { adviser: 'Adviser', disclosed_substance: 'Explained the proposal.',
      meeting_reference: ref(1) }),
    occurrence(4, 'negotiation.event', { actors: ['Buyer', 'Target'],
      relative_time: 'Following the meeting', disclosed_position: 'Buyer declined.', related_event_references: [ref(1)] })];
  const source = account(rows); const before = structuredClone(source);
  const groups = readingGroups(source);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].members.map(row => row.occurrence_id), rows.slice(0, 3).map(row => row.occurrence_id));
  assert.equal(groups[1].members[0].occurrence_id, rows[3].occurrence_id);
  assert.deepEqual(source, before);
  assert.equal(selectReadingPage(source).ordinary_chronological_account_id,
    selectOrdinaryChronologicalAccountPage(source).ordinary_chronological_account_id);
});

test('matching date alone or wrong evidence cannot combine meetings', () => {
  const rows = [occurrence(1, 'meeting.occurrence', { meeting_label: 'Board meeting' }),
    occurrence(2, 'governance.decision', { decision_action: 'Approved', relative_time: 'At the meeting',
      related_event_references: [{ ...ref(1), evidence_span_id: id('evidence-span', 99) }] }),
    occurrence(3, 'governance.decision', { decision_action: 'Approved', relative_time: 'At the meeting',
      related_event_references: [ref(1)] }, '2025-08-16')];
  assert.equal(readingGroups(account(rows)).length, 3);
});

test('bidder and event filters apply before paging, with filter-bound cursors', () => {
  const source = account(Array.from({ length: 30 }, (_, index) => occurrence(index + 1, 'bid.proposal', {
    bidder: index % 2 ? 'Buyer A' : 'Buyer B', target: 'Target', proposal_date: '2025-08-15',
    consideration: '$20 per share in cash' })));
  const first = selectReadingPage(source, { bidder: 'Buyer A' });
  assert.equal(first.matching_groups, 15); assert.equal(first.groups.length, 12);
  assert.ok(first.groups.every(row => row.bidders.includes('Buyer A')));
  const next = selectReadingPage(source, { bidder: 'Buyer A', cursor: first.next_cursor });
  assert.equal(next.groups.length, 3); assert.equal(next.next_cursor, null);
  assert.throws(() => selectReadingPage(source, { bidder: 'Buyer B', cursor: first.next_cursor }), /CURSOR_INVALID/);
  const event = first.filter_options.events[0];
  assert.equal(selectReadingPage(source, { event }).matching_groups, 30);
});

test('related issue history is scoped to the named position owner', () => {
  const source = account([occurrence(1, 'negotiation.event', { position_owner: 'Party 2',
    subject: 'Efforts to cause CVR payments to become payable', disclosed_position: 'No commitment.' }),
  occurrence(2, 'negotiation.event', { position_owner: 'Party 2',
    subject: 'CVR efforts', disclosed_position: 'A stated commitment.' }),
  occurrence(3, 'negotiation.event', { position_owner: 'Other buyer',
    subject: 'CVR efforts', disclosed_position: 'A different commitment.' })]);
  const groups = readingGroups(source);
  assert.equal(groups[0].topics[0].group_count, 2);
  assert.deepEqual(groups[0].topics[0].occurrence_ids, [id('occurrence', 1)]);
  assert.deepEqual(groups[1].topics[0].occurrence_ids, [id('occurrence', 2)]);
  assert.equal(groups[2].topics.length, 0);
});

test('client rejects wrong snapshot, account, filter and oversized response', () => {
  const source = account([occurrence(1, 'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10' })]);
  const page = selectReadingPage(source); const jobId = id('ordinary-analysis-job', 1);
  const expected = { jobId, accountId: page.ordinary_chronological_account_id,
    snapshotId: page.analysis_snapshot_id, readScope: page.read_scope };
  assert.equal(decodeReadingPage({ job_id: jobId, result: page }, expected), page);
  for (const change of [{ analysis_snapshot_id: id('analysis-snapshot', 2) },
    { ordinary_chronological_account_id: id('ordinary-chronological-account', 2) },
    { filter: { bidder: 'wrong', event: '', topic: '' } }]) {
    assert.throws(() => decodeReadingPage({ job_id: jobId, result: { ...page, ...change } }, expected), /INVALID/);
  }
});

test('all summaries load automatically without requesting record details or source text', async () => {
  const source = account(Array.from({ length: 131 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  const initial = selectReadingPage(source);
  const calls = []; const progress = [];
  const all = await loadAllReadingPages({ initialPage: initial,
    loader: async ({ cursor }) => { calls.push(cursor); return selectReadingPage(source, { cursor }); },
    onPage: page => progress.push(page.groups.length) });
  assert.deepEqual(progress, [112, 131]);
  assert.equal(calls.length, 2); assert.equal(all.next_cursor, null);
  assert.equal(new Set(all.groups.map(group => group.group_id)).size, 131);
});

test('a changed selection discards an in-flight page and does not load later pages', async () => {
  const source = account(Array.from({ length: 31 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  let current = true; let calls = 0; let updates = 0;
  const result = await loadAllReadingPages({ initialPage: selectReadingPage(source),
    isCurrent: () => current, onPage: () => { updates += 1; },
    loader: async ({ cursor }) => { calls += 1; current = false;
      return selectReadingPage(source, { cursor }); } });
  assert.equal(result, null); assert.equal(calls, 1); assert.equal(updates, 0);
});

test('a failed summary request preserves the last page for exact continuation', async () => {
  const source = account(Array.from({ length: 131 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  let saved = selectReadingPage(source); let calls = 0;
  await assert.rejects(loadAllReadingPages({ initialPage: saved, onPage: page => { saved = page; },
    loader: async ({ cursor }) => { if (++calls === 2) throw new Error('TRANSPORT_FAILED');
      return selectReadingPage(source, { cursor }); } }), /TRANSPORT_FAILED/);
  assert.equal(saved.groups.length, 112);
  const cursors = [];
  const complete = await loadAllReadingPages({ initialPage: saved,
    loader: async ({ cursor }) => { cursors.push(cursor); return selectReadingPage(source, { cursor }); } });
  assert.deepEqual(cursors, [saved.next_cursor]); assert.equal(complete.groups.length, 131);
});

test('automatic pagination rejects a non-advancing page even with a new cursor', async () => {
  const source = account(Array.from({ length: 31 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  const first = selectReadingPage(source); let calls = 0;
  await assert.rejects(loadAllReadingPages({ initialPage: first,
    loader: async ({ cursor }) => { calls += 1; return { ...first, cursor,
      start_ordinal: first.groups.length, groups: [], next_cursor: 'reading-cursor:' + 'f'.repeat(64) }; }
  }), /READING_PAGE_INVALID/);
  assert.equal(calls, 1);
});

test('client rejects malformed related topics and foreign member identities', () => {
  const source = account([occurrence(1, 'negotiation.event', { position_owner: 'Party 2',
    subject: 'CVR efforts', disclosed_position: 'No commitment.' }),
  occurrence(2, 'negotiation.event', { position_owner: 'Party 2',
    subject: 'CVR efforts', disclosed_position: 'A stated commitment.' })]);
  const page = selectReadingPage(source); const jobId = id('ordinary-analysis-job', 1);
  const expected = { jobId, accountId: page.ordinary_chronological_account_id,
    snapshotId: page.analysis_snapshot_id, readScope: page.read_scope };
  assert.equal(decodeReadingPage({ job_id: jobId, result: page }, expected), page);
  for (const mutate of [group => { delete group.topics; },
    group => { group.topics[0].occurrence_ids = null; },
    group => { group.topics[0].occurrence_ids = [id('occurrence', 99)]; },
    group => { group.topics[0].occurrence_ids.push(group.topics[0].occurrence_ids[0]); },
    group => { group.topics[0].group_count = -1; },
    group => { group.topics[0].group_count = 3; },
    group => { group.topics[0].extra = true; }]) {
    const malformed = structuredClone(page); mutate(malformed.groups[0]);
    assert.throws(() => decodeReadingPage({ job_id: jobId, result: malformed }, expected),
      /READING_PAGE_INVALID/);
  }
});
