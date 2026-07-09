// R1 (date resolution) + R2 (canonicalization / occurrence building).
// Spec: docs/architecture/DATA-MODEL-V2.md §4.2. Pure functions — no DB, no
// LLM calls (an optional `assist` hook is injected by the caller; tests never
// set it). Deterministic-first: R1 steps 1–3 and every R2 cue are pure code.
//
// Invariant §5.2 holds by construction: a 'stated' or 'contained' date is
// always copied from a mention whose own date passed the extraction guard
// (date literally in that span); intervals are bounded by such mentions.

const {
  typeGroup,
  RETRO_WINDOW_CHARS,
  PLUPERFECT_RE,
  RETRO_CUE_RE,
  OCCASION_CUE_RE,
  OCCASION_CUE_WINDOW_CHARS,
  OCCASION_TYPES,
  MATCH_WINDOW_DAYS,
  REGRESSION_DAYS,
} = require('./constants');

const DAY_MS = 24 * 3600 * 1000;

function dayDiff(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);
}

/** A mention's own date is usable iff the guard verified the date part. */
function trustedDate(m) {
  if (!m.date_start) return null;
  if (!m.hallucination_check_passed && /date_not_in_span/.test(m.unverified_reason || '')) return null;
  return { start: m.date_start, end: m.date_end || m.date_start };
}

function actorIds(m) {
  return new Set((m.actors || []).map((a) => a.actor_id));
}

function sharedActorCount(a, b) {
  let n = 0;
  for (const id of actorIds(a)) if (actorIds(b).has(id)) n += 1;
  return n;
}

/* ---------------- paragraph index ---------------- */

function buildParaIndex(paragraphs) {
  const byFv = new Map();
  for (const p of paragraphs || []) {
    if (!byFv.has(p.filing_version_id)) byFv.set(p.filing_version_id, []);
    byFv.get(p.filing_version_id).push(p);
  }
  for (const list of byFv.values()) list.sort((a, b) => a.char_start - b.char_start);
  return byFv;
}

function paraOf(paraIndex, m) {
  const list = paraIndex.get(m.filing_version_id);
  if (!list) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = list[mid];
    if (m.char_start < p.char_start) hi = mid - 1;
    else if (m.char_start >= p.char_end) lo = mid + 1;
    else return p;
  }
  return null;
}

/* ---------------- R2 step 2: retrospection detector ---------------- */

/**
 * Deterministic retrospection cues on one mention (given the nearest
 * preceding trusted stated date in document order, `prevDate` ISO or null).
 * @returns {{isRetro: boolean, cues: string[]}}
 */
function detectRetrospection(m, prevDate) {
  const head = String(m.verbatim_span || '').slice(0, RETRO_WINDOW_CHARS);
  const cues = [];
  if (PLUPERFECT_RE.test(head)) cues.push('pluperfect');
  if (RETRO_CUE_RE.test(head)) cues.push('retro_phrase');
  const own = trustedDate(m);
  let regressed = false;
  if (own && prevDate && dayDiff(own.start, prevDate) < -REGRESSION_DAYS) {
    regressed = true;
    cues.push('date_regression');
  }
  // A mention with its own guard-verified date sitting in chronological
  // position is a narration even when it uses a pluperfect clause.
  const isRetro = regressed || (cues.length > 0 && !own);
  return { isRetro, cues };
}

/* ---------------- R1: date resolution ---------------- */

/**
 * Nearest preceding dated occasion mention within two paragraph blocks —
 * the anchor a contained sub-event can inherit its date from.
 */
function findOccasionAnchor(m, ordered, idx, paraIndex, para) {
  for (let i = idx - 1; i >= 0; i -= 1) {
    const prev = ordered[i];
    if (prev.filing_version_id !== m.filing_version_id) break;
    const d = trustedDate(prev);
    if (!d) continue;
    const pp = paraOf(paraIndex, prev);
    if (!pp || para.para_index - pp.para_index > 2) break;
    if (OCCASION_TYPES.has(prev.event_type) || pp.para_index === para.para_index) {
      return { mention: prev, date: d, paraGap: para.para_index - pp.para_index };
    }
  }
  return null;
}

/**
 * Resolve the date of one undated mention against its neighbourhood.
 * `ordered` is all non-retro mentions in document order; `idx` is the
 * mention's position in it. Returns a resolution object or null.
 */
function resolveContained(m, ordered, idx, paraIndex, assist) {
  const para = paraOf(paraIndex, m);
  if (!para) return null;

  // Step 2a — a dated mention in the same paragraph block, with exactly one
  // distinct date among them (else the occasion is ambiguous).
  const samePara = [];
  for (const other of ordered) {
    if (other === m || other.filing_version_id !== m.filing_version_id) continue;
    const d = trustedDate(other);
    if (!d) continue;
    const op = paraOf(paraIndex, other);
    if (op && op.para_index === para.para_index) samePara.push({ mention: other, date: d });
  }
  const distinct = new Set(samePara.map((x) => x.date.start));
  if (distinct.size === 1) {
    const anchor = samePara[0];
    return {
      date_kind: 'contained',
      date_start: anchor.date.start,
      date_end: anchor.date.end,
      method: 'contained_in_dated_occasion',
      anchor_before_mention_id: anchor.mention.id,
      anchor_after_mention_id: null,
      note: `same paragraph (${para.para_index}) as dated mention`,
    };
  }
  if (distinct.size > 1) return null; // ambiguous paragraph — fall to interval

  // Step 2b — discourse cue + nearest preceding dated occasion within two
  // paragraph blocks ("At this meeting…", "The board also…").
  const head = String(m.verbatim_span || '').slice(0, OCCASION_CUE_WINDOW_CHARS);
  const hasCue = OCCASION_CUE_RE.test(head);
  const anchor = findOccasionAnchor(m, ordered, idx, paraIndex, para);
  if (!anchor) return null;
  let matchedBy = null;
  if (hasCue) matchedBy = 'deterministic';
  else if (assist && assist.sameOccasion) {
    // LLM assist (§4.2 R1: discourse-cue classification may use LLM assist).
    // The assigned date is still the anchor's guard-verified stated date —
    // contains-guard philosophy — and a null/low-confidence answer falls
    // through to narrative_interval, never a guess.
    const verdict = assist.sameOccasion(m, anchor.mention);
    if (verdict === true) matchedBy = 'assisted+verified';
  }
  if (!matchedBy) return null;
  return {
    date_kind: 'contained',
    date_start: anchor.date.start,
    date_end: anchor.date.end,
    method: 'contained_in_dated_occasion',
    anchor_before_mention_id: anchor.mention.id,
    anchor_after_mention_id: null,
    note: `${matchedBy === 'deterministic' ? 'discourse cue' : 'llm-assisted occasion match'}; anchor ${anchor.paraGap} paragraph(s) back`,
  };
}

/** Step 3 — narrative interval between nearest dated neighbours in doc order. */
function resolveInterval(m, ordered, idx) {
  let before = null;
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (ordered[i].filing_version_id !== m.filing_version_id) break;
    const d = trustedDate(ordered[i]);
    if (d) {
      before = { mention: ordered[i], date: d };
      break;
    }
  }
  let after = null;
  for (let i = idx + 1; i < ordered.length; i += 1) {
    if (ordered[i].filing_version_id !== m.filing_version_id) break;
    const d = trustedDate(ordered[i]);
    if (d) {
      after = { mention: ordered[i], date: d };
      break;
    }
  }
  if (!before || !after) return null;
  const lo = before.date.start;
  const hi = after.date.end;
  if (dayDiff(hi, lo) < 0) return null; // non-chronological zone — refuse
  return {
    date_kind: 'interval',
    date_start: lo,
    date_end: hi,
    method: 'narrative_interval',
    anchor_before_mention_id: before.mention.id,
    anchor_after_mention_id: after.mention.id,
    note: 'bounded by nearest dated occurrences in document order',
  };
}

/* ---------------- R2: matcher ---------------- */

function referenceKind(cues, dated) {
  if (cues.includes('retro_phrase')) return 'cross_reference';
  if (cues.includes('pluperfect')) return 'pluperfect_backstory';
  return dated ? 'recap' : 'pluperfect_backstory';
}

/**
 * Match a retrospective mention to an existing occurrence (§4.2 R2 step 3).
 * Compatibility: same type-group, ≥1 shared actor, and a date window (dated
 * retro) or narrative precedence (undated retro).
 * @returns {{occurrence: object, ambiguous: boolean}|null}
 */
function matchReference(m, occurrences, mentionOrd) {
  const own = trustedDate(m);
  const group = typeGroup(m.event_type);
  const candidates = [];
  for (const occ of occurrences) {
    if (typeGroup(occ.event_type) !== group) continue;
    const shared = sharedActorCount(m, occ.primary_mention);
    if (shared === 0) continue;
    if (own) {
      if (occ.date_kind === 'stated' || occ.date_kind === 'contained') {
        if (Math.abs(dayDiff(occ.date_start, own.start)) > MATCH_WINDOW_DAYS) continue;
      } else if (occ.date_kind === 'interval') {
        if (dayDiff(own.start, occ.date_start) < 0 || dayDiff(own.start, occ.date_end) > 0) continue;
      } else {
        continue; // unresolved occurrences never absorb dated retro mentions
      }
    } else if (mentionOrd.get(occ.primary_mention.id) >= mentionOrd.get(m.id)) {
      continue; // undated retro can only point backwards in the narrative
    }
    candidates.push({ occ, shared });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.shared !== a.shared) return b.shared - a.shared;
    // nearer in the narrative wins
    return (
      Math.abs(mentionOrd.get(m.id) - mentionOrd.get(a.occ.primary_mention.id)) -
      Math.abs(mentionOrd.get(m.id) - mentionOrd.get(b.occ.primary_mention.id))
    );
  });
  const best = candidates[0];
  const runnerUp = candidates[1];
  const ambiguous = Boolean(
    runnerUp &&
      runnerUp.shared === best.shared &&
      Math.abs(mentionOrd.get(m.id) - mentionOrd.get(runnerUp.occ.primary_mention.id)) ===
        Math.abs(mentionOrd.get(m.id) - mentionOrd.get(best.occ.primary_mention.id))
  );
  return { occurrence: best.occ, ambiguous };
}

/* ---------------- orchestration ---------------- */

function dateKeyOf(m) {
  const d = trustedDate(m);
  return d ? d.start : null;
}

function actorKeyOf(m) {
  return [...actorIds(m)].sort().join(',');
}

/**
 * Run R1+R2 over one deal's current mentions.
 * @param {{mentions: object[], paragraphs: object[], assist?: object}} input
 *   mentions: L1 rows (+ actors[]) with filing_seq for cross-filing order.
 * @returns {{occurrences: object[], references: object[], flags: object[]}}
 *   occurrence: {key, event_type, primary_mention, date_kind, date_start,
 *                date_end, resolution|null}
 *   reference:  {mention_id, occurrence_key, reference_kind, matched_by}
 */
function resolveOccurrences({ mentions, paragraphs, assist }) {
  const ordered = [...mentions].sort(
    (a, b) => (a.filing_seq || 0) - (b.filing_seq || 0) || a.char_start - b.char_start
  );
  const mentionOrd = new Map(ordered.map((m, i) => [m.id, i]));
  const paraIndex = buildParaIndex(paragraphs);

  // Pass 1 — retrospection detection (needs the running narrative position).
  const retro = new Map(); // mention id -> cues[]
  let prevDate = null;
  for (const m of ordered) {
    const det = detectRetrospection(m, prevDate);
    if (det.isRetro) retro.set(m.id, det.cues);
    const own = trustedDate(m);
    if (own && !det.isRetro) prevDate = own.start;
  }

  // Pass 2 — non-retro mentions become candidate occurrences; same-filing
  // duplicates (type + date + actor set) fold as 'duplicate' references.
  const occurrences = [];
  const references = [];
  const flags = [];
  const dupIndex = new Map(); // fv|type|date|actors -> occurrence
  let seq = 0;
  const narration = ordered.filter((m) => !retro.has(m.id));
  for (const m of narration) {
    const dateKey = dateKeyOf(m);
    const dupKey =
      dateKey !== null
        ? [m.filing_version_id, m.event_type, dateKey, actorKeyOf(m)].join('|')
        : null;
    if (dupKey && dupIndex.has(dupKey)) {
      references.push({
        mention_id: m.id,
        occurrence_key: dupIndex.get(dupKey).key,
        reference_kind: 'duplicate',
        matched_by: 'deterministic',
      });
      continue;
    }
    const occ = {
      key: `occ-${(seq += 1)}`,
      event_type: m.event_type,
      primary_mention: m,
      date_kind: 'unresolved',
      date_start: null,
      date_end: null,
      resolution: null,
    };
    occurrences.push(occ);
    if (dupKey) dupIndex.set(dupKey, occ);
  }

  // Pass 3 — R1 date resolution per occurrence.
  for (const occ of occurrences) {
    const m = occ.primary_mention;
    const idx = narration.indexOf(m);
    const own = trustedDate(m);
    if (own) {
      occ.date_kind = 'stated';
      occ.date_start = own.start;
      occ.date_end = own.end;
      occ.resolution = {
        method: 'stated_in_span',
        anchor_before_mention_id: null,
        anchor_after_mention_id: null,
        note: m.date_expression ? `date expression: ${m.date_expression}` : null,
      };
      continue;
    }
    const contained =
      resolveContained(m, narration, idx, paraIndex, assist) || resolveInterval(m, narration, idx);
    if (contained) {
      occ.date_kind = contained.date_kind;
      occ.date_start = contained.date_start;
      occ.date_end = contained.date_end;
      occ.resolution = {
        method: contained.method,
        anchor_before_mention_id: contained.anchor_before_mention_id,
        anchor_after_mention_id: contained.anchor_after_mention_id,
        note: contained.note,
      };
    }
    // else: stays unresolved — surfaced in the review queue, never guessed.
  }

  // Pass 4 — retrospective mentions: match, or become their own occurrence.
  for (const m of ordered) {
    if (!retro.has(m.id)) continue;
    const cues = retro.get(m.id);
    const own = trustedDate(m);
    const match = matchReference(m, occurrences, mentionOrd);
    if (match && !match.ambiguous) {
      references.push({
        mention_id: m.id,
        occurrence_key: match.occurrence.key,
        reference_kind: referenceKind(cues, Boolean(own)),
        matched_by: 'deterministic',
      });
      continue;
    }
    if (match && match.ambiguous) {
      flags.push({
        flag: 'ambiguous_reference',
        mention_id: m.id,
        note: `retrospective mention matches multiple occurrences equally (cues: ${cues.join(',')})`,
      });
    }
    if (own) {
      // Unmatched retro WITH its own past date — legitimately learned history.
      occurrences.push({
        key: `occ-${(seq += 1)}`,
        event_type: m.event_type,
        primary_mention: m,
        date_kind: 'stated',
        date_start: own.start,
        date_end: own.end,
        resolution: {
          method: 'stated_retrospectively',
          anchor_before_mention_id: null,
          anchor_after_mention_id: null,
          note: `retrospective narration with its own date (cues: ${cues.join(',')})`,
        },
      });
    } else {
      // Unmatched + undated: "note the same" case — flagged, never guessed.
      const occ = {
        key: `occ-${(seq += 1)}`,
        event_type: m.event_type,
        primary_mention: m,
        date_kind: 'unresolved',
        date_start: null,
        date_end: null,
        resolution: null,
      };
      occurrences.push(occ);
      flags.push({
        flag: 'retrospective_unmatched',
        occurrence_key: occ.key,
        mention_id: m.id,
        note: `undated retrospective mention with no matching occurrence (cues: ${cues.join(',')})`,
      });
    }
  }

  return { occurrences, references, flags };
}

/**
 * Candidate (undated mention, dated anchor) pairs for the R1 LLM assist:
 * mentions a deterministic pass left at interval/unresolved that DO have a
 * preceding dated occasion anchor but no discourse cue. The assist may only
 * confirm/deny the occasion — the date always comes from the anchor's span.
 */
function collectOccasionAssistPairs({ mentions, paragraphs }) {
  const { occurrences } = resolveOccurrences({ mentions, paragraphs });
  const ordered = [...mentions].sort(
    (a, b) => (a.filing_seq || 0) - (b.filing_seq || 0) || a.char_start - b.char_start
  );
  const paraIndex = buildParaIndex(paragraphs);
  const primaries = new Map(occurrences.map((o) => [o.primary_mention.id, o]));
  const narration = ordered.filter((m) => primaries.has(m.id));
  const pairs = [];
  for (const occ of occurrences) {
    if (occ.date_kind !== 'interval' && occ.date_kind !== 'unresolved') continue;
    if (occ.resolution && occ.resolution.method === 'stated_retrospectively') continue;
    const m = occ.primary_mention;
    const para = paraOf(paraIndex, m);
    if (!para) continue;
    const idx = narration.indexOf(m);
    if (idx < 0) continue;
    const anchor = findOccasionAnchor(m, narration, idx, paraIndex, para);
    if (anchor) {
      pairs.push({
        mention: m,
        anchor: { id: anchor.mention.id, verbatim_span: anchor.mention.verbatim_span, date_start: anchor.date.start },
      });
    }
  }
  return pairs;
}

module.exports = {
  resolveOccurrences,
  detectRetrospection,
  matchReference,
  trustedDate,
  buildParaIndex,
  paraOf,
  dayDiff,
  findOccasionAnchor,
  collectOccasionAssistPairs,
};
