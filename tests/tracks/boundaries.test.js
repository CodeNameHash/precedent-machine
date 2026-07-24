// WP-V5-012 — three-valued boundary computation from each date_kind (II.4:
// boundaries carry date ranges, not points; certainty {firm|fuzzy|open};
// unresolved boundaries are never guessed) + the date-sanity invariants.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  boundsOf,
  worstCertainty,
  sortActions,
  loadPhaseTransitions,
  planTracks,
} = require('../../lib/resolve/tracks');

const table = loadPhaseTransitions();

const BILATERAL = [
  { party_id: 'p-b', role: 'actor', side: 'bidder', cardinality: 1 },
  { party_id: 'p-t', role: 'counterparty', side: 'target', cardinality: 1 },
];

test('boundsOf: stated -> point date, firm', () => {
  assert.deepStrictEqual(
    boundsOf({ date_kind: 'stated', occurred_on: '2025-06-10' }),
    { lo: '2025-06-10', hi: '2025-06-10', certainty: 'firm' }
  );
});

test('boundsOf: contained -> the containing occasion’s date, firm', () => {
  assert.deepStrictEqual(
    boundsOf({ date_kind: 'contained', occurred_on: '2025-06-11' }),
    { lo: '2025-06-11', hi: '2025-06-11', certainty: 'firm' }
  );
});

test('boundsOf: interval -> [lo, hi], fuzzy', () => {
  assert.deepStrictEqual(
    boundsOf({ date_kind: 'interval', date_lo: '2017-01-01', date_hi: '2017-01-31' }),
    { lo: '2017-01-01', hi: '2017-01-31', certainty: 'fuzzy' }
  );
});

test('boundsOf: unresolved -> null bounds, open (never guessed)', () => {
  assert.deepStrictEqual(boundsOf({ date_kind: 'unresolved' }), { lo: null, hi: null, certainty: 'open' });
  // a stated kind without a date degrades to open rather than inventing one
  assert.deepStrictEqual(boundsOf({ date_kind: 'stated' }), { lo: null, hi: null, certainty: 'open' });
});

test('worstCertainty is conservative (firm < fuzzy < open)', () => {
  assert.strictEqual(worstCertainty('firm', 'firm'), 'firm');
  assert.strictEqual(worstCertainty('firm', 'fuzzy'), 'fuzzy');
  assert.strictEqual(worstCertainty('fuzzy', 'open'), 'open');
  assert.strictEqual(worstCertainty('open', 'firm'), 'open');
});

test('sortActions: unresolved rows sort last; input order is a stable tie-break', () => {
  const acts = [
    { id: 'u', date_kind: 'unresolved' },
    { id: 'b', date_kind: 'stated', occurred_on: '2025-02-01' },
    { id: 'a', date_kind: 'stated', occurred_on: '2025-01-01' },
    { id: 'b2', date_kind: 'stated', occurred_on: '2025-02-01' },
    { id: 'i', date_kind: 'interval', date_lo: '2025-01-15', date_hi: '2025-01-20' },
  ];
  assert.deepStrictEqual(sortActions(acts).map((a) => a.id), ['a', 'i', 'b', 'b2', 'u']);
});

test('phase interval certainty is the worst of its boundary anchors', () => {
  const actions = [
    { id: 'a1', action_type: 'approach_made', attrs: {}, date_kind: 'interval', date_lo: '2025-01-01', date_hi: '2025-01-31', participants: BILATERAL },
    { id: 'a2', action_type: 'ioi_submitted', attrs: {}, date_kind: 'stated', occurred_on: '2025-03-01', participants: BILATERAL },
    { id: 'a3', action_type: 'discussions_paused', attrs: {}, date_kind: 'unresolved', participants: BILATERAL },
  ];
  const plan = planTracks('d', actions, table);
  const phases = plan.trackPhases;
  // contacted: fuzzy start (interval) x firm end -> fuzzy
  assert.deepStrictEqual(
    phases[0],
    { track_key: 'party:p-b', phase: 'contacted', round: null, start_action_id: 'a1', end_action_id: 'a2', start_lo: '2025-01-01', start_hi: '2025-01-31', end_lo: '2025-03-01', end_hi: '2025-03-01', certainty: 'fuzzy' }
  );
  // bidding: firm start x unresolved end -> open, with null end bounds
  assert.deepStrictEqual(
    phases[1],
    { track_key: 'party:p-b', phase: 'bidding', round: 1, start_action_id: 'a2', end_action_id: 'a3', start_lo: '2025-03-01', start_hi: '2025-03-01', end_lo: null, end_hi: null, certainty: 'open' }
  );
  // dormant: unresolved start, open-ended -> open
  assert.deepStrictEqual(
    phases[2],
    { track_key: 'party:p-b', phase: 'dormant', round: null, start_action_id: 'a3', end_action_id: null, start_lo: null, start_hi: null, end_lo: null, end_hi: null, certainty: 'open' }
  );
});

test('date-sanity: an inverted interval is suppressed, never emitted (no start_lo > end_hi)', () => {
  // The interval-dated opener sorts by its lo (Jan 15) but its hi (Mar 31)
  // exceeds the closer's date (Feb 01) — builder must not emit inverted rows;
  // here start_lo (01-15) <= end_hi (02-01) so bounds survive, but a truly
  // inverted pair (start_lo > end_hi) is dropped to open.
  const actions = [
    { id: 'x1', action_type: 'approach_made', attrs: {}, date_kind: 'stated', occurred_on: '2025-03-10', participants: BILATERAL },
    // closing action carries an EARLIER stated date than the opener (out-of-
    // order narration with equal sort anchors is the only way in; force it
    // via identical occurred_on sort keys is impossible with stated dates, so
    // simulate with an interval whose hi precedes the opener's lo).
    { id: 'x2', action_type: 'discussions_paused', attrs: {}, date_kind: 'interval', date_lo: '2025-03-11', date_hi: '2025-03-12', participants: BILATERAL },
  ];
  const ok = planTracks('d', actions, table);
  for (const p of ok.trackPhases) {
    if (p.start_lo && p.end_hi) assert.ok(p.start_lo <= p.end_hi, `inverted interval emitted: ${JSON.stringify(p)}`);
  }
  // adversarial: opener interval lo AFTER the closer's hi (mis-resolved dates)
  const bad = planTracks('d', [
    { id: 'y1', action_type: 'approach_made', attrs: {}, date_kind: 'interval', date_lo: '2025-05-20', date_hi: '2025-05-30', participants: BILATERAL },
    { id: 'y2', action_type: 'discussions_paused', attrs: {}, date_kind: 'interval', date_lo: '2025-05-21', date_hi: '2025-05-19', participants: BILATERAL },
  ], table);
  for (const p of bad.trackPhases) {
    if (p.start_lo && p.end_hi) assert.ok(p.start_lo <= p.end_hi, `inverted interval emitted: ${JSON.stringify(p)}`);
  }
});
