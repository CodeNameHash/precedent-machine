// WP-V5-015 — the III.0 three-valued interval algebra, enumerated.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  interval, evaluateGap, evaluateTuple, notLaterThan, MATCH, POSSIBLE, NO,
} = require('../../lib/query-exec/intervals');

test('firm dates satisfying min_days under every assignment => MATCH', () => {
  const dormant = interval('2019-03-01', '2019-03-01');
  const resumed = interval('2019-06-15', '2019-06-15');
  assert.equal(evaluateGap(dormant, resumed, { min_days: 60 }), MATCH);
});

test('fuzzy bounds satisfying for some but not all assignments => POSSIBLE', () => {
  // worst case 2020-03-10 - 2020-01-31 = 39 (<60); best case 75 (>=60)
  const dormant = interval('2020-01-05', '2020-01-31');
  const resumed = interval('2020-03-10', '2020-03-20');
  assert.equal(evaluateGap(dormant, resumed, { min_days: 60 }), POSSIBLE);
});

test('firm dates failing under every assignment => NO', () => {
  const dormant = interval('2021-05-01', '2021-05-01');
  const resumed = interval('2021-06-10', '2021-06-10');
  assert.equal(evaluateGap(dormant, resumed, { min_days: 60 }), NO);
});

test('an unresolved date is always POSSIBLE, never MATCH', () => {
  const dormant = interval('2021-05-01', '2021-05-01');
  const unresolved = interval(null, null);
  assert.equal(evaluateGap(dormant, unresolved, { min_days: 60 }), POSSIBLE);
  assert.equal(evaluateGap(unresolved, dormant, { min_days: 60 }), POSSIBLE);
  assert.equal(interval(null, null).unresolved, true);
});

test('max_days uses later.hi - earlier.lo for the all-assignments test', () => {
  const a = interval('2020-01-01', '2020-01-10');
  const b = interval('2020-01-15', '2020-01-20');
  // max separation 19, min separation 5
  assert.equal(evaluateGap(a, b, { max_days: 30 }), MATCH);
  assert.equal(evaluateGap(a, b, { max_days: 10 }), POSSIBLE);
  assert.equal(evaluateGap(a, b, { max_days: 3 }), NO);
});

test('min and max together conjoin three-valued', () => {
  const a = interval('2020-01-01', '2020-01-01');
  const b = interval('2020-02-01', '2020-02-10');
  assert.equal(evaluateGap(a, b, { min_days: 20, max_days: 60 }), MATCH);
  assert.equal(evaluateGap(a, b, { min_days: 35, max_days: 60 }), POSSIBLE);
  assert.equal(evaluateGap(a, b, { min_days: 100 }), NO);
});

test('an out-of-order tuple fails the implicit ordering constraint', () => {
  const bound = [
    { interval: interval('2020-05-01', '2020-05-01') },
    { interval: interval('2020-01-01', '2020-01-01') },
  ];
  assert.equal(evaluateTuple(bound, []).verdict, NO);
});

test('implicit ordering is reported as a gap result and marked implicit', () => {
  const bound = [
    { interval: interval('2020-01-01', '2020-01-01') },
    { interval: interval('2020-05-01', '2020-05-01') },
  ];
  const r = evaluateTuple(bound, [{ between: [0, 1], min_days: 30 }]);
  assert.equal(r.verdict, MATCH);
  assert.equal(r.gap_results.length, 2);
  assert.equal(r.gap_results.filter((g) => g.implicit).length, 1);
});

test('notLaterThan is three-valued', () => {
  assert.equal(notLaterThan(interval('2020-01-01', '2020-01-01'), interval('2020-02-01', '2020-02-01')), true);
  assert.equal(notLaterThan(interval('2020-03-01', '2020-03-01'), interval('2020-02-01', '2020-02-01')), false);
  assert.equal(notLaterThan(interval('2020-01-01', '2020-03-01'), interval('2020-02-01', '2020-02-15')), 'unknown');
});
