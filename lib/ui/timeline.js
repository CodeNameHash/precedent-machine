// WP6 pure timeline helpers: lane assignment, date scaling, marker stacking,
// process-gap pairing, and section-highlight mark building. No DB access —
// unit-tested in tests/ui-timeline.test.js.

const { LANES, ROLE_TO_LANE, EVENT_TYPE_LANE, ADVISOR_EVENT_PREFIXES } = require('./constants');

// Lane priority when an event carries actors from several groups: specialist
// groups win over the principals so advisor/activist events do not sink into
// the target lane just because the company is also named in the span.
const LANE_PRIORITY = ['other', 'target_advisors', 'bidder_advisors', 'bidder', 'target'];

/**
 * @param {{event_type: string, event_actors?: Array<{role: string}>}} event
 * @returns {string} lane id (always one of LANES)
 */
function laneForEvent(event) {
  if (EVENT_TYPE_LANE[event.event_type]) return EVENT_TYPE_LANE[event.event_type];

  const roles = (event.event_actors || []).map((a) => a.role);
  const lanes = new Set(roles.map((r) => ROLE_TO_LANE[r]).filter(Boolean));

  // Advisor-conflict families split by which side's advisor is involved.
  if (ADVISOR_EVENT_PREFIXES.some((p) => event.event_type.startsWith(p))) {
    if (lanes.has('bidder_advisors') && !lanes.has('target_advisors')) return 'bidder_advisors';
    return 'target_advisors';
  }

  for (const lane of LANE_PRIORITY) {
    if (lanes.has(lane)) {
      // Joint process events (both principals present) belong to the board's lane.
      if ((lane === 'bidder' || lane === 'target') && lanes.has('bidder') && lanes.has('target')) {
        return 'target';
      }
      return lane;
    }
  }
  return 'target';
}

/** Build a date scale over dated events. Returns null if fewer than 1 dated event. */
function buildScale(events) {
  const dates = [];
  for (const e of events) {
    if (e.date_start) dates.push(e.date_start);
    if (e.date_end) dates.push(e.date_end);
  }
  if (dates.length === 0) return null;
  dates.sort();
  const min = Date.parse(dates[0]);
  const max = Date.parse(dates[dates.length - 1]);
  const span = Math.max(max - min, 24 * 3600 * 1000);
  return {
    minIso: dates[0],
    maxIso: dates[dates.length - 1],
    /** date string -> position 0..1 */
    t(dateStr) {
      const v = Date.parse(dateStr);
      if (Number.isNaN(v)) return null;
      return Math.min(1, Math.max(0, (v - min) / span));
    },
  };
}

/** Evenly spaced tick labels (ISO dates) across the scale. */
function scaleTicks(scale, n = 5) {
  if (!scale) return [];
  const min = Date.parse(scale.minIso);
  const max = Date.parse(scale.maxIso);
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = min + ((max - min) * i) / (n - 1);
    out.push({ t: i / (n - 1), label: new Date(v).toISOString().slice(0, 10) });
  }
  return out;
}

/**
 * Stack markers within a lane so nearby events land on separate sub-rows.
 * @param {Array<{t0: number, t1: number}>} items positions in 0..1 (t1 >= t0)
 * @param {number} minGap horizontal separation (fraction of width) required on a row
 * @returns {number[]} row index per item (same order)
 */
function stackLane(items, minGap = 0.02) {
  const rowEnds = [];
  const rows = [];
  const order = items
    .map((it, i) => ({ ...it, i }))
    .sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
  for (const it of order) {
    let placed = -1;
    for (let r = 0; r < rowEnds.length; r++) {
      if (it.t0 >= rowEnds[r] + minGap) {
        placed = r;
        break;
      }
    }
    if (placed === -1) {
      placed = rowEnds.length;
      rowEnds.push(-Infinity);
    }
    rowEnds[placed] = it.t1;
    rows[it.i] = placed;
  }
  return rows;
}

/**
 * Pair process_paused -> process_resumed events into gaps (WP6-ui.md).
 * Unpaired pauses yield an open-ended gap.
 * @returns {Array<{start: string, end: string|null, pauseEvent: object, resumeEvent: object|null}>}
 */
function processGaps(events) {
  const dated = events.filter((e) => e.date_start);
  const pauses = dated
    .filter((e) => e.event_type === 'process_paused')
    .sort((a, b) => a.date_start.localeCompare(b.date_start));
  const resumes = dated
    .filter((e) => e.event_type === 'process_resumed')
    .sort((a, b) => a.date_start.localeCompare(b.date_start));
  const used = new Set();
  const gaps = [];
  for (const p of pauses) {
    const r = resumes.find((x) => !used.has(x.id) && x.date_start >= p.date_start);
    if (r) used.add(r.id);
    gaps.push({
      start: p.date_start,
      end: r ? r.date_start : null,
      pauseEvent: p,
      resumeEvent: r || null,
    });
  }
  return gaps;
}

/**
 * Build non-overlapping highlight marks for a section slice.
 * @param {Array} events events already filtered to the section's filing_version
 * @param {number} secStart @param {number} secEnd section bounds in normalized text
 * @returns {Array<{id: string, start: number, end: number, event: object}>} offsets relative to slice
 */
function sectionMarks(events, secStart, secEnd) {
  const inRange = events
    .filter((e) => e.char_start >= secStart && e.char_end <= secEnd)
    .sort((a, b) => a.char_start - b.char_start || a.char_end - b.char_end);
  const marks = [];
  let cursor = 0;
  for (const e of inRange) {
    const start = e.char_start - secStart;
    const end = e.char_end - secStart;
    if (start < cursor) continue; // overlap with a previous mark: keep the first
    marks.push({ id: e.id, start, end, event: e });
    cursor = end;
  }
  return marks;
}

/** Which section of a section_map contains a char range, if any. */
function sectionForOffsets(sectionMap, charStart, charEnd) {
  if (!sectionMap) return null;
  for (const [name, range] of Object.entries(sectionMap)) {
    if (name === '_meta' || !Array.isArray(range)) continue;
    if (charStart >= range[0] && charEnd <= range[1]) return name;
  }
  return null;
}

module.exports = {
  LANES,
  laneForEvent,
  buildScale,
  scaleTicks,
  stackLane,
  processGaps,
  sectionMarks,
  sectionForOffsets,
};
