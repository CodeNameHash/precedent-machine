// WP-V5-013c — deal_facts builder + comparability builder on fixture deals
// (no DB). Step-10 gate rehearsal: Kraft excluded from per-share stats with
// a typed reason; per-dim basis on every fact; six-count denominators as
// worked proofs for first_contact_to_signing_days and exclusivity_grant_rate.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const {
  buildDealFacts,
  emitPlanSql: emitFactsSql,
  sizeBucketOf,
  eraOf,
  considerationFormOf,
  DIMS,
} = require('../../lib/resolve/deal-facts');
const {
  loadStatRegistry,
  computeComparability,
  comparabilityStatus,
  computeDenominators,
  prevalence,
  evaluateRule,
  parseRule,
  emitPlanSql: emitCompSql,
  REASON_CODES,
} = require('../../lib/resolve/comparability');
const { buildPackages } = require('../../lib/resolve/packages');
const { deterministicUuid } = require('../../lib/mapping/lineage');

const registry = loadStatRegistry();

/* ------------------------- fixture deal contexts -------------------------- */

const COMPLETE = { background_located: true, extraction_ok: true, guard_pass_rate: 0.97, unresolved_chain_exceptions: [] };

function loadGold(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'gold', 'economics', `${name}.expected.json`), 'utf8'));
}

/** Build a per_share flag block from a fixture's package projection. */
function perShareOf(name) {
  const g = loadGold(name);
  const group = g.proposal_groups[0];
  const positions = group.input_positions.map((p, i) => ({
    id: deterministicUuid(`cmp:${name}:${i}`),
    deal_id: g.deal_id,
    term_key: p.term_key,
    value_struct: p.value_struct,
    proposal_group_id: 'g1',
    action_id: 'a1',
    stated_on: p.stated_on,
  }));
  const pkg = buildPackages(positions, { dealId: g.deal_id }).packages[0];
  return {
    pkg,
    per_share: {
      has_firm_per_share_headline: pkg.headline_per_share !== null,
      mixed_value_basis: pkg.headline_basis.null_reason === 'mixed_value_basis',
    },
  };
}

const metseraPS = perShareOf('metsera');
const dyaxPS = perShareOf('dyax');
const kraftPS = perShareOf('kraft');

const DEALS = [
  {
    deal_id: 'metsera',
    complete: COMPLETE,
    per_share: metseraPS.per_share,
    ctx: {
      outcomes: new Set(['signed', 'contested_post_signing']),
      action_families: new Set(['F1', 'F2', 'F3', 'F4', 'F7', 'F12', 'F13']),
      resolved_dates: new Set(['first_contact', 'signing']),
      track_count_known: true,
    },
    measures: { first_contact_to_signing_days: 220, exclusivity_grant_rate: true, cvr_present_rate: true },
  },
  {
    deal_id: 'dyax',
    complete: COMPLETE,
    per_share: dyaxPS.per_share,
    ctx: {
      outcomes: new Set(['signed']),
      action_families: new Set(['F1', 'F2', 'F3', 'F7', 'F12']), // no F4: exclusivity never on the table
      resolved_dates: new Set(['first_contact', 'signing']),
      track_count_known: true,
    },
    measures: { first_contact_to_signing_days: 150, exclusivity_grant_rate: null, cvr_present_rate: true },
  },
  {
    deal_id: 'kraft',
    complete: COMPLETE,
    per_share: kraftPS.per_share,
    ctx: {
      outcomes: new Set(['signed']),
      action_families: new Set(['F1', 'F3', 'F7', 'F12']),
      resolved_dates: new Set(['signing']), // first_contact unresolved
      track_count_known: true,
    },
    measures: { first_contact_to_signing_days: null, exclusivity_grant_rate: null, cvr_present_rate: false },
  },
  {
    deal_id: 'secureworks',
    complete: COMPLETE,
    per_share: { has_firm_per_share_headline: true, mixed_value_basis: false },
    flags: { deal_specific_families: ['per_share_economics'] }, // partial-stake bid pattern
    ctx: {
      outcomes: new Set(['concluded_standalone']),
      action_families: new Set(['F1', 'F2', 'F4', 'F6', 'F7']),
      resolved_dates: new Set(['first_contact']),
      track_count_known: true,
    },
    measures: { first_contact_to_signing_days: null, exclusivity_grant_rate: false, cvr_present_rate: null },
  },
  {
    deal_id: 'thin-deal',
    complete: { background_located: true, extraction_ok: true, guard_pass_rate: 0.8, unresolved_chain_exceptions: [] },
    per_share: { has_firm_per_share_headline: true, mixed_value_basis: false },
    ctx: {
      outcomes: new Set(['signed']),
      action_families: new Set(['F1', 'F4']),
      resolved_dates: new Set(['first_contact', 'signing']),
      track_count_known: null,
    },
    measures: { first_contact_to_signing_days: 90, exclusivity_grant_rate: true },
  },
];

/* ------------------------------- deal_facts ------------------------------- */

test('deal_facts: every emitted dim carries a typed basis {method, ...}; gaps are named, never guessed', () => {
  const plan = buildDealFacts({
    deal_id: 'metsera',
    pm: { structure: 'one_step', sector: 'biopharma', equity_value_usd: 1.05e10 },
    extracted: { filing_path: { value: 'defm14a', quote: 'DEFM14A', filing_version_id: 'fv1' } },
    signedPackage: metseraPS.pkg,
    positions: [],
    actions: [
      { id: 'a1', action_type: 'superior_proposal_determined', family: 'F13' },
      { id: 'a2', action_type: 'board_met', family: 'F7' },
    ],
    signing_date: '2025-09-20',
  });
  const byDim = Object.fromEntries(plan.facts.map((f) => [f.dim, f]));
  for (const f of plan.facts) {
    assert.ok(DIMS.includes(f.dim), `unknown dim ${f.dim}`);
    assert.ok(['pm', 'derived', 'extracted'].includes(f.basis.method), `${f.dim}: basis.method`);
    if (f.basis.method === 'derived') assert.ok(f.basis.formula, `${f.dim}: derived needs formula`);
    if (f.basis.method === 'extracted') assert.ok('quote' in f.basis && f.basis.source, `${f.dim}: extracted needs quote+source`);
    if (f.basis.method === 'pm') assert.equal(f.basis.locked, true, `${f.dim}: pm facts are provenance-locked`);
  }
  assert.equal(byDim.structure.value, 'one_step');
  assert.equal(byDim.structure.basis.method, 'pm');
  assert.equal(byDim.size_bucket.value, '5b_20b');
  assert.equal(byDim.era.value, '2025-2029');
  assert.equal(byDim.contested.value, true);
  assert.deepEqual(byDim.contested.basis.inputs, ['a1']); // basis inputs are row ids
  assert.equal(byDim.consideration_form.value, 'mixed'); // special_dividend + cvr
  assert.equal(byDim.filing_path.value, 'defm14a');
  assert.equal(byDim.formal_process.value, false);
  assert.deepEqual(plan.gaps, []);
});

test('deal_facts: underivable dims land in gaps with a reason (absence is data)', () => {
  const plan = buildDealFacts({ deal_id: 'bare', actions: [] });
  const gapDims = plan.gaps.map((g) => g.dim).sort();
  assert.deepEqual(gapDims, ['consideration_form', 'era', 'filing_path', 'sector', 'size_bucket', 'structure']);
  for (const g of plan.gaps) assert.ok(g.reason);
  // always-derivable bools still emit (complete scans, honest false)
  const dims = plan.facts.map((f) => f.dim).sort();
  assert.deepEqual(dims, ['contested', 'formal_process']);
});

test('deal_facts helpers: buckets, eras, consideration forms', () => {
  assert.equal(sizeBucketOf(9.9e8), 'lt_1b');
  assert.equal(sizeBucketOf(4.6e9), '1b_5b');
  assert.equal(sizeBucketOf(2.5e10), 'gte_20b');
  assert.equal(eraOf('2015-11-02'), '2015-2019');
  assert.equal(eraOf('garbage'), null);
  assert.equal(considerationFormOf(dyaxPS.pkg), 'cash_plus_cvr');
  assert.equal(considerationFormOf(null), null);
});

test('deal_facts SQL: idempotent upsert on the pk; locked facts never overwritten by a rebuild', () => {
  const plan = buildDealFacts({
    deal_id: 'dyax',
    pm: { structure: 'tender' },
    signedPackage: dyaxPS.pkg,
    actions: [],
    signing_date: '2015-11-02',
  });
  const sql = emitFactsSql(plan);
  assert.match(sql, /insert into pipeline_runs/);
  assert.match(sql, /on conflict on constraint v5_deal_facts_pk/);
  assert.match(sql, /is distinct from/);
  assert.match(sql, /'locked'/); // the locked guard is in the update predicate
  assert.equal(sql, emitFactsSql(plan)); // deterministic
});

/* ----------------------------- comparability ------------------------------ */

test('rule evaluation is three-valued: unknown context routes to unknown, never false', () => {
  const r = parseRule('outcome_present(signed) and dates_resolved(first_contact, signing)');
  assert.equal(evaluateRule(r, DEALS[0].ctx), true);
  assert.equal(evaluateRule(r, DEALS[2].ctx), false); // kraft: first_contact not resolved
  assert.equal(evaluateRule(r, { outcomes: new Set(['signed']), resolved_dates: null }), 'unknown');
  assert.equal(evaluateRule(r, { outcomes: new Set(['terminated']), resolved_dates: null }), false); // false dominates unknown
  assert.equal(evaluateRule(parseRule('track_count_known'), { track_count_known: null }), 'unknown');
});

test('comparability: Kraft is excluded from per-share stats with a typed reason (step-10 gate)', () => {
  const kraft = DEALS.find((d) => d.deal_id === 'kraft');
  const rows = computeComparability(kraft, registry);
  const ps = rows.find((r) => r.stat_family === 'per_share_economics');
  assert.equal(ps.status, 'missing_basis');
  assert.equal(ps.reason, 'mixed_value_basis');
  assert.ok(REASON_CODES.includes(ps.reason), 'reason is typed against the DDL check');
  // but Kraft is NOT suppressed elsewhere (II.9: a non-comparable deal never
  // suppresses its own independent rows)
  const other = rows.find((r) => r.stat_family === 'consideration');
  assert.equal(other.status, 'comparable');
  assert.equal(other.reason, null);
});

test('comparability: incomplete deals excluded thin_extraction; deal-specific flags honored; per-share metsera/dyax comparable', () => {
  const thin = DEALS.find((d) => d.deal_id === 'thin-deal');
  assert.deepEqual(comparabilityStatus(thin, 'process_timing'), { status: 'excluded', reason: 'thin_extraction' });
  const sw = DEALS.find((d) => d.deal_id === 'secureworks');
  assert.deepEqual(comparabilityStatus(sw, 'per_share_economics'), { status: 'excluded', reason: 'deal_specific' });
  assert.deepEqual(comparabilityStatus(sw, 'exclusivity'), { status: 'comparable', reason: null });
  assert.deepEqual(comparabilityStatus(DEALS[0], 'per_share_economics'), { status: 'comparable', reason: null });
  assert.deepEqual(comparabilityStatus(DEALS[1], 'per_share_economics'), { status: 'comparable', reason: null });
});

test('every comparability row from the builder satisfies the DDL constraints (typed reason iff non-comparable)', () => {
  for (const deal of DEALS) {
    for (const r of computeComparability(deal, registry)) {
      if (r.status === 'comparable') assert.equal(r.reason, null);
      else assert.ok(REASON_CODES.includes(r.reason), `${deal.deal_id}/${r.stat_family}: reason '${r.reason}' not typed`);
    }
  }
});

/* --------------------- six-count worked proofs (gate) --------------------- */

test('worked proof: median first_contact_to_signing_days six counts over the fixture matrix', () => {
  const spec = registry.stats.find((s) => s.stat_key === 'first_contact_to_signing_days');
  const d = computeDenominators(spec, DEALS, registry);
  // eligible: signed deals = metsera, dyax, kraft, thin-deal (secureworks concluded_standalone out)
  assert.equal(d.eligible, 4);
  assert.equal(d.applicable, 4); // all_deals
  // examined: dates_resolved(first_contact, signing) AND deal COMPLETE —
  // kraft out (first_contact unresolved), thin-deal out (guard 0.8 < bar)
  assert.equal(d.examined, 2);
  assert.equal(d.comparable, 2);
  assert.equal(d.present, 2); // metsera 220, dyax 150
  assert.deepEqual(d.value_deal_ids.sort(), ['dyax', 'metsera']);
  // exclusions carry stage + typed reason, per deal
  const byDeal = Object.fromEntries(d.excluded.map((e) => [e.deal_id, e]));
  assert.equal(byDeal.secureworks.stage, 'eligible');
  assert.equal(byDeal.kraft.stage, 'examined');
  assert.equal(byDeal['thin-deal'].reason, 'thin_extraction');
  // no aggregate can read a non-comparable deal: value ids ⊆ comparable set
  assert.ok(!d.value_deal_ids.includes('thin-deal') && !d.value_deal_ids.includes('kraft'));
});

test('worked proof: exclusivity_grant_rate prevalence with the honest denominator (never "of all deals")', () => {
  const spec = registry.stats.find((s) => s.stat_key === 'exclusivity_grant_rate');
  const d = computeDenominators(spec, DEALS, registry);
  // eligible: F4 present = metsera, secureworks, thin-deal (dyax & kraft never had exclusivity on the table)
  assert.equal(d.eligible, 3);
  // examined∩complete: thin-deal fails COMPLETE ⇒ metsera + secureworks
  assert.equal(d.examined, 2);
  assert.equal(d.comparable, 2);
  // present: metsera granted; secureworks examined-and-absent (false = data, stays in denominator)
  assert.equal(d.present, 1);
  assert.equal(d.denominator, 2);
  assert.equal(prevalence(d), 0.5); // 1 of 2 eligible-examined, NOT 1 of 5 deals
  const notEligible = d.excluded.filter((e) => e.reason === 'not_eligible').map((e) => e.deal_id).sort();
  assert.deepEqual(notEligible, ['dyax', 'kraft']);
});

test('empty denominator yields null prevalence, never zero', () => {
  const spec = registry.stats.find((s) => s.stat_key === 'exclusivity_grant_rate');
  const none = computeDenominators(spec, [DEALS[1]], registry); // dyax: not eligible
  assert.equal(none.denominator, 0);
  assert.equal(prevalence(none), null);
});

test('comparability SQL: upsert on pk, typed-reason enforcement at emission time', () => {
  const rows = computeComparability(DEALS.find((d) => d.deal_id === 'kraft'), registry);
  const sql = emitCompSql('kraft', rows);
  assert.match(sql, /on conflict on constraint v5_comparability_pk/);
  assert.match(sql, /insert into pipeline_runs/);
  assert.equal(sql, emitCompSql('kraft', rows)); // deterministic
  assert.throws(
    () => emitCompSql('kraft', [{ deal_id: 'kraft', stat_family: 'exclusivity', status: 'excluded', reason: 'because' }]),
    /untyped reason/
  );
});
