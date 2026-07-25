// WP-V5-014 (step 12) — agg_stats construction.
//
// REBUILD-ROADMAP II.7: "agg_stats(stat_key, cohort, value, n, drill_query,
// excluded, release_id) — all market stats precomputed WITH their exclusion
// counts (open-world/guard-failed/date-unknown) baked in at publish;
// drill-down = stored bounded query."
// II.8 (binding): "agg_stats.drill_query executes against its own release's
// watermark and MUST return exactly the published n — a drill that can't
// reproduce its aggregate marks the release broken."
//
// The six honest denominators and the cohort gate are NOT reimplemented here:
// computeDenominators / prevalence / comparabilityStatus come from
// lib/resolve/comparability.js, the null semantics from lib/stats-semantics,
// and the published `unit` from the executor's own unitFor(), so the number
// the publisher writes and the number the executor reads are typed the same
// way by construction.

'use strict';

const { computeDenominators, prevalence, REASON_CODES } = require('../resolve/comparability');
const { isNullish, classifyNull, fillRate, SEMANTICS_VERSION } = require('../stats-semantics');
const { unitFor, SIX_COUNTS } = require('../query-exec/kinds/aggregate');
const { validate } = require('../query-ir/validate');
const { MEASURES, SUPPRESSED_STATS, isSuppressed } = require('./measures');

const STATS_VERSION = 'publish-stats-v1.0.0';

// The published cohort. One cohort per stat for release 1: the market cohort
// the signed spec itself defines (COMPLETE ∧ COMPARABLE deals passing the
// stat's eligibility/applicability/examined rules). It is stored as the empty
// object — "the stat's own cohort", the shape the executor's cohortKey()
// canonicalizes an absent `cohort` to — rather than as an invented predicate
// list, because minting cohort predicates would be minting vocabulary.
const DEFAULT_COHORT = {};

/** Median with the standard even-count convention; null (never 0) if empty. */
function median(values) {
  const xs = values.filter((v) => !isNullish(v)).map(Number).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = xs.length >> 1;
  return xs.length % 2 ? xs[mid] : Math.round(((xs[mid - 1] + xs[mid]) / 2) * 1e6) / 1e6;
}

function quantile(values, q) {
  const xs = values.filter((v) => !isNullish(v)).map(Number).sort((a, b) => a - b);
  if (!xs.length) return null;
  const pos = (xs.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return xs[lo];
  return Math.round((xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)) * 1e6) / 1e6;
}

/**
 * The published drill query for one stat.
 *
 * Shape: FILTER_LIST over the stat's evidence action types (or track phases),
 * restricted by an EXPLICIT deal-id predicate to the deals that contributed,
 * with per_deal_cap 1 so `rows.length === distinct deals === n`. Both of the
 * executor's reproduction tests then hold, and every returned row is a real
 * citation from a contributing deal rather than a synthetic count.
 *
 * `shape: 'deal_scope'` is the documented fallback: some stats (bidder_count,
 * cvr_present_rate) have contributing deals whose evidence lives in a substrate
 * the IR cannot select for every member — a deal that contributed the value 0
 * bidding tracks has no bidding phase row. Rather than publish a drill that
 * silently under-returns, the builder verifies the evidence drill and falls
 * back to a deal-scoped selector, recording which shape was used.
 */
function buildDrill(statKey, evidence, dealIds, { shape = 'evidence' } = {}) {
  const ids = [...dealIds].sort();
  const pageSize = Math.max(ids.length, 1);

  if (shape === 'deal_scope' || !ids.length) {
    return {
      kind: 'FILTER_LIST',
      level: 'deal',
      select: {
        union: [
          {
            source: 'actions',
            where: [{ field: 'deal_id', op: 'in', value: ids.length ? ids : ['__none__'] }],
            note: `deals contributing to ${statKey}`,
          },
        ],
        note: 'deal-scoped drill: the contributing deal set itself',
      },
      limit_contract: { page_size: pageSize, per_deal_cap: 1 },
      note: `drill for ${statKey}: one citation per contributing deal (n = distinct deals)`,
    };
  }

  const union = [];
  const ev = evidence || {};
  // Free-form selectors, for measures whose evidence is not an action-type
  // list — e.g. ruling A's exclusivity decline, which lives in the POSITION
  // substrate. The measure supplies the predicate; the builder only appends
  // the deal restriction, so the drill cites the very rows the numerator
  // counted rather than a nearby proxy.
  for (const sel of ev.selectors || []) {
    const dealField = sel.source === 'track_phases' ? 'track.deal_id' : 'deal_id';
    union.push({
      ...sel,
      where: [...sel.where, { field: dealField, op: 'in', value: ids }],
    });
  }
  if (ev.action_types) {
    union.push({
      source: 'actions',
      where: [
        { field: 'action_type', op: 'in', value: [...ev.action_types].sort() },
        { field: 'deal_id', op: 'in', value: ids },
      ],
      note: `evidence actions for ${statKey}`,
    });
  }
  if (ev.families && ev.expanded_types && ev.expanded_types.length) {
    // Families are not a column; the caller expands them to action types.
    union.push({
      source: 'actions',
      where: [
        { field: 'action_type', op: 'in', value: [...ev.expanded_types].sort() },
        { field: 'deal_id', op: 'in', value: ids },
      ],
      note: `evidence actions (${ev.families.join(',')}) for ${statKey}`,
    });
  }
  if (ev.track_phases) {
    union.push({
      source: 'track_phases',
      where: [
        { field: 'phase', op: 'in', value: [...ev.track_phases].sort() },
        { field: 'track.deal_id', op: 'in', value: ids },
      ],
      note: `evidence track phases for ${statKey}`,
    });
  }
  if (!union.length) return buildDrill(statKey, evidence, dealIds, { shape: 'deal_scope' });

  return {
    kind: 'FILTER_LIST',
    level: 'deal',
    select: { union, note: `evidence drill for ${statKey}` },
    limit_contract: { page_size: pageSize, per_deal_cap: 1 },
    note: `drill for ${statKey}: one citation per contributing deal (n = distinct deals)`,
  };
}

/**
 * Build one agg_stats row.
 *
 * @param {object} spec signed stat_registry entry
 * @param {Array} dealShapes deal shapes (ctx / complete / flags / per_share /
 *   measures) as consumed by lib/resolve/comparability
 * @param {object} registry loaded stat-registry seed
 * @param {object} ctx {expandedTypes: Map<family, string[]>, excludedCounts}
 */
function buildStatRow(spec, dealShapes, registry, ctx = {}) {
  const d = computeDenominators(spec, dealShapes, registry);
  const contributing = d.value_deal_ids;
  const values = contributing
    .map((id) => (dealShapes.find((s) => s.deal_id === id) || { measures: {} }).measures[spec.stat_key])
    .filter((v) => typeof v === 'number');

  const unit = unitFor(spec);
  let value = null;
  let distribution = null;

  if (spec.denominator_semantics === 'prevalence') {
    const p = prevalence(d);
    value = p === null ? null : Math.round(p * 1e6) / 1e6;
  } else if (spec.denominator_semantics === 'median') {
    value = median(values);
  } else {
    // distribution: the published scalar is the median (the one number a
    // headline can carry); the shape travels alongside it, never instead of it.
    value = median(values);
    distribution = values.length
      ? {
          min: Math.min(...values),
          p25: quantile(values, 0.25),
          median: median(values),
          p75: quantile(values, 0.75),
          max: Math.max(...values),
          n_values: values.length,
        }
      : null;
  }

  // II.9 null classification over the whole examined population, so a null
  // value is labelled MISSING / NOT_APPLICABLE / unknown, never blank.
  const allValues = dealShapes.map((s) => s.measures[spec.stat_key]);
  const fr = fillRate(allValues);
  const nullClasses = {};
  for (const s of dealShapes) {
    const c = classifyNull(s.measures[spec.stat_key], fr);
    nullClasses[c] = (nullClasses[c] || 0) + 1;
  }

  const denominators = {
    eligible: d.eligible,
    applicable: d.applicable,
    examined: d.examined,
    present: d.present,
    comparable: d.comparable,
    excluded: d.excluded.length,
    // The distinct-deal ID sets behind the counts — the executor accepts
    // either an array or a number, and the ids make the counts auditable.
    denominator: d.denominator,
    denominator_label: 'examined ∩ eligible ∩ applicable ∩ comparable',
    contributing_deal_ids: contributing,
  };

  // `reasons` carries ONLY the typed II.9 comparability vocabulary — the
  // executor treats anything else there as an untyped reason and flags the
  // release. `not_eligible` / `not_applicable` are not comparability reasons at
  // all: they are structural statements that the deal never entered the cohort,
  // so they are published under their own key. Both are disclosed; neither is
  // dressed up as the other.
  const reasons = {};
  const stageExclusions = {};
  for (const e of d.excluded) {
    if (REASON_CODES.includes(e.reason)) reasons[e.reason] = (reasons[e.reason] || 0) + 1;
    else stageExclusions[e.reason] = (stageExclusions[e.reason] || 0) + 1;
  }
  const untyped = Object.keys(stageExclusions).filter((r) => !['not_eligible', 'not_applicable'].includes(r));

  const excluded = {
    // The three II.7-named exclusion counts, baked in at publish.
    open_world: ctx.excludedCounts ? ctx.excludedCounts.open_world : 0,
    guard_failed: ctx.excludedCounts ? ctx.excludedCounts.guard_failed : 0,
    date_unknown: ctx.excludedCounts ? ctx.excludedCounts.date_unknown : 0,
    reasons,
    stage_exclusions: stageExclusions,
    by_stage: d.excluded.map((e) => ({ deal_id: e.deal_id, stage: e.stage, reason: e.reason })),
    null_classes: nullClasses,
    fill_rate: fr === null ? null : Math.round(fr * 1e6) / 1e6,
    untyped_reasons: untyped,
    semantics_version: SEMANTICS_VERSION,
  };

  const nested =
    d.eligible >= d.applicable && d.applicable >= d.examined && d.examined >= d.comparable && d.comparable >= d.present;

  // ---- suppression (M1 blocker B1) ----
  // A suppressed stat publishes its COHORT — which is measure-independent and
  // honest — but withholds the numerator, the value and the drill, because all
  // three would assert the disputed reading of the signed measure. `present` is
  // nulled rather than zeroed: zero would itself be a claim.
  const suppression = isSuppressed(spec.stat_key) ? SUPPRESSED_STATS[spec.stat_key] : null;
  if (suppression) {
    excluded.suppressed = { ...suppression, stage: 'measure' };
    denominators.present = null;
    denominators.present_null_reason = suppression.null_reason;
    denominators.contributing_deal_ids = [];
  }

  return {
    stat_key: spec.stat_key,
    stat_family: spec.stat_family,
    cohort: DEFAULT_COHORT,
    _suppressed: Boolean(suppression),
    // Typed value envelope: {value, unit, basis_ref}-compatible (IV.5 rule 1).
    // basis_ref is filled with the agg_stats row id after insert; at plan time
    // it names the table and the stat identity it will resolve to.
    value: {
      value: suppression ? null : value,
      unit,
      basis_ref: { table: 'agg_stats', id: null },
      denominator_semantics: spec.denominator_semantics,
      distribution: suppression ? null : distribution,
      value_basis_policy: spec.value_basis_policy ?? null,
      null_reason: suppression
        ? suppression.null_reason
        : value === null
          ? contributing.length
            ? 'no_numeric_values'
            : 'empty_denominator'
          : null,
      ...(suppression
        ? {
            suppressed: true,
            note: suppression.note,
            seed_measure: suppression.seed_measure,
            publisher_measure: suppression.publisher_measure,
            raised_by: suppression.raised_by,
            resolution: suppression.resolution,
          }
        : {}),
    },
    // n is NULL for a suppressed stat: publishing the numerator would publish
    // the disputed claim in a different column.
    n: suppression ? null : d.present,
    denominators,
    excluded,
    drill_query: null, // filled by verifyDrills(); stays null when suppressed
    _plan: { contributing: suppression ? [] : contributing, nested, values, spec },
  };
}

/**
 * Build every agg_stats row for the registry.
 */
function buildAggStats(dealShapes, registry, ctx = {}) {
  const rows = registry.stats.map((spec) => buildStatRow(spec, dealShapes, registry, ctx));
  rows.sort((a, b) => a.stat_key.localeCompare(b.stat_key));
  return rows;
}

/**
 * Attach and VERIFY the drill_query for each stat: execute it through
 * lib/query-exec against the given release and assert it reproduces n. Falls
 * back to the deal-scoped shape when the evidence shape under-returns, and
 * reports the outcome per stat — a stat whose drill cannot reproduce n at all
 * is returned with `ok: false`, which the publish gate treats as RED (II.8:
 * "a drill that can't reproduce its aggregate marks the release broken").
 *
 * @param {Array} rows buildAggStats output
 * @param {(ir: object, opts: object) => Promise<object>} execute
 * @param {{release_id?: string|null, expandedTypes?: Map<string,string[]>}} opts
 */
async function verifyDrills(rows, execute, opts = {}) {
  const report = [];
  for (const row of rows) {
    const statKey = row.stat_key;

    // A suppressed stat publishes NO drill. The alternative — a drill that
    // still runs — would hand the UI evidence rows for a claim the publisher
    // has just refused to make; the B1 review found exactly that failure mode
    // (the drill cited an exclusivity_requested span as decline evidence).
    if (row._suppressed) {
      row.drill_query = null;
      report.push({
        stat_key: statKey,
        ok: true,
        chosen_shape: 'suppressed',
        suppressed: true,
        reason: row.value.null_reason,
        attempts: [{ shape: 'suppressed', ok: true, published_n: null, drill_rows: null, drill_distinct_deals: null }],
      });
      continue;
    }

    const measure = MEASURES[statKey];
    const evidence = { ...((measure && measure.evidence) || {}) };
    if (evidence.families && opts.expandedTypes) {
      evidence.expanded_types = evidence.families.flatMap((f) => opts.expandedTypes.get(f) || []);
    }

    let chosen = null;
    let outcome = null;
    const attempts = [];
    for (const shape of ['evidence', 'deal_scope']) {
      const ir = buildDrill(statKey, evidence, row._plan.contributing, { shape });
      const v = validate(ir);
      if (!v.ok) {
        attempts.push({ shape, ok: false, reason: `ir_invalid:${JSON.stringify(v.errors)}` });
        continue;
      }
      const res = await execute(ir, { release_id: opts.release_id || null });
      const distinct = new Set(res.rows.map((r) => r.deal_id).filter(Boolean)).size;
      const ok = distinct === row.n && res.rows.length === row.n;
      outcome = { shape, ok, drill_rows: res.rows.length, drill_distinct_deals: distinct, published_n: row.n };
      attempts.push(outcome);
      if (ok) {
        chosen = ir;
        break;
      }
    }

    row.drill_query = chosen;
    report.push({ stat_key: statKey, ok: Boolean(chosen), chosen_shape: chosen ? outcome.shape : null, attempts });
  }
  return report;
}

module.exports = {
  STATS_VERSION,
  DEFAULT_COHORT,
  SIX_COUNTS,
  median,
  quantile,
  buildDrill,
  buildStatRow,
  buildAggStats,
  verifyDrills,
};
