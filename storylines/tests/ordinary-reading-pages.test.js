'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readingGroups, selectReadingPage } = require('../lib/server/ordinary-reading-pages');
const { decodeReadingPage, decodeReadingPageBatch, loadReadingPageBatch, loadAllReadingPages,
  MAX_READING_BATCH_PAGES, MAX_READING_BATCH_RECORDS, MAX_READING_BATCH_BYTES }
  = require('../lib/client/ordinary-reading-client');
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

test('verified display anchors group decisions without changing IDs and bind continuation cursors', () => {
  const rows = [occurrence(1, 'meeting.occurrence', { meeting_label: 'Board meeting' }),
    occurrence(2, 'governance.decision', { decision_action: 'Approved forecasts' }),
    ...Array.from({ length: 20 }, (_, index) => occurrence(index + 3, 'process.material_event', {
      description: `Saved event ${index}` }))];
  const source = account(rows);
  const before = structuredClone(source);
  const anchor = { child_occurrence_id: id('occurrence', 2), meeting_occurrence_id: id('occurrence', 1),
    child_candidate_id: id('candidate', 2), meeting_candidate_id: id('candidate', 1),
    child_evidence_span_id: id('evidence-span', 2), meeting_evidence_span_id: id('evidence-span', 1) };
  const prior = selectReadingPage(source);
  const next = selectReadingPage(source, {}, [], [anchor]);
  assert.equal(next.total_groups, prior.total_groups - 1);
  assert.deepEqual(next.groups[0].members.map(member => member.occurrence_id),
    [id('occurrence', 1), id('occurrence', 2)]);
  assert.equal(next.ordinary_chronological_account_id, prior.ordinary_chronological_account_id);
  assert.throws(() => selectReadingPage(source, { cursor: prior.next_cursor }, [], [anchor]), /CURSOR_INVALID/);
  assert.deepEqual(source, before);
  for (const change of [{ child_candidate_id: id('candidate', 99) },
    { meeting_evidence_span_id: id('evidence-span', 99) }, { child_occurrence_id: id('occurrence', 99) }]) {
    assert.throws(() => selectReadingPage(source, {}, [], [{ ...anchor, ...change }]), /ANCHOR_INVALID/);
  }
  assert.throws(() => selectReadingPage(source, {}, [], [anchor, anchor]), /ANCHOR_INVALID/);
});

test('unscoped continuation keeps its legacy bytes when no display links exist', () => {
  const source = account(Array.from({ length: 20 }, (_, index) => occurrence(index + 1,
    'process.material_event', { description: `Saved event ${index}` })));
  const page = selectReadingPage(source);
  const expected = 'reading-cursor:' + createHash('sha256').update(JSON.stringify({
    accountId: page.ordinary_chronological_account_id,
    filter: { bidder: '', event: '', topic: '' }, ordinal: 12,
    version: 'storylines-reading-page/1.2.0'
  })).digest('hex');
  assert.equal(page.next_cursor, expected);
  assert.equal(selectReadingPage(source, { cursor: expected }).start_ordinal, 12);
});

test('before and after Board meeting events remain separate even with an explicit meeting reference', () => {
  for (const relative_time of ['after the Board meeting', 'following that meeting',
    'before this Board meeting', 'after the meeting']) {
    const source = account([
      occurrence(1, 'meeting.occurrence', { meeting_label: 'Board meeting' }),
      occurrence(2, 'governance.decision', { decision_action: 'Contact Pfizer',
        relative_time, meeting_reference: ref(1) })
    ]);
    assert.equal(selectReadingPage(source).total_groups, 2);
    const anchor = { child_occurrence_id: id('occurrence', 2), meeting_occurrence_id: id('occurrence', 1),
      child_candidate_id: id('candidate', 2), meeting_candidate_id: id('candidate', 1),
      child_evidence_span_id: id('evidence-span', 2), meeting_evidence_span_id: id('evidence-span', 1) };
    assert.throws(() => selectReadingPage(source, {}, [], [anchor]), /READING_MEETING_ANCHOR_INVALID/);
  }
});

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

test('verified source links combine one disclosure and proposed terms without merging entered exclusivity', () => {
  const rows = [occurrence(1, 'bid.proposal', { bidder: 'Party 2', consideration: 'Revised milestones' }),
    occurrence(2, 'bid.change', { description: 'Revised milestones and proposed exclusivity' }),
    occurrence(3, 'exclusivity.proposed_term_change', { requesting_party: 'Party 2' }),
    occurrence(4, 'exclusivity.entered', { parties: ['Target', 'Party 2'] }),
    occurrence(5, 'contact.event', { participants: ['Target advisers', 'Party 3'] }),
    occurrence(6, 'contact.event', { participants: ['Target advisers', 'Party 4'] })];
  for (const index of [1, 2]) rows[index].records[0].evidence_span_ids = [id('evidence-span', 1)];
  rows[5].records[0].evidence_span_ids = [id('evidence-span', 5)];
  const link = (anchor, child, basis) => ({
    anchor_occurrence_id: rows[anchor].occurrence_id, child_occurrence_id: rows[child].occurrence_id,
    anchor_candidate_id: rows[anchor].records[0].record_id, child_candidate_id: rows[child].records[0].record_id,
    anchor_concept_id: rows[anchor].records[0].concept_id, child_concept_id: rows[child].records[0].concept_id,
    anchor_evidence_span_id: rows[anchor].records[0].evidence_span_ids[0],
    child_evidence_span_id: rows[child].records[0].evidence_span_ids[0], basis
  });
  const links = [link(0, 1, 'EXACT_REVISED_PROPOSAL_RECORD'),
    link(0, 2, 'EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM'), link(4, 5, 'EXPLICIT_EACH_OF_CONTACT_LIST')];
  const source = account(rows), before = structuredClone(source);
  const grouped = selectReadingPage(source, {}, [], [], links);
  assert.equal(grouped.groups.length, 3);
  assert.deepEqual(grouped.groups[0].members.map(row => row.occurrence_id), rows.slice(0, 3).map(row => row.occurrence_id));
  assert.equal(grouped.groups[1].members[0].occurrence_id, rows[3].occurrence_id);
  assert.equal(grouped.groups[2].members.length, 2);
  assert.equal(grouped.groups[0].summary_links.length, 2);
  const expected = { jobId: 'job', accountId: grouped.ordinary_chronological_account_id,
    snapshotId: grouped.analysis_snapshot_id, readScope: grouped.read_scope };
  assert.equal(decodeReadingPage({ job_id: 'job', result: grouped }, expected), grouped);
  for (const invalid of [{ basis: 'SAME_DATE' }, { child_occurrence_id: id('occurrence', 99) },
    { anchor_occurrence_id: id('occurrence', 3) }, { extra: true }]) {
    const changed = structuredClone(grouped);
    Object.assign(changed.groups[0].summary_links[0], invalid);
    assert.throws(() => decodeReadingPage({ job_id: 'job', result: changed }, expected), /READING_PAGE_INVALID/);
  }
  assert.equal(grouped.ordinary_chronological_account_id,
    selectReadingPage(source).ordinary_chronological_account_id);
  assert.deepEqual(source, before);
  for (const change of [{ child_candidate_id: id('candidate', 99) },
    { child_evidence_span_id: id('evidence-span', 99) }, { basis: 'SAME_DATE' },
    { child_concept_id: 'exclusivity.entered' }]) {
    assert.throws(() => selectReadingPage(source, {}, [], [], [{ ...links[0], ...change }]), /SOURCE_LINK_INVALID/);
  }
  assert.throws(() => selectReadingPage(source, {}, [], [], [...links, links[0]]), /SOURCE_LINK_INVALID/);
  assert.throws(() => selectReadingPage(source, {}, [], [], [links[2],
    link(5, 4, 'EXPLICIT_EACH_OF_CONTACT_LIST')]), /SOURCE_LINK_INVALID/);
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

test('bounded Background batches preserve page bytes and reject mixed or non-adjacent pages', async () => {
  const source = account(Array.from({ length: 231 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  const candidateIds = source.dated_occurrences.map(row => row.records[0].record_id);
  const backgroundScope = { contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
    analysis_snapshot_id: source.analysis_snapshot_id,
    analysis_run_id: source.read_scope.analysis_run_id, transaction_id: source.transaction_id,
    background_candidate_ids: candidateIds, outside_background_candidate_ids: [],
    unknown_scope_candidate_ids: [], candidate_counts: { all: candidateIds.length,
      background: candidateIds.length, outside_background: 0, unknown_scope: 0 },
    disclosure_chain_state: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
    whole_filing_complete: false, background_range: { range_id: 'range:background',
      start_byte: 0, end_byte: 1000, text_sha256: 'a'.repeat(64) } };
  const pages = [];
  let cursor = null;
  do {
    const page = selectReadingPage(source, { cursor }, [], [], [], backgroundScope);
    pages.push(page); cursor = page.next_cursor;
  } while (cursor);
  assert.ok(pages.length > 1);
  const jobId = id('ordinary-analysis-job', 1);
  const expected = { jobId, accountId: pages[0].ordinary_chronological_account_id,
    snapshotId: pages[0].analysis_snapshot_id, readScope: pages[0].read_scope,
    timelineScope: 'background' };
  const body = { schema: 'storylines-reading-page-batch/1.0.0', job_id: jobId,
    cursor: null, next_cursor: pages.at(-1).next_cursor, pages };
  assert.deepEqual(decodeReadingPageBatch(body, expected), pages);
  const continuation = { ...body, cursor: pages[1].cursor, pages: pages.slice(1) };
  assert.deepEqual(decodeReadingPageBatch(continuation,
    { ...expected, cursor: pages[1].cursor }), pages.slice(1));
  let requestedUrl = null;
  assert.deepEqual(await loadReadingPageBatch({ ...expected, fetcher: async url => {
    requestedUrl = url; return { ok: true, async json() { return body; } };
  } }), pages);
  assert.match(requestedUrl, /[?&]batch=1(?:&|$)/);
  assert.ok(pages.length <= MAX_READING_BATCH_PAGES);
  assert.ok(pages.flatMap(page => page.groups.flatMap(group => group.members)).length
    <= MAX_READING_BATCH_RECORDS);
  assert.ok(Buffer.byteLength(JSON.stringify(body)) <= MAX_READING_BATCH_BYTES);
  for (const mutate of [
    value => { value.job_id = id('ordinary-analysis-job', 9); },
    value => { value.pages[1].ordinary_chronological_account_id
      = id('ordinary-chronological-account', 9); },
    value => { value.pages[1].analysis_snapshot_id = id('analysis-snapshot', 9); },
    value => { value.pages[0].start_ordinal = 1; },
    value => { value.pages[1].start_ordinal += 1; },
    value => { value.pages[0].groups[1] = structuredClone(value.pages[0].groups[0]); },
    value => { value.pages[0].groups[1].members[0]
      = structuredClone(value.pages[0].groups[0].members[0]); },
    value => { value.pages[1].groups[0] = structuredClone(value.pages[0].groups[0]); },
    value => { value.pages[0].timeline_scope.basis = 'UNVERIFIED'; },
    value => { value.next_cursor = 'reading-cursor:' + 'f'.repeat(64); },
    value => { value.pages = Array(MAX_READING_BATCH_PAGES + 1).fill(value.pages[0]); },
    value => { value.pages[0].groups[0].members = Array(MAX_READING_BATCH_RECORDS + 1)
      .fill(value.pages[0].groups[0].members[0]); }
  ]) {
    const invalid = structuredClone(body); mutate(invalid);
    assert.throws(() => decodeReadingPageBatch(invalid, expected), /READING_PAGE_BATCH_INVALID/);
  }
  const repeatedCursor = { ...structuredClone(body), pages: structuredClone(pages.slice(0, 2)) };
  repeatedCursor.pages[1].next_cursor = repeatedCursor.pages[1].cursor;
  repeatedCursor.next_cursor = repeatedCursor.pages[1].next_cursor;
  assert.throws(() => decodeReadingPageBatch(repeatedCursor, expected),
    /READING_PAGE_BATCH_INVALID/);
  const extraTerminal = structuredClone(body);
  extraTerminal.pages.push({ ...structuredClone(extraTerminal.pages.at(-1)),
    cursor: null, start_ordinal: extraTerminal.pages.at(-1).matching_groups, groups: [] });
  assert.throws(() => decodeReadingPageBatch(extraTerminal, expected),
    /READING_PAGE_BATCH_INVALID/);
});

test('Background automatic loading consumes bounded batches and continues with the next batch cursor', async () => {
  const source = account(Array.from({ length: 231 }, (_, index) => occurrence(index + 1,
    'bid.proposal', { bidder: 'A', target: 'T', consideration: '$10 per share' })));
  const candidateIds = source.dated_occurrences.map(row => row.records[0].record_id);
  const backgroundScope = { contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
    analysis_snapshot_id: source.analysis_snapshot_id,
    analysis_run_id: source.read_scope.analysis_run_id, transaction_id: source.transaction_id,
    background_candidate_ids: candidateIds, outside_background_candidate_ids: [],
    unknown_scope_candidate_ids: [], candidate_counts: { all: candidateIds.length,
      background: candidateIds.length, outside_background: 0, unknown_scope: 0 },
    disclosure_chain_state: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
    whole_filing_complete: false, background_range: { range_id: 'range:background',
      start_byte: 0, end_byte: 1000, text_sha256: 'a'.repeat(64) } };
  const allPages = [];
  let cursor = null;
  do {
    const page = selectReadingPage(source, { cursor }, [], [], [], backgroundScope);
    allPages.push(page); cursor = page.next_cursor;
  } while (cursor);
  const calls = [];
  const batchLoader = async ({ cursor: requested }) => {
    calls.push(requested);
    const start = allPages.findIndex(page => page.cursor === requested);
    return allPages.slice(start, start + 2);
  };
  const complete = await loadAllReadingPages({ jobId: id('ordinary-analysis-job', 1),
    accountId: allPages[0].ordinary_chronological_account_id,
    snapshotId: allPages[0].analysis_snapshot_id, readScope: allPages[0].read_scope,
    timelineScope: 'background', batchLoader });
  assert.deepEqual(calls, [null, allPages[2]?.cursor].filter(value => value !== undefined));
  assert.equal(complete.groups.length, 231);
  assert.equal(complete.next_cursor, null);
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
