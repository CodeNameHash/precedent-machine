// Fixture tests for the board-continuation detector (lib/enrich/board-merge.js).
// Offline: pure functions only, no DB and no storage reads.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  detectMergeGroups,
  verifyMergedSpan,
  newMeetingOpener,
  isCandidate,
  MAX_GAP,
} = require('../../lib/enrich/board-merge');

/** Minimal ledger row. char_end defaults to char_start + span length. */
function row(id, charStart, span, extra = {}) {
  return {
    id,
    deal_id: 'deal-1',
    filing_version_id: 'fv-1',
    occurred_on: '2025-01-23',
    action_type: 'board_met',
    char_start: charStart,
    char_end: charStart + span.length,
    verbatim_span: span,
    row_version: 1,
    superseded_at: null,
    superseded_by_id: null,
    ...extra,
  };
}

// The live Metsera case this pass was built for.
const MET_A = 'Later on January 23, 2025, the Board held a meeting at which members of Metsera management were present and discussed the Party 1 proposal.';
const MET_B = 'Following discussion, the Board determined to inform Party 1 that the January 23 Party 1 proposal was insufficient.';

test('adjacent continuation paragraphs chain into one merge group', () => {
  const a = row('a', 146058, MET_A);
  const b = row('b', a.char_end + 1, MET_B);
  const { mergeGroups } = detectMergeGroups([a, b]);
  assert.equal(mergeGroups.length, 1);
  const g = mergeGroups[0];
  assert.equal(g.survivor.id, 'a', 'survivor is the lowest char_start');
  assert.deepEqual(g.merged.map((r) => r.id), ['b']);
  assert.equal(g.charStart, a.char_start);
  assert.equal(g.charEnd, b.char_end);
});

test('a later row announcing a NEW meeting does not chain', () => {
  const a = row('a', 1000, MET_A);
  const b = row('b', a.char_end + 1, 'Later that day, the Board held a meeting to consider the revised proposal.');
  const { mergeGroups, dayGroups } = detectMergeGroups([a, b]);
  assert.equal(mergeGroups.length, 0, 'a second convening is a second action, not a continuation');
  const breaks = dayGroups[0].chains.flatMap((c) => c.breaks);
  assert.equal(breaks.length, 1);
  assert.equal(breaks[0].id, 'b');
  assert.equal(breaks[0].reason, 'new_meeting_opener');
});

test('the SURVIVOR\'s own opener is irrelevant — only the later row is tested', () => {
  // MET_A itself says "the Board held a meeting"; it must still be a survivor.
  const a = row('a', 1000, MET_A);
  const b = row('b', a.char_end + 1, MET_B);
  const { mergeGroups } = detectMergeGroups([a, b]);
  assert.equal(mergeGroups.length, 1);
  assert.equal(mergeGroups[0].survivor.id, 'a');
});

test('other new-meeting phrasings block chaining', () => {
  for (const phrase of [
    'The Board convened a meeting later that afternoon.',
    'The directors then held another meeting.',
    'At a second meeting, the Board considered the revised terms.',
    'The Board met again that evening.',
    'The Board reconvened after the advisors withdrew.',
  ]) {
    assert.ok(newMeetingOpener(phrase), `expected an opener match in: ${phrase}`);
    const a = row('a', 1000, MET_A);
    const b = row('b', a.char_end + 1, phrase);
    assert.equal(detectMergeGroups([a, b]).mergeGroups.length, 0, `should not chain: ${phrase}`);
  }
});

test('continuation prose that merely mentions "the meeting" still chains', () => {
  const a = row('a', 1000, MET_A);
  const b = row('b', a.char_end + 1, 'During the meeting, representatives of Goldman Sachs reviewed the preliminary financial analyses.');
  assert.equal(newMeetingOpener(b.verbatim_span), null);
  assert.equal(detectMergeGroups([a, b]).mergeGroups.length, 1);
});

test('a gap wider than the threshold does not chain', () => {
  const a = row('a', 1000, MET_A);
  const b = row('b', a.char_end + MAX_GAP + 1, MET_B);
  const { mergeGroups, dayGroups } = detectMergeGroups([a, b]);
  assert.equal(mergeGroups.length, 0);
  const breaks = dayGroups[0].chains.flatMap((c) => c.breaks);
  assert.equal(breaks[0].reason, 'gap');
  // exactly at the threshold it DOES chain
  const c = row('c', a.char_end + MAX_GAP, MET_B);
  assert.equal(detectMergeGroups([a, c]).mergeGroups.length, 1);
});

test('nested and overlapping rows chain', () => {
  const a = row('a', 1000, MET_A);
  const nested = { ...row('b', 1020, 'the Board held'), char_end: 1060 };
  nested.verbatim_span = 'discussed the Party 1 proposal at length';
  const overlapping = { ...row('c', a.char_end - 20, MET_B), char_end: a.char_end - 20 + MET_B.length };
  const { mergeGroups } = detectMergeGroups([a, nested, overlapping]);
  assert.equal(mergeGroups.length, 1);
  assert.deepEqual(mergeGroups[0].rows.map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(mergeGroups[0].charEnd, Math.max(a.char_end, nested.char_end, overlapping.char_end));
});

test('a blocked row starts a NEW chain rather than ending the day-group', () => {
  const a = row('a', 1000, MET_A);
  const b = row('b', a.char_end + 1, MET_B);
  const c = row('c', b.char_end + 1, 'Later that day, the Board held a meeting to review the revised proposal.');
  const d = row('d', c.char_end + 1, 'Following further discussion, the Board authorized management to proceed.');
  const { mergeGroups } = detectMergeGroups([a, b, c, d]);
  assert.equal(mergeGroups.length, 2, 'two meetings, two merge groups');
  assert.deepEqual(mergeGroups.map((g) => g.rows.map((r) => r.id)), [['a', 'b'], ['c', 'd']]);
});

test('grouping never crosses deal, filing version, date or action type', () => {
  const a = row('a', 1000, MET_A);
  const cases = [
    { deal_id: 'deal-2' },
    { filing_version_id: 'fv-2' },
    { occurred_on: '2025-01-24' },
    { action_type: 'special_committee_met' },
  ];
  for (const extra of cases) {
    const b = row('b', a.char_end + 1, MET_B, extra);
    assert.equal(detectMergeGroups([a, b]).mergeGroups.length, 0, `should not group across ${JSON.stringify(extra)}`);
  }
});

test('superseded, undated and non-meeting rows are not candidates', () => {
  const a = row('a', 1000, MET_A);
  for (const extra of [
    { superseded_at: '2026-01-01T00:00:00Z' },
    { superseded_by_id: 'x' },
    { occurred_on: null },
    { action_type: 'approach_made' },
  ]) {
    const b = row('b', a.char_end + 1, MET_B, extra);
    assert.equal(isCandidate(b), false, `should not be a candidate: ${JSON.stringify(extra)}`);
    assert.equal(detectMergeGroups([a, b]).mergeGroups.length, 0);
  }
});

test('a single row is never a merge group', () => {
  assert.equal(detectMergeGroups([row('a', 1000, MET_A)]).mergeGroups.length, 0);
});

/* ------------------------- span integrity verifier ------------------------ */

test('verifyMergedSpan accepts filing text that opens and closes with the stored spans', () => {
  const fetched = `${MET_A} ${MET_B}`;
  const v = verifyMergedSpan({ fetched, survivorSpan: MET_A, lastSpan: MET_B });
  assert.equal(v.ok, true);
  assert.equal(v.mode, 'exact');
  assert.equal(v.span, fetched);
});

test('verifyMergedSpan falls back to the spans\' own whitespace normalization', () => {
  // The stored spans are whitespace-collapsed (lineage.sanitizeQuote); the
  // filing text may carry the original line break INSIDE a span, which defeats
  // an exact startsWith/endsWith but is not a location failure.
  const rawA = MET_A.replace('the Board held', 'the Board\n   held');
  const rawB = MET_B.replace('Party 1 that', 'Party 1\nthat');
  const fetched = `${rawA}\n\n   ${rawB}`;
  const v = verifyMergedSpan({ fetched, survivorSpan: MET_A, lastSpan: MET_B });
  assert.equal(v.ok, true);
  assert.equal(v.mode, 'normalized');
  assert.equal(v.span, `${MET_A} ${MET_B}`, 'the written span is the fetched filing text, normalized — not a concatenation');
});

test('verifyMergedSpan SKIPS a range that does not open with the survivor span', () => {
  const v = verifyMergedSpan({ fetched: `xx ${MET_A} ${MET_B}`, survivorSpan: MET_A, lastSpan: MET_B });
  assert.equal(v.ok, false);
  assert.equal(v.span, null);
  assert.match(v.reason, /OPEN/);
});

test('verifyMergedSpan SKIPS a range that does not close with the last span', () => {
  const v = verifyMergedSpan({ fetched: `${MET_A} ${MET_B} and then something else`, survivorSpan: MET_A, lastSpan: MET_B });
  assert.equal(v.ok, false);
  assert.equal(v.span, null);
  assert.match(v.reason, /CLOSE/);
});

test('verifyMergedSpan SKIPS an empty ranged read', () => {
  const v = verifyMergedSpan({ fetched: '', survivorSpan: MET_A, lastSpan: MET_B });
  assert.equal(v.ok, false);
  assert.match(v.reason, /no text/);
});
