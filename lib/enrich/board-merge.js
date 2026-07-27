// Board-continuation merge — PURE detector + span-integrity verifier.
//
// DIAGNOSIS (verified live, 2026-07-27): the extractor minted one
// `board_met` / `special_committee_met` action per narrated PARAGRAPH, so a
// single meeting's narrative appears in the ledger as 2–7 live action rows
// with adjacent character spans. Corpus-wide that is 68 day-groups / 173 live
// rows across 12 deals. One meeting is one action; the continuation rows are
// the same meeting told in more sentences.
//
// This module is the DECISION half of the repair and does no I/O, so the
// chaining rules are fixture-testable (tests/enrich/board-merge.test.js). The
// applier (scripts/enrich/merge-board-continuations.js) owns the DB and the
// ranged filing read.
//
// The two rules that keep this conservative — a merge is destructive to the
// action count, so a false merge silently erases a real meeting:
//
//   (a) CONTIGUITY. A continuation must begin within MAX_GAP characters of
//       where the chain so far ends. Adjacent paragraphs in these filings sit
//       1 character apart; anything further away is separated by narrative we
//       did not extract, and we will not assume it belongs to the meeting.
//       Overlapping / nested rows (negative gap) always chain — one span
//       inside another is by construction the same passage.
//
//   (b) NO NEW-MEETING OPENER. Even a directly adjacent paragraph starts a
//       NEW action if its own text announces a fresh convening ("the Board
//       held a meeting", "the Board reconvened", "met again"). The survivor's
//       own opener is irrelevant — every first paragraph opens a meeting; it
//       is the LATER row's opener that signals a second one.
//
// A blocked row does not end the day-group: it starts a new chain, so
// "meeting A (2 paragraphs), meeting B (3 paragraphs)" on one day yields two
// merge groups, not one merge and three orphans.

'use strict';

const { sanitizeQuote } = require('../mapping/lineage');

/** Maximum characters between the end of the chain so far and the next span. */
const MAX_GAP = 80;

/** Action types this pass repairs. */
const MEETING_TYPES = ['board_met', 'special_committee_met'];

/**
 * Text that announces a NEW convening in a continuation paragraph.
 *
 * `\b(held|convened|reconvened)\b[^.]{0,100}\bmeeting\b` is bounded to a
 * single sentence ([^.]) so "…the meeting concluded. The Board later held a
 * call" cannot match across the sentence boundary in the wrong direction.
 */
const NEW_MEETING_OPENER_RE =
  /\b(held|convened|reconvened)\b[^.]{0,100}\bmeeting\b|\banother meeting\b|\bsecond meeting\b|\b(met|meeting) again\b|\breconvened\b/i;

/** @returns {string|null} the matched opener text, or null. */
function newMeetingOpener(span) {
  const m = NEW_MEETING_OPENER_RE.exec(String(span || ''));
  return m ? m[0] : null;
}

/** A row is a merge candidate only while it is LIVE and dated. */
function isCandidate(row) {
  return (
    !row.superseded_at &&
    !row.superseded_by_id &&
    MEETING_TYPES.includes(row.action_type) &&
    row.occurred_on !== null &&
    row.occurred_on !== undefined
  );
}

/** Grouping identity: one meeting cannot span two deals, filings or dates. */
function dayGroupKey(row) {
  return [row.deal_id, row.filing_version_id, row.occurred_on, row.action_type].join('|');
}

/**
 * Chain a day-group's rows (already sorted by char_start) into runs.
 * @returns {Array<{rows: Array, charStart: number, charEnd: number,
 *   breaks: Array<{id: string, reason: string, detail: string}>}>}
 */
function chainDayGroup(rows, maxGap) {
  const chains = [];
  let cur = null;
  for (const row of rows) {
    if (cur === null) {
      cur = { rows: [row], charStart: row.char_start, charEnd: row.char_end, breaks: [] };
      chains.push(cur);
      continue;
    }
    const gap = row.char_start - cur.charEnd;
    const opener = newMeetingOpener(row.verbatim_span);
    let reason = null;
    let detail = null;
    // Contiguity first: a far-away row is out of reach whatever it says.
    if (gap > maxGap) {
      reason = 'gap';
      detail = `char gap ${gap} > ${maxGap}`;
    } else if (opener) {
      // Overlap/nesting is not a licence to swallow a second convening.
      reason = 'new_meeting_opener';
      detail = `later span announces a new meeting: ${JSON.stringify(opener)}`;
    }
    if (reason) {
      cur = { rows: [row], charStart: row.char_start, charEnd: row.char_end, breaks: [{ id: row.id, reason, detail }] };
      chains.push(cur);
      continue;
    }
    cur.rows.push(row);
    cur.charEnd = Math.max(cur.charEnd, row.char_end);
  }
  return chains;
}

/**
 * The detector. Pure over ledger rows.
 *
 * @param {Array} rows live+superseded action rows (filtered here)
 * @param {{maxGap?: number}} [opts]
 * @returns {{mergeGroups: Array, dayGroups: Array, candidateCount: number}}
 *   mergeGroups have >= 2 rows; survivor is the lowest char_start; merged are
 *   the rest, in char order.
 */
function detectMergeGroups(rows, opts = {}) {
  const maxGap = opts.maxGap === undefined ? MAX_GAP : opts.maxGap;
  const candidates = (rows || []).filter(isCandidate);

  const byDay = new Map();
  for (const row of candidates) {
    const key = dayGroupKey(row);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(row);
  }

  const mergeGroups = [];
  const dayGroups = [];
  for (const [key, groupRows] of byDay) {
    // Stable sort: char_start, then char_end, then id — two rows may share a
    // start when one is nested in the other, and the chain order must not
    // depend on the order PostgREST happened to return.
    const sorted = groupRows.slice().sort(
      (a, b) => a.char_start - b.char_start || a.char_end - b.char_end || String(a.id).localeCompare(String(b.id))
    );
    const chains = chainDayGroup(sorted, maxGap);
    const first = sorted[0];
    dayGroups.push({
      key,
      deal_id: first.deal_id,
      filing_version_id: first.filing_version_id,
      occurred_on: first.occurred_on,
      action_type: first.action_type,
      rowCount: sorted.length,
      chains,
    });
    for (const chain of chains) {
      if (chain.rows.length < 2) continue;
      mergeGroups.push({
        key,
        deal_id: first.deal_id,
        filing_version_id: first.filing_version_id,
        occurred_on: first.occurred_on,
        action_type: first.action_type,
        survivor: chain.rows[0],
        merged: chain.rows.slice(1),
        rows: chain.rows,
        charStart: chain.charStart,
        charEnd: chain.charEnd,
        breaks: chain.breaks,
      });
    }
  }
  // Deterministic report order.
  mergeGroups.sort(
    (a, b) =>
      String(a.deal_id).localeCompare(String(b.deal_id)) ||
      String(a.occurred_on).localeCompare(String(b.occurred_on)) ||
      a.charStart - b.charStart
  );
  return { mergeGroups, dayGroups, candidateCount: candidates.length };
}

/**
 * SPAN INTEGRITY — the point of the whole pass.
 *
 * The merged verbatim_span must be the filing's OWN text for the merged
 * character range, never a concatenation we assembled: a concatenation would
 * silently invent the join and break the derivation chain back to the
 * document. So the applier does a ranged read of [survivor.char_start,
 * max(char_end)) and this function proves the fetched text really is that
 * range — it must OPEN with the survivor's stored span and CLOSE with the
 * last row's stored span. Anything else means we located the wrong window,
 * and the group is SKIPPED rather than patched.
 *
 * Exact comparison is tried first. The fallback compares under the same
 * whitespace normalization the stored spans were written with
 * (lineage.sanitizeQuote), which is the only difference a re-normalized
 * filing text can legitimately introduce.
 *
 * @returns {{ok: boolean, mode: 'exact'|'normalized'|null, span: string|null, reason: string|null}}
 */
function verifyMergedSpan({ fetched, survivorSpan, lastSpan }) {
  if (typeof fetched !== 'string' || fetched.length === 0) {
    return { ok: false, mode: null, span: null, reason: 'ranged read returned no text for the merged range' };
  }
  const startsExact = fetched.startsWith(survivorSpan);
  const endsExact = fetched.endsWith(lastSpan);
  // The stored span is the sanitized form, so the value we write back is the
  // sanitized fetched text in either mode — same text, same normalization.
  const span = sanitizeQuote(fetched);
  if (startsExact && endsExact) return { ok: true, mode: 'exact', span, reason: null };

  const nf = sanitizeQuote(fetched);
  const ns = sanitizeQuote(survivorSpan);
  const nl = sanitizeQuote(lastSpan);
  const startsNorm = nf.startsWith(ns);
  const endsNorm = nf.endsWith(nl);
  if (startsNorm && endsNorm) return { ok: true, mode: 'normalized', span, reason: null };

  const bad = [];
  if (!startsNorm) bad.push("fetched text does not OPEN with the survivor's verbatim_span");
  if (!endsNorm) bad.push("fetched text does not CLOSE with the last merged row's verbatim_span");
  return { ok: false, mode: null, span: null, reason: bad.join('; ') };
}

module.exports = {
  MAX_GAP,
  MEETING_TYPES,
  NEW_MEETING_OPENER_RE,
  newMeetingOpener,
  isCandidate,
  dayGroupKey,
  chainDayGroup,
  detectMergeGroups,
  verifyMergedSpan,
};
