'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { compareRows, premiumLabels, advisorLabels } = require('../lib/research/compare-seed');

test('premium cohorts preserve bids, zeroes, benchmark, advisor side and missing denominators', () => {
  const [unaffected, oneDay] = premiumLabels;
  const [target, buyer] = advisorLabels;
  const field = (value, status = 'reported') => ({ value, status });
  const sample = [
    { id: 'a', target: 'Same', buyer: 'Buyer A', announced: '2020-03-01', status: 'Closed',
      fields: { [unaffected]: field('0%'), [oneDay]: field('-3%'), [target]: field('Advisor Z', 'supplemented') } },
    { id: 'b', target: 'Same', buyer: 'Buyer B', announced: '2020-04-01', status: 'Withdrawn',
      fields: { [unaffected]: field('12%'), [oneDay]: field('11%', 'conflict'), [buyer]: field('Advisor Z') } },
    { id: 'c', target: 'C', buyer: 'Buyer C', announced: '2021-01-01', status: 'Closed',
      fields: { [unaffected]: field('unknown') } },
  ];
  const all = compareRows(sample);
  assert.deepEqual([all.selected.length, all.median, all.numericCount], [3, 6, 2]);
  assert.equal(compareRows(sample, { basis: oneDay }).median, -3);
  assert.deepEqual(compareRows(sample, { role: target, advisor: 'advisor z' }).selected.map(d => d.id), ['a']);
  assert.deepEqual(compareRows(sample, { role: buyer, advisor: 'Z' }).selected.map(d => d.id), ['b']);
  assert.equal(compareRows(sample, { query:'same', year:'2020', status:'Closed' }).median, 0);
  assert.equal(compareRows(sample, { year:'2019' }).median, null);
});
