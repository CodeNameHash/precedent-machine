'use strict';
// Contract checks for the committed deal-object artefacts, which are served
// as-is: exports/deal-objects.json (GET /api/deal-objects and the legacy
// pages) and public/deal-objects/ (static files written by
// scripts/export-deal-objects.js). The bytes are never regenerated here; this
// only proves they agree with each other and with the one summary-row shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dealSummaryRow } = require('../lib/export/deal-summary');

const ROOT = path.resolve(__dirname, '..');
const combined = JSON.parse(fs.readFileSync(path.join(ROOT, 'exports/deal-objects.json'), 'utf8'));
const PUBLIC_DIR = path.join(ROOT, 'public/deal-objects');
const SUMMARY_SOURCE_FIELDS = ['deal_id', 'target', 'targetTicker', 'acquirer', 'sector', 'announcementDate',
  'signingDate', 'perSharePrice', 'enterpriseValue', 'premium', 'status', 'events', 'cvrs', 'pmDealUrl', 'storylinesDealUrl'];

test('the combined export has unique deals carrying every summary source field', () => {
  assert.deepEqual(Object.keys(combined).sort(), ['deals', 'generated_at']);
  assert.ok(Array.isArray(combined.deals) && combined.deals.length > 0);
  const ids = combined.deals.map(deal => deal.deal_id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate deal_id');
  for (const deal of combined.deals) {
    assert.match(deal.deal_id, /^[0-9a-f-]{36}$/);
    // undefined would vanish from API JSON and break Next.js page props.
    for (const field of SUMMARY_SOURCE_FIELDS) assert.notEqual(deal[field], undefined, `${deal.deal_id} lacks ${field}`);
    assert.ok(Array.isArray(deal.events), `${deal.deal_id} events is not an array`);
  }
});

test('public/deal-objects matches the combined export, one file per deal plus the summary index', () => {
  const expected = [...combined.deals.map(deal => `${deal.deal_id}.json`), 'index.json'].sort();
  assert.deepEqual(fs.readdirSync(PUBLIC_DIR).sort(), expected);
  for (const deal of combined.deals) {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, `${deal.deal_id}.json`), 'utf8')), deal);
  }
  const index = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'index.json'), 'utf8'));
  assert.deepEqual(Object.keys(index).sort(), ['deals', 'generated_at']);
  assert.deepEqual(index.deals, combined.deals.map(dealSummaryRow));
});

test('the legacy Deal Repo page lists the same summary rows', () => {
  assert.deepEqual(require('../lib/ui/deal-objects').listDealObjects(), combined.deals.map(dealSummaryRow));
});

test('the summary row is defined once', () => {
  const offenders = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = directory + '/' + entry.name;
      if (entry.isDirectory()) { if (relative !== 'scripts/experiments') walk(relative); }
      else if (/\.(c|m)?jsx?$/.test(entry.name) && relative !== 'lib/export/deal-summary.js'
        && /targetTicker:\s*\w+\.targetTicker/.test(fs.readFileSync(path.join(ROOT, relative), 'utf8'))) offenders.push(relative);
    }
  };
  ['lib', 'pages', 'components', 'scripts'].forEach(walk);
  assert.deepEqual(offenders, []);
  assert.match(fs.readFileSync(path.join(ROOT, 'pages/api/deal-objects.js'), 'utf8'), /dealSummaryRow/);
});
