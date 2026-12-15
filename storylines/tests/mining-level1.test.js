// WP5 Level 1: stratified MAD outliers + the n>=20 insufficient_data gate
// (PLAN.md MVP gate 6). Small strata are labeled, never pooled; the
// corpus-wide pseudo-stratum may emit advisory findings when itself small.

const test = require('node:test');
const assert = require('node:assert');
const { computeLevel1 } = require('../lib/mining/level1');

function mkDeal(id, cohortValue, boardMeetings) {
  return {
    deal_id: id,
    target: `Target ${id}`,
    features: { board_meeting_count: boardMeetings },
    citations: { board_meeting_count: [`ev-${id}`] },
    cohorts: {
      deal_structure: cohortValue,
      target_industry: 'other',
      size_tercile: 'unknown',
      era: '2022-2024',
      is_contested: 'false',
    },
  };
}

test('sufficient stratum (n>=20) computes outliers; tiny stratum is insufficient_data', () => {
  // 24 one-step deals clustered near 8 board meetings, one wild deal at 60.
  const deals = [];
  for (let i = 0; i < 23; i += 1) deals.push(mkDeal(`a${i}`, 'one_step', 7 + (i % 3)));
  deals.push(mkDeal('outlier', 'one_step', 60));
  // 3 tender deals — insufficient.
  deals.push(mkDeal('t1', 'two_step_tender', 5));
  deals.push(mkDeal('t2', 'two_step_tender', 9));
  deals.push(mkDeal('t3', 'two_step_tender', 90));

  const { strata, outliers } = computeLevel1(deals, { advisoryAll: false });

  const oneStep = strata.find((s) => s.cohort_dimension === 'deal_structure' && s.cohort_value === 'one_step');
  assert.strictEqual(oneStep.cohort_n, 24);
  assert.strictEqual(oneStep.sufficient, true);
  assert.strictEqual(oneStep.detail.status, 'ok');

  const tender = strata.find((s) => s.cohort_dimension === 'deal_structure' && s.cohort_value === 'two_step_tender');
  assert.strictEqual(tender.cohort_n, 3);
  assert.strictEqual(tender.sufficient, false);
  assert.strictEqual(tender.detail.status, 'insufficient_data');

  // The wild one-step deal is flagged within its cohort...
  const hit = outliers.find(
    (o) => o.deal_id === 'outlier' && o.cohort_dimension === 'deal_structure' && o.cohort_value === 'one_step'
  );
  assert.ok(hit, 'expected outlier in sufficient stratum');
  assert.strictEqual(hit.sufficient, true);
  assert.ok(hit.robust_z > 3.5);
  assert.strictEqual(hit.cohort_median, 8);
  assert.ok(hit.detail.citations.some((c) => c.event_id === 'ev-outlier'));

  // ...but the 90-meeting tender deal is NOT flagged: its stratum is too small.
  assert.ok(
    !outliers.some((o) => o.deal_id === 't3' && o.cohort_dimension === 'deal_structure'),
    'insufficient stratum must not compute outliers'
  );

  // The 'all' stratum here has n=27 >= 20, so it is sufficient anyway.
  const all = strata.find((s) => s.cohort_dimension === 'all');
  assert.strictEqual(all.cohort_n, 27);
  assert.strictEqual(all.sufficient, true);
});

test('small corpus: every stratum labeled insufficient_data, advisory outliers only corpus-wide', () => {
  const deals = [];
  for (let i = 0; i < 9; i += 1) deals.push(mkDeal(`d${i}`, 'one_step', 8));
  deals.push(mkDeal('wild', 'one_step', 200));

  const { strata, outliers } = computeLevel1(deals); // advisoryAll defaults true

  for (const s of strata) {
    assert.strictEqual(s.sufficient, false, `${s.cohort_dimension}=${s.cohort_value} should be insufficient`);
    assert.strictEqual(s.detail.status, 'insufficient_data');
  }
  // no per-dimension outliers at all
  assert.ok(outliers.every((o) => o.cohort_dimension === 'all'));
  // but the corpus-wide advisory finding exists and is honestly labeled
  const adv = outliers.find((o) => o.deal_id === 'wild');
  assert.ok(adv, 'expected advisory corpus-wide outlier');
  assert.strictEqual(adv.sufficient, false);
  assert.strictEqual(adv.detail.advisory, true);
});

test('null feature values are excluded, not treated as zero', () => {
  const deals = [];
  for (let i = 0; i < 21; i += 1) deals.push(mkDeal(`d${i}`, 'one_step', i < 4 ? null : 8));
  const { strata, outliers } = computeLevel1(deals, { advisoryAll: false });
  const s = strata.find((x) => x.cohort_dimension === 'all');
  assert.strictEqual(s.detail.feature_stats.board_meeting_count.n_values, 17);
  assert.strictEqual(outliers.length, 0);
});
