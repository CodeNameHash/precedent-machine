// WP-V5-015 (step 13) — SEQUENCE executor (three-valued date logic).
//
// III.0 (binding): "each step binds to candidate rows per deal/track; date
// constraints evaluate pairwise over [lo,hi] intervals — MATCH iff satisfied
// for every assignment (min_days uses later.lo − earlier.hi, max_days uses
// later.hi − earlier.lo), POSSIBLE iff satisfied for some assignment but not
// all (unresolved dates always POSSIBLE), else NO. Per-deal candidate sets are
// index-bounded; no cross-deal joins at request time."
// II.4: POSSIBLE is returned in the coverage footer as "date-fuzzy: N".
//
// requires_prior with link_type=triggered_by is the DIRECT link only (F10
// pin) — enforced in select.js/closureFor, never re-derived here.
// deal_phases steps come from the deal_phases source (the II.4 thin deal-level
// overlay), never synthesized from track_phases.

'use strict';

const { runSelector, applyLimits } = require('../select');
const { evaluateTuple, MATCH, POSSIBLE, NO, betterVerdict } = require('../intervals');
const { envelope, coverageBlock, typedCount } = require('../typed');
const { countOpenWorld, tallyRowFlags } = require('../coverage');
const { lowRecallBanner, subjectsFromIr } = require('../banner');
const { releaseStamp, summarizeExclusions } = require('./phrasebook');

const DEFAULT_PAGE_SIZE = 20;
// Per-step candidate bound inside one group, and a global tuple budget: the
// evaluation is bounded by construction, never corpus-proportional.
const MAX_CANDIDATES_PER_STEP = 20;
const TUPLE_BUDGET = 5000;

/**
 * Best verdict over candidate tuples for one group, with the witness tuple.
 * Short-circuits on the first MATCH (a MATCH cannot be improved).
 */
function evaluateGroup(candidatesByStep, gaps, budgetRef) {
  let best = { verdict: NO, tuple: null, gap_results: null };
  const stepCount = candidatesByStep.length;

  const recurse = (step, bound) => {
    if (best.verdict === MATCH) return;
    if (budgetRef.used >= TUPLE_BUDGET) {
      budgetRef.exhausted = true;
      return;
    }
    if (step === stepCount) {
      budgetRef.used += 1;
      const { verdict, gap_results } = evaluateTuple(bound, gaps);
      if (verdict !== NO) {
        const improved = betterVerdict(verdict, best.verdict);
        if (improved !== best.verdict || best.tuple === null) {
          best = { verdict: improved, tuple: bound.slice(), gap_results };
        }
      } else if (best.tuple === null) {
        best = { verdict: NO, tuple: null, gap_results };
      }
      return;
    }
    for (const cand of candidatesByStep[step]) {
      bound.push(cand);
      recurse(step + 1, bound);
      bound.pop();
      if (best.verdict === MATCH || budgetRef.exhausted) return;
    }
  };
  recurse(0, []);
  return best;
}

async function executeSequence(ir, ctx) {
  const { client, release, options } = ctx;
  const level = ir.level || 'deal';
  const limit = ir.limit_contract || {};
  const pageSize = limit.page_size || DEFAULT_PAGE_SIZE;
  const perDealCap = limit.per_deal_cap || null;

  const steps = ir.sequence.steps;
  const gaps = ir.sequence.gaps || [];

  // One bounded request per step (III.0: indexed scan per deal, bounded).
  const stepResults = [];
  const excluded = [];
  const chainExceptions = [];
  const queries = [];
  let dateFuzzyFromPrior = 0;
  for (const [i, step] of steps.entries()) {
    const r = await runSelector(client, step, {
      release,
      limit: ctx.candidateCeiling || null,
      dealIds: ctx.dealIds || null,
      anchor: step.anchor,
      path: `/sequence/steps/${i}`,
      branch: i,
    });
    stepResults.push(r);
    excluded.push(...r.excluded);
    chainExceptions.push(...r.chain_exceptions);
    dateFuzzyFromPrior += r.date_fuzzy;
    queries.push({ step: i, table: r.table, query: r.query });
  }

  // Group per deal (default) or per track (level=track).
  const groupKeyOf = (row) => (level === 'track' ? row.track_id : row.deal_id);
  const groups = new Map();
  for (const [i, r] of stepResults.entries()) {
    for (const row of r.rows) {
      const key = groupKeyOf(row);
      if (key === null || key === undefined) {
        excluded.push({
          id: row.id,
          deal_id: row.deal_id,
          reason: level === 'track' ? 'no_track_assignment' : 'no_deal_assignment',
        });
        continue;
      }
      if (!groups.has(key)) groups.set(key, steps.map(() => []));
      groups.get(key)[i].push(row);
    }
  }

  const budgetRef = { used: 0, exhausted: false };
  const matched = [];
  let possibleCount = 0;
  let noCount = 0;
  let capTruncatedGroups = 0;

  for (const [key, byStep] of groups) {
    const missing = byStep.findIndex((c) => c.length === 0);
    if (missing !== -1) {
      excluded.push({ id: null, deal_id: level === 'deal' ? key : null, reason: `step_${missing}_unmatched` });
      continue;
    }
    const bounded = byStep.map((c) => {
      if (c.length > MAX_CANDIDATES_PER_STEP) capTruncatedGroups += 1;
      // Earliest-first ordering makes the bound deterministic and keeps the
      // most-likely-satisfying candidates in scope.
      return [...c].sort((a, b) => (a.interval.lo === b.interval.lo ? String(a.id).localeCompare(String(b.id)) : a.interval.lo - b.interval.lo))
        .slice(0, MAX_CANDIDATES_PER_STEP);
    });
    const best = evaluateGroup(bounded, gaps, budgetRef);
    if (best.verdict === NO) {
      noCount += 1;
      excluded.push({ id: null, deal_id: level === 'deal' ? key : null, reason: 'date_constraints_unsatisfiable' });
      continue;
    }
    if (best.verdict === POSSIBLE) possibleCount += 1;
    matched.push({
      group: level === 'track' ? { level, track_id: key, deal_id: best.tuple[0].deal_id } : { level, deal_id: key },
      deal_id: level === 'track' ? best.tuple[0].deal_id : key,
      track_id: level === 'track' ? key : best.tuple[0].track_id,
      verdict: best.verdict,
      date_fuzzy: best.verdict === POSSIBLE,
      steps: best.tuple.map((row, i) => ({
        step: i,
        anchor: steps[i].anchor || (row.anchor || null),
        source: row.source,
        label: row.label,
        date: row.date,
        citation: row.citation,
        record: row.record,
        requires_prior: row.requires_prior || null,
      })),
      gap_results: best.gap_results.map((g) => ({
        between: g.between,
        implicit: g.implicit,
        verdict: g.verdict,
        min_days: g.constraint.min_days === undefined ? null : g.constraint.min_days,
        max_days: g.constraint.max_days === undefined ? null : g.constraint.max_days,
      })),
    });
  }

  // MATCH before POSSIBLE, then deterministic id order.
  matched.sort((a, b) => {
    if (a.verdict !== b.verdict) return a.verdict === MATCH ? -1 : 1;
    return String(a.deal_id).localeCompare(String(b.deal_id));
  });
  const { rows, capsApplied, truncated } = applyLimits(matched, { pageSize, perDealCap });

  const ow = await countOpenWorld(client, release, options.textSignature || [], {
    dealIds: ctx.dealIds || null,
    cap: options.coverageCap,
  });

  const exclusions = summarizeExclusions(excluded);
  if (budgetRef.exhausted || capTruncatedGroups) {
    exclusions.push({
      reason: 'candidate_bound_applied',
      count: capTruncatedGroups || 1,
      stage: 'evaluation',
      deal_ids: [],
    });
  }

  // A sequence row is a witness tuple: the guard flags live on its steps.
  const stepFlags = tallyRowFlags(rows.flatMap((r) => r.steps));
  const coverage = coverageBlock({
    matched: rows.length,
    openWorldHits: ow.open_world,
    guardFailedHits: ow.guard_failed,
    servedRowsGuardFlagged: stepFlags.guard_failed_rows,
    // II.4/II.7: date_fuzzy = the POSSIBLE-mode count.
    dateFuzzy: possibleCount + dateFuzzyFromPrior,
    perDealCapsApplied: capsApplied,
    capped: ow.capped,
    cap: ow.cap,
    basisRef: { table: 'coverage_index', id: null },
    signatureUsed: ow.counted ? ow.signature : null,
    exclusions,
  });

  const banner = await lowRecallBanner({
    ledger: options.recallLedger,
    subjects: subjectsFromIr(ir, { extra: stepResults.flatMap((r) => r.rows.map((row) => row.label.key)) }),
    rowCount: rows.length,
  });

  return envelope({
    kind: 'SEQUENCE',
    level,
    compiledQuery: ir,
    release: releaseStamp(release),
    rows,
    coverage,
    page: { page_size: pageSize, per_deal_cap: perDealCap, truncated },
    banner,
    extra: {
      verdict_counts: {
        match: typedCount(rows.filter((r) => r.verdict === MATCH).length, { table: 'actions', id: null }),
        possible: typedCount(possibleCount, { table: 'actions', id: null }),
        no: typedCount(noCount, { table: 'actions', id: null }),
      },
      chain_exceptions: chainExceptions,
      queries,
    },
  });
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_CANDIDATES_PER_STEP,
  TUPLE_BUDGET,
  evaluateGroup,
  executeSequence,
  MATCH,
  POSSIBLE,
  NO,
};
