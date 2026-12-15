// Three-part hallucination guard (PLAN.md non-negotiable #5).
// Deterministic post-check in code — never delegated to the LLM.
// Fail any part -> event is stored with hallucination_check_passed=false and
// unverified_reason set. Never silently dropped.

const { MAX_SPAN_CHARS, PARTY_PSEUDONYM_RE } = require('./constants');
const { renderDateStrings } = require('./dates');

/** Lowercase, strip punctuation, collapse whitespace — for containment checks. */
function normalizeForMatch(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9$.%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Offset-preserving fold of typographic punctuation to ASCII (all mappings
 * are 1 char -> 1 char, so indices into the folded string are valid in the
 * original). Models routinely emit straight quotes for the filing's curly
 * ones; that is a transcription-encoding difference, not a hallucination.
 */
function foldPunctuation(s) {
  return String(s)
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/ /g, ' ');
}

/**
 * Locate `span` inside `sourceText` (a paragraph or batch of paragraphs whose
 * absolute offset in the normalized text is `sourceStart`). Exact match first,
 * then punctuation-folded, then a whitespace-tolerant match. Offsets returned
 * are absolute.
 * @returns {{char_start:number, char_end:number, exact:boolean}|null}
 */
function locateSpan(sourceText, sourceStart, span) {
  if (!span) return null;
  let idx = sourceText.indexOf(span);
  if (idx >= 0) {
    return { char_start: sourceStart + idx, char_end: sourceStart + idx + span.length, exact: true };
  }
  // Curly-vs-straight quotes / dash variants: fold both sides (1:1, offsets preserved).
  const foldedSource = foldPunctuation(sourceText);
  const foldedSpan = foldPunctuation(span);
  idx = foldedSource.indexOf(foldedSpan);
  if (idx >= 0) {
    return { char_start: sourceStart + idx, char_end: sourceStart + idx + span.length, exact: false };
  }
  // Whitespace-tolerant: build a regex from the folded span with \s+ between tokens.
  const tokens = foldedSpan.trim().split(/\s+/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (tokens.length === 0) return null;
  try {
    const re = new RegExp(tokens.join('[\\s]+'));
    const m = re.exec(foldedSource);
    if (m) {
      return { char_start: sourceStart + m.index, char_end: sourceStart + m.index + m[0].length, exact: false };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/**
 * Guard part 1 — date in span. If date_start/date_end is set, a textual
 * rendering of that date must appear in the span; if only date_expression is
 * set, the expression must appear literally.
 */
function dateInSpan(event, span) {
  const hasDates = Boolean(event.date_start || event.date_end);
  const hasExpr = Boolean(event.date_expression);
  if (!hasDates && !hasExpr) return true; // undated event — vacuously true
  const normSpan = normalizeForMatch(span);
  if (hasExpr && normSpan.includes(normalizeForMatch(event.date_expression))) return true;
  if (hasDates) {
    for (const d of [event.date_start, event.date_end]) {
      if (!d) continue;
      for (const rendering of renderDateStrings(d)) {
        if (normSpan.includes(normalizeForMatch(rendering))) return true;
      }
    }
  }
  return false;
}

/** Match one actor name against a span (both normalized). Pseudonyms like
 * "Party A" must appear whole; named actors match on the full name, the name
 * with any parenthetical qualifier stripped ("Board (Dyax)" -> "board"), or a
 * leading distinctive token ("Goldman Sachs" -> "goldman"). */
function actorMatchesSpan(actorName, normSpan) {
  const full = normalizeForMatch(actorName);
  if (!full) return false;
  if (normSpan.includes(full)) return true;
  // "Party A"-style pseudonyms must appear whole — "Party B" must not match a
  // span that only mentions "Party D".
  if (PARTY_PSEUDONYM_RE.test(String(actorName).trim())) return false;
  const stripped = normalizeForMatch(String(actorName).replace(/\(.*?\)/g, ''));
  if (stripped && normSpan.includes(stripped)) return true;
  // Distinctive-token fallback for multi-word names: first and last
  // non-generic tokens. Catches "Bradley Hughes" cited as "Mr. Hughes" and
  // "Goldman Sachs & Co. LLC" cited as "Goldman Sachs". Pseudonym-like names
  // never reach here (short-circuited above).
  if (!stripped.includes(' ')) return false;
  const tokens = stripped.split(' ').filter((t) => t.length >= 4 && !GENERIC_NAME_TOKENS.has(t));
  for (const tok of [...new Set([tokens[0], tokens[tokens.length - 1]])]) {
    if (!tok) continue;
    const re = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (re.test(normSpan)) return true;
  }
  return false;
}

const GENERIC_NAME_TOKENS = new Set([
  'the', 'and', 'messrs', 'corporation', 'company', 'companies', 'group',
  'holdings', 'partners', 'capital', 'advisors', 'advisers', 'counsel',
  'board', 'committee', 'directors', 'management', 'representatives',
]);

/** Guard part 2 — at least one actor name appears in the span. */
function actorInSpan(event, span) {
  const actors = event.actors || [];
  if (actors.length === 0) return false; // an event with no actors cannot be verified
  const normSpan = normalizeForMatch(span);
  return actors.some((a) => actorMatchesSpan(a.name, normSpan));
}

/**
 * Run the three-part guard on one extracted event.
 * @param {object} event {date_start, date_end, date_expression, verbatim_span, actors:[{name}]}
 * @returns {{passed: boolean, reasons: string[]}}
 */
function runGuard(event) {
  const span = event.verbatim_span || '';
  const reasons = [];
  if (!dateInSpan(event, span)) reasons.push('date_not_in_span');
  if (!actorInSpan(event, span)) reasons.push('actor_not_in_span');
  if (span.length > MAX_SPAN_CHARS) reasons.push('span_exceeds_800_chars');
  return { passed: reasons.length === 0, reasons };
}

module.exports = {
  runGuard,
  locateSpan,
  foldPunctuation,
  dateInSpan,
  actorInSpan,
  actorMatchesSpan,
  normalizeForMatch,
};
