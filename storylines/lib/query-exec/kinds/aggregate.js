// WP-V5-015 (step 13) — AGGREGATE executor.
//
// III.0: "stat_key + cohort → agg_stats lookup." II.9 (binding): every stat is
// a SIGNED stat_registry spec (eligibility/applicability/examined rules,
// denominator_semantics, normalization, value_basis_policy); the cohort gate
// admits only COMPLETE ∧ COMPARABLE deals; every aggregate returns the six
// distinct-deal counts with typed reasons; prevalence is displayed with its
// honest denominator, never "of all deals".
//
// This executor does NOT reimplement those semantics. Rule parsing,
// prevalence, the typed reason vocabulary and the COMPLETE/COMPARABLE logic
// are imported from lib/resolve/comparability.js and lib/stats-semantics —
// the one shared module (II.9 "all executors and stats import a single
// semantics module"). The publisher computed the counts; the executor reads,
// validates and discloses them.
//
// II.8 (binding): "agg_stats.drill_query executes against its own release's
// watermark and MUST return exactly the published n — a drill that can't
// reproduce its aggregate marks the release broken."

'use strict';

const { parseRule, prevalence, REASON_CODES } = require('../../resolve/comparability');
const { isNullish } = require('../../stats-semantics');
const { releaseFilter } = require('../asof');
const { envelope, coverageBlock, typedNumber, typedCount, citation } = require('../typed');
const { releaseStamp } = require('./phrasebook');
const { lowRecallBanner, subjectsFromIr } = require('../banner');

const SIX_COUNTS = ['eligible', 'applicable', 'examined', 'present', 'comparable', 'excluded'];

/** The publisher's `excluded` jsonb, always an object. */
function excludedBlock(row) {
  return row && row.excluded && typeof row.excluded === 'object' ? row.excluded : {};
}

/** Canonical form of a cohort (predicate array or stored jsonb) for matching. */
function cohortKey(cohort) {
  if (!cohort) return '[]';
  const list = Array.isArray(cohort)
    ? cohort
    : Object.entries(cohort).map(([field, value]) =>
        value !== null && typeof value === 'object' && 'op' in value
          ? { field, op: value.op, value: value.value }
          : { field, op: 'eq', value }
      );
  return JSON.stringify(
    list
      .map((p) => ({ field: p.field, op: p.op || 'eq', value: p.value === undefined ? null : p.value }))
      .sort((a, b) => `${a.field}|${a.op}`.localeCompare(`${b.field}|${b.op}`))
  );
}

/** Unit token for a stat's published value, from its signed spec. */
function unitFor(spec) {
  if (spec.denominator_semantics === 'prevalence') return 'rate';
  const norm = (spec.normalization || '').toLowerCase();
  if (norm.includes('day')) return 'days';
  if (norm.includes('pct_of_equity')) return 'pct_of_equity';
  if (norm.includes('pct')) return 'pct';
  if (norm.includes('usd_per_share')) return 'usd_per_share';
  if (norm.includes('usd')) return 'usd';
  return 'unitless';
}

/** The banner for an aggregate: subjects = the signed stat key. */
function aggregateBanner(ir, ctx, rowCount) {
  return lowRecallBanner({
    ledger: ctx.options.recallLedger,
    subjects: subjectsFromIr(ir),
    rowCount,
  });
}

/** An explicit typed-reason exclusion result — absence is data, not silence. */
function exclusionResult(ir, release, reason, extra = {}, banner = null) {
  return envelope({
    kind: 'AGGREGATE',
    level: ir.level || 'deal',
    compiledQuery: ir,
    release: releaseStamp(release),
    rows: [],
    coverage: coverageBlock({
      basisRef: { table: 'agg_stats', id: null },
      exclusions: [{ reason, count: 1, stage: 'stat' }],
    }),
    page: { page_size: null, per_deal_cap: null },
    banner,
    extra: { stat_available: false, exclusion_reason: reason, ...extra },
  });
}

async function executeAggregate(ir, ctx) {
  const { client, release, options } = ctx;
  const agg = ir.aggregate;

  // ---- 1. the signed spec (II.9: no free-text stat identities) ----
  const specs = await client.selectAll(
    'stat_registry',
    `stat_key=eq.${encodeURIComponent(agg.stat_key)}` +
      `&select=stat_key,stat_family,eligibility_rule,applicability_rule,examined_rule,denominator_semantics,normalization,value_basis_policy,status,approved_by`
  );
  if (!specs.length) return exclusionResult(ir, release, 'stat_not_in_registry', { stat_key: agg.stat_key }, await aggregateBanner(ir, ctx, 0));
  const spec = specs[0];
  if (spec.status !== 'active') {
    return exclusionResult(ir, release, 'stat_not_active', { stat_key: agg.stat_key, status: spec.status }, await aggregateBanner(ir, ctx, 0));
  }
  // Rules are parsed with the builder's own parser — an unknown token is an
  // error there, and we surface it rather than improvising a reading.
  const rules = {
    eligibility: parseRule(spec.eligibility_rule),
    applicability: spec.applicability_rule ? parseRule(spec.applicability_rule) : null,
    examined: spec.examined_rule ? parseRule(spec.examined_rule) : null,
  };

  // ---- 2. the published row for this cohort ----
  const rf = releaseFilter(release);
  const statRows = await client.selectAll(
    'agg_stats',
    `${rf ? `${rf}&` : ''}stat_key=eq.${encodeURIComponent(agg.stat_key)}` +
      `&select=id,stat_key,cohort,value,n,denominators,drill_query,excluded,release_id`
  );
  const wanted = cohortKey(agg.cohort || []);
  const row = statRows.find((r) => cohortKey(r.cohort) === wanted);
  if (!row) {
    return exclusionResult(
      ir,
      release,
      'cohort_not_published',
      {
        stat_key: agg.stat_key,
        requested_cohort: agg.cohort || [],
        published_cohorts: statRows.map((r) => r.cohort),
      },
      await aggregateBanner(ir, ctx, 0)
    );
  }

  const basisRef = { table: 'agg_stats', id: String(row.id) };

  // ---- 3. the six honest denominators ----
  const d = row.denominators || {};
  const missingCounts = SIX_COUNTS.filter((k) => isNullish(d[k]) && !Array.isArray(d[k]));
  const denominators = {};
  for (const k of SIX_COUNTS) {
    const v = d[k];
    const n = Array.isArray(v) ? v.length : v;
    denominators[k] = isNullish(n)
      ? typedCount(null, basisRef, { reason: 'not_published' })
      : typedCount(Number(n), basisRef);
  }

  // ---- 4. the value, typed ----
  //
  // M1 re-verify MINOR: a SUPPRESSED stat publishes value=null together with a
  // typed `null_reason` and an `excluded.suppressed` block explaining why (e.g.
  // measure_substrate_mismatch_pending_signoff, awaiting Ben's ruling). The
  // executor used to overwrite that with a generic 'no_published_value' and
  // skip the object-valued suppressed block entirely, so the real reason never
  // reached the library card. The published reason wins; the generic string is
  // only the fallback when the publisher supplied none.
  const unit = unitFor(spec);
  const valueEnvelope = row.value !== null && typeof row.value === 'object' ? row.value : null;
  const rawValue = valueEnvelope && 'value' in valueEnvelope ? valueEnvelope.value : row.value;
  const suppressedBlock =
    excludedBlock(row) && typeof excludedBlock(row).suppressed === 'object' ? excludedBlock(row).suppressed : null;
  const publishedNullReason =
    (valueEnvelope && valueEnvelope.null_reason) || (suppressedBlock && suppressedBlock.null_reason) || null;
  const value = isNullish(rawValue)
    ? typedNumber(null, unit, basisRef, { reason: publishedNullReason || 'no_published_value' })
    : typedNumber(Number(rawValue), unit, basisRef);

  // The full typed suppression record, so the card can say WHY and WHO decides.
  const suppression = suppressedBlock
    ? {
        suppressed: true,
        null_reason: suppressedBlock.null_reason ?? publishedNullReason,
        stage: suppressedBlock.stage ?? 'measure',
        note: suppressedBlock.note ?? null,
        raised_by: suppressedBlock.raised_by ?? null,
        resolution: suppressedBlock.resolution ?? null,
        seed_measure: suppressedBlock.seed_measure ?? null,
        publisher_measure: suppressedBlock.publisher_measure ?? null,
      }
    : valueEnvelope && valueEnvelope.suppressed
      ? {
          suppressed: true,
          null_reason: publishedNullReason,
          stage: 'measure',
          note: valueEnvelope.note ?? null,
          raised_by: valueEnvelope.raised_by ?? null,
          resolution: valueEnvelope.resolution ?? null,
          seed_measure: valueEnvelope.seed_measure ?? null,
          publisher_measure: valueEnvelope.publisher_measure ?? null,
        }
      : null;

  // Prevalence is recomputed through the shared module and cross-checked
  // against the publisher's value — never re-derived independently.
  let prevalenceCheck = null;
  if (spec.denominator_semantics === 'prevalence') {
    const present = Array.isArray(d.present) ? d.present.length : d.present;
    const comparable = Array.isArray(d.comparable) ? d.comparable.length : d.comparable;
    const recomputed = prevalence({ present: Number(present), denominator: Number(comparable) });
    prevalenceCheck = {
      recomputed: recomputed === null
        ? typedNumber(null, 'rate', basisRef, { reason: 'empty_denominator' })
        : typedNumber(recomputed, 'rate', basisRef),
      denominator_semantics: spec.denominator_semantics,
      denominator_label: 'present ÷ (examined ∩ eligible ∩ applicable ∩ comparable)',
      agrees_with_published:
        recomputed === null || value.value === null
          ? null
          : Math.abs(recomputed - value.value) < 1e-9,
    };
  }

  // ---- 5. typed non-comparable reasons ----
  const excludedJson = row.excluded || {};
  const untypedReasons = [];
  const exclusions = [];
  for (const [k, v] of Object.entries(excludedJson)) {
    // A suppression is the most important exclusion on the card — it is why
    // the number is absent at all. Carry its TYPED reason, not the key name.
    if (k === 'suppressed' && v && typeof v === 'object') {
      exclusions.push({
        reason: v.null_reason || 'suppressed',
        count: 1,
        stage: v.stage || 'measure',
      });
      continue;
    }
    if (k === 'suppressed' && v === true) {
      exclusions.push({ reason: publishedNullReason || 'suppressed', count: 1, stage: 'measure' });
      continue;
    }
    if (k === 'reasons' && v && typeof v === 'object') {
      for (const [reason, count] of Object.entries(v)) {
        if (!REASON_CODES.includes(reason)) untypedReasons.push(reason);
        exclusions.push({ reason, count: Number(count) || 0, stage: 'comparable' });
      }
      continue;
    }
    if (typeof v === 'number') exclusions.push({ reason: k, count: v, stage: 'publish' });
  }
  // Per-deal reasons for the family, straight from the builder's output.
  const nonComparable = await client.selectAll(
    'comparability',
    `stat_family=eq.${encodeURIComponent(spec.stat_family)}&status=neq.comparable&select=deal_id,status,reason`
  );
  for (const nc of nonComparable) {
    if (nc.reason && !REASON_CODES.includes(nc.reason)) untypedReasons.push(nc.reason);
  }

  // ---- 6. the drill must reproduce the published n (II.8) ----
  let drill = null;
  if (agg.drill && options.executeDrill) {
    const drillResult = await options.executeDrill(agg.drill, {
      // The drill executes against ITS OWN release's watermark — the same
      // release that published the stat.
      release_id: row.release_id || release.release_id,
    });
    const distinctDeals = new Set(drillResult.rows.map((r) => r.deal_id).filter(Boolean)).size;
    const publishedN = isNullish(row.n) ? null : Number(row.n);
    const reproduces =
      publishedN === null ? null : publishedN === distinctDeals || publishedN === drillResult.rows.length;
    drill = {
      executed: true,
      published_n: publishedN === null ? typedCount(null, basisRef, { reason: 'not_published' }) : typedCount(publishedN, basisRef),
      drill_rows: typedCount(drillResult.rows.length, basisRef),
      drill_distinct_deals: typedCount(distinctDeals, basisRef),
      reproduces_published_n: reproduces,
      // II.8: a drill that can't reproduce its aggregate marks the release
      // broken. We report it; we never quietly serve the mismatch.
      release_broken: reproduces === false,
      result: drillResult,
    };
  } else if (agg.drill) {
    drill = { executed: false, reason: 'no_drill_executor_injected' };
  }

  const rows = [
    {
      source: 'agg_stats',
      id: String(row.id),
      deal_id: null,
      label: { dimension: 'stat_key', key: spec.stat_key },
      stat_family: spec.stat_family,
      value,
      n: isNullish(row.n) ? typedCount(null, basisRef, { reason: 'not_published' }) : typedCount(Number(row.n), basisRef),
      denominators,
      denominator_semantics: spec.denominator_semantics,
      normalization: spec.normalization ?? null,
      value_basis_policy: spec.value_basis_policy ?? null,
      cohort: row.cohort,
      suppression,
      prevalence: prevalenceCheck,
      non_comparable: nonComparable.map((nc) => ({
        deal_id: nc.deal_id,
        status: nc.status,
        reason: nc.reason,
        reason_typed: REASON_CODES.includes(nc.reason),
      })),
      // An aggregate is a derived value: its citation is the drill, not a span.
      citation: { ...citation(null), unresolved_reason: 'aggregate_cites_drill_query' },
      drill_query: row.drill_query || agg.drill || null,
    },
  ];

  // AGGREGATE coverage = the PRECOMPUTED `excluded` field (II.7), not a
  // coverage_index lookup.
  const coverage = coverageBlock({
    matched: 1,
    openWorldHits: Number(excludedJson.open_world || 0),
    guardFailedHits: Number(excludedJson.guard_failed || 0),
    dateFuzzy: Number(excludedJson.date_unknown || excludedJson.date_fuzzy || 0),
    perDealCapsApplied: 0,
    basisRef,
    exclusions,
  });

  return envelope({
    kind: 'AGGREGATE',
    level: ir.level || 'deal',
    compiledQuery: ir,
    release: releaseStamp(release),
    rows,
    coverage,
    page: { page_size: 1, per_deal_cap: null },
    banner: await aggregateBanner(ir, ctx, rows.length),
    extra: {
      stat_available: true,
      suppressed: Boolean(suppression),
      suppression,
      stat_spec: {
        stat_key: spec.stat_key,
        stat_family: spec.stat_family,
        denominator_semantics: spec.denominator_semantics,
        eligibility_rule: spec.eligibility_rule,
        applicability_rule: spec.applicability_rule ?? null,
        examined_rule: spec.examined_rule ?? null,
        approved_by: spec.approved_by ?? null,
        rule_terms: {
          eligibility: rules.eligibility.map((t) => t.kind),
          applicability: rules.applicability ? rules.applicability.map((t) => t.kind) : null,
          examined: rules.examined ? rules.examined.map((t) => t.kind) : null,
        },
      },
      denominators_complete: missingCounts.length === 0,
      missing_counts: missingCounts,
      untyped_reasons: [...new Set(untypedReasons)],
      drill,
    },
  });
}

module.exports = { SIX_COUNTS, cohortKey, unitFor, executeAggregate, exclusionResult, aggregateBanner };
