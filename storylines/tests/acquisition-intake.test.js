const test = require('node:test');
const assert = require('node:assert/strict');
const intake = require('../server-data/acquisition-intake.json');

test('BMS intake records are source-backed and do not imply completed extraction', () => {
  assert.equal(intake.schema, 'acquisition-intake/1');
  assert.equal(intake.human_review, 'NOT_REVIEWED');
  const keys = intake.deals.map(deal => deal.key);
  for (const key of ['flexus', 'cardioxyl', 'padlock', 'cormorant', 'ifm', 'celgene',
    'forbius', 'myokardia', 'turning-point', 'mirati', 'karuna', 'rayzebio', '2seventy', 'orbital']) {
    assert.ok(keys.includes(key), key);
  }
  assert.equal(new Set(keys).size, keys.length);
  for (const deal of intake.deals) {
    assert.equal(deal.acquirer, 'Bristol Myers Squibb');
    assert.match(deal.announced_on, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(['SOURCE_IDENTIFIED', 'SOURCE_LIMITED', 'EXTRACTION_IN_PROGRESS', 'EXTRACTION_VALIDATION_REQUIRED', 'COMPLETED_READING'].includes(deal.status));
    assert.ok(deal.coverage_note.length > 20);
    assert.ok(deal.sources.length >= 2);
    for (const source of deal.sources) {
      const url = new URL(source.url);
      assert.equal(url.protocol, 'https:');
      assert.ok(url.hostname === 'www.sec.gov' || /(^|\.)bms\.com$/.test(url.hostname));
      assert.ok(source.label);
    }
  }
  assert.deepEqual(intake.deals.map(deal => deal.announced_on),
    intake.deals.map(deal => deal.announced_on).toSorted().reverse());
  const orbital = intake.deals.find(deal => deal.key === 'orbital');
  assert.equal(orbital.status, 'SOURCE_LIMITED');
  assert.equal(orbital.transaction_id, undefined);
  assert.equal(orbital.bid_count, undefined);
  assert.match(orbital.coverage_note, /unavailable, not zero/);
  assert.equal(intake.deals.find(deal => deal.key === '2seventy').announced_on, '2025-03-10');
});
