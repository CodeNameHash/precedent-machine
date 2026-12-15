// WP-V5-013 — the package-total / tiered-price golden gate.
//
// These fixtures were added after the first live run published PARTIAL SUMS
// as headlines. Three defect classes are pinned here, each with the number
// that was actually published on the wrong side of the assertion:
//   TopBuild    227.25 (cash leg) published as a $505 package; opening $390
//               package dropped entirely; cash-and-stock typed as all-cash.
//   SecureWorks 16.50 published for a two-tier offer of $7.50 / $9.00.
//   Cooper      35.21 (cash leg) published for a package valued at $44.00.
// The Metsera / Dyax / Kraft fixtures must keep passing untouched — the fix
// may not buy these at their expense.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { buildPackages } = require('../../lib/resolve/packages');
const { enrichPosition } = require('../../scripts/econ/position-structs');
const { considerationFormOf } = require('../../lib/resolve/deal-facts');
const { deterministicUuid } = require('../../lib/mapping/lineage');

const GOLD_DIR = path.join(__dirname, '..', 'gold', 'economics');
const load = (n) => JSON.parse(fs.readFileSync(path.join(GOLD_DIR, `${n}.expected.json`), 'utf8'));

/** Mint substrate rows from a fixture group and run them through the real
 *  enricher, so the fixture proves the WHOLE path (text → struct → package),
 *  not just the builder half. */
function buildGroup(fixture, group) {
  const raw = group.input_positions.map((p, i) => ({
    id: deterministicUuid(`fx:${fixture.deal_id}:${group.ref}:${p.ref || i}`),
    deal_id: fixture.deal_id,
    term_key: p.term_key,
    value_text: p.value_text,
    value_numeric: p.value_numeric ?? null,
    value_unit: p.value_unit ?? null,
    value_struct: null,
    // a shared mention is the tiered-price discriminator
    mention_id: group.shared_mention_id || deterministicUuid(`fx-m:${fixture.deal_id}:${group.ref}:${p.ref || i}`),
    proposal_group_id: deterministicUuid(`fx-g:${fixture.deal_id}:${group.ref}`),
    action_id: deterministicUuid(`fx-a:${fixture.deal_id}:${group.ref}`),
    stated_on: p.stated_on || null,
    _ref: p.ref,
  }));
  const positions = raw.map((p) => {
    const sibs = raw.filter((x) => x.id !== p.id);
    const r = enrichPosition(p, sibs);
    return { ...p, term_key: r.term_key, value_struct: r.value_struct };
  });
  const plan = buildPackages(positions, { dealId: fixture.deal_id });
  return { positions, plan, byRef: (ref) => positions.find((p) => p._ref === ref) };
}

function groupOf(fixture, ref) {
  const g = fixture.proposal_groups.find((x) => x.ref === ref);
  assert.ok(g, `fixture group ${ref} missing`);
  return g;
}

/* ================================ TopBuild ================================ */

test('topbuild: the filing\'s stated $505 total is the headline, not the $227.25 cash leg', () => {
  const fx = load('topbuild');
  const group = groupOf(fx, 'qxo-final');
  const { plan, byRef } = buildGroup(fx, group);
  assert.equal(plan.packages.length, 1);
  const pkg = plan.packages[0];
  const exp = group.expected_package;

  assert.equal(pkg.headline_per_share, exp.headline_per_share);
  assert.equal(pkg.value_basis, exp.value_basis);
  assert.equal(pkg.headline_basis.formula, 'stated_package_total');

  // must_not: the cash leg alone, and the total summed with its own legs
  for (const v of group.must_not[0].values) {
    assert.notEqual(pkg.headline_per_share, v, group.must_not[0].note);
  }

  // the headline cites the position that states the total
  assert.deepEqual(pkg.headline_basis.inputs, [byRef('pos-total').id]);

  // the gap between the stated total and the legs we could value is DISCLOSED
  assert.deepEqual(pkg.headline_basis.discrepancy.stated_total, exp.headline_basis.discrepancy.stated_total);
  assert.deepEqual(pkg.headline_basis.discrepancy.valued_component_sum, exp.headline_basis.discrepancy.valued_component_sum);
  assert.deepEqual(pkg.headline_basis.discrepancy.unaccounted, exp.headline_basis.discrepancy.unaccounted);

  // ...and excluded[] is NOT empty: every leg is named, each with a typed
  // reason — the valued cash leg as part of the stated total, the exchange
  // ratio additionally as the leg that carries no reference price.
  const excluded = pkg.headline_basis.excluded;
  assert.ok(excluded.length > 0, 'excluded[] may not claim completeness while a total is in play');
  assert.ok(
    excluded.some((e) => e.position_id === byRef('pos-legs').id && e.reason === 'component_of_stated_total'),
    'the cash leg is named as part of the stated total'
  );
  assert.ok(
    excluded.every((e) => ['component_of_stated_total', 'exchange_ratio_without_reference_price'].includes(e.reason)),
    'every exclusion carries a typed reason'
  );
});

test('topbuild: the share count is an exchange ratio, so the deal is not all-cash', () => {
  const fx = load('topbuild');
  const group = groupOf(fx, 'qxo-final');
  const { plan, byRef } = buildGroup(fx, group);
  const pkg = plan.packages[0];

  assert.deepEqual(byRef('pos-legs').value_struct, group.expected_struct['pos-legs']);
  const forms = pkg.components.map((c) => `${c.form}:${c.unit}`).sort();
  assert.deepEqual(forms, ['cash:usd_per_share', 'stock:ratio']);
  assert.equal(considerationFormOf(pkg), group.expected_consideration_form);
  assert.notEqual(considerationFormOf(pkg), 'cash', group.must_not[2].note);
});

test('topbuild: a group whose only content is the stated package is still a package', () => {
  const fx = load('topbuild');
  const group = groupOf(fx, 'qxo-opening');
  const { plan } = buildGroup(fx, group);
  assert.equal(plan.packages.length, 1, group.must_not[0].note);
  assert.equal(plan.packages[0].headline_per_share, 390);
  assert.equal(plan.packages[0].components.length, 0);
  assert.equal(plan.packages[0].headline_basis.formula, 'stated_package_total');
});

/* =============================== SecureWorks ============================== */

test('secureworks: two tiers of one offer are never summed into 16.50', () => {
  const fx = load('secureworks');
  const group = groupOf(fx, 'dell-two-tier');
  const { plan } = buildGroup(fx, group);
  const pkg = plan.packages[0];

  assert.equal(pkg.headline_per_share, null);
  assert.notEqual(pkg.headline_per_share, 16.5, group.must_not[0].note);
  assert.equal(pkg.headline_basis.null_reason, 'tiered_or_alternative_consideration');

  const amounts = pkg.components.map((c) => c.amount).sort((a, b) => a - b);
  assert.deepEqual(amounts, [7.5, 9.0], 'neither tier may be dropped');
});

test('secureworks: the separately stated signed price is still a normal headline', () => {
  const fx = load('secureworks');
  const group = groupOf(fx, 'signed-price');
  const { plan } = buildGroup(fx, group);
  assert.equal(plan.packages[0].headline_per_share, 8.5);
  assert.equal(plan.packages[0].headline_basis.formula, 'sum(firm_per_share_components)');
});

test('secureworks: the tiered guard does not fire on legs from different mentions', () => {
  // Same two amounts, two mentions ⇒ a cash leg and a dividend leg would sum
  // normally; the guard keys on the shared extraction, not on the numbers.
  const fx = load('secureworks');
  const group = JSON.parse(JSON.stringify(groupOf(fx, 'dell-two-tier')));
  delete group.shared_mention_id;
  group.ref = 'distinct-mentions';
  const { plan } = buildGroup(fx, group);
  assert.equal(plan.packages[0].headline_per_share, 16.5, 'without a shared mention these are two legs');
});

/* ================================= Cooper ================================= */

test('cooper: a stated $44.00 package value outranks the $35.21 cash leg, gap disclosed', () => {
  const fx = load('cooper');
  const group = groupOf(fx, 'oct-14-with-stated-value');
  const { plan, byRef } = buildGroup(fx, group);
  const pkg = plan.packages[0];

  assert.deepEqual(byRef('pos-legs').value_struct, group.expected_struct['pos-legs']);
  assert.equal(pkg.headline_per_share, 44.0);
  assert.equal(pkg.value_basis, 'implied_at_reference');
  for (const v of group.must_not[0].values) assert.notEqual(pkg.headline_per_share, v, group.must_not[0].note);
  assert.equal(pkg.headline_basis.discrepancy.unaccounted, 8.79, group.must_not[1].note);
});

test('cooper: with no stated total, a cash leg plus an exchange ratio is a typed null', () => {
  const fx = load('cooper');
  const group = groupOf(fx, 'signed-no-stated-total');
  const { plan } = buildGroup(fx, group);
  const pkg = plan.packages[0];

  assert.equal(pkg.headline_per_share, null);
  assert.equal(pkg.headline_basis.null_reason, 'unvalued_stock_component');
  for (const v of group.must_not[0].values) assert.notEqual(pkg.headline_per_share, v, group.must_not[0].note);
});

/* ------------------- the ceiling must NOT become a headline --------------- */

test('a contingent ceiling is recorded but never promoted to a headline', () => {
  const rows = [
    {
      id: 'p1', deal_id: 'd', term_key: 'price_per_share',
      value_text: 'up to $86.20 per share of Metsera common stock',
      value_numeric: 86.2, value_unit: 'usd_per_share', mention_id: 'm1',
      proposal_group_id: 'g', action_id: 'a', stated_on: '2025-11-04',
    },
    {
      id: 'p2', deal_id: 'd', term_key: 'consideration_mix',
      value_text: 'Metsera would pay a dividend of $62.20 in cash per share of Metsera common stock',
      value_numeric: 62.2, value_unit: 'usd_per_share', mention_id: 'm2',
      proposal_group_id: 'g', action_id: 'a', stated_on: '2025-11-04',
    },
  ].map((p, i, all) => {
    const r = enrichPosition(p, all.filter((x) => x.id !== p.id));
    return { ...p, term_key: r.term_key, value_struct: r.value_struct };
  });

  const pkg = buildPackages(rows, { dealId: 'd' }).packages[0];
  assert.equal(pkg.headline_per_share, 62.2, 'the firm dividend is the headline');
  assert.notEqual(pkg.headline_per_share, 86.2, 'the ceiling includes a CVR paid from another proposal group');
  assert.equal(pkg.headline_basis.contingent_ceiling[0].amount, 86.2, 'the ceiling is recorded, not dropped');
  assert.ok(pkg.headline_basis.excluded.some((e) => e.reason === 'package_ceiling_includes_contingent_consideration'));
});

test('a same-day CVR anywhere in the deal makes a bare restatement a ceiling, not a total', () => {
  const base = {
    deal_id: 'd', proposal_group_id: 'g1', action_id: 'a1', stated_on: '2025-11-06',
    value_unit: 'usd_per_share',
  };
  const rows = [
    { ...base, id: 'p1', term_key: 'price_per_share', value_text: '$86.25 per share of Metsera common stock', value_numeric: 86.25, mention_id: 'm1', value_struct: { amount_high: 86.25, value_basis: 'nominal' } },
    { ...base, id: 'p2', term_key: 'consideration_mix', value_text: 'Metsera would pay a dividend of $65.60 in cash per share', value_numeric: 65.6, mention_id: 'm2', value_struct: { special_dividend_per_share: 65.6, special_dividend_payer: 'target' } },
    // the CVR that fills the gap, filed in a DIFFERENT proposal group
    { ...base, id: 'p3', proposal_group_id: 'g2', action_id: 'a2', term_key: 'cvr', value_text: 'a CVR of up to $20.65 in cash', value_numeric: 20.65, mention_id: 'm3', value_struct: { cap: 20.65, milestones: [{ trigger: 'milestones', amount: 20.65, unit: 'usd_per_share', deadline: null }] } },
  ];
  const pkgs = buildPackages(rows, { dealId: 'd' }).packages;
  const g1 = pkgs.find((p) => p.proposal_group_id === 'g1');
  assert.equal(g1.headline_per_share, 65.6);
  assert.notEqual(g1.headline_per_share, 86.25, 'the deal states contingent consideration that day — this is a ceiling');
  assert.equal(g1.headline_basis.contingent_ceiling[0].amount, 86.25);
});

/* ------------- a restatement equal to a leg is a duplicate filing ---------- */

test('a restatement equal to one of the legs is that leg filed twice, not a total', () => {
  const rows = [
    {
      id: 'p1', deal_id: 'd', term_key: 'price_per_share',
      value_text: 'the per share merger consideration consisting of $75.76 in cash without interest',
      value_numeric: 75.76, value_unit: 'usd_per_share', mention_id: 'm1',
      proposal_group_id: 'g', action_id: 'a', stated_on: '2014-11-02',
    },
    {
      id: 'p2', deal_id: 'd', term_key: 'consideration_mix',
      value_text: '0.2686 of a share of LabCorp common stock',
      value_numeric: 0.2686, value_unit: 'ratio', mention_id: 'm2',
      proposal_group_id: 'g', action_id: 'a', stated_on: '2014-11-02',
    },
  ].map((p, i, all) => {
    const r = enrichPosition(p, all.filter((x) => x.id !== p.id));
    return { ...p, term_key: r.term_key, value_struct: r.value_struct };
  });

  const pkg = buildPackages(rows, { dealId: 'd' }).packages[0];
  assert.equal(pkg.headline_per_share, null, 'Covance was $75.76 in cash PLUS 0.2686 of a LabCorp share');
  assert.equal(pkg.headline_basis.null_reason, 'unvalued_stock_component');
  assert.notEqual(pkg.headline_per_share, 75.76, 'the cash leg is not the package total');
});
