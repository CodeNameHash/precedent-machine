// WP-V5-013c — the shared missing-value semantics module (II.9 binding:
// fill-rate MISSING vs NOT_APPLICABLE; null NEVER coerced to zero; numeric
// comparison over null returns unknown, never false). No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const sem = require('../../lib/stats-semantics');

test('fill-rate boundaries are exact: 0.8 ⇒ MISSING, just under stays unknown; <0.2 ⇒ NOT_APPLICABLE, 0.2 exactly stays unknown', () => {
  assert.equal(sem.classifyNull(null, 0.8), sem.MISSING);
  assert.equal(sem.classifyNull(null, 0.9), sem.MISSING);
  assert.equal(sem.classifyNull(null, 1), sem.MISSING);
  assert.equal(sem.classifyNull(null, 0.7999), sem.UNKNOWN);
  assert.equal(sem.classifyNull(null, 0.19), sem.NOT_APPLICABLE);
  assert.equal(sem.classifyNull(null, 0), sem.NOT_APPLICABLE);
  assert.equal(sem.classifyNull(null, 0.2), sem.UNKNOWN); // strictly < 0.2
  assert.equal(sem.classifyNull(null, 0.5), sem.UNKNOWN); // mid-band unspecified by II.9 ⇒ unknown, routed to coverage
  assert.equal(sem.classifyNull(null, null), sem.UNKNOWN); // no peers ≠ 0% fill
});

test('a real value is PRESENT regardless of peers — including 0 and false', () => {
  assert.equal(sem.classifyNull(42, 0), sem.PRESENT);
  assert.equal(sem.classifyNull(0, 0.9), sem.PRESENT);
  assert.equal(sem.classifyNull(false, 0.9), sem.PRESENT);
  assert.equal(sem.classifyNull(undefined, 0.9), sem.MISSING);
  assert.equal(sem.classifyNull(NaN, 0.9), sem.MISSING); // NaN is an absence, not a number
});

test('fillRate: non-null share; empty list ⇒ null, never zero', () => {
  assert.equal(sem.fillRate([1, null, 3, undefined]), 0.5);
  assert.equal(sem.fillRate([null, null]), 0);
  assert.equal(sem.fillRate([]), null);
  assert.equal(sem.fillRate([0, false, '']), 1); // real values, even falsy ones
});

test('null is NEVER coerced to zero in numeric predicates: comparisons over null return unknown, not false', () => {
  for (const op of ['eq', 'ne', 'lt', 'lte', 'gt', 'gte']) {
    assert.equal(sem.numericCompare(op, null, 5), sem.UNKNOWN, `${op}(null, 5)`);
    assert.equal(sem.numericCompare(op, 5, null), sem.UNKNOWN, `${op}(5, null)`);
    assert.equal(sem.numericCompare(op, undefined, 0), sem.UNKNOWN);
    assert.equal(sem.numericCompare(op, NaN, 1), sem.UNKNOWN);
    assert.notEqual(sem.numericCompare(op, null, 0), false, `${op}(null, 0) must not be false`);
    assert.notEqual(sem.numericCompare(op, null, 0), true, `${op}(null, 0) must not be true`);
  }
  // the exact bug this prevents: null > 0 is false in JS (null → 0)
  assert.equal(sem.numericCompare('gt', null, 0), sem.UNKNOWN);
  assert.equal(sem.numericCompare('eq', null, 0), sem.UNKNOWN); // null never EQUALS zero either
  // real comparisons still work, including on 0
  assert.equal(sem.numericCompare('gt', 3, 2), true);
  assert.equal(sem.numericCompare('lte', 0, 0), true);
  assert.equal(sem.numericCompare('lt', 5, 2), false);
});

test('wrapNumericPredicate short-circuits nullish args to unknown before JS coercion can bite', () => {
  const gtZero = sem.wrapNumericPredicate((x) => x > 0);
  assert.equal(gtZero(5), true);
  assert.equal(gtZero(-1), false);
  assert.equal(gtZero(null), sem.UNKNOWN); // raw (null > 0) === false — the wrapper must intercept
  assert.equal(gtZero(undefined), sem.UNKNOWN);
  assert.equal(gtZero(NaN), sem.UNKNOWN);
  const between = sem.wrapNumericPredicate((x, lo, hi) => x >= lo && x <= hi);
  assert.equal(between(5, 1, 10), true);
  assert.equal(between(5, null, 10), sem.UNKNOWN);
});

test('three-valued conjunction: false dominates, then unknown', () => {
  assert.equal(sem.and3([true, true]), true);
  assert.equal(sem.and3([true, sem.UNKNOWN]), sem.UNKNOWN);
  assert.equal(sem.and3([false, sem.UNKNOWN]), false);
  assert.equal(sem.and3([]), true);
});

test('duration normalization to days reads the registry; calendar-dependent units return null-with-reason, never a guessed factor', () => {
  assert.deepEqual(sem.normalizeDurationToDays(45, 'days'), { value: 45, unit: 'days' });
  assert.deepEqual(sem.normalizeDurationToDays(2, 'months'), { value: 60, unit: 'days' });
  assert.deepEqual(sem.normalizeDurationToDays(1, 'years'), { value: 365, unit: 'days' });
  const bd = sem.normalizeDurationToDays(4, 'business_days');
  assert.equal(bd.value, null);
  assert.equal(bd.reason, 'calendar_dependent_unit');
  const nul = sem.normalizeDurationToDays(null, 'days');
  assert.equal(nul.value, null);
  assert.equal(nul.reason, 'null_input');
  assert.throws(() => sem.normalizeDurationToDays(1, 'fortnights'), /not in the term-value-schemas registry/);
});

test('governed pct-of-equity ratio: usd needs equity value or classifies null-with-reason (never zero)', () => {
  assert.deepEqual(sem.normalizeToPctOfEquity(3.25, 'pct_of_equity', null), { value: 3.25, unit: 'pct_of_equity' });
  assert.deepEqual(sem.normalizeToPctOfEquity(2.42e8, 'usd', 1e10), { value: 2.42, unit: 'pct_of_equity' });
  const missing = sem.normalizeToPctOfEquity(2.42e8, 'usd', null);
  assert.equal(missing.value, null);
  assert.equal(missing.reason, 'missing_equity_value');
  const nul = sem.normalizeToPctOfEquity(null, 'usd', 1e10);
  assert.equal(nul.value, null);
  assert.equal(nul.reason, 'null_input');
});

test('registry units are loaded from term-value-schemas.json (single dialect)', () => {
  const units = sem.registryUnits();
  for (const u of ['usd', 'usd_per_share', 'days', 'pct_of_equity', 'ratio', 'pct_ownership', 'business_days']) {
    assert.ok(units.has(u), `registry missing unit ${u}`);
  }
  assert.ok(!units.has('weeks'), 'weeks is not a registry unit (F14: normalized to days at write time)');
});
