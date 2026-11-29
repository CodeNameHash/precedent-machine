// Fixture tests for anaphoric date inheritance (lib/enrich/anaphora-dates.js)
// and for the undated-continuation extension of the board-continuation merge
// (lib/enrich/board-merge.js `{ includeUndated: true }`).
//
// Offline: pure functions only, no DB and no storage reads.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  classifyOpener,
  explicitDateInOpening,
  resolvedDay,
  isCandidate,
  orderNarrative,
  findAnchor,
  decide,
  planDeal,
  MAX_ANCHOR_DISTANCE,
} = require('../../lib/enrich/anaphora-dates');

const {
  detectMergeGroups,
  findIntruders,
  gapDateline,
  gapRegions,
} = require('../../lib/enrich/board-merge');

const FILING_DATES = new Map([
  ['fv-defa', '2025-10-01'],
  ['fv-defm', '2025-11-04'],
]);

/** A live UNDATED candidate row. */
function undated(id, charStart, span, extra = {}) {
  return {
    id,
    deal_id: 'deal-1',
    filing_version_id: 'fv-defm',
    action_type: 'proposal_response_given',
    char_start: charStart,
    char_end: charStart + span.length,
    verbatim_span: span,
    occurred_on: null,
    date_kind: 'unresolved',
    date_lo: null,
    date_hi: null,
    date_method: null,
    row_version: 1,
    superseded_at: null,
    superseded_by_id: null,
    ...extra,
  };
}

/** A live DATED row — the anchor supply. */
function dated(id, charStart, span, day, extra = {}) {
  return {
    ...undated(id, charStart, span, extra),
    occurred_on: day,
    date_kind: 'stated',
    date_method: 'stated_in_span',
    action_type: extra.action_type || 'board_met',
    ...extra,
  };
}

/* ------------------------------- classifier ------------------------------- */

test('every STRONG opener is recognised as stating the same day', () => {
  const cases = [
    'Later on the same day, Party 2 sent to Metsera a revised non-binding proposal.',
    'Also on the same day, the Board received the revised draft.',
    'On the same day, Metsera delivered its counterproposal.',
    'Later that day, the parties exchanged markups.',
    'Later that morning, Mr. Fierro called Party 2.',
    'Later that afternoon, the Board reviewed the analyses.',
    'Later that evening, counsel circulated the revised agreement.',
    'Later that same day, Mr. Krishna contacted Mr. Kelman to inquire whether Redfin had a price.',
    'That same day, the parties signed the confidentiality agreement.',
    'That same evening, the advisors delivered their analyses.',
    'Earlier that day, Party 1 had withdrawn its proposal.',
    'Later in the morning, representatives of Goldman Sachs joined.',
    'Later in the afternoon, the Board reconvened by telephone.',
    'Later the same day, Pfizer submitted a revised proposal.',
    'Later on Tuesday, the parties resumed negotiations.',
  ];
  for (const span of cases) {
    const c = classifyOpener(span);
    assert.equal(c.kind, 'strong', `expected STRONG for: ${span}`);
    assert.ok(c.opener && c.opener.length > 0, `expected a quoted opener for: ${span}`);
    assert.ok(
      span.toLowerCase().startsWith(c.opener.toLowerCase()),
      `opener must be the span's own opening words: ${JSON.stringify(c.opener)}`
    );
  }
});

test('every WEAK opener is recognised as stating the occasion, not the day', () => {
  const cases = [
    'Following the meeting, representatives of Metsera conveyed to Pfizer that the proposal was insufficient.',
    'Following this meeting, the advisors prepared revised materials.',
    'Following that meeting, Mr. Fierro contacted Party 2.',
    'Following the board meeting, counsel circulated a revised draft.',
    'Following the special committee meeting, the advisors were instructed to proceed.',
    'Following discussion, the Board determined to (i) renew discussions with Pfizer.',
    'Following further discussion, the Board authorized management to proceed.',
    'Following that discussion, the Board determined to seek improved CVR milestones.',
    'After the meeting, representatives of Party 1 were informed.',
    'At the meeting, the Board reviewed the preliminary financial analyses.',
    'At that meeting, the directors discussed the standstill provisions.',
    'During the meeting, representatives of Goldman Sachs reviewed the analyses.',
    'Following the call, the parties exchanged revised drafts.',
  ];
  for (const span of cases) {
    const c = classifyOpener(span);
    assert.equal(c.kind, 'weak', `expected WEAK for: ${span}`);
    assert.ok(span.toLowerCase().startsWith(c.opener.toLowerCase()));
  }
});

test('anaphora must be at the HEAD of the span — mid-sentence does not count', () => {
  // "later that day" here binds to whatever the sentence already established,
  // not to the previous ledger row. Positional inference is exactly what this
  // pass refuses to do.
  const span =
    'The Board asked management to prepare revised materials, and later that day the parties met again.';
  assert.equal(classifyOpener(span).kind, null);
});

test('prose with no anaphor at all classifies as nothing', () => {
  for (const span of [
    '(i) the value of the August 16 Party 2 Proposal, which was significantly higher than any other proposal.',
    'The Redfin Board then reviewed a forecast of operating results through December 31, 2035.',
    'Over the course of the next week and a half, the parties continued their due diligence.',
    'Mr. Herring provided an overview of the offer received from Company A that day.',
  ]) {
    assert.equal(classifyOpener(span).kind, null, `expected no anaphor for: ${span}`);
  }
});

/* ---------------------------- explicit-date guard -------------------------- */

test('a full Month d, yyyy date in the opening is detected', () => {
  assert.equal(explicitDateInOpening('On January 23, 2025, the Board met.'), 'January 23, 2025');
  assert.equal(
    explicitDateInOpening('Later on the same day, August 15, 2025, Party 2 responded.'),
    'August 15, 2025'
  );
});

test('a defined term naming a month and day is NOT a date', () => {
  // "the August 16 Party 2 Proposal" is the name of an earlier proposal. If it
  // tripped the guard, nearly every continuation fragment in the corpus would
  // be skipped for the wrong reason.
  assert.equal(
    explicitDateInOpening('(i) the value of the August 16 Party 2 Proposal, which was higher.'),
    null
  );
  assert.equal(explicitDateInOpening('the March Bain Proposal noted the funding.'), null);
});

test('the explicit-date guard beats a STRONG opener and reports the extraction miss', () => {
  const anchor = dated('anchor', 1000, 'The Board held a meeting.', '2025-08-15');
  const cand = undated('c', 1100, 'Later on the same day, August 15, 2025, Party 2 sent a proposal.');
  const { results } = planDeal([anchor, cand], FILING_DATES);
  const r = results[0];
  assert.equal(r.decision, 'skip');
  assert.equal(r.reason, 'explicit_date_present');
  assert.equal(r.patch, null);
});

test('a date beyond the guard window does not block inheritance', () => {
  const tail = ` ${'x'.repeat(300)} on January 23, 2025 the parties closed.`;
  assert.equal(explicitDateInOpening(`Later that day, the Board met.${tail}`), null);
});

/* ------------------------------- candidacy -------------------------------- */

test('only live, undated, unresolved rows with a span are candidates', () => {
  const base = undated('c', 100, 'Later that day, the Board met.');
  assert.equal(isCandidate(base), true);
  assert.equal(isCandidate({ ...base, date_kind: null }), true, 'null date_kind is accepted');
  for (const extra of [
    { superseded_at: '2026-01-01T00:00:00Z' },
    { superseded_by_id: 'x' },
    { occurred_on: '2025-08-15' },
    { date_kind: 'interval', date_lo: '2025-08-15', date_hi: '2025-08-15' },
    { date_kind: 'interval', date_lo: '2025-11-07', date_hi: '2025-11-08' },
    { verbatim_span: '' },
    { verbatim_span: null },
  ]) {
    assert.equal(isCandidate({ ...base, ...extra }), false, `should not be a candidate: ${JSON.stringify(extra)}`);
  }
});

test('resolvedDay reads a degenerate interval but never a real one', () => {
  assert.equal(resolvedDay({ occurred_on: '2025-08-15' }), '2025-08-15');
  assert.equal(resolvedDay({ date_lo: '2025-08-15', date_hi: '2025-08-15' }), '2025-08-15');
  assert.equal(resolvedDay({ date_lo: '2025-11-07', date_hi: '2025-11-08' }), null);
  assert.equal(resolvedDay({ date_lo: '2025-11-07', date_hi: null }), null);
});

/* --------------------------- narrative order ------------------------------ */

test('narrative order is (filing_date, char_start) — never char_start alone', () => {
  // The live trap: DEFA14A rows sit at low offsets in a LATER filing.
  const a = dated('defm-low', 145065, 'x', '2025-08-11', { filing_version_id: 'fv-defm' });
  const b = dated('defa-high', 61908, 'y', '2025-11-03', { filing_version_id: 'fv-defa' });
  const order = orderNarrative([a, b], FILING_DATES).map((r) => r.id);
  assert.deepEqual(order, ['defa-high', 'defm-low'], 'the earlier FILING comes first');
});

/* ------------------------------ anchoring --------------------------------- */

test('the anchor is the nearest preceding dated row in the same filing version', () => {
  const far = dated('far', 1000, 'The Board met on August 11.', '2025-08-11');
  const near = dated('near', 2000, 'The Board met again.', '2025-08-15');
  const cand = undated('c', 2100, 'Later on the same day, Party 2 sent a proposal.');
  const ordered = orderNarrative([far, near, cand], FILING_DATES);
  const { anchor, day, distance } = findAnchor(cand, ordered);
  assert.equal(anchor.id, 'near');
  assert.equal(day, '2025-08-15');
  assert.equal(distance, 2100 - near.char_end);
});

test('an undated preceding row is skipped over when looking for the anchor', () => {
  const d = dated('d', 1000, 'The Board met.', '2025-08-15');
  const gapRow = undated('u', 1100, 'Some undated prose.');
  const cand = undated('c', 1200, 'Later that day, the parties met.');
  const ordered = orderNarrative([d, gapRow, cand], FILING_DATES);
  assert.equal(findAnchor(cand, ordered).anchor.id, 'd');
});

test('a dated row in a DIFFERENT filing version is never the anchor', () => {
  const other = dated('other', 1000, 'The Board met.', '2025-08-15', { filing_version_id: 'fv-defa' });
  const cand = undated('c', 1100, 'Later that day, the parties met.', { filing_version_id: 'fv-defm' });
  const ordered = orderNarrative([other, cand], FILING_DATES);
  assert.equal(findAnchor(cand, ordered).anchor, null);
  const { results } = planDeal([other, cand], FILING_DATES);
  assert.equal(results[0].reason, 'no_anchor');
});

test('an anchor further back than the distance limit is refused', () => {
  const anchor = dated('a', 1000, 'The Board met.', '2025-08-15');
  const far = undated('c', anchor.char_end + MAX_ANCHOR_DISTANCE + 1, 'Later that day, the parties met.');
  const { results: far0 } = planDeal([anchor, far], FILING_DATES);
  assert.equal(far0[0].decision, 'skip');
  assert.equal(far0[0].reason, 'anchor_too_far');

  // exactly at the limit it DOES inherit
  const at = undated('c2', anchor.char_end + MAX_ANCHOR_DISTANCE, 'Later that day, the parties met.');
  const { results: at0 } = planDeal([anchor, at], FILING_DATES);
  assert.equal(at0[0].decision, 'strong');
});

test('a genuine (non-degenerate) interval row cannot anchor an inheritance', () => {
  const vague = {
    ...undated('v', 1000, 'During the week of November 7, the parties negotiated.'),
    date_kind: 'interval',
    date_lo: '2025-11-07',
    date_hi: '2025-11-08',
  };
  const cand = undated('c', 1100, 'Later that day, the parties signed.');
  const { results } = planDeal([vague, cand], FILING_DATES);
  const c = results.find((r) => r.row.id === 'c');
  assert.equal(c.reason, 'no_anchor');
});

/* -------------------------------- patches --------------------------------- */

test('STRONG writes contained/contained_in_dated_occasion with the anchor day', () => {
  const anchor = dated('a', 1000, 'On August 15, 2025, the Board held a meeting.', '2025-08-15');
  const cand = undated('c', 1100, 'Later on the same day, Party 2 sent to Metsera a revised proposal.');
  const ordered = orderNarrative([anchor, cand], FILING_DATES);
  const d = decide(cand, ordered);
  assert.equal(d.decision, 'strong');
  assert.deepEqual(d.patch, {
    occurred_on: '2025-08-15',
    date_kind: 'contained',
    date_method: 'contained_in_dated_occasion',
  });
  assert.equal(d.anchor.id, 'a');
  assert.equal(d.opener.toLowerCase(), 'later on the same day');
});

test('WEAK writes narrative_interval as a degenerate interval on the anchor day', () => {
  const anchor = dated('a', 1000, 'On August 15, 2025, the Board held a meeting.', '2025-08-15');
  const cand = undated('c', 1100, 'Following the meeting, representatives of Metsera conveyed the response.');
  const ordered = orderNarrative([anchor, cand], FILING_DATES);
  const d = decide(cand, ordered);
  assert.equal(d.decision, 'weak');
  assert.deepEqual(d.patch, {
    occurred_on: '2025-08-15',
    date_kind: 'interval',
    date_lo: '2025-08-15',
    date_hi: '2025-08-15',
    date_method: 'narrative_interval',
  });
  assert.equal(
    d.patch.date_method,
    'narrative_interval',
    'the WEAK tier must never assert the day the way stated_in_span does'
  );
});

test('a candidate with no anaphor is skipped even sitting right after a dated row', () => {
  const anchor = dated('a', 1000, 'On August 15, 2025, the Board held a meeting.', '2025-08-15');
  const cand = undated('c', anchor.char_end + 1, 'The Board reviewed a forecast of operating results.');
  const { results } = planDeal([anchor, cand], FILING_DATES);
  assert.equal(results[0].decision, 'skip');
  assert.equal(results[0].reason, 'no_anaphor');
  assert.equal(results[0].patch, null, 'adjacency alone must never date a row');
});

test('rows claimed by the merge are reported as merge, not patched', () => {
  const anchor = dated('a', 1000, 'On August 15, 2025, the Board held a meeting.', '2025-08-15');
  const frag = undated('f', 1100, 'Following discussion, the Board (i) noted the CVR value.');
  const { results } = planDeal([anchor, frag], FILING_DATES, { excludeIds: new Set(['f']) });
  assert.equal(results[0].decision, 'merge');
  assert.equal(results[0].patch, null);
});

/* ------------- undated continuation fragments -> the dated survivor -------- */

/** A meeting row for the merge detector. */
function meeting(id, charStart, span, day) {
  return {
    id,
    deal_id: 'deal-1',
    filing_version_id: 'fv-defm',
    action_type: 'board_met',
    occurred_on: day === undefined ? null : day,
    char_start: charStart,
    char_end: charStart + span.length,
    verbatim_span: span,
    row_version: 1,
    superseded_at: null,
    superseded_by_id: null,
  };
}

const SURVIVOR = 'On August 16, 2025, the Board held a meeting at which the Board discussed, among other things,';
const FRAG_I = '(i) the value of the August 16 Party 2 Proposal, which was significantly higher than any other proposal.';
const FRAG_II = '(ii) Party 2’s statements that it was only willing to engage if Metsera entered into exclusivity.';

test('an UNDATED bullet fragment chains into the DATED survivor under includeUndated', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 1, FRAG_I);
  const f2 = meeting('f2', s.char_end + 1 + FRAG_I.length + 2, FRAG_II);
  const rows = [s, f1, f2];

  // Default behaviour is unchanged: undated rows are not even candidates.
  assert.equal(detectMergeGroups(rows).mergeGroups.length, 0);

  const { mergeGroups } = detectMergeGroups(rows, { includeUndated: true });
  assert.equal(mergeGroups.length, 1);
  const g = mergeGroups[0];
  assert.equal(g.survivor.id, 's', 'the DATED row survives and keeps its date');
  assert.equal(g.occurred_on, '2025-08-16');
  assert.deepEqual(g.merged.map((r) => r.id), ['f1', 'f2']);
  assert.deepEqual(g.undatedMerged, ['f1', 'f2']);
  assert.equal(g.charEnd, f2.char_end);
});

test('an undated fragment can never START a chain — no date to inherit', () => {
  const f1 = meeting('f1', 162000, FRAG_I);
  const s = meeting('s', f1.char_end + 1, SURVIVOR, '2025-08-16');
  const { mergeGroups, dayGroups } = detectMergeGroups([f1, s], { includeUndated: true });
  assert.equal(mergeGroups.length, 0, 'a dated row after an undated one is not a continuation of it');
  const breaks = dayGroups[0].chains.flatMap((c) => c.breaks);
  assert.equal(breaks[0].id, 'f1');
  assert.equal(breaks[0].reason, 'undated_no_dated_survivor');
});

test('an undated fragment too far from the survivor does not chain', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 500, FRAG_I);
  const { mergeGroups, dayGroups } = detectMergeGroups([s, f1], { includeUndated: true });
  assert.equal(mergeGroups.length, 0);
  const breaks = dayGroups[0].chains.flatMap((c) => c.breaks);
  assert.equal(breaks[0].reason, 'gap');
});

test('an undated fragment announcing a NEW meeting does not chain', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 1, 'The Board then reconvened to consider the revised terms.');
  const { mergeGroups, dayGroups } = detectMergeGroups([s, f1], { includeUndated: true });
  assert.equal(mergeGroups.length, 0);
  const breaks = dayGroups[0].chains.flatMap((c) => c.breaks);
  assert.equal(breaks[0].reason, 'new_meeting_opener');
});

test('includeUndated still refuses to merge across two dates', () => {
  const a = meeting('a', 162000, SURVIVOR, '2025-08-16');
  const b = meeting('b', a.char_end + 1, 'The Board considered the revised proposal.', '2025-08-17');
  const { mergeGroups, dayGroups } = detectMergeGroups([a, b], { includeUndated: true });
  assert.equal(mergeGroups.length, 0);
  assert.equal(dayGroups[0].chains.flatMap((c) => c.breaks)[0].reason, 'date_change');
});

test('a dated chain, then an undated orphan, then a new dated chain', () => {
  const a = meeting('a', 1000, SURVIVOR, '2025-08-16');
  const b = meeting('b', a.char_end + 1, FRAG_I);
  // far away: breaks, and being undated it cannot head the next chain
  const orphan = meeting('orphan', b.char_end + 5000, FRAG_II);
  const c = meeting('c', orphan.char_end + 5000, SURVIVOR, '2025-08-17');
  const d = meeting('d', c.char_end + 1, FRAG_II);
  const { mergeGroups } = detectMergeGroups([a, b, orphan, c, d], { includeUndated: true });
  assert.deepEqual(mergeGroups.map((g) => g.rows.map((r) => r.id)), [['a', 'b'], ['c', 'd']]);
});

/* ------------------- guards on a widened merge threshold ------------------- */

test('gapRegions returns exactly the text the group does not already cover', () => {
  const rows = [
    { char_start: 1000, char_end: 1100 },
    { char_start: 1300, char_end: 1400 },
  ];
  assert.deepEqual(gapRegions(rows, 1000, 1400), [[1100, 1300]]);
  // nested/overlapping rows leave no gap
  assert.deepEqual(gapRegions([{ char_start: 1000, char_end: 1400 }, { char_start: 1050, char_end: 1200 }], 1000, 1400), []);
});

test('INTRUDER: another live action sitting in the swallowed gap blocks the group', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 250, FRAG_I); // only reachable at a widened threshold
  const intruder = {
    id: 'x',
    deal_id: 'deal-1',
    filing_version_id: 'fv-defm',
    action_type: 'ioi_submitted',
    char_start: s.char_end + 20,
    char_end: s.char_end + 200,
    superseded_at: null,
    superseded_by_id: null,
  };
  const { mergeGroups } = detectMergeGroups([s, f1], { includeUndated: true, maxGap: 300 });
  assert.equal(mergeGroups.length, 1, 'the widened threshold does chain it');
  const g = mergeGroups[0];
  const found = findIntruders({
    rows: g.rows,
    charStart: g.charStart,
    charEnd: g.charEnd,
    filingVersionId: 'fv-defm',
    dealId: 'deal-1',
    liveActions: [s, f1, intruder],
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'x');
  assert.equal(found[0].in_gap, true);
});

test('INTRUDER: a co-extensive twin of a group row is NOT an intruder by default', () => {
  // The extractor mints two actions over the same characters routinely. They
  // already overlap the survivor today; calling them intruders would block
  // every group in the corpus while fixing nothing.
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 1, FRAG_I);
  const twin = { ...meeting('twin', s.char_start, SURVIVOR, '2025-08-16'), action_type: 'advisor_engaged' };
  const g = detectMergeGroups([s, f1], { includeUndated: true }).mergeGroups[0];
  const args = {
    rows: g.rows,
    charStart: g.charStart,
    charEnd: g.charEnd,
    filingVersionId: 'fv-defm',
    dealId: 'deal-1',
    liveActions: [s, f1, twin],
  };
  assert.deepEqual(findIntruders(args), [], 'default gap mode ignores the twin');
  const strict = findIntruders({ ...args, mode: 'any' });
  assert.equal(strict.length, 1, "strict mode reports it, so the cost of that reading is visible");
  assert.equal(strict[0].in_gap, false);
});

test('INTRUDER: actions outside the range, in another filing, or superseded are ignored', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 250, FRAG_I);
  const g = detectMergeGroups([s, f1], { includeUndated: true, maxGap: 300 }).mergeGroups[0];
  const inGap = { char_start: s.char_end + 20, char_end: s.char_end + 200 };
  const cases = [
    { id: 'before', deal_id: 'deal-1', filing_version_id: 'fv-defm', char_start: 100, char_end: 200 },
    { id: 'after', deal_id: 'deal-1', filing_version_id: 'fv-defm', char_start: 999000, char_end: 999100 },
    { id: 'otherfv', deal_id: 'deal-1', filing_version_id: 'fv-defa', ...inGap },
    { id: 'otherdeal', deal_id: 'deal-2', filing_version_id: 'fv-defm', ...inGap },
    { id: 'dead', deal_id: 'deal-1', filing_version_id: 'fv-defm', ...inGap, superseded_at: '2026-01-01T00:00:00Z' },
  ];
  for (const a of cases) {
    const found = findIntruders({
      rows: g.rows,
      charStart: g.charStart,
      charEnd: g.charEnd,
      filingVersionId: 'fv-defm',
      dealId: 'deal-1',
      liveActions: [s, f1, { action_type: 't', superseded_at: null, superseded_by_id: null, ...a }],
    });
    assert.deepEqual(found, [], `should be ignored: ${a.id}`);
  }
});

test('DATELINE: a gap whose text opens a dated occasion blocks the group', () => {
  const s = meeting('s', 1000, SURVIVOR, '2025-08-16');
  const gapText = ' On August 17, 2025, the Board held a further meeting. ';
  const f1 = meeting('f1', s.char_end + gapText.length, FRAG_I);
  const fetched = SURVIVOR + gapText + FRAG_I;
  const dl = gapDateline({ fetched, rows: [s, f1], charStart: s.char_start, charEnd: f1.char_end });
  assert.equal(dl.found, true);
  assert.match(dl.dateline, /^On August 17,/i);
  assert.equal(dl.gapIndex, 0);
});

test('DATELINE: ordinary connective gap text does not block', () => {
  const s = meeting('s', 1000, SURVIVOR, '2025-08-16');
  const gapText = ' including, among other considerations, the following: ';
  const f1 = meeting('f1', s.char_end + gapText.length, FRAG_I);
  const fetched = SURVIVOR + gapText + FRAG_I;
  assert.equal(gapDateline({ fetched, rows: [s, f1], charStart: s.char_start, charEnd: f1.char_end }).found, false);
});

test('DATELINE: a date inside a group row\'s OWN span is that row\'s narration, not a gap', () => {
  // SURVIVOR itself opens "On August 16, 2025, the Board held a meeting…".
  const s = meeting('s', 1000, SURVIVOR, '2025-08-16');
  const f1 = meeting('f1', s.char_end + 1, FRAG_I);
  const fetched = `${SURVIVOR} ${FRAG_I}`;
  assert.equal(
    gapDateline({ fetched, rows: [s, f1], charStart: s.char_start, charEnd: f1.char_end }).found,
    false,
    'the guard must only read the unextracted gaps'
  );
});

test('DATELINE: weekday and year-less datelines are caught too', () => {
  for (const gapText of [
    ' On Tuesday, August 19, the parties met again. ',
    ' On the morning of September 2, 2025, counsel circulated a draft. ',
    ' On September 4, 2025, the Board convened. ',
  ]) {
    const s = meeting('s', 1000, SURVIVOR, '2025-08-16');
    const f1 = meeting('f1', s.char_end + gapText.length, FRAG_I);
    const fetched = SURVIVOR + gapText + FRAG_I;
    assert.equal(
      gapDateline({ fetched, rows: [s, f1], charStart: s.char_start, charEnd: f1.char_end }).found,
      true,
      `expected a dateline in: ${gapText}`
    );
  }
});

test('grouping under includeUndated still never crosses deal, filing or action type', () => {
  const s = meeting('s', 162000, SURVIVOR, '2025-08-16');
  for (const extra of [
    { deal_id: 'deal-2' },
    { filing_version_id: 'fv-other' },
    { action_type: 'special_committee_met' },
  ]) {
    const f = { ...meeting('f', s.char_end + 1, FRAG_I), ...extra };
    assert.equal(
      detectMergeGroups([s, f], { includeUndated: true }).mergeGroups.length,
      0,
      `should not group across ${JSON.stringify(extra)}`
    );
  }
});
