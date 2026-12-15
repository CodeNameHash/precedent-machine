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
//
// UNDATED CONTINUATIONS (`{ includeUndated: true }`, Ben 2026-07-27).
// The same extractor defect also produced continuation rows with NO DATE AT
// ALL — the bullet-list fragments of a dated board meeting:
//
//   dated   163071  "…the Board discussed, among other things,"
//   UNDATED 163073  "(i) the value of the August 16 Party 2 Proposal, which…"
//   UNDATED 163075  "(ii) Party 2's statements that it was only willing to…"
//
// A bullet has no date because it is not a separate happening; it is the
// middle of one sentence. Under this option an UNDATED meeting row may chain
// into a DATED survivor and be superseded like any other continuation, so it
// inherits the date the only honest way — by ceasing to be its own action.
//
// The option changes nothing for dated-to-dated merging. Day-grouping simply
// stops keying on `occurred_on` (an undated row has none to key on) and the
// date is enforced during CHAINING instead, by two extra break rules that are
// unreachable when every row is dated on the same day:
//
//   * `undated_no_dated_survivor` — a chain may not BEGIN with an undated row.
//     There would be no date to inherit and no evidence of which meeting it
//     continues, so the row is left exactly as it is.
//   * `date_change` — a dated row whose day differs from the chain's day
//     starts a new chain, reproducing the old key's guarantee that one merge
//     group never spans two dates.

// TWO GUARDS ON A WIDENED THRESHOLD (gate review round 1, 2026-07-27).
//
// At MAX_GAP = 80 the swallowed gap is a paragraph break, so almost nothing can
// hide in it. Raise the threshold to 300 or 600 and the gap becomes room for a
// whole sentence — possibly a DIFFERENT event's sentence. Two guards make the
// widening safe enough to evaluate, and both SKIP the group rather than repair
// it, because a merge is destructive to the action count:
//
//   (c) NO INTRUDER SPAN. If another live action's span sits in the territory
//       the merge would newly swallow, that action's text would end up inside a
//       board meeting's verbatim_span while the action itself still points at
//       the same characters — two rows claiming one passage. See
//       `findIntruders` for why "newly swallowed" is the gap regions and not
//       the whole range.
//
//   (d) NO DATELINE IN THE GAP. If the unextracted gap text itself opens a
//       dated occasion ("On August 16, 2025,"), the gap is not connective
//       tissue — it is an event the extractor missed, and merging across it
//       would bury a second occasion inside the first. Needs the filing's real
//       text, so it runs in the applier after the ranged read.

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

const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december';
const WEEKDAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';

/**
 * A DATELINE — the way these filings open a new dated occasion:
 * "On August 16, 2025,", "On Tuesday, August 16,", "Later on August 16, 2025,".
 * The year is optional here (unlike the anaphora guard) because inside an
 * unextracted gap even a year-less dateline marks a fresh occasion.
 */
const GAP_DATELINE_RE = new RegExp(
  `\\bon\\s+(?:the\\s+morning\\s+of\\s+|the\\s+afternoon\\s+of\\s+|the\\s+evening\\s+of\\s+)?` +
    `(?:(?:${WEEKDAYS}),\\s+)?(?:${MONTHS})\\s+\\d{1,2}\\s*,`,
  'i'
);

/**
 * The regions of [charStart, charEnd) that the group's OWN spans do not cover —
 * i.e. exactly the text a merge would newly swallow.
 * @returns {Array<[number, number]>}
 */
function gapRegions(rows, charStart, charEnd) {
  const spans = rows
    .map((r) => [r.char_start, r.char_end])
    .sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let at = charStart;
  for (const [s, e] of spans) {
    if (s > at) gaps.push([at, s]);
    at = Math.max(at, e);
  }
  if (at < charEnd) gaps.push([at, charEnd]);
  return gaps;
}

/**
 * GUARD (c) — another live action's span inside the range we would swallow.
 *
 * "Newly swallowed" is the GAP REGIONS, not the whole merged range, and the
 * distinction is load-bearing. The extractor routinely mints two actions over
 * the SAME characters (Metsera 159600–160010 is both `ioi_submitted` and
 * `approach_made`; 152698–152910 is both `board_met` and `advisor_engaged`).
 * Those co-extensive twins overlap the merged range by construction, they are
 * already overlapping the survivor's own span today, and treating them as
 * intruders would block every group in the corpus while fixing nothing. What is
 * genuinely new — and genuinely dangerous — is an action sitting in the gap:
 * its text would be absorbed into a meeting's verbatim_span while the action
 * itself still claims those characters.
 *
 * `mode: 'any'` applies the strict reading (ANY overlap outside the group is an
 * intruder) so a reviewer can see what it would cost; 'gap' is the default.
 *
 * @returns {Array<{id, action_type, char_start, char_end, in_gap: boolean}>}
 */
function findIntruders({ rows, charStart, charEnd, filingVersionId, dealId, liveActions, mode = 'gap' }) {
  const ids = new Set(rows.map((r) => r.id));
  const gaps = gapRegions(rows, charStart, charEnd);
  const out = [];
  for (const a of liveActions || []) {
    if (ids.has(a.id)) continue;
    if (a.superseded_at || a.superseded_by_id) continue;
    if (filingVersionId !== undefined && a.filing_version_id !== filingVersionId) continue;
    if (dealId !== undefined && a.deal_id !== dealId) continue;
    const s = a.char_start ?? 0;
    const e = a.char_end ?? 0;
    if (e <= charStart || s >= charEnd) continue;
    const inGap = gaps.some(([gs, ge]) => e > gs && s < ge);
    if (mode === 'any' || inGap) {
      out.push({ id: a.id, action_type: a.action_type, char_start: s, char_end: e, in_gap: inGap });
    }
  }
  return out.sort((a, b) => a.char_start - b.char_start);
}

/**
 * GUARD (d) — a dateline inside the unextracted gap text.
 *
 * Runs on the FETCHED filing text (so it needs the applier's ranged read) and
 * only over the gap regions: a dateline inside a group row's OWN span is that
 * row's own narration and is none of this guard's business.
 *
 * `pad` widens each gap slice slightly. The stored spans are whitespace-
 * normalized and the fetched text may not be, so a gap boundary can drift by a
 * few characters; padding errs toward INSPECTING more text, never less.
 *
 * @returns {{found: boolean, dateline: string|null, gapIndex: number|null,
 *   gapText: string|null}}
 */
function gapDateline({ fetched, rows, charStart, charEnd, pad = 8 }) {
  const text = String(fetched || '');
  const end = charEnd === undefined ? charStart + text.length : charEnd;
  const gaps = gapRegions(rows, charStart, end);
  for (let i = 0; i < gaps.length; i += 1) {
    const [gs, ge] = gaps[i];
    const slice = text.slice(Math.max(0, gs - charStart - pad), Math.max(0, ge - charStart + pad));
    const m = GAP_DATELINE_RE.exec(slice);
    if (m) return { found: true, dateline: m[0], gapIndex: i, gapText: slice };
  }
  return { found: false, dateline: null, gapIndex: null, gapText: null };
}

/** Is the row dated with a single day? */
function isDated(row) {
  return row.occurred_on !== null && row.occurred_on !== undefined;
}

/**
 * A row is a merge candidate only while it is LIVE and dated.
 *
 * With `{ includeUndated: true }` an UNDATED meeting row is also a candidate —
 * it can only ever be swallowed by a dated chain, never start one (see
 * `chainDayGroup`), so admitting it here cannot invent a dateless merge group.
 */
function isCandidate(row, opts = {}) {
  return (
    !row.superseded_at &&
    !row.superseded_by_id &&
    MEETING_TYPES.includes(row.action_type) &&
    (isDated(row) || Boolean(opts.includeUndated))
  );
}

/**
 * Grouping identity: one meeting cannot span two deals, filings or dates.
 *
 * Under `includeUndated` the date leaves the KEY (an undated row has none) and
 * becomes a chain-break rule instead — same guarantee, enforced one step later.
 */
function dayGroupKey(row, opts = {}) {
  return opts.includeUndated
    ? [row.deal_id, row.filing_version_id, row.action_type].join('|')
    : [row.deal_id, row.filing_version_id, row.occurred_on, row.action_type].join('|');
}

/**
 * Chain a day-group's rows (already sorted by char_start) into runs.
 * @returns {Array<{rows: Array, charStart: number, charEnd: number,
 *   occurred_on: string|null,
 *   breaks: Array<{id: string, reason: string, detail: string}>}>}
 */
function chainDayGroup(rows, maxGap, opts = {}) {
  const includeUndated = Boolean(opts.includeUndated);
  const chains = [];
  let cur = null;
  const start = (row, breaks = []) => {
    cur = {
      rows: [row],
      charStart: row.char_start,
      charEnd: row.char_end,
      occurred_on: row.occurred_on ?? null,
      breaks,
    };
    chains.push(cur);
  };
  for (const row of rows) {
    // A chain must be HEADED by a dated row: the survivor's date is the only
    // thing the continuations inherit, so a dateless head has nothing to give.
    if (includeUndated && cur === null && !isDated(row)) {
      chains.push({
        rows: [row],
        charStart: row.char_start,
        charEnd: row.char_end,
        occurred_on: null,
        breaks: [{
          id: row.id,
          reason: 'undated_no_dated_survivor',
          detail: 'undated row with no preceding dated meeting row to continue',
        }],
      });
      continue;
    }
    if (cur === null) {
      start(row);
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
    } else if (includeUndated && isDated(row) && cur.occurred_on && row.occurred_on !== cur.occurred_on) {
      // Replaces the old grouping key's date component.
      reason = 'date_change';
      detail = `dated ${row.occurred_on}, chain is ${cur.occurred_on}`;
    }
    if (reason) {
      // The blocked row starts the next chain — unless it is undated, which
      // cannot head one; it is emitted as its own dateless orphan instead.
      if (includeUndated && !isDated(row)) {
        chains.push({
          rows: [row],
          charStart: row.char_start,
          charEnd: row.char_end,
          occurred_on: null,
          breaks: [{ id: row.id, reason, detail }],
        });
        cur = null;
        continue;
      }
      start(row, [{ id: row.id, reason, detail }]);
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
 * @param {{maxGap?: number, includeUndated?: boolean}} [opts]
 * @returns {{mergeGroups: Array, dayGroups: Array, candidateCount: number}}
 *   mergeGroups have >= 2 rows; survivor is the lowest char_start; merged are
 *   the rest, in char order.
 */
function detectMergeGroups(rows, opts = {}) {
  const maxGap = opts.maxGap === undefined ? MAX_GAP : opts.maxGap;
  const includeUndated = Boolean(opts.includeUndated);
  const candidates = (rows || []).filter((r) => isCandidate(r, { includeUndated }));

  const byDay = new Map();
  for (const row of candidates) {
    const key = dayGroupKey(row, { includeUndated });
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
    const chains = chainDayGroup(sorted, maxGap, { includeUndated });
    const first = sorted[0];
    dayGroups.push({
      key,
      deal_id: first.deal_id,
      filing_version_id: first.filing_version_id,
      occurred_on: first.occurred_on ?? null,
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
        // The DATE of a merge group is the SURVIVOR's — the group may now hold
        // undated rows, and the survivor is what they are folded into.
        occurred_on: chain.occurred_on ?? first.occurred_on ?? null,
        action_type: first.action_type,
        undatedMerged: chain.rows.slice(1).filter((r) => !isDated(r)).map((r) => r.id),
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
  GAP_DATELINE_RE,
  gapRegions,
  findIntruders,
  gapDateline,
  isDated,
  isCandidate,
  dayGroupKey,
  chainDayGroup,
  detectMergeGroups,
  verifyMergedSpan,
};
