// R1 date resolution unit tests (DATA-MODEL-V2.md §4.2 R1). No DB, no LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolveOccurrences } = require('../lib/resolve/occurrences');

const FV = 'fv-1';
let nextId = 0;
function mention(over) {
  nextId += 1;
  return {
    id: `m-${nextId}`,
    filing_version_id: FV,
    filing_seq: 0,
    char_start: over.char_start,
    char_end: over.char_start + (over.verbatim_span || 'x').length,
    event_type: 'negotiation_meeting',
    date_start: null,
    date_end: null,
    date_expression: null,
    verbatim_span: 'x',
    hallucination_check_passed: true,
    unverified_reason: null,
    actors: [{ actor_id: 'a-board', role: 'target', name: 'Board' }],
    ...over,
  };
}

function paras(bounds) {
  return bounds.map(([s, e], i) => ({
    filing_version_id: FV,
    para_index: i,
    char_start: s,
    char_end: e,
  }));
}

function occFor(result, m) {
  return result.occurrences.find((o) => o.primary_mention.id === m.id);
}

test('R1 step 1: stated date resolves as stated_in_span', () => {
  const m = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2015-10-05',
    date_end: '2015-10-05',
    verbatim_span: 'On October 5, 2015, the Dyax board of directors held a meeting.',
  });
  const res = resolveOccurrences({ mentions: [m], paragraphs: paras([[0, 100]]) });
  const occ = occFor(res, m);
  assert.strictEqual(occ.date_kind, 'stated');
  assert.strictEqual(occ.date_start, '2015-10-05');
  assert.strictEqual(occ.resolution.method, 'stated_in_span');
});

test('R1 step 2: undated mention in the same paragraph as a dated meeting inherits its date', () => {
  const meeting = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2015-10-05',
    date_end: '2015-10-05',
    verbatim_span: 'On October 5, 2015, the Dyax board of directors held a meeting to review the process.',
  });
  const sub = mention({
    char_start: 90,
    event_type: 'legal_counsel_engaged',
    verbatim_span:
      'Representatives of Locke Lord reviewed with the directors their fiduciary duties in connection with the evaluation of the proposal.',
    actors: [{ actor_id: 'a-ll', role: 'target_legal_counsel', name: 'Locke Lord' }],
  });
  const res = resolveOccurrences({ mentions: [meeting, sub], paragraphs: paras([[0, 300]]) });
  const occ = occFor(res, sub);
  assert.strictEqual(occ.date_kind, 'contained');
  assert.strictEqual(occ.date_start, '2015-10-05');
  assert.strictEqual(occ.resolution.method, 'contained_in_dated_occasion');
  assert.strictEqual(occ.resolution.anchor_before_mention_id, meeting.id);
  // Invariant §5.2: the assigned date is the anchor's own guard-verified date.
  assert.ok(meeting.verbatim_span.includes('October 5, 2015'));
});

test('R1 step 2: discourse cue pulls the date from the previous paragraph occasion', () => {
  const meeting = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2025-09-21',
    date_end: '2025-09-21',
    verbatim_span: 'On September 21, 2025, the Metsera board convened a special meeting.',
  });
  const sub = mention({
    char_start: 210,
    event_type: 'fairness_opinion_delivered',
    verbatim_span:
      'At this meeting, representatives of the financial advisor rendered an oral opinion to the board as to the fairness of the consideration.',
    actors: [{ actor_id: 'a-fa', role: 'target_financial_advisor', name: 'Advisor' }],
  });
  const res = resolveOccurrences({
    mentions: [meeting, sub],
    paragraphs: paras([[0, 200], [200, 500]]),
  });
  const occ = occFor(res, sub);
  assert.strictEqual(occ.date_kind, 'contained');
  assert.strictEqual(occ.date_start, '2025-09-21');
  assert.strictEqual(occ.resolution.anchor_before_mention_id, meeting.id);
});

test('R1 step 2: ambiguous paragraph (two distinct dates) falls through to interval', () => {
  const a = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2024-03-01',
    date_end: '2024-03-01',
    verbatim_span: 'On March 1, 2024, the board met.',
  });
  const b = mention({
    char_start: 40,
    event_type: 'board_meeting',
    date_start: '2024-03-08',
    date_end: '2024-03-08',
    verbatim_span: 'On March 8, 2024, the board met again.',
  });
  const sub = mention({
    char_start: 85,
    verbatim_span: 'The parties discussed diligence matters with representatives of the Board present.',
  });
  const later = mention({
    char_start: 320,
    event_type: 'board_meeting',
    date_start: '2024-03-20',
    date_end: '2024-03-20',
    verbatim_span: 'On March 20, 2024, the board reconvened.',
  });
  const res = resolveOccurrences({
    mentions: [a, b, sub, later],
    paragraphs: paras([[0, 300], [300, 500]]),
  });
  const occ = occFor(res, sub);
  assert.strictEqual(occ.date_kind, 'interval');
  assert.strictEqual(occ.date_start, '2024-03-08'); // nearest preceding dated
  assert.strictEqual(occ.date_end, '2024-03-20');
  assert.strictEqual(occ.resolution.method, 'narrative_interval');
});

test('R1 step 3: narrative interval bounds by nearest dated occurrences, never a point', () => {
  const before = mention({
    char_start: 0,
    event_type: 'nda_signed',
    date_start: '2024-05-02',
    date_end: '2024-05-02',
    verbatim_span: 'On May 2, 2024, the parties entered into a confidentiality agreement.',
  });
  const undated = mention({
    char_start: 300,
    event_type: 'management_projections_delivered',
    verbatim_span: 'Management of the Company provided updated financial projections to the Board.',
  });
  const after = mention({
    char_start: 600,
    event_type: 'board_meeting',
    date_start: '2024-05-20',
    date_end: '2024-05-20',
    verbatim_span: 'On May 20, 2024, the board of directors held a meeting.',
  });
  const res = resolveOccurrences({
    mentions: [before, undated, after],
    paragraphs: paras([[0, 200], [250, 450], [550, 700]]),
  });
  const occ = occFor(res, undated);
  assert.strictEqual(occ.date_kind, 'interval');
  assert.strictEqual(occ.date_start, '2024-05-02');
  assert.strictEqual(occ.date_end, '2024-05-20');
  assert.strictEqual(occ.resolution.method, 'narrative_interval');
  assert.strictEqual(occ.resolution.anchor_before_mention_id, before.id);
  assert.strictEqual(occ.resolution.anchor_after_mention_id, after.id);
});

test('R1 step 5: no bounds -> unresolved with no fabricated date', () => {
  const only = mention({
    char_start: 0,
    verbatim_span: 'Representatives of the parties discussed a possible transaction with the Board.',
  });
  const res = resolveOccurrences({ mentions: [only], paragraphs: paras([[0, 200]]) });
  const occ = occFor(res, only);
  assert.strictEqual(occ.date_kind, 'unresolved');
  assert.strictEqual(occ.date_start, null);
  assert.strictEqual(occ.resolution, null);
});

test('R1: a guard-failed date (date_not_in_span) is never used as a stated date', () => {
  const bad = mention({
    char_start: 0,
    date_start: '2024-07-04',
    date_end: '2024-07-04',
    hallucination_check_passed: false,
    unverified_reason: 'date_not_in_span',
    verbatim_span: 'The parties held a discussion regarding exclusivity with the Board.',
  });
  const res = resolveOccurrences({ mentions: [bad], paragraphs: paras([[0, 200]]) });
  const occ = occFor(res, bad);
  assert.strictEqual(occ.date_kind, 'unresolved');
});

test('R1 assist hook: same-occasion confirmation inherits the anchor date, marked assisted', () => {
  const meeting = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2024-06-10',
    date_end: '2024-06-10',
    verbatim_span: 'On June 10, 2024, the board of directors convened.',
  });
  const sub = mention({
    char_start: 210,
    event_type: 'management_projections_delivered',
    verbatim_span: 'Management presented the updated long-range plan to the Board.',
  });
  const assist = { sameOccasion: (m, anchor) => anchor.id === meeting.id };
  const res = resolveOccurrences({
    mentions: [meeting, sub],
    paragraphs: paras([[0, 200], [200, 400]]),
    assist,
  });
  const occ = occFor(res, sub);
  assert.strictEqual(occ.date_kind, 'contained');
  assert.strictEqual(occ.date_start, '2024-06-10');
  assert.match(occ.resolution.note, /assisted\+verified/);
});
