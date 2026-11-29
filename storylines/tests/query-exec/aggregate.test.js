// WP-V5-015 — AGGREGATE executor: signed specs, the cohort gate, six-count
// denominators, typed non-comparable reasons, and the drill that must
// reproduce the published n.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client(mutate) {
  const tables = build();
  if (mutate) mutate(tables);
  return new FakeRest(tables);
}

const COHORT = [{ field: 'structure', op: 'eq', value: 'one_step_merger' }];

const AGG = {
  kind: 'AGGREGATE',
  level: 'deal',
  aggregate: { stat_key: 'exclusivity_grant_rate', cohort: COHORT },
};

test('the stat resolves through stat_registry and echoes its signed spec', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.stat_available, true);
  assert.equal(res.stat_spec.stat_key, 'exclusivity_grant_rate');
  assert.equal(res.stat_spec.denominator_semantics, 'prevalence');
  assert.equal(res.stat_spec.eligibility_rule, 'all_deals');
  assert.deepEqual(res.stat_spec.rule_terms.applicability, ['action_family_present']);
  assert.equal(res.stat_spec.approved_by, 'ben');
});

test('a stat_key outside the registry returns a typed exclusion, not an empty page', async () => {
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'made_up_stat' } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.stat_available, false);
  assert.equal(res.exclusion_reason, 'stat_not_in_registry');
  assert.equal(res.coverage.exclusions[0].reason, 'stat_not_in_registry');
});

test('a retired stat cannot answer', async () => {
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'retired_stat' } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.exclusion_reason, 'stat_not_active');
});

test('an unpublished cohort materializes an explicit exclusion row (absence is data)', async () => {
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: [{ field: 'structure', op: 'eq', value: 'consent_solicitation' }] } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.exclusion_reason, 'cohort_not_published');
  assert.equal(res.published_cohorts.length, 1);
});

test('all six honest denominators are returned, typed', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  const d = res.rows[0].denominators;
  assert.deepEqual(Object.keys(d).sort(), ['applicable', 'comparable', 'eligible', 'examined', 'excluded', 'present'].sort());
  for (const [k, v] of Object.entries(d)) {
    assert.equal(v.unit, 'count', `${k} is a typed count`);
    assert.equal(v.basis_ref.table, 'agg_stats');
  }
  assert.equal(d.present.value, 2);
  assert.equal(d.comparable.value, 4);
  assert.equal(res.denominators_complete, true);
});

test('prevalence is recomputed through the shared module with the honest denominator', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  const p = res.rows[0].prevalence;
  assert.equal(p.recomputed.value, 0.5);
  assert.equal(p.recomputed.unit, 'rate');
  assert.equal(p.denominator_label, 'present ÷ (examined ∩ eligible ∩ applicable ∩ comparable)');
  assert.equal(p.agrees_with_published, true);
});

test('a publisher value disagreeing with the recomputed prevalence is reported, not hidden', async () => {
  const res = await execute(AGG, {
    client: client((t) => { t.agg_stats[0].value = 0.9; }),
    release_id: RELEASE_ID,
  });
  assert.equal(res.rows[0].prevalence.agrees_with_published, false);
});

test('non-comparable deals are listed with typed reason codes', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  const nc = res.rows[0].non_comparable;
  assert.deepEqual(nc.map((r) => r.deal_id).sort(), ['D-EX2', 'D-NO']);
  assert.ok(nc.every((r) => r.reason_typed), 'every reason is in the PM/DS typed vocabulary');
  assert.deepEqual(res.untyped_reasons, []);
});

test('an untyped reason code is surfaced rather than silently accepted', async () => {
  const res = await execute(AGG, {
    client: client((t) => { t.comparability.push({ deal_id: 'D-X', stat_family: 'process_prevalence', status: 'excluded', reason: 'vibes' }); }),
    release_id: RELEASE_ID,
  });
  assert.deepEqual(res.untyped_reasons, ['vibes']);
});

test('AGGREGATE coverage comes from the precomputed excluded field (II.7)', async () => {
  const c = client();
  const res = await execute(AGG, { client: c, release_id: RELEASE_ID });
  assert.equal(res.coverage.open_world_hits.value, 3);
  assert.equal(res.coverage.guard_failed_hits.value, 1);
  assert.equal(res.coverage.date_fuzzy.value, 2);
  assert.ok(!c.calls.some((call) => call.table === 'coverage_index'), 'no coverage_index lookup for AGGREGATE');
  assert.ok(res.coverage.exclusions.some((e) => e.reason === 'thin_extraction'));
});

test('the drill executes at the release watermark and must reproduce the published n', async () => {
  const drill = {
    kind: 'FILTER_LIST',
    level: 'deal',
    deal_filters: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: COHORT, drill } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.drill.executed, true);
  assert.equal(res.drill.published_n.value, 2);
  assert.equal(res.drill.drill_distinct_deals.value, 2);
  assert.equal(res.drill.reproduces_published_n, true);
  assert.equal(res.drill.release_broken, false);
  assert.equal(res.drill.result.release.release_id, RELEASE_ID);
});

test('a drill that cannot reproduce n marks the release broken', async () => {
  const drill = {
    kind: 'FILTER_LIST',
    level: 'deal',
    deal_filters: [{ field: 'structure', op: 'eq', value: 'tender_offer' }],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: COHORT, drill } },
    { client: client((t) => { t.agg_stats[0].n = 5; }), release_id: RELEASE_ID }
  );
  assert.equal(res.drill.reproduces_published_n, false);
  assert.equal(res.drill.release_broken, true);
});

test('the aggregate row cites its drill query rather than pretending to have a span', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows[0].citation.unresolved_reason, 'aggregate_cites_drill_query');
  assert.equal(res.rows[0].value.unit, 'rate');
  assert.equal(res.rows[0].n.unit, 'count');
});

/* ---- M1 re-verify MINOR: a suppressed stat's typed reason must reach the card ---- */

const SUPPRESSED = { kind: 'AGGREGATE', level: 'deal', aggregate: { stat_key: 'suppressed_stat' } };

test('a suppressed stat serves the PUBLISHED null_reason, not a generic placeholder', async () => {
  const res = await execute(SUPPRESSED, { client: client(), release_id: RELEASE_ID });
  const row = res.rows[0];
  assert.equal(row.value.value, null);
  assert.equal(row.value.reason, 'measure_substrate_mismatch_pending_signoff');
  assert.notEqual(row.value.reason, 'no_published_value');
});

test('the suppression record travels typed, with the note and who resolves it', async () => {
  const res = await execute(SUPPRESSED, { client: client(), release_id: RELEASE_ID });
  const s = res.rows[0].suppression;
  assert.equal(s.suppressed, true);
  assert.equal(s.null_reason, 'measure_substrate_mismatch_pending_signoff');
  assert.equal(s.stage, 'measure');
  assert.match(s.note, /signed measure names an exclusivity_declined action/);
  assert.equal(s.raised_by, 'M1 adversarial review, blocker B1');
  assert.match(s.resolution, /Ben rules/);
  assert.ok(s.seed_measure && s.publisher_measure, 'both readings of the measure are carried');
  assert.equal(res.suppressed, true, 'and it is visible at the envelope top level');
});

test('the object-valued suppressed block reaches coverage.exclusions with its typed reason', async () => {
  const res = await execute(SUPPRESSED, { client: client(), release_id: RELEASE_ID });
  const ex = res.coverage.exclusions.find((e) => e.reason === 'measure_substrate_mismatch_pending_signoff');
  assert.ok(ex, 'the suppression is disclosed as a typed exclusion, not skipped');
  assert.equal(ex.stage, 'measure');
  assert.equal(ex.count.value, 1);
  assert.ok(!res.coverage.exclusions.some((e) => e.reason === 'suppressed'), 'never the bare key name');
});

test('the shipped TypedNumber renders a plain dash in its summary, but the suppression reason still reaches the rendered output via the "why?" reveal (gate-review requirement: suppression reason must not be dropped)', async () => {
  const { TypedNumber, formatTypedNumber } = require('../../components/chrome/fidelity/TypedNumber');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const res = await execute(SUPPRESSED, { client: client(), release_id: RELEASE_ID });

  // Design-polish pass (2026-07-25): the one-line summary a partner scans is
  // just an em-dash now — the raw reason code no longer sits inline next to
  // it (that was the "renders like garbage" complaint). But the reason must
  // still be machine-findable in the rendered markup, inside the disclosure.
  assert.equal(formatTypedNumber(res.rows[0].value), '—');
  const html = renderToStaticMarkup(React.createElement(TypedNumber, { number: res.rows[0].value }));
  assert.match(html, />—</);
  assert.match(html, /measure_substrate_mismatch_pending_signoff/);
  assert.match(html, /why\?/);
});

test('an unsuppressed stat carries no suppression record', async () => {
  const res = await execute(AGG, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows[0].suppression, null);
  assert.equal(res.suppressed, false);
});
