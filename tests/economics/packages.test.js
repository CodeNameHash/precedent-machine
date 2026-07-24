// WP-V5-013 — consideration package builder against the pre-registered golden
// fixtures (VII.3 step 9 gate). No DB: synthetic position rows are minted
// from each fixture's input_positions; expectation refs {term_key,
// value_text} are resolved to the synthetic row ids (fixture id_note).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const {
  buildPackages,
  readEconomicFact,
  packageLineageKey,
  emitPlanSql,
  AUTHORITY_ORDER,
  PACKAGE_BUILDER_VERSION,
} = require('../../lib/resolve/packages');
const { deterministicUuid } = require('../../lib/mapping/lineage');

const GOLD_DIR = path.join(__dirname, '..', 'gold', 'economics');

function loadFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(GOLD_DIR, `${name}.expected.json`), 'utf8'));
}

/** Mint synthetic substrate rows from a fixture proposal group; return
 *  {positions, resolve} where resolve maps {term_key, value_text} → row id. */
function mintPositions(fixture, group) {
  const positions = group.input_positions.map((p, i) => ({
    id: deterministicUuid(`fixture:${fixture.deal_id}:${group.ref}:${p.ref || i}`),
    deal_id: fixture.deal_id,
    term_key: p.term_key,
    value_text: p.value_text,
    value_struct: p.value_struct,
    proposal_group_id: deterministicUuid(`fixture-group:${fixture.deal_id}:${group.ref}`),
    action_id: deterministicUuid(`fixture-action:${fixture.deal_id}:${group.ref}`),
    stated_on: p.stated_on || null,
    date_kind: p.date_kind || 'stated',
  }));
  const resolve = (ref) => {
    const hit = positions.find((p) => p.term_key === ref.term_key && p.value_text === ref.value_text);
    assert.ok(hit, `fixture ref did not resolve: ${ref.term_key} / ${ref.value_text}`);
    return hit.id;
  };
  return { positions, resolve };
}

function buildFor(name) {
  const fixture = loadFixture(name);
  const group = fixture.proposal_groups[0];
  const { positions, resolve } = mintPositions(fixture, group);
  const plan = buildPackages(positions, { dealId: fixture.deal_id });
  assert.equal(plan.packages.length, 1, `${name}: expected exactly one package`);
  return { fixture, group, positions, resolve, pkg: plan.packages[0], plan };
}

/** Compare a built component against an expected shape (subset compare on
 *  the expected keys; component order-insensitive). */
function findComponent(components, expected) {
  return components.find((c) =>
    Object.entries(expected).every(([k, v]) => {
      if (k === '_basis') return true;
      return JSON.stringify(c[k] === undefined ? null : c[k]) === JSON.stringify(v);
    })
  );
}

/* -------------------------------- Metsera -------------------------------- */

test('metsera: 62.20 is a special-dividend component payer=target, CVR is a milestone-schedule range', () => {
  const { group, pkg } = buildFor('metsera');
  const exp = group.expected_package;

  for (const expectedComponent of exp.components) {
    assert.ok(
      findComponent(pkg.components, expectedComponent),
      `missing expected component ${expectedComponent.form}/${expectedComponent.unit}: got ${JSON.stringify(pkg.components, null, 2)}`
    );
  }
  assert.equal(pkg.components.length, exp.components.length);
  assert.equal(pkg.cvr_present, true);

  const div = pkg.components.find((c) => c.form === 'special_dividend');
  assert.equal(div.payer, 'target');
  const cvr = pkg.components.find((c) => c.form === 'cvr');
  assert.deepEqual(cvr.range, { low: 0, high: 24.0 });
  assert.equal(cvr.contingency.kind, 'milestone_schedule');
  assert.equal(cvr.contingency.milestones.length, 3);
});

test('metsera: headline derived 62.20 with _basis; CVR excluded with typed reason; never the 86.68/90.68 bug', () => {
  const { group, resolve, pkg } = buildFor('metsera');
  const exp = group.expected_package;

  assert.equal(pkg.headline_per_share, 62.2);
  assert.equal(pkg.value_basis, 'nominal');
  assert.equal(pkg.headline_basis.formula, 'sum(firm_per_share_components)');
  // _basis.inputs are POSITION ROW IDS (II.7), resolved from the fixture refs
  assert.deepEqual(
    [...pkg.headline_basis.inputs].sort(),
    exp.headline_basis.inputs.map(resolve).sort()
  );
  const cvrId = resolve(exp.headline_basis.excluded[0].input);
  const excludedCvr = pkg.headline_basis.excluded.find((e) => e.position_id === cvrId);
  assert.ok(excludedCvr, 'CVR must appear in headline_basis.excluded');
  assert.equal(excludedCvr.reason, 'contingent_component_excluded_from_headline');

  // must_not: the recorded double-count bug shapes
  const banned = group.must_not.find((m) => m.assertion === 'headline_not_in').values;
  assert.ok(!banned.includes(pkg.headline_per_share), `headline reproduces the bug: ${pkg.headline_per_share}`);
  // must_not: CVR never in headline inputs
  assert.ok(!pkg.headline_basis.inputs.includes(cvrId), 'CVR position id leaked into headline inputs');
  // must_not: no cash component (62.20 is target-paid dividend, not cash consideration)
  assert.ok(!pkg.components.some((c) => c.form === 'cash'), '62.20 must not be represented as a cash component');
  // never naked: non-null headline carries formula + resolvable inputs
  assert.ok(pkg.headline_basis.inputs.length > 0);
});

/* --------------------------------- Dyax ---------------------------------- */

test('dyax: final 37.30 cash + 4.00 CVR, cvr present=true, headline 37.30', () => {
  const { group, resolve, pkg } = buildFor('dyax');

  const cash = findComponent(pkg.components, { form: 'cash', amount: 37.3, unit: 'usd_per_share' });
  assert.ok(cash, 'missing 37.30 cash component');
  const cvr = pkg.components.find((c) => c.form === 'cvr');
  assert.ok(cvr, 'missing CVR component');
  assert.deepEqual(cvr.range, { low: 0, high: 4.0 });

  // the recorded bug: cvrs.present=false despite the $4.00 CVR
  assert.equal(pkg.cvr_present, true, 'cvr_present must never be false when a cvr component exists');

  assert.equal(pkg.headline_per_share, 37.3);
  const banned = group.must_not.find((m) => m.assertion === 'headline_not_in').values;
  assert.ok(!banned.includes(pkg.headline_per_share));

  const cvrId = resolve(group.expected_package.headline_basis.excluded[0].input);
  assert.ok(!pkg.headline_basis.inputs.includes(cvrId));
  assert.deepEqual(pkg.headline_basis.inputs, [resolve(group.expected_package.headline_basis.inputs[0])]);
});

/* --------------------------------- Kraft --------------------------------- */

test('kraft: ratio + sponsor special dividend + 47% ownership represented; headline null WITH reason', () => {
  const { group, pkg } = buildFor('kraft');
  const exp = group.expected_package;

  for (const expectedComponent of exp.components) {
    const { contingency, ...rest } = expectedComponent;
    assert.ok(findComponent(pkg.components, rest), `missing component ${JSON.stringify(rest)}`);
  }
  const div = pkg.components.find((c) => c.form === 'special_dividend');
  assert.equal(div.payer, 'sponsor', 'sponsor payer must survive (F13: Kraft vs Metsera dividends)');

  // headline null with typed reason — never naked, never 12.50-as-price
  assert.equal(pkg.headline_per_share, null);
  assert.equal(pkg.value_basis, null);
  assert.equal(pkg.headline_basis.null_reason, 'unvalued_stock_component');
  const banned = group.must_not.find((m) => m.assertion === 'headline_not_in').values;
  for (const b of banned) assert.notEqual(pkg.headline_per_share, b);

  // every input position appears in excluded[] with a typed reason
  const reasons = pkg.headline_basis.excluded.map((e) => e.reason).sort();
  assert.deepEqual(
    reasons,
    [
      'exchange_ratio_without_reference_price',
      'ownership_split_is_aggregate_not_per_share',
      'partial_sum_would_misstate_package',
    ].sort()
  );
  assert.equal(pkg.headline_basis.inputs.length, 0);
});

/* --------------------------- determinism + SQL ---------------------------- */

test('builder is deterministic: same substrate ⇒ identical plan and lineage keys', () => {
  const a = buildFor('metsera');
  const b = buildFor('metsera');
  assert.deepEqual(a.plan, b.plan);
  assert.equal(a.pkg.lineage_key, packageLineageKey('metsera', a.pkg.proposal_group_id, a.pkg.as_of_action_id));
});

test('component _basis.inputs are row ids, never bare numbers (II.7 envelope)', () => {
  for (const name of ['metsera', 'dyax', 'kraft']) {
    const { pkg, positions } = buildFor(name);
    const ids = new Set(positions.map((p) => p.id));
    for (const c of pkg.components) {
      assert.ok(c._basis && Array.isArray(c._basis.inputs) && c._basis.inputs.length, `${name}: component without _basis.inputs`);
      for (const id of c._basis.inputs) assert.ok(ids.has(id), `${name}: _basis input ${id} does not resolve to a position row`);
    }
    for (const id of pkg._basis.inputs) assert.ok(ids.has(id));
  }
});

test('emitPlanSql mirrors the mapping pattern: idempotent upsert on lineage, pipeline_runs row, no revisions for a projection', () => {
  const { plan } = buildFor('dyax');
  const sql = emitPlanSql(plan);
  assert.match(sql, /insert into pipeline_runs/);
  assert.match(sql, /insert into consideration_packages/);
  assert.match(sql, /on conflict \(lineage_key\) where superseded_by_id is null and superseded_at is null/);
  assert.match(sql, /is distinct from/); // content-diff guard: unchanged re-run is a no-op
  assert.ok(!sql.includes('l2_revisions'), 'projection rows are not l2_revisions-tracked');
  assert.ok(sql.trim().startsWith('--'));
  assert.match(sql, /begin;[\s\S]*commit;/);
  // deterministic: same plan, same SQL
  assert.equal(sql, emitPlanSql(plan));
});

/* ----------------------------- authority order ---------------------------- */

test('authority order: agreements > substrate > projection, one read only', () => {
  assert.deepEqual(AUTHORITY_ORDER, ['agreements', 'substrate', 'projection']);
  assert.deepEqual(
    readEconomicFact({ agreements: 46.5, substrate: 46.0, projection: 45.0 }),
    { value: 46.5, authority: 'agreements' }
  );
  assert.deepEqual(
    readEconomicFact({ agreements: null, substrate: 46.0, projection: 45.0 }),
    { value: 46.0, authority: 'substrate' }
  );
  assert.deepEqual(
    readEconomicFact({ projection: 45.0 }),
    { value: 45.0, authority: 'projection' }
  );
  assert.deepEqual(readEconomicFact({}), { value: null, authority: null });
  // falsy-but-real values are still authoritative (0 is a value, not an absence)
  assert.deepEqual(readEconomicFact({ agreements: 0, substrate: 5 }), { value: 0, authority: 'agreements' });
});

test('builder ignores superseded substrate and non-consideration groups', () => {
  const live = {
    id: 'p1', deal_id: 'd', term_key: 'price_per_share',
    value_struct: { amount: 10 }, proposal_group_id: 'g1', action_id: 'a1', stated_on: '2026-01-01',
  };
  const dead = { ...live, id: 'p2', value_struct: { amount: 99 }, superseded_at: '2026-02-01T00:00:00Z' };
  const feeOnly = {
    id: 'p3', deal_id: 'd', term_key: 'termination_fee',
    value_struct: { amount: 5e8 }, proposal_group_id: 'g2', action_id: 'a2', stated_on: '2026-01-02',
  };
  const plan = buildPackages([live, dead, feeOnly], { dealId: 'd' });
  assert.equal(plan.packages.length, 1);
  assert.equal(plan.packages[0].headline_per_share, 10);
  assert.equal(plan.builderVersion, PACKAGE_BUILDER_VERSION);
});

test('range and aggregate-only packages: headline null with typed reason', () => {
  const range = buildPackages(
    [{ id: 'p1', deal_id: 'd', term_key: 'price_per_share', value_struct: { amount: 57, amount_high: 62 }, proposal_group_id: 'g', action_id: 'a' }],
    { dealId: 'd' }
  ).packages[0];
  assert.equal(range.headline_per_share, null);
  assert.equal(range.headline_basis.null_reason, 'range_component');
  assert.deepEqual(range.components[0].range, { low: 57, high: 62 });

  const agg = buildPackages(
    [{ id: 'p2', deal_id: 'd', term_key: 'aggregate_value', value_struct: { amount: 9.5e9 }, proposal_group_id: 'g2', action_id: 'a2' }],
    { dealId: 'd' }
  ).packages[0];
  assert.equal(agg.headline_per_share, null);
  assert.equal(agg.headline_basis.null_reason, 'aggregate_only');
  assert.equal(agg.components[0].per_share_or_aggregate, 'aggregate');
});

test('collar attaches to the stock component as contingency', () => {
  const plan = buildPackages(
    [
      { id: 'p1', deal_id: 'd', term_key: 'consideration_mix', value_struct: { exchange_ratio: 0.7926 }, proposal_group_id: 'g', action_id: 'a' },
      { id: 'p2', deal_id: 'd', term_key: 'collar', value_struct: { width_pct: 25, structure: 'symmetrical', reference_metric: 'vwap', reference_window_days: 20 }, proposal_group_id: 'g', action_id: 'a' },
    ],
    { dealId: 'd' }
  );
  const stock = plan.packages[0].components.find((c) => c.form === 'stock');
  assert.equal(stock.contingency.kind, 'collar');
  assert.equal(stock.contingency.reference_metric, 'vwap');
  assert.ok(stock._basis.inputs.includes('p2'));
});
