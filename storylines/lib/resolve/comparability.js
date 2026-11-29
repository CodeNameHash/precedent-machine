// WP-V5-013c (step 10) — comparability builder + stat-registry rule engine.
// REBUILD-ROADMAP II.9 (binding):
//   - comparability(deal_id, stat_family, status {comparable|source_specific|
//     missing_basis|excluded}, reason <typed>) is COMPUTED FROM stat_registry
//     specs at publish; humans amend via overlay with reason, never by
//     editing status directly.
//   - The builder implements the DS rule vocabulary EXACTLY: all_deals |
//     outcome_present(...) | action_family_present(F1..F16) |
//     dates_resolved(a,b) | track_count_known. An unknown rule token is an
//     ERROR — the builder never improvises (Part VIII: 'stat_registry signed
//     specs + DS eligibility vocabulary; builder implements, never
//     improvises').
//   - Honest six-count denominators: eligible / applicable / examined /
//     present / comparable / excluded (with reasons); prevalence = present ÷
//     examined∩eligible∩applicable, never 'of all deals'. Empty slots
//     materialize typed-reason exclusion rows (absence is data).
//   - Cohort gate: only COMPLETE ∧ COMPARABLE rows enter a market cohort.
//     Deal COMPLETE = Background located ∧ extraction run ok ∧ guard-pass ≥
//     bar ∧ no unresolved chain exceptions for the stat's required fields.
//   - Null semantics come from lib/stats-semantics (the ONE shared module):
//     rule terms evaluate three-valued; unknown routes to an exclusion row,
//     never to false-and-silence.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { deterministicUuid } = require('../mapping/lineage');
const { and3, isNullish, UNKNOWN } = require('../stats-semantics');

const COMPARABILITY_BUILDER_VERSION = 'comparability-v1.0.0';

// Typed reason codes — must stay in lockstep with
// migrations/202607241005_v5_parties_econ_facts.sql v5_comparability_reason_chk.
const REASON_CODES = [
  'ambiguous_denominator',
  'ambiguous_time_basis',
  'deal_specific',
  'missing_canonical_identity',
  'not_legally_comparable',
  'unstructured_source',
  'mixed_value_basis',
  'thin_extraction',
  'unvalidated_filing_path',
];
const STATUSES = ['comparable', 'source_specific', 'missing_basis', 'excluded'];

// II.9 deal-COMPLETE guard-pass bar (taxonomy corpus ran 97–98%).
const GUARD_PASS_BAR = 0.95;

/* ------------------------------ rule parsing ------------------------------ */

const FAMILY_RE = /^F(1[0-6]|[1-9])$/;
const IDENT_RE = /^[a-z][a-z0-9_]*$/;

/**
 * Parse a rule expression in the DS vocabulary. Grammar (stat-registry seed
 * `rule_grammar`): term (' and ' term)*; term ∈ {all_deals, track_count_known,
 * outcome_present(x), action_family_present(Fn), dates_resolved(a,b)}.
 * @returns {Array<{kind, args}>}
 * @throws on any token outside the vocabulary — never improvise.
 */
function parseRule(ruleText) {
  if (typeof ruleText !== 'string' || !ruleText.trim()) {
    throw new Error(`comparability: empty rule`);
  }
  return ruleText.split(/\s+and\s+/).map((raw) => {
    const t = raw.trim();
    if (t === 'all_deals') return { kind: 'all_deals', args: [] };
    if (t === 'track_count_known') return { kind: 'track_count_known', args: [] };
    let m = t.match(/^outcome_present\(\s*([a-z_]+)\s*\)$/);
    if (m) return { kind: 'outcome_present', args: [m[1]] };
    m = t.match(/^action_family_present\(\s*(F\d{1,2})\s*\)$/);
    if (m) {
      if (!FAMILY_RE.test(m[1])) throw new Error(`comparability: unknown family ${m[1]} in rule '${ruleText}'`);
      return { kind: 'action_family_present', args: [m[1]] };
    }
    m = t.match(/^dates_resolved\(\s*([a-z_]+)\s*,\s*([a-z_]+)\s*\)$/);
    if (m) {
      if (!IDENT_RE.test(m[1]) || !IDENT_RE.test(m[2])) throw new Error(`comparability: bad date names in '${ruleText}'`);
      return { kind: 'dates_resolved', args: [m[1], m[2]] };
    }
    throw new Error(`comparability: unknown rule term '${t}' — the builder implements the II.9 vocabulary only`);
  });
}

/**
 * Evaluate one parsed rule against a deal context, three-valued.
 * @param {Array} terms - parseRule output
 * @param {object} ctx - {outcomes: Set<string>|null, action_families:
 *   Set<string>|null, resolved_dates: Set<string>|null, track_count_known:
 *   boolean|null}. A null context slot means "not known" ⇒ the term
 *   evaluates 'unknown' (routes to an exclusion row, never to false).
 * @returns {boolean|'unknown'}
 */
function evaluateRule(terms, ctx = {}) {
  const results = terms.map((t) => {
    switch (t.kind) {
      case 'all_deals':
        return true;
      case 'outcome_present':
        if (!ctx.outcomes) return UNKNOWN;
        return ctx.outcomes.has(t.args[0]);
      case 'action_family_present':
        if (!ctx.action_families) return UNKNOWN;
        return ctx.action_families.has(t.args[0]);
      case 'dates_resolved':
        if (!ctx.resolved_dates) return UNKNOWN;
        return t.args.every((d) => ctx.resolved_dates.has(d));
      case 'track_count_known':
        if (isNullish(ctx.track_count_known)) return UNKNOWN;
        return Boolean(ctx.track_count_known);
      /* istanbul ignore next */ default:
        throw new Error(`comparability: unevaluable term ${t.kind}`);
    }
  });
  return and3(results);
}

/* --------------------------- registry loading ----------------------------- */

function loadStatRegistry(seedPath) {
  const p = seedPath || path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'stat-registry.json');
  const seed = JSON.parse(fs.readFileSync(p, 'utf8'));
  const familyKeys = new Set((seed.stat_families || []).map((f) => f.key));
  for (const s of seed.stats || []) {
    if (!familyKeys.has(s.stat_family)) {
      throw new Error(`stat-registry: ${s.stat_key} references unseeded family ${s.stat_family}`);
    }
    // Validate all three rule slots parse — load time is validator time.
    parseRule(s.eligibility_rule);
    if (s.applicability_rule) parseRule(s.applicability_rule);
    if (s.examined_rule) parseRule(s.examined_rule);
    if (!['prevalence', 'distribution', 'median'].includes(s.denominator_semantics)) {
      throw new Error(`stat-registry: ${s.stat_key} bad denominator_semantics`);
    }
  }
  return seed;
}

/* ------------------------- deal COMPLETE + status ------------------------- */

/** II.9 deal COMPLETE definition (the cohort gate's first conjunct). */
function isComplete(deal) {
  const c = deal.complete || {};
  return Boolean(
    c.background_located &&
      c.extraction_ok &&
      (c.guard_pass_rate || 0) >= GUARD_PASS_BAR &&
      !(c.unresolved_chain_exceptions && c.unresolved_chain_exceptions.length)
  );
}

/**
 * Compute one deal's comparability row for one stat family.
 * Deal shape: {deal_id, ctx (rule context), complete {...}, flags?:
 *   {deal_specific_families?: [family], unvalidated_filing_path?: bool},
 *   per_share: {has_firm_per_share_headline: bool|null, mixed_value_basis:
 *   bool} — computed from the deal's consideration_packages projection}.
 *
 * Status logic (deterministic order; every non-comparable carries a typed
 * reason per the v5_comparability_reason_required_chk constraint):
 *   1. not COMPLETE ⇒ excluded/thin_extraction (or unvalidated_filing_path
 *      when that is the named failure).
 *   2. family flagged deal-specific for this deal (partial-stake SecureWorks
 *      pattern) ⇒ excluded/deal_specific.
 *   3. per_share_economics family: packages mixing value_basis ⇒
 *      excluded/mixed_value_basis; no firm per-share headline in any package
 *      (Kraft ratio + ownership consideration) ⇒ missing_basis/
 *      mixed_value_basis (VII.3 step 10 gate: 'Kraft excluded from per-share
 *      stats with mixed_value_basis or missing basis reason').
 *   4. else comparable.
 */
function comparabilityStatus(deal, statFamily) {
  if (!isComplete(deal)) {
    const reason = deal.flags && deal.flags.unvalidated_filing_path ? 'unvalidated_filing_path' : 'thin_extraction';
    return { status: 'excluded', reason };
  }
  const dsf = (deal.flags && deal.flags.deal_specific_families) || [];
  if (dsf.includes(statFamily)) return { status: 'excluded', reason: 'deal_specific' };

  if (statFamily === 'per_share_economics') {
    const ps = deal.per_share || {};
    if (ps.mixed_value_basis) return { status: 'excluded', reason: 'mixed_value_basis' };
    if (!ps.has_firm_per_share_headline) return { status: 'missing_basis', reason: 'mixed_value_basis' };
  }
  return { status: 'comparable', reason: null };
}

/**
 * Comparability rows for one deal across every family in the registry.
 */
function computeComparability(deal, registry) {
  return (registry.stat_families || []).map((f) => {
    const { status, reason } = comparabilityStatus(deal, f.key);
    return { deal_id: deal.deal_id, stat_family: f.key, status, reason };
  });
}

/* ---------------------- honest six-count denominators --------------------- */

/**
 * The II.9 six distinct-deal counts for one stat over a deal set.
 * @param {object} statSpec - a stat_registry seed entry
 * @param {Array} deals - deal shapes as for comparabilityStatus, plus
 *   `measures: {stat_key: true|false|number|null}` (the presence signal /
 *   value; null = not observed).
 * @param {object} registry - loaded seed (for comparability recompute)
 * @returns {{stat_key, eligible, applicable, examined, present, comparable,
 *   excluded: [{deal_id, stage, reason}], denominator, value_deal_ids}}
 * Prevalence denominator = |examined ∩ eligible ∩ applicable ∩ comparable|
 * (the cohort gate: COMPLETE ∧ COMPARABLE only), displayed with that
 * denominator, never 'of all deals'.
 */
function computeDenominators(statSpec, deals, registry) {
  const elig = parseRule(statSpec.eligibility_rule);
  const appl = statSpec.applicability_rule ? parseRule(statSpec.applicability_rule) : [{ kind: 'all_deals', args: [] }];
  const exam = statSpec.examined_rule ? parseRule(statSpec.examined_rule) : [{ kind: 'all_deals', args: [] }];

  const excluded = [];
  const counts = { eligible: 0, applicable: 0, examined: 0, present: 0, comparable: 0 };
  const valueDealIds = [];

  for (const deal of deals) {
    const ctx = deal.ctx || {};
    const e = evaluateRule(elig, ctx);
    if (e === false) { excluded.push({ deal_id: deal.deal_id, stage: 'eligible', reason: 'not_eligible' }); continue; }
    if (e === UNKNOWN) { excluded.push({ deal_id: deal.deal_id, stage: 'eligible', reason: 'ambiguous_time_basis' }); continue; }
    counts.eligible += 1;

    const a = evaluateRule(appl, ctx);
    if (a === false) { excluded.push({ deal_id: deal.deal_id, stage: 'applicable', reason: 'not_applicable' }); continue; }
    if (a === UNKNOWN) { excluded.push({ deal_id: deal.deal_id, stage: 'applicable', reason: 'ambiguous_denominator' }); continue; }
    counts.applicable += 1;

    const x = evaluateRule(exam, ctx);
    const complete = isComplete(deal);
    if (x === false || !complete) {
      excluded.push({ deal_id: deal.deal_id, stage: 'examined', reason: complete ? 'ambiguous_time_basis' : 'thin_extraction' });
      continue;
    }
    if (x === UNKNOWN) { excluded.push({ deal_id: deal.deal_id, stage: 'examined', reason: 'ambiguous_time_basis' }); continue; }
    counts.examined += 1;

    const { status, reason } = comparabilityStatus(deal, statSpec.stat_family);
    if (status !== 'comparable') {
      excluded.push({ deal_id: deal.deal_id, stage: 'comparable', reason });
      continue;
    }
    counts.comparable += 1;

    const measure = (deal.measures || {})[statSpec.stat_key];
    if (isNullish(measure) || measure === false) {
      // absent-but-examined is DATA, not an exclusion from the denominator
      continue;
    }
    counts.present += 1;
    valueDealIds.push(deal.deal_id);
  }

  return {
    stat_key: statSpec.stat_key,
    ...counts,
    excluded,
    denominator: counts.comparable, // examined ∩ eligible ∩ applicable ∩ comparable (nested by construction)
    value_deal_ids: valueDealIds,
  };
}

/** Prevalence with the honest denominator; null (never zero) when the
 *  denominator is empty. */
function prevalence(denoms) {
  if (!denoms.denominator) return null;
  return denoms.present / denoms.denominator;
}

/* ------------------------------ SQL emission ----------------------------- */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qj = (v) => (v === null || v === undefined ? 'null' : `${q(JSON.stringify(v))}::jsonb`);

/** Idempotent upsert of one deal's comparability rows on the
 *  (deal_id, stat_family) pk (mirrors lib/mapping emitPlanSql). */
function emitPlanSql(dealId, rows, { runId } = {}) {
  const run = runId || deterministicUuid(`run:comparability:${dealId}:${COMPARABILITY_BUILDER_VERSION}`);
  const out = [];
  out.push(`-- comparability for deal ${dealId} (${COMPARABILITY_BUILDER_VERSION})`);
  out.push(`-- GENERATED by lib/resolve/comparability.js emitPlanSql — idempotent; safe to re-run.`);
  out.push(`-- COMPUTED FROM stat_registry specs (II.9); humans amend via overlay, never by editing status.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(dealId)}, ${qj({ builder: COMPARABILITY_BUILDER_VERSION })}, ${q(COMPARABILITY_BUILDER_VERSION)}, now(), 'ok', ${qj({ rows: rows.length })}, 'comparability (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');
  for (const r of rows) {
    if (!STATUSES.includes(r.status)) throw new Error(`comparability: bad status ${r.status}`);
    if (r.reason !== null && !REASON_CODES.includes(r.reason)) throw new Error(`comparability: untyped reason ${r.reason}`);
    out.push(
      `insert into comparability (deal_id, stat_family, status, reason, produced_by_run_id)\n` +
        `values (${q(r.deal_id)}, ${q(r.stat_family)}, ${q(r.status)}, ${q(r.reason)}, ${q(run)})\n` +
        `on conflict on constraint v5_comparability_pk\n` +
        `do update set status = excluded.status, reason = excluded.reason, produced_by_run_id = excluded.produced_by_run_id\n` +
        `where (comparability.status, comparability.reason) is distinct from (excluded.status, excluded.reason);`
    );
  }
  out.push('');
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

module.exports = {
  COMPARABILITY_BUILDER_VERSION,
  REASON_CODES,
  STATUSES,
  GUARD_PASS_BAR,
  parseRule,
  evaluateRule,
  loadStatRegistry,
  isComplete,
  comparabilityStatus,
  computeComparability,
  computeDenominators,
  prevalence,
  emitPlanSql,
};
