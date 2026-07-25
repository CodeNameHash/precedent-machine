// WP-V5-014 — agg_stats: the six honest denominators, typed values, and the
// II.8 law that every stored drill_query reproduces its published n.
//
// The drill is executed for real, through lib/query-exec, against a PostgREST
// emulator — so a mis-composed drill fails here, not in production.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { FakeRest } = require('../query-exec/fake-client');
const { execute } = require('../../lib/query-exec');
const { validate } = require('../../lib/query-ir/validate');
const { loadStatRegistry } = require('../../lib/resolve/comparability');
const { buildAggStats, verifyDrills, buildDrill, median, quantile, SIX_COUNTS } = require('../../lib/publish/stats');
const { MEASURES, SUPPRESSED_STATS, isSuppressed, assertMeasureCoverage, measuresOf, ruleContext, completeOf } = require('../../lib/publish/measures');
const { planPublish } = require('../../lib/publish');
const { typesByFamily } = require('../../lib/publish/load');
const { makeLedger, makeTables } = require('./fixtures');

const registry = loadStatRegistry();

test('every SIGNED stat has a measure and no measure exists for an unsigned stat', () => {
  assert.equal(assertMeasureCoverage(registry), true);
  assert.equal(Object.keys(MEASURES).length, registry.stats.length);
  assert.equal(registry.stats.length, 14);
});

test('median / quantile never coerce an absence to zero', () => {
  assert.equal(median([]), null);
  assert.equal(median([null, undefined]), null);
  assert.equal(median([1, 3]), 2);
  assert.equal(median([1, 2, 3]), 2);
  assert.equal(quantile([1, 2, 3, 4], 0.25), 1.75);
  assert.equal(quantile([], 0.5), null);
});

function shapesFrom(ledger) {
  return ledger.deals.map((d) => {
    const deal = ledger.byDeal.get(d.deal_id);
    const signingDate = deal.actions.find((a) => a.action_type === 'document_executed') ? '2020-05-01' : null;
    const firstContact = null;
    return {
      deal_id: d.deal_id,
      ctx: ruleContext(deal, deal.tracks, signingDate, firstContact),
      complete: completeOf(deal),
      flags: {},
      per_share: { has_firm_per_share_headline: true, mixed_value_basis: false },
      measures: measuresOf({
        deal,
        tracksOfDeal: deal.tracks,
        phasesByTrack: ledger.phasesByTrack,
        signingDate,
        firstContact,
        signedPackage: deal.packages[0] || null,
        priceBumpPct: null,
      }),
    };
  });
}

test('all 14 stats produce a row with the six honest denominators, properly nested', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, {
    excludedCounts: { open_world: 1, guard_failed: 1, date_unknown: 1 },
  });
  assert.equal(rows.length, 14);
  for (const r of rows) {
    for (const k of SIX_COUNTS) {
      // A SUPPRESSED stat nulls `present` on purpose (B1); every other count,
      // on every stat, is a published number.
      if (r._suppressed && k === 'present') {
        assert.equal(r.denominators[k], null, `${r.stat_key} withholds ${k}`);
        continue;
      }
      assert.equal(typeof r.denominators[k], 'number', `${r.stat_key} publishes ${k}`);
    }
    if (r._suppressed) continue;
    const d = r.denominators;
    assert.ok(d.eligible >= d.applicable, `${r.stat_key}: eligible >= applicable`);
    assert.ok(d.applicable >= d.examined, `${r.stat_key}: applicable >= examined`);
    assert.ok(d.examined >= d.comparable, `${r.stat_key}: examined >= comparable`);
    assert.ok(d.comparable >= d.present, `${r.stat_key}: comparable >= present`);
    assert.equal(d.denominator, d.comparable);
  }
});

test('published values travel typed: {value, unit, basis_ref}', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  for (const r of rows) {
    assert.ok('value' in r.value && 'unit' in r.value && 'basis_ref' in r.value, `${r.stat_key} envelope`);
    assert.equal(r.value.basis_ref.table, 'agg_stats');
    assert.equal(typeof r.value.unit, 'string');
    if (r.value.value === null) assert.ok(r.value.null_reason, `${r.stat_key}: a null value states its reason`);
  }
});

test('prevalence stats publish a rate, never a raw count', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  for (const r of rows) {
    const spec = registry.stats.find((s) => s.stat_key === r.stat_key);
    if (spec.denominator_semantics !== 'prevalence') continue;
    assert.equal(r.value.unit, 'rate');
    if (r.value.value !== null) assert.ok(r.value.value >= 0 && r.value.value <= 1);
  }
});

test('exclusion reasons are TYPED, and every exclusion names a stage and a deal', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  for (const r of rows) {
    assert.deepEqual(r.excluded.untyped_reasons, [], `${r.stat_key} publishes only typed reasons`);
    for (const e of r.excluded.by_stage) {
      assert.ok(e.stage, 'exclusion names its stage');
      assert.ok(e.reason, 'exclusion names its reason');
      assert.ok(e.deal_id, 'exclusion names its deal');
    }
    assert.ok('null_classes' in r.excluded, 'II.9 null classification is published');
  }
});

test('the II.7 exclusion counts are baked in at publish', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, {
    excludedCounts: { open_world: 3, guard_failed: 5, date_unknown: 7 },
  });
  assert.equal(rows[0].excluded.open_world, 3);
  assert.equal(rows[0].excluded.guard_failed, 5);
  assert.equal(rows[0].excluded.date_unknown, 7);
});

test('every drill_query is valid IR and REPRODUCES its published n (II.8)', async () => {
  const ledger = makeLedger();
  const rows = buildAggStats(shapesFrom(ledger), registry, { excludedCounts: {} });
  const client = new FakeRest(makeTables());
  const report = await verifyDrills(rows, (ir, o) => execute(ir, { ...o, client }), {
    release_id: null,
    expandedTypes: typesByFamily(),
  });
  assert.equal(report.length, 14);
  for (const r of report) {
    assert.equal(r.ok, true, `${r.stat_key}: drill reproduces n (${JSON.stringify(r.attempts)})`);
  }
  for (const row of rows) {
    if (row._suppressed) {
      assert.equal(row.drill_query, null, `${row.stat_key} is suppressed and stores no drill`);
      continue;
    }
    assert.ok(row.drill_query, `${row.stat_key} stores a drill`);
    assert.equal(validate(row.drill_query).ok, true, `${row.stat_key} drill is validator-clean`);
    const res = await execute(row.drill_query, { client });
    assert.equal(res.rows.length, row.n, `${row.stat_key}: drill rows == published n`);
    assert.equal(new Set(res.rows.map((x) => x.deal_id)).size, row.n, `${row.stat_key}: distinct deals == n`);
  }
});

test('a stat with an empty cohort publishes n=0 and a drill that returns nothing', async () => {
  const client = new FakeRest(makeTables());
  const ir = buildDrill('some_stat', { action_types: ['board_met'] }, [], {});
  assert.equal(validate(ir).ok, true);
  const res = await execute(ir, { client });
  assert.equal(res.rows.length, 0);
});

test('the drill is bounded: per_deal_cap 1 and an explicit page size (no unbounded scan)', () => {
  const ir = buildDrill('s', { action_types: ['board_met'] }, ['D-ONE', 'D-TWO'], {});
  assert.equal(ir.limit_contract.per_deal_cap, 1);
  assert.equal(ir.limit_contract.page_size, 2);
  assert.equal(ir.kind, 'FILTER_LIST');
});

test('planPublish emits one agg_stats row per signed stat, in a stable order', () => {
  const p1 = planPublish(makeLedger(), { registry });
  const p2 = planPublish(makeLedger(), { registry });
  assert.equal(p1.agg_stats.length, 14);
  assert.deepEqual(
    p1.agg_stats.map((r) => r.stat_key),
    [...p1.agg_stats.map((r) => r.stat_key)].sort()
  );
  assert.equal(p1.content_hash, p2.content_hash, 'two plans over unchanged input hash identically');
});

test('structural non-eligibility is published apart from the TYPED comparability reasons', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const { REASON_CODES } = require('../../lib/resolve/comparability');
  for (const r of rows) {
    for (const k of Object.keys(r.excluded.reasons)) {
      assert.ok(REASON_CODES.includes(k), `${r.stat_key}: '${k}' is a typed II.9 reason code`);
    }
    for (const k of Object.keys(r.excluded.stage_exclusions)) {
      assert.ok(['not_eligible', 'not_applicable'].includes(k), `${r.stat_key}: '${k}' is a structural stage marker`);
    }
    assert.deepEqual(r.excluded.untyped_reasons, []);
  }
});

test('the AGGREGATE executor reads the published row with ZERO untyped reasons', async () => {
  const ledger = makeLedger();
  const rows = buildAggStats(shapesFrom(ledger), registry, { excludedCounts: { open_world: 1, guard_failed: 1, date_unknown: 1 } });
  const tables = makeTables();
  tables.stat_registry = registry.stats.map((s) => ({ ...s }));
  tables.releases = [{ release_id: 'rel-x', created_at: '2026-01-01T00:00:00Z', publish_run_ids: [], vocab_version_id: null, extractor_versions: [], deal_watermarks: { 'D-ONE': 9, 'D-TWO': 9 } }];
  const client = new FakeRest(tables);
  await verifyDrills(rows, (ir, o) => execute(ir, { ...o, client }), { release_id: null, expandedTypes: typesByFamily() });
  tables.agg_stats = rows.map((r) => {
    const { _plan, stat_family, ...rest } = r;
    return { id: `ag-${r.stat_key}`, ...rest, release_id: 'rel-x' };
  });
  for (const row of rows) {
    // A suppressed stat has no drill, and the IR forbids `drill: null` — so a
    // caller replaying a stored drill must OMIT the key, exactly as the UI must.
    const aggregate = { stat_key: row.stat_key };
    if (row.drill_query) aggregate.drill = row.drill_query;
    const res = await execute({ kind: 'AGGREGATE', aggregate }, { client, release_id: 'rel-x' });
    assert.equal(res.stat_available, true, `${row.stat_key} is served`);
    assert.deepEqual(res.untyped_reasons, [], `${row.stat_key}: the executor sees no untyped reason`);
    if (row._suppressed) {
      assert.equal(res.rows[0].value.value, null, `${row.stat_key}: suppressed, no number served`);
      assert.equal(res.drill, null, `${row.stat_key}: suppressed, no drill executed`);
      continue;
    }
    assert.equal(res.denominators_complete, true, `${row.stat_key}: all six counts published`);
    assert.equal(res.drill.reproduces_published_n, true, `${row.stat_key}: drill reproduces n`);
    assert.equal(res.drill.release_broken, false);
  }
});

/* ------------------------ M1 blocker B1: suppression ---------------------- */
//
// The signed measure names an ACTION-substrate signal (`exclusivity_declined
// action present`). The corpus contains no such action and no F4 action carries
// attrs.posture, so the publisher's predicate collapses onto
// exclusivity_terminated — which INVERTS the stat: the one contributing deal
// granted exclusivity and terminated it later, while the deals that actually
// refused sit in the denominator as non-decliners. The decline lives in the
// POSITION substrate, which the stat cannot see and which II.9 forbids the
// publisher from reaching for on its own authority.
//
// So the stat serves NO NUMBER until the spec and the measure agree. These
// tests fail the moment anyone republishes a value for it.

test('B1: the suppressed stat serves NO numeric value, only a typed null with its reason', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const row = rows.find((r) => r.stat_key === 'exclusivity_declined_rate');
  assert.equal(row.value.value, null, 'no number is served');
  assert.equal(row.value.suppressed, true);
  assert.equal(row.value.null_reason, 'measure_substrate_mismatch_pending_signoff');
  assert.equal(row.value.distribution, null);
  assert.ok(row.value.note.includes('position'), 'the human note explains the substrate mismatch');
  assert.ok(row.value.seed_measure && row.value.publisher_measure, 'both readings are named');
});

test('B1: the suppressed stat publishes NO numerator — n is null, never 0', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const row = rows.find((r) => r.stat_key === 'exclusivity_declined_rate');
  assert.equal(row.n, null, 'n null: a numerator would assert the disputed claim');
  assert.equal(row.denominators.present, null, 'present null, not zero — zero is itself a claim');
  assert.equal(row.denominators.present_null_reason, 'measure_substrate_mismatch_pending_signoff');
  assert.deepEqual(row.denominators.contributing_deal_ids, []);
});

test('B1: the suppressed stat still publishes its measure-independent cohort (absence is data)', () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const row = rows.find((r) => r.stat_key === 'exclusivity_declined_rate');
  for (const k of ['eligible', 'applicable', 'examined', 'comparable', 'excluded']) {
    assert.equal(typeof row.denominators[k], 'number', `${k} is still published`);
  }
  assert.ok(row.excluded.suppressed, 'the suppression is itself a disclosed exclusion');
  assert.equal(row.excluded.suppressed.stage, 'measure');
  assert.ok(row.excluded.suppressed.raised_by.includes('B1'));
});

test('B1: the suppressed stat stores NO drill — no evidence rows for a withheld claim', async () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const client = new FakeRest(makeTables());
  const report = await verifyDrills(rows, (ir, o) => execute(ir, { ...o, client }), {
    release_id: null,
    expandedTypes: typesByFamily(),
  });
  const row = rows.find((r) => r.stat_key === 'exclusivity_declined_rate');
  assert.equal(row.drill_query, null, 'the drill is absent, not merely unverified');
  const entry = report.find((r) => r.stat_key === 'exclusivity_declined_rate');
  assert.equal(entry.suppressed, true);
  assert.equal(entry.chosen_shape, 'suppressed');
  assert.equal(entry.ok, true, 'suppression is a clean outcome, not a gate failure');
});

test('B1: the other 13 stats still serve numbers and verified drills', async () => {
  const rows = buildAggStats(shapesFrom(makeLedger()), registry, { excludedCounts: {} });
  const client = new FakeRest(makeTables());
  await verifyDrills(rows, (ir, o) => execute(ir, { ...o, client }), { release_id: null, expandedTypes: typesByFamily() });
  const numeric = rows.filter((r) => !r._suppressed);
  assert.equal(numeric.length, 13, 'exactly one stat is suppressed');
  for (const r of numeric) {
    assert.ok(r.drill_query, `${r.stat_key} keeps its drill`);
    assert.equal(typeof r.n, 'number', `${r.stat_key} keeps its numerator`);
  }
});

test('B1: the executor serves the suppressed stat as a typed null and never calls it release-broken', async () => {
  const ledger = makeLedger();
  const rows = buildAggStats(shapesFrom(ledger), registry, { excludedCounts: {} });
  const tables = makeTables();
  tables.stat_registry = registry.stats.map((s) => ({ ...s }));
  tables.releases = [{ release_id: 'rel-x', created_at: '2026-01-01T00:00:00Z', publish_run_ids: [], vocab_version_id: null, extractor_versions: [], deal_watermarks: { 'D-ONE': 9, 'D-TWO': 9 } }];
  const client = new FakeRest(tables);
  await verifyDrills(rows, (ir, o) => execute(ir, { ...o, client }), { release_id: null, expandedTypes: typesByFamily() });
  tables.agg_stats = rows.map((r) => {
    const { _plan, _suppressed, stat_family, ...rest } = r;
    return { id: `ag-${r.stat_key}`, ...rest, release_id: 'rel-x' };
  });
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_declined_rate' } },
    { client, release_id: 'rel-x' }
  );
  assert.equal(res.rows[0].value.value, null, 'the executor serves no number');
  assert.equal(res.rows[0].n.value, null, 'the executor serves no numerator');
  assert.equal(res.rows[0].drill_query, null, 'no drill reaches the UI');
  assert.equal(res.drill, null, 'nothing was executed as evidence');
  assert.equal(res.denominators_complete, false, 'the missing numerator is DISCLOSED, not hidden');
  assert.deepEqual(res.missing_counts, ['present']);
});

test('B1: suppression is declared in the measures module, not improvised per call', () => {
  assert.equal(isSuppressed('exclusivity_declined_rate'), true);
  assert.equal(isSuppressed('exclusivity_grant_rate'), false);
  const s = SUPPRESSED_STATS.exclusivity_declined_rate;
  assert.ok(s.null_reason && s.note && s.resolution, 'a suppression states reason, evidence and the way out');
});

test('B1: the publisher does NOT reach into the position substrate on its own authority (II.9)', () => {
  const src = require('node:fs').readFileSync(require.resolve('../../lib/publish/measures.js'), 'utf8');
  // Scope the search to the MEASURES table itself: SUPPRESSED_STATS above it
  // legitimately DISCUSSES the position substrate in its explanatory note.
  const table = src.slice(src.indexOf('const MEASURES = {'));
  const body = table.slice(table.indexOf('  exclusivity_declined_rate: {'), table.indexOf('  pause_then_resume_rate:'));
  assert.ok(body.length > 0 && body.length < 2000, 'located the measure body');
  assert.ok(!body.includes('stance'), 'the measure still reads only what the signed spec names');
});
