'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {priceUnitLabel} = require('../lib/storylines/price-unit-label');

test('ordinary and common share display labels use one form without changing amounts', () => {
  for (const text of ['$132 per ITI common share', '$132 per common share', '$132 per share of ITI’s common stock']) {
    assert.equal(priceUnitLabel(text), '$132 per share');
  }
  assert.equal(priceUnitLabel('Up to $20 per ordinary share'), 'Up to $20 per share');
  assert.equal(priceUnitLabel('$126.50'), '$126.50');
});

test('display formatting retains distinct security classes and does not create a price basis', () => {
  for (const text of ['$10 per Class A common share', '$20 per preferred share', '$30 per ADS', '$40 per Buyer share']) {
    assert.equal(priceUnitLabel(text), text);
  }
  assert.equal(priceUnitLabel(null), null);
});
