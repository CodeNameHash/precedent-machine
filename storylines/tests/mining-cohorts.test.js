// WP5: cohort stratification — structure inference, industry buckets, eras,
// contested flag, equity-value estimation, corpus tercile assignment.

const test = require('node:test');
const assert = require('node:assert');
const {
  industryBucket,
  eraBucket,
  isContested,
  inferStructure,
  equityValueEstimate,
  assignCohorts,
} = require('../lib/mining/cohorts');

test('industry buckets normalize PM sectors', () => {
  assert.strictEqual(industryBucket('Biopharma'), 'biopharma');
  assert.strictEqual(industryBucket('Financial Technology'), 'financial_services');
  assert.strictEqual(industryBucket('Food & Beverage'), 'consumer');
  assert.strictEqual(industryBucket('Building Products'), 'industrials');
  assert.strictEqual(industryBucket('Automotive'), 'industrials');
  assert.strictEqual(industryBucket('Something Odd'), 'other');
  assert.strictEqual(industryBucket(null), 'other');
});

test('era buckets are 3-year windows per spec', () => {
  assert.strictEqual(eraBucket('2014-11-02'), '2013-2015');
  assert.strictEqual(eraBucket('2018-07-30'), '2016-2018');
  assert.strictEqual(eraBucket('2021-02-22'), '2019-2021');
  assert.strictEqual(eraBucket('2024-10-21'), '2022-2024');
  assert.strictEqual(eraBucket('2026-04-18'), '2025-present');
  assert.strictEqual(eraBucket(null), 'unknown');
});

test('structure inference from filing types and price terms', () => {
  assert.strictEqual(inferStructure({ filings: [{ form_type: 'DEFM14C' }] }), 'consent_solicitation');
  assert.strictEqual(inferStructure({ filings: [{ form_type: 'S-4/A' }] }), 'stock_for_stock');
  assert.strictEqual(inferStructure({ filings: [{ form_type: 'SC 14D9' }] }), 'two_step_tender');
  assert.strictEqual(inferStructure({ filings: [{ form_type: 'SC 13E3' }] }), 'going_private_13e3');
  assert.strictEqual(
    inferStructure({
      filings: [{ form_type: 'DEFM14A' }],
      price_terms: [{ per_share_stock_ratio: '0.89', per_share_cash: null }],
    }),
    'stock_for_stock'
  );
  assert.strictEqual(inferStructure({ filings: [{ form_type: 'DEFM14A' }] }), 'one_step');
});

test('contested flag from opposition events and filings only', () => {
  const verified = (t) => ({ event_type: t, hallucination_check_passed: true });
  assert.strictEqual(isContested({ events: [verified('activist_opposition_filed')], filings: [] }), true);
  assert.strictEqual(isContested({ events: [], filings: [{ form_type: 'PREC14A' }] }), true);
  // an activist merely holding a position is not a contested deal
  assert.strictEqual(isContested({ events: [verified('activist_position_disclosed')], filings: [] }), false);
  // unverified opposition events do not flip the flag
  assert.strictEqual(
    isContested({ events: [{ event_type: 'litigation_filed', hallucination_check_passed: false }], filings: [] }),
    false
  );
});

test('equity value estimated only when a fee row has both USD and pct', () => {
  assert.strictEqual(
    equityValueEstimate([{ amount_usd: '30000000', amount_pct_of_equity: '3' }]),
    1e9
  );
  assert.strictEqual(equityValueEstimate([{ amount_usd: '30000000', amount_pct_of_equity: null }]), null);
  assert.strictEqual(equityValueEstimate([]), null);
});

test('assignCohorts is corpus-relative for size and labels unknowns honestly', () => {
  const mkCtx = (id, feeUsd, feePct) => ({
    deal: { deal_id: id, sector: 'Technology', announce_date: '2024-01-01' },
    events: [],
    filings: [{ form_type: 'DEFM14A' }],
    price_terms: [],
    termination_fees: feeUsd ? [{ amount_usd: feeUsd, amount_pct_of_equity: feePct }] : [],
  });
  const ctxs = [
    mkCtx('small', '3000000', '3'), // ~$100m
    mkCtx('mid', '30000000', '3'), // ~$1bn
    mkCtx('big', '300000000', '3'), // ~$10bn
    mkCtx('mystery', null, null), // no basis for size
  ];
  const cohorts = assignCohorts(ctxs);
  assert.strictEqual(cohorts.get('small').size_tercile, 'bottom');
  assert.strictEqual(cohorts.get('mid').size_tercile, 'middle');
  assert.strictEqual(cohorts.get('big').size_tercile, 'top');
  assert.strictEqual(cohorts.get('mystery').size_tercile, 'unknown');
  assert.strictEqual(cohorts.get('small').is_contested, 'false');
  assert.strictEqual(cohorts.get('small').era, '2022-2024');
});
