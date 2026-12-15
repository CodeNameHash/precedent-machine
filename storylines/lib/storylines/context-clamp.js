// Design-polish follow-up (Ben, 2026-07-25) — "busted 'TABLE OF CONTENTS' in
// there": rendered context windows around a span pick up page furniture (a
// bare page number immediately followed by a synthesized `<h_synth level=N>
// Table of Contents</h_synth>` heading — normalize.js's marker for a TOC
// block re-encountered mid-document). Verbatim spans themselves are clean
// (0 contaminated, verified separately); this module is the ONE clamp
// function any UI that renders a *window* of text around a span (not just
// the bare span) must call, so the furniture-avoidance logic lives in one
// place — matching this codebase's IV.5 convention of one shared formatter
// per concern rather than each caller reinventing the trim.
//
// Contract:
//   - never clamp INSIDE the span itself (spanStart..spanEnd always survives
//     whole, even if that means the window is narrower than requested)
//   - prefer showing LESS context over showing furniture — if a furniture
//     marker sits between the span edge and the requested window edge, stop
//     the window at the marker, don't include it and don't reach past it
//   - when the clamped start lands mid-sentence, trim forward to the next
//     sentence boundary so the visible context starts at a sense-unit, not
//     mid-clause (this trim only moves the start FORWARD, so it can never
//     eat into the span either)

'use strict';

// A page-number line (1-4 digits, alone on its line) directly followed by
// the synthesized Table-of-Contents heading normalize.js emits when a TOC
// block recurs mid-document (e.g. a filing that repeats its TOC after an
// exhibit boundary). This is the one furniture shape reported — deliberately
// narrow (never invented prose / never a guess at other furniture shapes).
// 2026-07-26 widening (found live while building the progressive context
// expansion): normalize.js separates the page number from the heading with a
// BLANK line as often as with a single newline — the real Metsera DEFM14A text
// reads "…\n\n34\n\n<h_synth level=5>Table of Contents</h_synth>\n\n…", which
// the original single-`\n` form did not match, so the furniture rendered
// straight into the widened window. The gap is now "any whitespace", and the
// leading whitespace is absorbed into the range so the blank lines around the
// marker are dropped with it. Still deliberately narrow: a bare number only
// counts as furniture when the synthesized TOC heading follows it.
const FURNITURE_RE = /(?:^|\n)[ \t]*\n?[ \t]*\d{1,4}[ \t]*\n\s*<h_synth level=\d>\s*Table of Contents\s*<\/h_synth>/gi;

const SENTENCE_BOUNDARY_RE = /[.!?][)\]"'”]?\s+/g;

/** All furniture-block [start, end) ranges in `text`, sorted ascending. */
function findFurnitureRanges(text) {
  const ranges = [];
  let m;
  FURNITURE_RE.lastIndex = 0;
  while ((m = FURNITURE_RE.exec(text))) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

/**
 * Walk left from `from` toward `limit`, stopping at (not past) the end of
 * the nearest furniture block that lies in (limit, from). Returns the
 * clamped left edge — `limit` itself if no furniture is in the way.
 */
function clampLeft(furnitureRanges, from, limit) {
  let edge = limit;
  for (const [start, end] of furnitureRanges) {
    if (end <= from && start >= limit) {
      // Stop just after this block (closest one to `from` wins — ranges
      // are sorted ascending, so keep taking the furthest-right qualifying
      // block as we scan).
      if (end > edge) edge = end;
    }
  }
  return Math.max(edge, limit);
}

/** Mirror of clampLeft, walking right from `from` toward `limit`. */
function clampRight(furnitureRanges, from, limit) {
  let edge = limit;
  for (const [start, end] of furnitureRanges) {
    if (start >= from && end <= limit) {
      if (start < edge) edge = start;
    }
  }
  return Math.min(edge, limit);
}

/** First sentence-boundary offset at or after `from` within [from, before). */
function nextSentenceBoundary(text, from, before) {
  SENTENCE_BOUNDARY_RE.lastIndex = from;
  const m = SENTENCE_BOUNDARY_RE.exec(text);
  if (m && m.index < before) return m.index + m[0].length;
  return from;
}

/**
 * Clamp a context window around [spanStart, spanEnd) so it never crosses a
 * page-furniture marker and, where possible, starts at a sentence boundary
 * rather than mid-clause.
 *
 * `windowChars` applies to both sides. Progressive context expansion (Ben,
 * 2026-07-26: "have some buttons that appear to let you show more before /
 * after the quote") needs the two sides to move independently, so
 * `beforeChars`/`afterChars` override it per side. The contract is unchanged
 * either way — the span itself always survives whole, furniture is never
 * crossed, and the left edge is only ever trimmed FORWARD.
 *
 * @param {object} args
 * @param {string} args.text full document text (normalized, with <h_synth> markers)
 * @param {number} args.spanStart
 * @param {number} args.spanEnd
 * @param {number} [args.windowChars=600] symmetric window (both sides)
 * @param {number} [args.beforeChars] left-side override
 * @param {number} [args.afterChars] right-side override
 * @returns {{
 *   text: string,
 *   start: number,
 *   end: number,
 *   truncatedForFurniture: boolean,
 *   trimmedToSentence: boolean,
 * }}
 */
function clampContextWindow({ text, spanStart, spanEnd, windowChars = 600, beforeChars, afterChars }) {
  if (typeof text !== 'string') throw new TypeError('clampContextWindow: text must be a string');
  if (!Number.isInteger(spanStart) || !Number.isInteger(spanEnd) || spanStart < 0 || spanEnd < spanStart) {
    throw new TypeError('clampContextWindow: spanStart/spanEnd must be valid offsets with spanStart <= spanEnd');
  }
  const left = Number.isFinite(beforeChars) ? Math.max(0, beforeChars) : windowChars;
  const right = Number.isFinite(afterChars) ? Math.max(0, afterChars) : windowChars;
  const requestedStart = Math.max(0, spanStart - left);
  const requestedEnd = Math.min(text.length, spanEnd + right);

  const furniture = findFurnitureRanges(text);

  // Never clamp inside the span: the left search never goes past spanStart,
  // the right search never starts before spanEnd.
  const clampedStart = clampLeft(furniture, spanStart, requestedStart);
  const clampedEnd = clampRight(furniture, spanEnd, requestedEnd);

  const truncatedForFurniture = clampedStart > requestedStart || clampedEnd < requestedEnd;

  // Trim the left edge forward to the next sentence boundary, but never
  // past spanStart (the span must remain fully intact).
  let finalStart = clampedStart;
  let trimmedToSentence = false;
  if (clampedStart > 0 && clampedStart < spanStart) {
    const boundary = nextSentenceBoundary(text, clampedStart, spanStart);
    if (boundary > clampedStart) {
      finalStart = boundary;
      trimmedToSentence = true;
    }
  }

  return {
    text: text.slice(finalStart, clampedEnd),
    start: finalStart,
    end: clampedEnd,
    truncatedForFurniture,
    trimmedToSentence,
  };
}

module.exports = { clampContextWindow, findFurnitureRanges, FURNITURE_RE };
