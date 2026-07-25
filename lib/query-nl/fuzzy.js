// WP-V5-016b — fuzzy token normalization: typo tolerance for the front door.
//
// WHY THIS EXISTS: a deterministic lexicon with zero typo tolerance fails the
// primary user constantly. "how do people phrase turning down exclisivity"
// returned a refusal with a 0.07-score suggestion, which is worse than useless.
// Phone typing and fast typing are the normal case, not the edge case.
//
// WHAT IT IS: a bounded Damerau-Levenshtein (optimal string alignment) matcher
// over a PRECOMPUTED, length-bucketed index of the vocabulary the lexicon
// already looks for. Deterministic, in-memory, zero-dependency. Built once at
// require time; a typo'd query scans two or three length buckets, never the
// whole vocabulary.
//
// WHAT IT IS NOT: a spell checker. It only ever rewrites a token to a term the
// matcher already indexes, it never touches a token the matcher already knows
// (including inflections and quoted text), and it NEVER corrects silently —
// every rewrite lands in `compilation.normalizations` as
// {kind: 'spelling', from, to} and costs the candidate confidence. A tie is
// not resolved by fiat: both readings are compiled and returned as ranked
// alternates.

'use strict';

const path = require('path');
const fs = require('fs');
const { stem } = require('./registry');

const SEED_DIR = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab');

/* ------------------------------ the vocabulary ---------------------------- */

// Two kinds of entry, because the lexicon looks for two kinds of thing:
//
//   TARGETS  — full surface words (from registry keys, labels, definitions,
//              text_signatures, stat measures). These are the ONLY things a
//              typo may be rewritten to.
//   PREFIXES — stem lexemes the rule regexes match with `\w*` (exclusiv,
//              declin, terminat, phras…). A token starting with one of these is
//              already understood, so it is protected from correction — but it
//              is never a rewrite target, because rewriting "phrase" to the
//              stem "phras" would be mangling, not correcting.
const TARGETS = new Set();
const PREFIXES = new Set();

function addTargetsFromText(text) {
  for (const w of String(text).toLowerCase().split(/[^a-z]+/)) {
    if (w.length > 2) TARGETS.add(w);
  }
}

function scanSeed(node) {
  if (typeof node === 'string') addTargetsFromText(node);
  else if (Array.isArray(node)) for (const v of node) scanSeed(v);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      addTargetsFromText(k.replace(/_/g, ' '));
      scanSeed(v);
    }
  }
}

for (const seed of ['action_types.json', 'attributes.json', 'concepts.json', 'stat-registry.json', 'link_types.json']) {
  scanSeed(JSON.parse(fs.readFileSync(path.join(SEED_DIR, seed), 'utf8')));
}

/**
 * Harvest the literal words out of a matcher pattern. A literal followed by
 * `\w*`/`\w+` is a PREFIX lexeme; a bare literal is a full-word TARGET.
 * Regex metacharacters are not literals and are skipped by the [a-z]{3,} scan.
 */
function harvestPattern(source) {
  // Escape sequences must go FIRST. `\b`, `\s`, `\d` are not letters of a word:
  // scanning `\bexclusiv\w*` naively harvests "bexclusiv", which both loses the
  // real lexeme and adds a nonsense correction target. `\w*`/`\w+` is the one
  // escape that carries meaning here (it marks a stem lexeme), so it is parked
  // on a sentinel before the rest are stripped.
  const cleaned = source
    .replace(/\\w[*+]/g, '~')
    .replace(/\\[a-zA-Z]/g, ' ')
    .replace(/\\/g, ' ');

  // literal, then optionally: `~` (stem lexeme), an inflection group
  // `(?:ing|ed)?`, or a single optional letter `s?`.
  const re = /([a-z]{3,})(~|\(\?:([a-z|]+)\)\??|([a-z])\?)?/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const word = m[1];
    if (m[2] === '~') {
      PREFIXES.add(word);
      continue;
    }
    TARGETS.add(word);
    // Spell out the inflections the pattern itself enumerates, so a typo in an
    // inflected form ("turnning") has "turning" to land on. Without this the
    // corrector only ever sees the bare stem, which is too far away to match.
    if (m[3]) for (const alt of m[3].split('|')) addTargetsFromText(word + alt);
    else if (m[4]) addTargetsFromText(word + m[4]);
  }
}

// Common English function/filler words. Present so they are never mistaken for
// misspelled vocabulary, not as rewrite targets of interest.
const VALID_WORDS = new Set([
  'the', 'and', 'but', 'for', 'not', 'you', 'all', 'any', 'can', 'had', 'her',
  'his', 'its', 'our', 'out', 'she', 'they', 'them', 'this', 'that', 'these',
  'those', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'whom',
  'why', 'how', 'did', 'does', 'doing', 'done', 'have', 'has', 'been', 'being',
  'from', 'into', 'over', 'under', 'with', 'without', 'about', 'after',
  'before', 'during', 'while', 'again', 'still', 'ever', 'never', 'more',
  'most', 'less', 'least', 'some', 'each', 'every', 'other', 'another', 'such',
  'than', 'then', 'there', 'here', 'very', 'just', 'only', 'also', 'even',
  'much', 'many', 'few', 'both', 'own', 'same', 'show', 'find', 'give', 'list',
  'tell', 'make', 'made', 'take', 'took', 'come', 'came', 'went', 'gone',
  'know', 'knew', 'think', 'thought', 'believe', 'believed', 'feel', 'felt',
  'want', 'wanted', 'need', 'needed', 'said', 'say', 'says', 'like', 'get',
  'got', 'put', 'see', 'saw', 'seen', 'look', 'people', 'person', 'someone',
  'anyone', 'everyone', 'thing', 'things', 'way', 'ways', 'time', 'times',
  'year', 'years', 'month', 'months', 'week', 'weeks', 'day', 'days',
  'lawyer', 'lawyers', 'attorney', 'attorneys', 'advice', 'risk', 'risks',
  'money', 'price', 'prices', 'high', 'higher', 'low', 'lower', 'big', 'small',
  'good', 'bad', 'best', 'worst', 'new', 'old', 'first', 'last', 'next',
  'anyway', 'anyhow', 'instead', 'rather', 'really', 'actually', 'maybe',
  'example', 'examples', 'case', 'cases', 'instance', 'instances',
]);

/* ------------------------------- the index -------------------------------- */

// Length-bucketed index. Damerau-Levenshtein distance d implies |len(a) −
// len(b)| ≤ d, so a token of length L with budget k only ever needs buckets
// L−k … L+k. Built once; never rebuilt per query.
const BY_LENGTH = new Map();
for (const w of TARGETS) {
  if (!BY_LENGTH.has(w.length)) BY_LENGTH.set(w.length, []);
  BY_LENGTH.get(w.length).push(w);
}
for (const list of BY_LENGTH.values()) list.sort();

/* ---------------------------- distance thresholds ------------------------- */

/**
 * Budget by token length. Short tokens are NOT corrected at all: at four
 * characters a single edit reaches a different word, so the false-positive
 * rate swamps the benefit.
 */
function budgetFor(length) {
  if (length <= 4) return 0;
  if (length <= 7) return 1;
  return 2;
}

/**
 * Damerau-Levenshtein (optimal string alignment) with an early cutoff.
 * Returns the distance, or `cutoff + 1` once it is known to exceed the budget.
 */
function boundedDamerauLevenshtein(a, b, cutoff) {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > cutoff) return cutoff + 1;

  let prev2 = null;
  let prev = new Array(m + 1);
  let cur = new Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;

  for (let i = 1; i <= n; i += 1) {
    cur[0] = i;
    // Only the diagonal band within the cutoff can matter.
    const lo = Math.max(1, i - cutoff);
    const hi = Math.min(m, i + cutoff);
    if (lo > 1) cur[lo - 1] = cutoff + 1;
    let rowMin = cutoff + 1;
    for (let j = lo; j <= hi; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(
        cur[j - 1] + 1,      // insertion
        prev[j] + 1,         // deletion
        prev[j - 1] + cost   // substitution
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1); // transposition
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (hi < m) cur[hi + 1] = cutoff + 1;
    if (rowMin > cutoff) return cutoff + 1;
    prev2 = prev;
    prev = cur;
    cur = new Array(m + 1);
  }
  return prev[m] > cutoff ? cutoff + 1 : prev[m];
}

/* ------------------------------ known-token gate -------------------------- */

/**
 * Is this token already something the matcher understands? Checked against the
 * surface form AND its stem, so every inflection the lexicon already handles
 * ("processes" → process, "negotiations" → negotiation) is protected rather
 * than "corrected" into a different word.
 */
// Stem-based protection needs a stem substantial enough to be the real word.
// Without this floor, "toping" is protected as an inflection of "top" and never
// reaches "topping" — a three-letter stem will always find a match and would
// shield most misspellings from correction.
const MIN_PROTECTIVE_STEM = 4;

function isKnownToken(tok) {
  if (TARGETS.has(tok) || VALID_WORDS.has(tok)) return true;
  const s = stem(tok);
  if (s.length >= MIN_PROTECTIVE_STEM && (TARGETS.has(s) || VALID_WORDS.has(s))) return true;
  for (const p of PREFIXES) {
    if (tok.startsWith(p)) return true;
    if (s.length >= MIN_PROTECTIVE_STEM && s.startsWith(p)) return true;
  }
  return false;
}

/**
 * Best corrections for one unknown token.
 * @returns {{distance: number, candidates: string[]}|null} candidates are all
 *   tied at the minimal distance, sorted — ties are surfaced, never resolved.
 */
function correctionsFor(tok) {
  const budget = budgetFor(tok.length);
  if (!budget) return null;

  let best = budget + 1;
  let candidates = [];
  for (let len = tok.length - budget; len <= tok.length + budget; len += 1) {
    for (const cand of BY_LENGTH.get(len) || []) {
      const d = boundedDamerauLevenshtein(tok, cand, Math.min(budget, best));
      if (d > budget) continue;
      if (d < best) { best = d; candidates = [cand]; } else if (d === best && !candidates.includes(cand)) candidates.push(cand);
    }
  }
  if (!candidates.length) return null;
  candidates.sort();
  return { distance: best, candidates };
}

/* ------------------------------ the rewrite pass -------------------------- */

const MAX_VARIANTS = 3;

/**
 * Tokens of the normalized question with their offsets, excluding anything
 * inside a quoted span — a user who typed quotes meant those characters, and a
 * quoted term of art ("best and final") is evidence, not a typo.
 */
function correctableTokens(normalized) {
  const quoted = [];
  for (const m of normalized.matchAll(/"[^"]*"/g)) quoted.push([m.index, m.index + m[0].length]);
  const inQuote = (start, end) => quoted.some(([qs, qe]) => start >= qs && end <= qe);

  const out = [];
  for (const m of normalized.matchAll(/[a-z][a-z0-9]*/g)) {
    const start = m.index;
    const end = start + m[0].length;
    if (inQuote(start, end)) continue;
    out.push({ text: m[0], start, end });
  }
  return out;
}

function applyRewrites(normalized, rewrites) {
  if (!rewrites.length) return normalized;
  const ordered = [...rewrites].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const r of ordered) {
    out += normalized.slice(cursor, r.start) + r.to;
    cursor = r.end;
  }
  return out + normalized.slice(cursor);
}

/**
 * Produce the readings of a question after spelling normalization.
 *
 * The first variant is the primary reading (each unknown token rewritten to its
 * lexicographically-first best candidate). When a token's best candidates TIE,
 * additional variants are produced so the ambiguity is compiled both ways and
 * ranked — the packet's ambiguity rule applied to spelling.
 *
 * @param {string} normalized
 * @returns {{variants: Array<{normalized: string, corrections: Array}>, corrected: boolean}}
 */
function normalizeSpelling(normalized) {
  const found = [];
  for (const tok of correctableTokens(normalized)) {
    if (isKnownToken(tok.text)) continue;
    const c = correctionsFor(tok.text);
    if (!c) continue;
    found.push({ ...tok, ...c });
  }

  if (!found.length) {
    return { variants: [{ normalized, corrections: [] }], corrected: false };
  }

  const primaryRewrites = found.map((f) => ({
    start: f.start,
    end: f.end,
    from: f.text,
    to: f.candidates[0],
    distance: f.distance,
    ties: f.candidates.slice(1),
  }));

  const variants = [{
    normalized: applyRewrites(normalized, primaryRewrites),
    corrections: primaryRewrites.map(toCorrection),
  }];

  // One variant per alternative reading of the FIRST tied token — enough to
  // surface a genuine ambiguity without a combinatorial fan-out.
  const tied = found.find((f) => f.candidates.length > 1);
  if (tied) {
    for (const alt of tied.candidates.slice(1, MAX_VARIANTS)) {
      const rewrites = primaryRewrites.map((r) => (r.start === tied.start ? { ...r, to: alt } : r));
      variants.push({
        normalized: applyRewrites(normalized, rewrites),
        corrections: rewrites.map(toCorrection),
      });
    }
  }

  return { variants, corrected: true };
}

function toCorrection(r) {
  const out = { kind: 'spelling', from: r.from, to: r.to, distance: r.distance };
  if (r.ties && r.ties.length) out.tied_with = r.ties;
  return out;
}

// Rules and untyped-dimension markers register their patterns here so the
// vocabulary the corrector protects is exactly the vocabulary the matcher
// looks for — not a second, drifting list.
function rebuildIndex() {
  BY_LENGTH.clear();
  for (const w of TARGETS) {
    if (!BY_LENGTH.has(w.length)) BY_LENGTH.set(w.length, []);
    BY_LENGTH.get(w.length).push(w);
  }
  for (const list of BY_LENGTH.values()) list.sort();
}

function registerPatterns(patterns) {
  for (const p of patterns) harvestPattern(p.source ?? String(p));
  rebuildIndex();
}

/** Register stem lexemes that protect a family of inflections from correction. */
function registerPrefixes(words) {
  for (const w of words) if (String(w).length > 2) PREFIXES.add(String(w));
}

module.exports = {
  TARGETS,
  PREFIXES,
  VALID_WORDS,
  BY_LENGTH,
  MAX_VARIANTS,
  budgetFor,
  boundedDamerauLevenshtein,
  isKnownToken,
  correctionsFor,
  correctableTokens,
  normalizeSpelling,
  registerPatterns,
  registerPrefixes,
  rebuildIndex,
};
