// Shared display formatters for the Merger Brief components
// (components/merger/*). Ben 2026-07-26: "$62.2" is not a price — every
// dollar figure renders with two decimal places ("$62.20", "$65.60").
//
// Single change point on purpose: components/merger/* is shared by the legacy
// /deals/[dealId] route and the live-ledger /storylines/deals/[dealId] route,
// so fixing the formatting here fixes both (2-dp on legacy is desirable too).
//
// Nothing here invents a value: a null/undefined/non-finite input returns the
// caller's dash, never a zero.

'use strict';

const DASH = '—'; // em dash

/** Numeric coercion that refuses strings-that-aren't-numbers and NaN. */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A per-share / dollar amount at 2 dp with thousands separators:
 * 62.2 -> "$62.20", 65.6 -> "$65.60", 1234.5 -> "$1,234.50".
 * Non-numeric input (e.g. the enterprise-value strings the export carries,
 * "7B") is prefixed but never reformatted — we do not guess its magnitude.
 */
function usd(value, { dash = DASH } = {}) {
  const n = num(value);
  if (n === null) {
    if (typeof value === 'string' && value.trim()) return `$${value.trim()}`;
    return dash;
  }
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Signed delta at 2 dp: 2.5 -> "+2.50", -1 -> "-1.00". */
function usdDelta(value, { dash = DASH } = {}) {
  const n = num(value);
  if (n === null) return dash;
  const body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : '+'}${body}`;
}

/**
 * Millions-suffixed dollars, 2 dp only when the value is not whole:
 * 252 -> "$252M", 252.5 -> "$252.50M". Termination fees are quoted in whole
 * millions in the filings; forcing "$252.00M" would read as false precision.
 */
function usdMillions(value, { dash = DASH } = {}) {
  const n = num(value);
  if (n === null) return dash;
  return Number.isInteger(n) ? `$${n.toLocaleString('en-US')}M` : `$${n.toFixed(2)}M`;
}

/** A percentage with at most one decimal: 210.5 -> "210.5%", 4 -> "4%". */
function pct(value, { dash = DASH } = {}) {
  const n = num(value);
  if (n === null) return dash;
  return `${Number.isInteger(n) ? n : Math.round(n * 10) / 10}%`;
}

/** A day count with its unit: 197 -> "197 days", 1 -> "1 day". */
function days(value, { dash = DASH } = {}) {
  const n = num(value);
  if (n === null) return dash;
  const whole = Math.round(n);
  return `${whole.toLocaleString('en-US')} day${whole === 1 ? '' : 's'}`;
}

module.exports = { DASH, num, usd, usdDelta, usdMillions, pct, days };
