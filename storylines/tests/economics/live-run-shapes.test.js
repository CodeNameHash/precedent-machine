// WP-V5-013/013c — regression suite for the LIVE-run derivations that sit
// between the pure builders and the database: the signed-package selection,
// the II.9 rule context, the deal-COMPLETE inputs, the per-deal measures, and
// the canonical change detection that the idempotency proof rests on.
//
// Each test pins a decision the live run had to make and that a later packet
// could silently change: which package the deal_facts "signed package" is,
// what makes a track count knowable, and what counts as a write.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  signedPackageOf, ruleContext, completeOf, measuresOf, priceBumpPct,
} = require('../../scripts/econ/run-step910');
const { canonical } = require('../../scripts/econ/apply-econ-rest');
const { dateResolved, signingDateOf, firstContactOf, daysBetween, familyOf } = require('../../scripts/econ/load-econ');

const pkg = (over) => ({
  lineage_key: 'lk', headline_per_share: null, value_basis: null,
  headline_basis: { formula: null, null_reason: 'x', inputs: [], excluded: [] },
  components: [], _basis: { inputs: [] }, ...over,
});

/* --------------------------- signed-package pick -------------------------- */

test('the signed package is the latest-stated one, deterministically', () => {
  const positions = new Map([
    ['a', { stated_on: '2025-01-01' }],
    ['b', { stated_on: '2025-06-01' }],
  ]);
  const early = pkg({ lineage_key: 'early', _basis: { inputs: ['a'] }, headline_per_share: 10 });
  const late = pkg({ lineage_key: 'late', _basis: { inputs: ['b'] }, headline_per_share: 20 });
  assert.equal(signedPackageOf([early, late], positions).lineage_key, 'late');
  assert.equal(signedPackageOf([late, early], positions).lineage_key, 'late', 'order-independent');
});

test('ties break on lineage_key so two runs pick the same package', () => {
  const positions = new Map([['a', { stated_on: '2025-01-01' }], ['b', { stated_on: '2025-01-01' }]]);
  const p1 = pkg({ lineage_key: 'aaa', _basis: { inputs: ['a'] } });
  const p2 = pkg({ lineage_key: 'zzz', _basis: { inputs: ['b'] } });
  assert.equal(signedPackageOf([p1, p2], positions).lineage_key, 'zzz');
  assert.equal(signedPackageOf([p2, p1], positions).lineage_key, 'zzz');
});

/* ------------------------------ rule context ------------------------------ */

const act = (over) => ({
  id: 'a', action_type: 'board_met', family: 'F7', occurred_on: '2025-01-01',
  date_kind: 'stated', guard_passed: true, filing_version_id: 'fv', ...over,
});

test('signing comes from an executed merger agreement with a resolved date, never from an interval', () => {
  const signed = { actions: [act({ action_type: 'document_executed', agreement_type: 'merger_agreement', occurred_on: '2025-05-01' })] };
  assert.equal(signingDateOf(signed), '2025-05-01');

  const fuzzy = { actions: [act({ action_type: 'document_executed', agreement_type: 'merger_agreement', date_kind: 'interval' })] };
  assert.equal(signingDateOf(fuzzy), null, 'a fuzzy boundary is not a resolved signing date');
  assert.equal(dateResolved({ occurred_on: '2025-01-01', date_kind: 'unresolved' }), false);
});

test('resolved_dates only carries endpoints the ledger actually resolved', () => {
  const deal = { actions: [act({ family: 'F1', action_type: 'approach_made', occurred_on: '2024-01-01' })] };
  const ctx = ruleContext(deal, [], null, firstContactOf(deal));
  assert.ok(ctx.resolved_dates.has('first_contact'));
  assert.ok(!ctx.resolved_dates.has('signing'), 'no signing endpoint ⇒ the date-based stat excludes the deal');
  assert.ok(!ctx.outcomes.has('signed'));
});

test('an unresolved cohort makes track_count_known false — never a fake bidder count', () => {
  const deal = { actions: [act()] };
  const named = [{ id: 't1', is_cohort: false, counterparty_party_id: 'p1', parent_track_id: null }];
  assert.equal(ruleContext(deal, named, null, null).track_count_known, true);

  const cohort = [{ id: 't2', is_cohort: true, counterparty_party_id: null, parent_track_id: null }];
  assert.equal(ruleContext(deal, cohort, null, null).track_count_known, false);

  assert.equal(ruleContext(deal, [], null, null).track_count_known, null, 'no tracks ⇒ unknown, not zero');
});

test('a cohort PARENT does not suppress its resolved children', () => {
  const deal = { actions: [act()] };
  const tracks = [
    { id: 'parent', is_cohort: true, counterparty_party_id: null, parent_track_id: null },
    { id: 'child', is_cohort: false, counterparty_party_id: 'p1', parent_track_id: 'parent' },
  ];
  // 'parent' is not a leaf (it has a child), so it is not tested for resolution
  assert.equal(ruleContext(deal, tracks, null, null).track_count_known, true);
});

/* ------------------------------- COMPLETE --------------------------------- */

test('guard-pass rate is measured, and a filing-less action is a chain exception', () => {
  const c = completeOf({ actions: [act(), act({ guard_passed: false }), act(), act()] });
  assert.equal(c.guard_pass_rate, 0.75);
  assert.equal(c.background_located, true);
  assert.deepEqual(c.unresolved_chain_exceptions, []);

  const broken = completeOf({ actions: [act({ filing_version_id: null })] });
  assert.equal(broken.background_located, false);
  assert.equal(broken.unresolved_chain_exceptions.length, 1);
});

/* -------------------------------- measures -------------------------------- */

test('measures never coerce an unknown to zero or false', () => {
  const deal = { actions: [act()] };
  const m = measuresOf(deal, [], new Map(), null, null, null);
  assert.equal(m.first_contact_to_signing_days, null, 'no dates ⇒ null, not 0 days');
  assert.equal(m.cvr_present_rate, null, 'no signed package ⇒ unknown, not false');
  assert.equal(m.bidder_count, 0, 'zero known leaf tracks that reached bidding is a real 0');

  const cohortDeal = measuresOf(deal, [{ id: 't', is_cohort: true, counterparty_party_id: null, parent_track_id: null }], new Map(), null, null, null);
  assert.equal(cohortDeal.bidder_count, null, 'an unresolved cohort yields unknown, never a count');
});

test('pause_then_resume needs BOTH halves', () => {
  const deal = { actions: [act({ action_type: 'discussions_paused' })] };
  assert.equal(measuresOf(deal, [], new Map(), null, null, null).pause_then_resume_rate, false);
  deal.actions.push(act({ action_type: 'discussions_resumed' }));
  assert.equal(measuresOf(deal, [], new Map(), null, null, null).pause_then_resume_rate, true);
});

test('the price bump is computed only over same-basis nominal headlines', () => {
  const positions = new Map([['a', { stated_on: '2025-01-01' }], ['b', { stated_on: '2025-03-01' }]]);
  const pkgs = [
    pkg({ headline_per_share: 100, value_basis: 'nominal', _basis: { inputs: ['a'] } }),
    pkg({ headline_per_share: 110, value_basis: 'nominal', _basis: { inputs: ['b'] } }),
  ];
  assert.equal(priceBumpPct(pkgs, positions), 10);

  const npvMixed = [
    pkg({ headline_per_share: 100, value_basis: 'nominal', _basis: { inputs: ['a'] } }),
    pkg({ headline_per_share: 110, value_basis: 'npv', _basis: { inputs: ['b'] } }),
  ];
  assert.equal(priceBumpPct(npvMixed, positions), null, 'a bank NPV is not a bump over a nominal offer');
  assert.equal(priceBumpPct([], positions), null);
});

test('days between endpoints is null when either endpoint is missing', () => {
  assert.equal(daysBetween('2025-01-01', '2025-01-31'), 30);
  assert.equal(daysBetween(null, '2025-01-31'), null);
  assert.equal(daysBetween('2025-01-01', null), null);
});

/* --------------------- change detection / idempotency --------------------- */

test('canonical content ignores jsonb key order and numeric rendering', () => {
  assert.equal(canonical({ b: 1, a: 2 }), canonical({ a: 2, b: 1 }));
  assert.equal(canonical('62.20'), canonical(62.2), 'PostgREST renders numeric as text');
  assert.equal(canonical([{ y: 1, x: 2 }]), canonical([{ x: 2, y: 1 }]));
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 2 }));
  assert.notEqual(canonical(null), canonical(0), 'null is never a zero');
});

/* -------------------------- signed taxonomy only -------------------------- */

test('an action type outside the signed taxonomy is refused, never assigned a family', () => {
  assert.equal(familyOf('board_met'), 'F7');
  assert.throws(() => familyOf('invented_action_type'), /not in the signed taxonomy/);
});
