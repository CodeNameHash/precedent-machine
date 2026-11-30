'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { displayValue, financialView } = require('../lib/research/seed-deal-financials');

const fact = (id, label, value, category = 'Deal and timing') => ({ id, label, value, category });

test('retains the consideration source independently of a per-share valuation', () => {
  const terms = fact(1, 'Consideration', '$8.30 cash, 0.5 buyer shares and one contingent value right.');
  const price = fact(2, 'Price per share ($)', '15.912');
  const premium = fact(3, 'Premium to unaffected price', '5%', 'Economics');
  for (const active of ['overview', 'economics']) {
    const view = financialView([terms, price, premium], active);
    assert.equal(view.consideration, terms);
    assert.equal(view.metrics[0].row, price);
    assert.equal(displayValue(price), '$15.912');
  }
  assert.equal(financialView([terms], 'economics').metrics[0].row, undefined);
});

test('preserves dollar scale, actual zero, dates and elapsed days', () => {
  assert.equal(displayValue(fact(1, 'Enterprise value ($M)', '2345.678')), '$2,345.678 million');
  assert.equal(displayValue(fact(2, 'Price per share ($)', '0')), 'Recorded as $0');
  assert.equal(displayValue(fact(3, 'Signed', '2024-04-15')), 'Apr 15, 2024');
  assert.equal(displayValue(fact(4, 'Signing to closing (days)', '1005')), '1005');
});

test('every field assigned to a tab remains reachable exactly once', () => {
  const base = [fact(1,'Consideration','Stock'), fact(2,'Structure','Merger'), fact(3,'Unexpected label','Value')];
  const economics = [fact(4,'Reverse fee ($M)','12','Economics'), fact(5,'Premium, 30 days before','12%','Economics'), fact(6,'Other economics','Amount','Economics')];
  for (const [active, records] of [['overview',base],['economics',economics]]) {
    const view = financialView([...base,...economics],active);
    const shown = [view.consideration,...view.metrics.map(x => x.row),...view.groups.flatMap(x => x.rows)];
    for (const record of records) assert.equal(shown.filter(x => x === record).length,1);
  }
});
