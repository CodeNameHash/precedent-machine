'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { buildCompanyInsights } = require('../lib/research/company-insights');

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'company-insights-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'cohort.sqlite'), db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE source_records(collection TEXT,record_key TEXT,record TEXT);
    CREATE TABLE deals(id TEXT,target TEXT,buyer TEXT,announced TEXT,status TEXT,links TEXT);
    CREATE TABLE facts(id INTEGER PRIMARY KEY,deal_id TEXT,label TEXT,value TEXT,source_id TEXT,status TEXT);
    CREATE TABLE evidence(fact_id INTEGER,quote TEXT);
    CREATE TABLE research_agreements(deal_id TEXT);
  `);
  const deal = db.prepare("INSERT INTO deals VALUES(?,?,?,?,?,'[]')");
  const fact = db.prepare('INSERT INTO facts(deal_id,label,value,source_id,status) VALUES(?,?,?,?,?)');
  const add = (id, buyer, year, status, fields) => {
    deal.run(id, 'Target ' + id, buyer, year + '-03-01', status);
    for (const [label, value] of Object.entries(fields)) fact.run(id, label, value, 'workbook', 'reported');
  };
  // The buyer: three tender offers, no reverse fee, break fee 5% to 6%.
  add('b1', 'Buyer', 2022, 'Completed', { Structure: 'Tender offer', 'Cash (% of consideration)': '100%', CVR: 'Yes',
    'Break fee (% of equity value)': '5%', 'Equity value ($M)': '1500', 'Buyer counsel': 'Firm A; Firm B' });
  add('b2', 'Buyer', 2023, 'Completed', { Structure: 'Tender offer', 'Cash (% of consideration)': '100%', CVR: 'Yes',
    'Break fee (% of equity value)': '6%', 'Equity value ($M)': '500', 'Buyer counsel': 'Firm A' });
  add('b3', 'Buyer', 2023, 'Withdrawn', { Structure: 'Tender offer', 'Cash (% of consideration)': '100%', CVR: 'No',
    'Break fee (% of equity value)': '5.5%', 'Buyer counsel': 'Firm A' });
  // The market: four mergers with a reverse fee, break fee 3% to 4%.
  for (const [id, fee] of [['m1', '3%'], ['m2', '3.2%'], ['m3', '3.8%'], ['m4', '4%']]) {
    add(id, 'Other ' + id, 2021, 'Completed', { Structure: 'One-step merger', 'Cash (% of consideration)': '100%', CVR: 'No',
      'Break fee (% of equity value)': fee, 'Reverse fee (% of equity value)': '5%' });
  }
  // A deal outside the selected export never counts, on either side.
  deal.run('x1', 'Stray', 'Buyer', '2024-01-01', 'Completed');
  db.exec("INSERT INTO source_records SELECT 'deals',id,json_object('target',target,'acquirer',buyer,'ann',announced) FROM deals WHERE id!='x1'");
  // A conflicting field is not read, and a backup value never replaces the workbook's.
  fact.run('b1', 'Signing to closing (days)', '40', 'workbook', 'conflict');
  fact.run('b1', 'Break fee (% of equity value)', '9%', 'backup', 'reported');
  db.exec("INSERT INTO research_agreements VALUES('b2')");
  db.close();
  return filename;
}

test('a buyer is measured against the other deals, and only real gaps are called departures', t => {
  const filename = fixture(t);
  const insights = buildCompanyInsights(filename, ['b1', 'b2', 'b3', 'x1'].map(id => ({ id, key: 'k-' + id })));
  assert.deepEqual(insights.summary, { deals: 3, completed: 2, pending: 0, withdrawn: 1, totalEquity: 2000, medianEquity: 1000,
    largest: { target: 'Target b1', equity: 1500, href: '/research/seed?deal=b1' }, firstYear: '2022', lastYear: '2023', agreements: 1 });
  assert.deepEqual(insights.market, { deals: 4, firstYear: '2021', lastYear: '2023' });
  const row = key => insights.comparisons.find(item => item.key === key);
  assert.equal(row('tender').departure, 'more');
  assert.deepEqual(row('tender').company, { n: 3, count: 3, value: 100 });
  assert.equal(row('reverseFee').departure, 'less');
  assert.deepEqual(row('reverseFee').market, { n: 4, value: 100, count: 4 });
  assert.equal(row('breakFee').departure, 'higher');
  assert.equal(row('breakFee').company.value, 5.5);
  assert.equal(row('allCash').departure, null);
  assert.equal(row('signToClose'), undefined);
  assert.deepEqual(row('cvr').exceptions, [{ id: 'b3', target: 'Target b3', value: false, href: '/research/seed?deal=b3' }]);
  assert.deepEqual(insights.advisers, [{ key: 'buyerCounsel', label: 'Buyer counsel', recorded: 3,
    firms: [{ name: 'Firm A', count: 3 }, { name: 'Firm B', count: 1 }], more: 0 }]);
  assert.deepEqual(insights.byYear, [{ year: 2021, count: 0, equity: 0 }, { year: 2022, count: 1, equity: 1500 }, { year: 2023, count: 2, equity: 500 }]);
  assert.deepEqual(insights.deals.map(deal => [deal.key, deal.agreement, deal.breakFee]), [['k-b2', true, 6], ['k-b3', false, 5.5], ['k-b1', false, 5]]);
});

test('fewer than three deals are shown without a departure, and a company with no buyer deals has no profile', t => {
  const filename = fixture(t);
  const insights = buildCompanyInsights(filename, [{ id: 'b1', key: 'b1' }, { id: 'b2', key: 'b2' }]);
  assert.equal(insights.comparisons.length > 0, true);
  assert.equal(insights.comparisons.some(row => row.departure), false);
  assert.equal(buildCompanyInsights(filename, []), null);
  assert.equal(buildCompanyInsights(filename, [{ id: 'x1', key: 'x1' }]), null);
});
