// WP-V5-014 (step 12) — span normalization for phrase clustering.
//
// REBUILD-ROADMAP II.7 (binding, the clustering method is SPECIFIED):
// "normalize each span (lowercase; replace party names, dates, and numerics
// with typed placeholders via the participants + positions already attached),
// shingle into word 3-grams, MinHash-LSH similarity graph, connected
// components = clusters."
//
// The placeholders are TYPED, not blanked: a clause about a price and a clause
// about a date must not collide just because both had "a number" removed. The
// party substitution is driven by the action's OWN participants (and the
// deal's actors), never by a guessed proper-noun heuristic — a name we cannot
// attribute stays in the text rather than being silently erased.

'use strict';

const PLACEHOLDERS = {
  party: '<party>',
  date: '<date>',
  money: '<money>',
  percent: '<pct>',
  share_count: '<shares>',
  number: '<num>',
  ordinal: '<ord>',
};

const MONTHS =
  '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)';

// Corporate suffixes stripped before matching a party name, so "Dyax Corp."
// and "Dyax" are the same party token.
const SUFFIX_RE =
  /[,\s]+(?:inc|inc\.|incorporated|corp|corp\.|corporation|co|co\.|company|llc|l\.l\.c\.|lp|l\.p\.|plc|ltd|ltd\.|limited|n\.v\.|s\.a\.|group|holdings|holding)\.?$/i;

/** Escape a literal for use inside a RegExp. */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Candidate surface forms for one actor name, longest first so "Forest City
 * Realty Trust" is replaced before "Forest City".
 * @param {string} name
 * @returns {string[]}
 */
function nameVariants(name) {
  const raw = String(name || '').trim();
  // 4 chars minimum: masking a three-letter token risks eating an ordinary
  // word ("The", "New", "Ltd"), which would make unrelated spans look alike.
  if (raw.length < 4) return [];
  const out = new Set([raw]);
  const stripped = raw.replace(SUFFIX_RE, '').trim();
  if (stripped.length >= 4) out.add(stripped);
  // First word only, when it is a distinctive token (>= 4 chars) — "Dyax" out
  // of "Dyax Corp.". Short first words ("The", "New") are NOT generalized.
  const first = stripped.split(/\s+/)[0];
  if (first && first.length >= 4 && /^[A-Z]/.test(first)) out.add(first);
  return [...out].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

/**
 * Replace every known party surface form with the typed <party> placeholder.
 * @param {string} text
 * @param {string[]} names actor canonical names attached to this action/deal
 */
function maskParties(text, names) {
  let out = text;
  const variants = [];
  for (const n of names || []) variants.push(...nameVariants(n));
  // Longest-first across ALL parties, so a longer name never loses to a
  // shorter one that is its prefix.
  variants.sort((a, b) => b.length - a.length || a.localeCompare(b));
  const seen = new Set();
  for (const v of variants) {
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    // `\b` cannot anchor a form that ENDS in punctuation ("Alpha Corp."), so
    // the boundaries are written as explicit word-character lookarounds. Get
    // this wrong and the suffix leaks into the normalized text, which is
    // exactly what splits two identical narrations into two clusters.
    out = out.replace(new RegExp(`(?<!\\w)${escapeRe(v)}(?!\\w)`, 'gi'), PLACEHOLDERS.party);
  }
  return out;
}

/**
 * Replace dates and numerics with TYPED placeholders. Order matters: money and
 * percentages are matched before the bare-number rule, and dates before both,
 * so "$14.00" never degrades to "<num>.<num>".
 */
function maskNumerics(text) {
  let out = text;
  // Dates: "June 24, 2015" | "24 June 2015" | "6/24/2015" | "2015-06-24" |
  // a bare month-year, and finally bare 4-digit years in the filing era.
  out = out.replace(new RegExp(`\\b${MONTHS}\\.?\\s+\\d{1,2},?\\s+\\d{4}\\b`, 'gi'), PLACEHOLDERS.date);
  out = out.replace(new RegExp(`\\b\\d{1,2}\\s+${MONTHS}\\.?\\s+\\d{4}\\b`, 'gi'), PLACEHOLDERS.date);
  out = out.replace(/\b\d{4}-\d{2}-\d{2}\b/g, PLACEHOLDERS.date);
  out = out.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, PLACEHOLDERS.date);
  out = out.replace(new RegExp(`\\b${MONTHS}\\.?\\s+\\d{4}\\b`, 'gi'), PLACEHOLDERS.date);
  out = out.replace(new RegExp(`\\b${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'), PLACEHOLDERS.date);
  out = out.replace(/\b(?:19|20)\d{2}\b/g, PLACEHOLDERS.date);
  // Money, including scaled forms ("$2.0 billion", "$14.00 per share").
  out = out.replace(
    /[$€£]\s?\d[\d,]*(?:\.\d+)?(?:\s*(?:billion|million|thousand|bn|mm|m|b|k)\b)?/gi,
    PLACEHOLDERS.money
  );
  out = out.replace(/\b\d[\d,]*(?:\.\d+)?\s*(?:billion|million)\s+dollars\b/gi, PLACEHOLDERS.money);
  // Percentages.
  out = out.replace(/\b\d[\d,]*(?:\.\d+)?\s*(?:%|percent)\b/gi, PLACEHOLDERS.percent);
  // Share counts.
  out = out.replace(/\b\d[\d,]*(?:\.\d+)?\s+shares\b/gi, `${PLACEHOLDERS.share_count} shares`);
  // Ordinals and spelled-out small counts keep their shape but lose identity.
  out = out.replace(/\b\d+(?:st|nd|rd|th)\b/gi, PLACEHOLDERS.ordinal);
  // Everything else numeric.
  out = out.replace(/\b\d[\d,]*(?:\.\d+)?\b/g, PLACEHOLDERS.number);
  return out;
}

/**
 * Full normalization: typed placeholders, lowercase, punctuation folded,
 * whitespace collapsed. Pure function of (span, names) — the determinism
 * contract the cluster ids rest on.
 *
 * @param {string} span verbatim span exactly as stored
 * @param {string[]} names actor names attached to the action (participants +
 *   the deal's principals)
 * @returns {string}
 */
function normalizeSpan(span, names = []) {
  let out = String(span || '');
  out = out.replace(/[‘’‛]/g, "'").replace(/[“”]/g, '"');
  out = out.replace(/[–—]/g, '-').replace(/ /g, ' ');
  out = maskParties(out, names);
  out = maskNumerics(out);
  out = out.toLowerCase();
  // Keep placeholder angle brackets; fold all other punctuation to spaces.
  out = out.replace(/[^a-z0-9<>_\s]/g, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

/** Word 3-grams (II.7). Short spans shingle at their own length so a
 *  two-word span still produces one shingle rather than none. */
function shingles(normalized, k = 3) {
  const words = normalized.split(' ').filter(Boolean);
  if (!words.length) return [];
  if (words.length <= k) return [words.join(' ')];
  const out = [];
  for (let i = 0; i + k <= words.length; i += 1) out.push(words.slice(i, i + k).join(' '));
  return out;
}

module.exports = { PLACEHOLDERS, escapeRe, nameVariants, maskParties, maskNumerics, normalizeSpan, shingles };
