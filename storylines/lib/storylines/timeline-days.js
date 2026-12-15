// Grouping the Background-of-the-Merger rail into days.
//
// Ben, 2026-07-26: "When things happen all on one day (e.g. Nov 7 on metsera) -
// just have Nov 7 appear once." One date header per day; the day's events hang
// under it in the narrative order the adapter already sorted them into.
//
// And the undated rule: a dateless row never creates a day of its own — a day
// that existed only because something undated pointed at it would be asserting
// a date the ledger does not hold. It attaches to the day its anchor is on
// (lib/server/merger-brief-adapter.js computes the anchor), and if that day
// isn't rendered — filtered out by category, say — it falls through to the
// orphan run rather than disappearing.
//
// Pure and DB-free so tests/ui/deal-page/timeline-days.test.js can exercise it
// directly under `node --test`, which cannot load the .jsx component.

'use strict';

/**
 * @param {Array<object>} events adapter events (dated first, then undated,
 *   each undated one carrying `anchorDate`)
 * @returns {{days: Array<{date: string, events: Array, undated: Array}>, orphans: Array}}
 */
function groupByDay(events) {
  const days = [];
  const byDate = new Map();
  const ensure = (date) => {
    if (!byDate.has(date)) {
      const entry = { date, events: [], undated: [] };
      byDate.set(date, entry);
      days.push(entry);
    }
    return byDate.get(date);
  };

  for (const e of events || []) {
    if (!e.undated && e.date) ensure(e.date).events.push(e);
  }

  const orphans = [];
  for (const e of events || []) {
    if (!e.undated) continue;
    const anchor = e.anchorDate && byDate.has(e.anchorDate) ? byDate.get(e.anchorDate) : null;
    if (anchor) anchor.undated.push(e);
    else orphans.push(e);
  }

  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { days, orphans };
}

module.exports = { groupByDay };
