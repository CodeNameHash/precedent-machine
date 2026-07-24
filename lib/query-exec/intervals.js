// WP-V5-015 (step 13) — three-valued date-interval algebra for SEQUENCE.
//
// REBUILD-ROADMAP III.0 (binding): "date constraints evaluate pairwise over
// [lo,hi] intervals — MATCH iff satisfied for every assignment (interval
// arithmetic: min_days uses later.lo − earlier.hi, max_days uses
// later.hi − earlier.lo), POSSIBLE iff satisfied for some assignment but not
// all (unresolved dates always POSSIBLE), else NO."
// II.4: "Sequence predicates over fuzzy boundaries use conservative
// three-valued evaluation … POSSIBLE returned in the coverage footer as
// 'date-fuzzy: N'."

'use strict';

const MATCH = 'MATCH';
const POSSIBLE = 'POSSIBLE';
const NO = 'NO';

const NEG_INF = Number.NEGATIVE_INFINITY;
const POS_INF = Number.POSITIVE_INFINITY;
const MS_PER_DAY = 86400000;

/** Parse a stored `date` (YYYY-MM-DD) into a UTC day number. */
function toDayNumber(d) {
  if (d === null || d === undefined || d === '') return null;
  if (typeof d === 'number') return d;
  const ms = Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return Math.round(ms / MS_PER_DAY);
}

/**
 * Build an interval from a lo/hi pair. An absent bound is genuinely unbounded
 * (±∞) — it is NEVER coerced to the other bound or to zero (II.9: null is
 * never coerced; an unresolved date is unresolved, not a point).
 * @returns {{lo: number, hi: number, resolved: boolean, fuzzy: boolean}}
 */
function interval(lo, hi) {
  const l = toDayNumber(lo);
  const h = toDayNumber(hi);
  const loN = l === null ? NEG_INF : l;
  const hiN = h === null ? POS_INF : h;
  return {
    lo: loN,
    hi: hiN,
    resolved: l !== null && h !== null,
    fuzzy: l !== null && h !== null && h > l,
    unresolved: l === null || h === null,
  };
}

/** A single fully-resolved point. */
function pointInterval(d) {
  return interval(d, d);
}

function subtract(a, b) {
  // ∞ − ∞ is the "nothing is known" case ⇒ unbounded, never NaN.
  if (!Number.isFinite(a) && !Number.isFinite(b)) return a > 0 ? POS_INF : NEG_INF;
  return a - b;
}

/**
 * Evaluate one gap constraint between two intervals, three-valued.
 * `earlier`/`later` are the step-ordered intervals; days are calendar days.
 * @param {object} earlier
 * @param {object} later
 * @param {{min_days?: number, max_days?: number}} gap
 * @returns {'MATCH'|'POSSIBLE'|'NO'}
 */
function evaluateGap(earlier, later, gap) {
  const hasMin = gap.min_days !== undefined && gap.min_days !== null;
  const hasMax = gap.max_days !== undefined && gap.max_days !== null;

  // Worst case for a lower bound / best case for an upper bound.
  const minPossibleGap = subtract(later.lo, earlier.hi); // smallest achievable separation
  const maxPossibleGap = subtract(later.hi, earlier.lo); // largest achievable separation

  let allSatisfy = true;
  let someSatisfy = true;

  if (hasMin) {
    if (!(minPossibleGap >= gap.min_days)) allSatisfy = false;
    if (!(maxPossibleGap >= gap.min_days)) someSatisfy = false;
  }
  if (hasMax) {
    if (!(maxPossibleGap <= gap.max_days)) allSatisfy = false;
    if (!(minPossibleGap <= gap.max_days)) someSatisfy = false;
  }
  if (!hasMin && !hasMax) return MATCH; // no constraint

  if (!someSatisfy) return NO;
  return allSatisfy ? MATCH : POSSIBLE;
}

/**
 * Implicit ordering constraint between consecutive steps.
 *
 * SPEC RESOLUTION (documented, WP-V5-015): III.0 says steps are "ordered" but
 * does not restate ordering as a gap. An ordered sequence whose second step
 * provably precedes its first is not a match under any reading, so consecutive
 * steps carry an implicit `min_days: 0` constraint evaluated by the SAME
 * three-valued rule. Explicit gaps compose with it (conjunction), so an
 * explicit min_days ≥ 0 subsumes it and nothing changes for queries that
 * state their own bounds.
 */
const IMPLICIT_ORDER_GAP = { min_days: 0 };

/** Three-valued conjunction over verdicts. */
function and3Verdicts(verdicts) {
  if (verdicts.some((v) => v === NO)) return NO;
  if (verdicts.some((v) => v === POSSIBLE)) return POSSIBLE;
  return MATCH;
}

/** Verdict ordering for "best over candidate tuples". */
const RANK = { [NO]: 0, [POSSIBLE]: 1, [MATCH]: 2 };
function betterVerdict(a, b) {
  return RANK[a] >= RANK[b] ? a : b;
}

/**
 * Evaluate a whole candidate tuple (one bound row per step) against the gap
 * set plus the implicit consecutive ordering constraints.
 * @param {Array<{interval: object}>} bound one entry per step, in step order
 * @param {Array<{between: [number, number], min_days?: number, max_days?: number}>} gaps
 * @returns {{verdict: string, gap_results: Array}}
 */
function evaluateTuple(bound, gaps = []) {
  const results = [];
  for (let i = 0; i + 1 < bound.length; i += 1) {
    results.push({
      between: [i, i + 1],
      constraint: IMPLICIT_ORDER_GAP,
      implicit: true,
      verdict: evaluateGap(bound[i].interval, bound[i + 1].interval, IMPLICIT_ORDER_GAP),
    });
  }
  for (const g of gaps) {
    const [i, j] = g.between;
    results.push({
      between: [i, j],
      constraint: { min_days: g.min_days ?? null, max_days: g.max_days ?? null },
      implicit: false,
      verdict: evaluateGap(bound[i].interval, bound[j].interval, g),
    });
  }
  return { verdict: and3Verdicts(results.map((r) => r.verdict)), gap_results: results };
}

/**
 * Three-valued "is `a` no later than `b`" — used by requires_prior's
 * "contains an EARLIER row" clause. Returns true / false / 'unknown'.
 */
function notLaterThan(a, b) {
  if (a.hi <= b.lo) return true; // every assignment
  if (a.lo > b.hi) return false; // no assignment
  return 'unknown';
}

module.exports = {
  MATCH,
  POSSIBLE,
  NO,
  MS_PER_DAY,
  IMPLICIT_ORDER_GAP,
  toDayNumber,
  interval,
  pointInterval,
  evaluateGap,
  evaluateTuple,
  and3Verdicts,
  betterVerdict,
  notLaterThan,
};
