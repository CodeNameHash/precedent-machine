// The timeline's day grouping, and where undated rows go.
//
// Ben, 2026-07-26, two items:
//   "When things happen all on one day (e.g. Nov 7 on metsera) - just have Nov 7
//    appear once."
//   "Why are there so many entries on metsera without dates … undated events
//    must stop cluttering the timeline — render them attached to their
//    narrative position but visually quiet."
//
// The diagnosis behind these (read-only, against the live ledger) found three
// separate things wrong, all pinned below:
//   1. char_start was being compared ACROSS filings. Metsera's DEFA14A rows sit
//      at chars 61,908–90,588 and its DEFM14A rows at 145,065–201,537, so plain
//      offset order put November before August. The key is (filing date,
//      char_start).
//   2. Three of Metsera's four "interval" rows are DEGENERATE — date_lo ===
//      date_hi, i.e. a single known day already in the database. They rendered
//      as "—" only because occurred_on is null on them. Reading date_lo when it
//      equals date_hi infers nothing; it is the same day, twice.
//   3. Undated rows were appended after every dated row, producing a 22-row
//      wall of "—" at the end. They now anchor to the day of the nearest
//      preceding dated row in their own filing's narrative order.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildMergerBrief } = require('../../../lib/server/merger-brief-adapter');
const { groupByDay } = require('../../../lib/storylines/timeline-days');

const ACTION_TYPES = [
  { key: 'board_met', family: 'F7', family_name: 'Board & committee', display_label: 'Board met' },
  { key: 'ioi_submitted', family: 'F2', family_name: 'IOIs & bids', display_label: 'Indication of interest submitted' },
  { key: 'deadline_imposed', family: 'F3', family_name: 'Responses', display_label: 'Deadline imposed' },
  { key: 'approach_made', family: 'F1', family_name: 'Outreach', display_label: 'Approach made' },
];

const FV_MAIN = 'fv-defm14a';
const FV_LATE = 'fv-defa14a';

/** (filing date, char_start) — the DEFA14A was filed AFTER the DEFM14A. */
const filingDateByVersion = new Map([
  [FV_MAIN, '2025-10-17'],
  [FV_LATE, '2025-11-10'],
]);

function action(over) {
  return {
    id: over.id,
    action_type: over.action_type || 'board_met',
    occurred_on: over.occurred_on ?? null,
    date_kind: over.date_kind || (over.occurred_on ? 'stated' : 'unresolved'),
    date_lo: over.date_lo ?? null,
    date_hi: over.date_hi ?? null,
    filing_version_id: over.filing_version_id || FV_MAIN,
    char_start: over.char_start,
    verbatim_span: over.verbatim_span || 'A span.',
    guard_passed: true,
    unverified_reason: null,
  };
}

function fixture(actions) {
  return {
    deal: { deal_id: 'deal-1', pm_target: 'Metsera, Inc.', pm_acquirer: 'Pfizer Inc.' },
    actions,
    participants: [],
    actorsById: new Map(),
    actionTypes: ACTION_TYPES,
    filingDateByVersion,
  };
}

test('a day with several events yields ONE day group, in narrative order within the day', () => {
  const d = buildMergerBrief(
    fixture([
      action({ id: 'c', occurred_on: '2025-11-07', char_start: 300 }),
      action({ id: 'a', occurred_on: '2025-11-07', char_start: 100 }),
      action({ id: 'b', occurred_on: '2025-11-07', char_start: 200 }),
      action({ id: 'earlier', occurred_on: '2025-08-11', char_start: 50 }),
    ])
  );

  const { days } = groupByDay(d.events);
  assert.equal(days.length, 2, 'two dates -> two day headers, not four');
  assert.deepEqual(
    days.map((x) => x.date),
    ['2025-08-11', '2025-11-07']
  );
  const nov7 = days[1];
  assert.equal(nov7.events.length, 3, 'all three of the day\'s events hang under one header');
  assert.deepEqual(
    nov7.events.map((e) => e.id),
    ['a', 'b', 'c'],
    'narrative (source-offset) order is preserved inside the day'
  );
});

test('narrative order is (filing date, char_start) — offsets are not comparable across filings', () => {
  const d = buildMergerBrief(
    fixture([
      // Later filing, LOW offset. Plain char_start order would put this first.
      action({ id: 'nov-from-defa', occurred_on: '2025-11-07', char_start: 61908, filing_version_id: FV_LATE }),
      action({ id: 'aug-from-defm', occurred_on: '2025-11-07', char_start: 150580, filing_version_id: FV_MAIN }),
    ])
  );
  const { days } = groupByDay(d.events);
  assert.deepEqual(
    days[0].events.map((e) => e.id),
    ['aug-from-defm', 'nov-from-defa'],
    'the earlier-filed document narrates first, whatever its character offsets'
  );
});

test('a degenerate interval (date_lo === date_hi) is a known day, and renders as one', () => {
  const d = buildMergerBrief(
    fixture([
      action({
        id: 'degenerate',
        action_type: 'ioi_submitted',
        occurred_on: null,
        date_kind: 'interval',
        date_lo: '2025-09-08',
        date_hi: '2025-09-08',
        char_start: 100,
      }),
    ])
  );
  const ev = d.events[0];
  assert.equal(ev.date, '2025-09-08', 'the day already in the database is used');
  assert.equal(ev.dateExact, true);
  assert.equal(ev.undated, undefined, 'it is not an undated row at all');
  assert.equal(ev.approximate, undefined, 'nothing is approximate about a single known day');
  assert.equal(d.resolved.undated, 0);
});

test('a genuine interval is placed at its start and keeps the approximate marker', () => {
  const d = buildMergerBrief(
    fixture([
      action({
        id: 'range',
        action_type: 'deadline_imposed',
        occurred_on: null,
        date_kind: 'interval',
        date_lo: '2025-11-07',
        date_hi: '2025-11-08',
        char_start: 100,
      }),
    ])
  );
  const ev = d.events[0];
  assert.equal(ev.date, '2025-11-07', 'placed at the start of the range rather than falling off the timeline');
  assert.equal(ev.dateExact, false);
  assert.equal(ev.approximate, true);
  assert.equal(ev.dateStart, '2025-11-07');
  assert.equal(ev.dateEnd, '2025-11-08');
});

test('an undated row anchors to the day of the nearest PRECEDING dated row in its own filing', () => {
  const d = buildMergerBrief(
    fixture([
      action({ id: 'aug11', occurred_on: '2025-08-11', char_start: 150580 }),
      action({ id: 'bullet-1', occurred_on: null, char_start: 150695 }),
      action({ id: 'bullet-2', occurred_on: null, char_start: 151269 }),
      action({ id: 'aug12', occurred_on: '2025-08-12', char_start: 152000 }),
      action({ id: 'bullet-3', occurred_on: null, char_start: 152737 }),
    ])
  );

  const undated = d.events.filter((e) => e.undated);
  assert.equal(undated.length, 3);
  assert.deepEqual(
    undated.map((e) => [e.id, e.anchorDate]),
    [
      ['bullet-1', '2025-08-11'],
      ['bullet-2', '2025-08-11'],
      ['bullet-3', '2025-08-12'],
    ],
    'each dateless row is placed under the day the filing was narrating when it appeared'
  );

  const { days, orphans } = groupByDay(d.events);
  assert.equal(orphans.length, 0);
  assert.equal(days[0].undated.length, 2, 'Aug 11 carries its own two undated entries');
  assert.equal(days[1].undated.length, 1);
  // and they are NOT peers of the dated events on that day
  assert.equal(days[0].events.length, 1);
});

test('undated rows never create a day of their own — that would be asserting a date', () => {
  const d = buildMergerBrief(
    fixture([
      action({ id: 'only-dated', occurred_on: '2025-08-11', char_start: 100 }),
      action({ id: 'undated', occurred_on: null, char_start: 200 }),
    ])
  );
  const { days } = groupByDay(d.events);
  assert.equal(days.length, 1);
  assert.equal(days[0].date, '2025-08-11');
});

test('an undated row with nothing dated before it in the filing still lands on the first day, never at the end', () => {
  const d = buildMergerBrief(
    fixture([
      action({ id: 'leading-undated', occurred_on: null, char_start: 10 }),
      action({ id: 'first-dated', occurred_on: '2025-08-11', char_start: 100 }),
    ])
  );
  const undated = d.events.find((e) => e.undated);
  assert.equal(undated.anchorDate, '2025-08-11');
  const { days, orphans } = groupByDay(d.events);
  assert.equal(orphans.length, 0);
  assert.equal(days[0].undated.length, 1);
});
