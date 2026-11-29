// WP-V5-013c (step 10) — THE shared missing-value semantics module.
// REBUILD-ROADMAP II.9 (binding): "all executors and stats import a single
// semantics module. Null is classified by fill-rate — ≥80% peer fill ⇒
// MISSING (a gap), <20% ⇒ NOT_APPLICABLE — and null is never coerced to zero
// in any numeric predicate; a numeric comparison over null returns unknown,
// which routes to the coverage footer, not to false."
//
// PM's admitted failure was query kinds disagreeing about what a null means.
// Every later executor (WP-V5-015 query kinds, WP-V5-014 agg_stats, the
// comparability builder) imports THIS module — no local reimplementation.
//
// Also home to the versioned unit-normalization helpers (II.9 normalization
// rules: cross-size money comparisons use governed ratios — fee as % of
// equity value, never raw dollars; durations in days). Unit tokens are read
// from the attribute/term registry seed (db/seeds/vocab/term-value-schemas
// .json), not hardcoded ad hoc (PM normaliseUnit/VALUE_NORMALIZERS pattern).

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEMANTICS_VERSION = 'stats-semantics-v1.0.0';

/* --------------------------- null classification -------------------------- */

// Classification outcomes. PRESENT = a real value; MISSING = a gap (peers
// fill this slot); NOT_APPLICABLE = the slot genuinely doesn't apply to this
// population; UNKNOWN = cannot classify (mid-band fill rate or no peer data)
// — routes to the coverage footer, never to a bucket it doesn't belong in.
const PRESENT = 'PRESENT';
const MISSING = 'MISSING';
const NOT_APPLICABLE = 'NOT_APPLICABLE';
const UNKNOWN = 'unknown';

// II.9 thresholds (binding): ≥80% peer fill ⇒ MISSING; <20% ⇒ NOT_APPLICABLE.
const MISSING_FILL_THRESHOLD = 0.8;
const NOT_APPLICABLE_FILL_THRESHOLD = 0.2;

function isNullish(v) {
  return v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v));
}

/**
 * Peer fill rate over a value list: non-null share. Empty list ⇒ null (no
 * peers is not "0% fill" — that would smuggle a zero out of an absence).
 */
function fillRate(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const filled = values.filter((v) => !isNullish(v)).length;
  return filled / values.length;
}

/**
 * Classify a value given its peers' fill rate.
 * The 20–80% mid-band is UNSPECIFIED by II.9; this module resolves it as
 * UNKNOWN (routed to the coverage footer) rather than guessing either bucket
 * — calling it MISSING would overstate gaps, NOT_APPLICABLE would understate
 * them. Boundary semantics are exact: fill 0.8 ⇒ MISSING; fill 0.2 ⇒ UNKNOWN
 * (the NOT_APPLICABLE test is strictly < 0.2).
 *
 * @param {*} value
 * @param {number|null} peerFillRate - 0..1, or null when unknown
 */
function classifyNull(value, peerFillRate) {
  if (!isNullish(value)) return PRESENT;
  if (isNullish(peerFillRate)) return UNKNOWN;
  if (peerFillRate >= MISSING_FILL_THRESHOLD) return MISSING;
  if (peerFillRate < NOT_APPLICABLE_FILL_THRESHOLD) return NOT_APPLICABLE;
  return UNKNOWN;
}

/* --------------------------- numeric predicates --------------------------- */

/**
 * Three-valued numeric comparison. Null/undefined/NaN on either side ⇒
 * 'unknown' — NEVER false, NEVER a zero-coerced comparison (II.9 binding).
 * @param {'eq'|'ne'|'lt'|'lte'|'gt'|'gte'} op
 * @returns {boolean|'unknown'}
 */
function numericCompare(op, a, b) {
  if (isNullish(a) || isNullish(b)) return UNKNOWN;
  const x = Number(a);
  const y = Number(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return UNKNOWN;
  switch (op) {
    case 'eq': return x === y;
    case 'ne': return x !== y;
    case 'lt': return x < y;
    case 'lte': return x <= y;
    case 'gt': return x > y;
    case 'gte': return x >= y;
    default: throw new Error(`stats-semantics: unknown comparison op ${op}`);
  }
}

/**
 * Wrap any numeric predicate so that a nullish argument short-circuits to
 * 'unknown' before the wrapped function can coerce it (null → 0 in JS
 * arithmetic is exactly the bug this module exists to prevent).
 */
function wrapNumericPredicate(fn) {
  return (...args) => {
    if (args.some(isNullish)) return UNKNOWN;
    return Boolean(fn(...args));
  };
}

/** Three-valued conjunction: any false ⇒ false; else any unknown ⇒ unknown. */
function and3(values) {
  if (values.some((v) => v === false)) return false;
  if (values.some((v) => v === UNKNOWN)) return UNKNOWN;
  return true;
}

/* --------------------------- unit normalization --------------------------- */

/**
 * Known unit tokens, read from the signed term-value-schemas registry seed
 * (unit_options across all term value schemas) plus the II.3 component units.
 * Loaded once; the registry is the source of truth for what a unit token can
 * be — an unknown token is an error, never silently passed through.
 */
let _registryUnits = null;
function registryUnits() {
  if (_registryUnits) return _registryUnits;
  const seedPath = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'term-value-schemas.json');
  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  const units = new Set(['usd', 'usd_per_share', 'ratio', 'pct_ownership', 'pct_premium']); // II.3 component units
  const walkFields = (fields) => {
    for (const f of fields || []) {
      for (const u of f.unit_options || []) units.add(u);
      if (f.item_fields) walkFields(f.item_fields);
    }
  };
  for (const t of seed.term_value_schemas || []) walkFields(t.fields);
  _registryUnits = units;
  return units;
}

function assertKnownUnit(unit) {
  if (!registryUnits().has(unit)) {
    throw new Error(`stats-semantics: unit '${unit}' is not in the term-value-schemas registry`);
  }
}

// Versioned duration normalizer (PM VALUE_NORMALIZERS pattern). Calendar
// approximations are DOCUMENTED constants, not scattered magic numbers.
// business_days / trading_days are calendar-dependent — converting them to
// calendar days without a calendar would invent precision, so they return
// null with a typed reason (never a guessed factor, never zero).
const DURATION_UNIT_TO_DAYS = {
  days: 1,
  weeks: 7,
  months: 30, // documented approximation; write-time normalization (F14) is preferred
  years: 365,
};
const CALENDAR_DEPENDENT_UNITS = new Set(['business_days', 'trading_days']);

/**
 * Normalize a duration to days. Returns {value, unit: 'days'} or
 * {value: null, reason} — null is never coerced to zero.
 */
function normalizeDurationToDays(value, unit) {
  if (isNullish(value)) return { value: null, unit: 'days', reason: 'null_input' };
  assertKnownUnit(unit);
  if (CALENDAR_DEPENDENT_UNITS.has(unit)) {
    return { value: null, unit: 'days', reason: 'calendar_dependent_unit' };
  }
  const factor = DURATION_UNIT_TO_DAYS[unit];
  if (!factor) return { value: null, unit: 'days', reason: `non_duration_unit:${unit}` };
  return { value: value * factor, unit: 'days' };
}

/**
 * Governed money ratio (II.9: cross-size money comparisons use fee as % of
 * equity value, never raw dollars). Input already in pct_of_equity passes
 * through; usd needs the deal's equity value or classifies as null-with-
 * reason (routes to the exclusion row, not to a silent zero).
 */
function normalizeToPctOfEquity(amount, unit, equityValueUsd) {
  if (isNullish(amount)) return { value: null, unit: 'pct_of_equity', reason: 'null_input' };
  assertKnownUnit(unit);
  if (unit === 'pct_of_equity') return { value: amount, unit: 'pct_of_equity' };
  if (unit === 'usd') {
    if (isNullish(equityValueUsd) || equityValueUsd === 0) {
      return { value: null, unit: 'pct_of_equity', reason: 'missing_equity_value' };
    }
    return { value: (amount / equityValueUsd) * 100, unit: 'pct_of_equity' };
  }
  return { value: null, unit: 'pct_of_equity', reason: `non_money_unit:${unit}` };
}

module.exports = {
  SEMANTICS_VERSION,
  PRESENT,
  MISSING,
  NOT_APPLICABLE,
  UNKNOWN,
  MISSING_FILL_THRESHOLD,
  NOT_APPLICABLE_FILL_THRESHOLD,
  isNullish,
  fillRate,
  classifyNull,
  numericCompare,
  wrapNumericPredicate,
  and3,
  registryUnits,
  normalizeDurationToDays,
  normalizeToPctOfEquity,
  DURATION_UNIT_TO_DAYS,
};
