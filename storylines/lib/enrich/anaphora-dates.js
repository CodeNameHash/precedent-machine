// ANAPHORIC DATE INHERITANCE — PURE classifier + anchor selection.
//
// DIAGNOSIS (Ben, 2026-07-27). The ledger carries live actions with
// `occurred_on IS NULL` / `date_kind='unresolved'` whose verbatim_span OPENS by
// pointing at the previous dated event in the same filing:
//
//   "Later on the same day, Party 2 sent to Metsera a revised non-binding…"
//   "Following the meeting, representatives of Metsera conveyed to Pfizer…"
//   "Following discussion, the Board determined to (i) renew discussions…"
//
// These are not undateable. The text ITSELF says which occasion they belong to.
// The date is recoverable from the document, not guessed from position — which
// is the whole discipline here:
//
//   TEXT ONLY. A row inherits a date because its own opening words say
//   "the same day" / "the meeting". Sitting next to a dated row is NOT
//   evidence and never triggers an inheritance. There is no positional
//   fallback anywhere in this module.
//
// Two honesty tiers, because the text makes two different claims:
//
//   STRONG — the span states a DAY ("later on the same day", "later that
//     afternoon"). The anchor's day is asserted: date_method
//     'contained_in_dated_occasion', date_kind 'contained'. This is exactly
//     what the resolver already writes for a date carried by its occasion.
//
//   WEAK — the span states an OCCASION, not a day ("following the meeting",
//     "at that meeting"). English does not forbid "following the meeting" from
//     naming the next morning, so we must not assert the day as stated. These
//     take date_method 'narrative_interval' — the registry method whose UI
//     label is "Bounded by the surrounding dated events in narrative order" —
//     and the degenerate interval date_lo = date_hi = anchor day, mirroring the
//     75 live `interval|narrative_interval` rows already in the corpus. The
//     row is placed on the anchor's day and marked fuzzy, never asserted.
//
// And one hard guard, which fires BEFORE either tier:
//
//   EXPLICIT DATE PRESENT. If the span's opening already contains a full
//   "Month d, yyyy", the row was dateable at extraction time and the pipeline
//   missed it. Inheriting would paper over an extraction defect with a
//   plausible neighbour's date — possibly the WRONG date. Skip and report.
//
// No I/O: the applier (scripts/enrich/inherit-anaphora-dates.js) owns the DB,
// so every rule here is fixture-testable (tests/enrich/anaphora-dates.test.js).

'use strict';

/** Characters of the span examined for an opener. Anaphora is sentence-initial. */
const OPENER_WINDOW = 80;

/** Characters of the span examined for the explicit-date guard. */
const DATE_GUARD_WINDOW = 200;

/** Maximum characters between the anchor's end and the candidate's start. */
const MAX_ANCHOR_DISTANCE = 4000;

const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december';

const WEEKDAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';

/**
 * A full calendar date — "January 23, 2025", "On August 11, 2025".
 * The YEAR is required: "the August 16 Party 2 Proposal" is a defined term
 * naming an earlier proposal, not a date for THIS row, and must not trip the
 * guard (it is the single most common phrase in these continuation fragments).
 */
const EXPLICIT_DATE_RE = new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2},\\s*\\d{4}\\b`, 'i');

/**
 * STRONG openers: the span states that this happened on the SAME DAY.
 *
 * Every pattern is anchored to the start of the span (after optional quotes,
 * brackets and whitespace) because anaphora that binds a whole sentence sits at
 * its head. "…and later that day the parties met" mid-paragraph binds to
 * whatever that paragraph already established, not to the previous row.
 */
const STRONG_OPENERS = [
  // "Later on the same day", "Also on the same day", "On the same day"
  /^(?:later|also|earlier)?\s*on\s+the\s+same\s+(?:day|morning|afternoon|evening)\b/,
  // "Later that day", "Earlier that day", "Later that afternoon"
  /^(?:later|earlier)\s+(?:that|the)\s+(?:same\s+)?(?:day|morning|afternoon|evening)\b/,
  // "That same day", "That same evening"
  /^that\s+same\s+(?:day|morning|afternoon|evening)\b/,
  // "Later the same day"
  /^later\s+the\s+same\s+(?:day|morning|afternoon|evening)\b/,
  // "Later in the morning", "Later in the afternoon"
  /^later\s+in\s+the\s+(?:morning|afternoon|evening|day)\b/,
  // "Later on Monday," — a bare weekday reference with no date of its own.
  new RegExp(`^later\\s+on\\s+(?:that\\s+)?(?:${WEEKDAYS})\\b`),
  // "On the same date"
  /^(?:later|also)?\s*on\s+the\s+same\s+date\b/,
];

/**
 * WEAK openers: the span states the same OCCASION, not the same day.
 *
 * "Following the meeting, representatives of Metsera conveyed…" places the row
 * at the meeting's occasion. It is overwhelmingly the same day, and it is not
 * STATED to be, so it is placed and marked fuzzy rather than asserted.
 */
const WEAK_OPENERS = [
  // "Following the meeting", "Following that board meeting", "Following the call"
  new RegExp(
    '^(?:immediately\\s+)?following\\s+(?:the|this|that)\\s+' +
      '(?:board(?:\\s+of\\s+directors)?\\s+|special\\s+committee\\s+|committee\\s+|transaction\\s+committee\\s+|telephonic\\s+)*' +
      '(?:meeting|call|session|discussion)\\b'
  ),
  // "Following discussion", "Following further discussion", "Following that discussion"
  /^(?:immediately\s+)?following\s+(?:further\s+|additional\s+|extensive\s+|this\s+|that\s+|the\s+|such\s+)*discussions?\b/,
  // "After the meeting", "After that call"
  /^after\s+(?:the|this|that)\s+(?:board\s+|special\s+committee\s+|committee\s+)*(?:meeting|call|session|discussion)\b/,
  // "At the meeting", "During that meeting", "At that same meeting"
  /^(?:at|during|in)\s+(?:the|this|that)\s+(?:same\s+)?(?:board\s+|special\s+committee\s+|committee\s+)*(?:meeting|call|session)\b/,
  // "During the course of the meeting"
  /^(?:at|during)\s+the\s+course\s+of\s+(?:the|this|that)\s+(?:meeting|call|session)\b/,
];

/** Leading quotes/brackets/whitespace the extractor sometimes keeps. */
const LEAD_JUNK_RE = /^[\s"'“”‘’(\[]+/;

/**
 * Does the span's opening already state a full calendar date?
 * @returns {string|null} the matched date text, or null.
 */
function explicitDateInOpening(span, window = DATE_GUARD_WINDOW) {
  const head = String(span || '').slice(0, window);
  const m = EXPLICIT_DATE_RE.exec(head);
  return m ? m[0] : null;
}

/**
 * Classify a span's OPENING as a same-day / same-occasion anaphor.
 *
 * @param {string} span
 * @param {{window?: number}} [opts]
 * @returns {{kind: 'strong'|'weak'|null, opener: string|null}}
 *   `opener` is the text actually matched, quoted verbatim into the l2_revisions
 *   note so a reviewer sees the words the inheritance rests on.
 */
function classifyOpener(span, opts = {}) {
  const window = opts.window === undefined ? OPENER_WINDOW : opts.window;
  const raw = String(span || '').slice(0, window);
  const trimmed = raw.replace(LEAD_JUNK_RE, '');
  const offset = raw.length - trimmed.length;
  const lower = trimmed.toLowerCase();
  for (const re of STRONG_OPENERS) {
    const m = re.exec(lower);
    // A leading-optional-word pattern can match the empty string; require text.
    if (m && m[0].trim()) return { kind: 'strong', opener: raw.slice(offset, offset + m[0].length) };
  }
  for (const re of WEAK_OPENERS) {
    const m = re.exec(lower);
    if (m && m[0].trim()) return { kind: 'weak', opener: raw.slice(offset, offset + m[0].length) };
  }
  return { kind: null, opener: null };
}

/**
 * The single day a row already carries, or null.
 *
 * A degenerate interval (date_lo === date_hi) is a known day sitting in the
 * database under a different column — reading it is not an inference. A GENUINE
 * interval is not an anchor: "sometime in that week" cannot date a later row.
 */
function resolvedDay(row) {
  if (!row) return null;
  if (row.occurred_on) return row.occurred_on;
  if (row.date_lo && row.date_hi && row.date_lo === row.date_hi) return row.date_lo;
  return null;
}

/** A row eligible to INHERIT: live, undated, unresolved, with a span. */
function isCandidate(row) {
  return (
    !!row &&
    !row.superseded_at &&
    !row.superseded_by_id &&
    (row.occurred_on === null || row.occurred_on === undefined) &&
    (row.date_kind === 'unresolved' || row.date_kind === null || row.date_kind === undefined) &&
    resolvedDay(row) === null &&
    typeof row.verbatim_span === 'string' &&
    row.verbatim_span.length > 0
  );
}

/**
 * NARRATIVE ORDER — (filing_date, char_start).
 *
 * Source offsets are only comparable WITHIN one filing (Metsera's DEFA14A rows
 * sit at 61,908–90,588 and its DEFM14A rows at 145,065–201,537), so char_start
 * alone puts November before August. Same key as
 * lib/server/merger-brief-adapter.js `byNarrative`.
 *
 * @param {Array} rows
 * @param {Map<string,string>} filingDateByVersion filing_version_id -> filing_date
 */
function orderNarrative(rows, filingDateByVersion) {
  const key = (a) => [
    (filingDateByVersion && filingDateByVersion.get(a.filing_version_id)) || '9999-12-31',
    a.char_start ?? 0,
  ];
  return (rows || []).slice().sort((x, y) => {
    const [fx, cx] = key(x);
    const [fy, cy] = key(y);
    if (fx !== fy) return fx < fy ? -1 : 1;
    return cx - cy || String(x.id).localeCompare(String(y.id));
  });
}

/**
 * The anchor for a candidate: the nearest PRECEDING row in narrative order that
 * sits in the SAME FILING VERSION and already carries a single resolved day.
 *
 * Same filing version is not a nicety. An anaphor ("the same day") refers to
 * the preceding sentences of the document the reader is holding; a row from a
 * different filing was never adjacent to this text and cannot be what "the
 * meeting" means.
 *
 * @returns {{anchor: object|null, day: string|null, distance: number|null}}
 */
function findAnchor(candidate, ordered, opts = {}) {
  const maxDistance = opts.maxDistance === undefined ? MAX_ANCHOR_DISTANCE : opts.maxDistance;
  const idx = ordered.findIndex((r) => r.id === candidate.id);
  if (idx <= 0) return { anchor: null, day: null, distance: null };
  for (let i = idx - 1; i >= 0; i -= 1) {
    const prev = ordered[i];
    if (prev.filing_version_id !== candidate.filing_version_id) continue;
    const day = resolvedDay(prev);
    if (!day) continue;
    const distance = (candidate.char_start ?? 0) - (prev.char_end ?? 0);
    if (distance > maxDistance) return { anchor: prev, day, distance };
    return { anchor: prev, day, distance };
  }
  return { anchor: null, day: null, distance: null };
}

/**
 * The full decision for ONE candidate.
 *
 * Order of tests is deliberate:
 *   1. explicit date  — an extraction miss must be REPORTED, not overwritten,
 *      whether or not an anchor happens to exist.
 *   2. opener         — no anaphor, no inheritance. Full stop. This is the rule
 *      that keeps the pass textual rather than positional.
 *   3. anchor         — only once the text has earned an inheritance do we ask
 *      whether there is something to inherit FROM.
 *
 * @returns {{decision: 'strong'|'weak'|'skip', reason: string|null,
 *   opener: string|null, anchor: object|null, day: string|null,
 *   distance: number|null, patch: object|null}}
 */
function decide(candidate, ordered, opts = {}) {
  const explicit = explicitDateInOpening(candidate.verbatim_span);
  if (explicit) {
    // `wouldHaveAnaphor` separates the two very different things this guard
    // catches. A row that ALSO opens with an anaphor is a real conflict worth a
    // human look. A row with no anaphor would have been skipped anyway, so the
    // guard cost nothing and the date it quotes is usually not the event's date
    // at all but a deadline or a horizon ("expiring on December 21, 2027",
    // "operating results through December 31, 2035").
    const also = classifyOpener(candidate.verbatim_span);
    return {
      decision: 'skip',
      reason: 'explicit_date_present',
      detail: `span opening states ${JSON.stringify(explicit)}`,
      wouldHaveAnaphor: also.kind,
      opener: explicit,
      anchor: null,
      day: null,
      distance: null,
      patch: null,
    };
  }

  const { kind, opener } = classifyOpener(candidate.verbatim_span);
  if (!kind) {
    return {
      decision: 'skip',
      reason: 'no_anaphor',
      detail: 'span opening does not state the same day or the same occasion',
      opener: null,
      anchor: null,
      day: null,
      distance: null,
      patch: null,
    };
  }

  const { anchor, day, distance } = findAnchor(candidate, ordered, opts);
  if (!anchor || !day) {
    return {
      decision: 'skip',
      reason: 'no_anchor',
      detail: 'no preceding dated row in the same filing version',
      opener,
      anchor: null,
      day: null,
      distance: null,
      patch: null,
    };
  }
  const maxDistance = opts.maxDistance === undefined ? MAX_ANCHOR_DISTANCE : opts.maxDistance;
  if (distance > maxDistance) {
    return {
      decision: 'skip',
      reason: 'anchor_too_far',
      detail: `nearest dated row is ${distance} characters back (> ${maxDistance})`,
      opener,
      anchor,
      day,
      distance,
      patch: null,
    };
  }

  // STRONG asserts the day the way the resolver does for a contained occasion.
  // WEAK places the row on the day but keeps the interval shape, so nothing
  // downstream can read it as a stated date.
  const patch =
    kind === 'strong'
      ? { occurred_on: day, date_kind: 'contained', date_method: 'contained_in_dated_occasion' }
      : {
          occurred_on: day,
          date_kind: 'interval',
          date_lo: day,
          date_hi: day,
          date_method: 'narrative_interval',
        };

  return { decision: kind, reason: null, detail: null, opener, anchor, day, distance, patch };
}

/**
 * Decide over a whole deal's live actions.
 *
 * @param {Array} rows every LIVE action for the deal (dated and undated) —
 *   the dated ones are the anchor supply, so they must be included.
 * @param {Map<string,string>} filingDateByVersion
 * @param {{maxDistance?: number, excludeIds?: Set<string>}} [opts]
 *   `excludeIds` removes rows already claimed by the board-continuation merge
 *   (rule 4): a fragment that merges into its dated survivor inherits the date
 *   by SUPERSESSION and must not also be patched here.
 */
function planDeal(rows, filingDateByVersion, opts = {}) {
  const ordered = orderNarrative(rows, filingDateByVersion);
  const exclude = opts.excludeIds || new Set();
  const results = [];
  for (const row of ordered) {
    if (!isCandidate(row)) continue;
    if (exclude.has(row.id)) {
      results.push({
        row,
        decision: 'merge',
        reason: 'merged_continuation',
        detail: 'claimed by the board-continuation merge — inherits the survivor\'s date by supersession',
        opener: null,
        anchor: null,
        day: null,
        distance: null,
        patch: null,
      });
      continue;
    }
    results.push({ row, ...decide(row, ordered, opts) });
  }
  return { ordered, results };
}

module.exports = {
  OPENER_WINDOW,
  DATE_GUARD_WINDOW,
  MAX_ANCHOR_DISTANCE,
  EXPLICIT_DATE_RE,
  STRONG_OPENERS,
  WEAK_OPENERS,
  explicitDateInOpening,
  classifyOpener,
  resolvedDay,
  isCandidate,
  orderNarrative,
  findAnchor,
  decide,
  planDeal,
};
