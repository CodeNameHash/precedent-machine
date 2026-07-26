// lib/ui/format.js — Ben 2026-07-26: "$62.2" is not a price. Every dollar
// figure the Merger Brief renders goes through usd() at two decimal places.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { usd, usdDelta, usdMillions, pct, days, DASH } = require('../../lib/ui/format');

test('usd: two decimal places, always', () => {
  assert.equal(usd(62.2), '$62.20');
  assert.equal(usd(65.6), '$65.60');
  assert.equal(usd(21.13), '$21.13');
  assert.equal(usd(30), '$30.00');
  assert.equal(usd(20.65), '$20.65');
  assert.equal(usd(0), '$0.00');
});

test('usd: thousands separators, and strings pass through prefixed but unreformatted', () => {
  assert.equal(usd(1234.5), '$1,234.50');
  // the legacy export carries enterprise value as a magnitude string ("7B") —
  // we do not guess its scale, we only prefix it
  assert.equal(usd('7B'), '$7B');
});

test('usd: absent values render the dash, never a zero', () => {
  assert.equal(usd(null), DASH);
  assert.equal(usd(undefined), DASH);
  assert.equal(usd(''), DASH);
  assert.equal(usd(Number.NaN), DASH);
  assert.equal(usd(null, { dash: 'n/a' }), 'n/a');
});

test('usdDelta: signed, two decimal places', () => {
  assert.equal(usdDelta(2.5), '+2.50');
  assert.equal(usdDelta(18.38), '+18.38');
  assert.equal(usdDelta(-6.5), '-6.50');
  assert.equal(usdDelta(null), DASH);
});

test('usdMillions: whole millions stay whole, fractions get 2 dp', () => {
  assert.equal(usdMillions(252), '$252M');
  assert.equal(usdMillions(252.5), '$252.50M');
  assert.equal(usdMillions(null), DASH);
});

test('pct: at most one decimal', () => {
  assert.equal(pct(210.5), '210.5%');
  assert.equal(pct(3.7), '3.7%');
  assert.equal(pct(4), '4%');
  assert.equal(pct(3.74), '3.7%');
  assert.equal(pct(null), DASH);
});

test('days: carries its unit and pluralises', () => {
  assert.equal(days(197), '197 days');
  assert.equal(days(1), '1 day');
  assert.equal(days(1234), '1,234 days');
  assert.equal(days(null), DASH);
});
