// WP5 Level 2 — sequence motifs, PrefixSpan-style (docs/spec/wp/WP5-mining.md).
// A motif is an ordered subsequence of event types (gaps allowed) where each
// consecutive matched pair falls within WINDOW_DAYS. Motifs occurring in
// >= minSupport of the cohort's deals are emitted; deals *missing* a
// high-support motif produce motif_absence findings (the actionable output).
//
// Matching uses greedy earliest-match semantics per deal — standard for
// support counting; with a window constraint this can rarely miss a valid
// later match, an accepted approximation noted in the WP5 PR.

const WINDOW_DAYS = 60;
const MIN_SUPPORT = 0.3;
const ABSENCE_SUPPORT = 0.6;
const MAX_LEN = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deal events -> motif sequence: verified + dated, date order, consecutive
 * duplicate types collapsed (keeps "committee met N times" from swamping
 * the pattern space; the count itself is a Level 1 feature). */
function buildSequence(events) {
  const dated = (events || [])
    .filter((e) => e.hallucination_check_passed && e.date_start)
    .sort(
      (a, b) =>
        Date.parse(a.date_start) - Date.parse(b.date_start) || (a.char_start || 0) - (b.char_start || 0)
    );
  const seq = [];
  for (const e of dated) {
    const last = seq[seq.length - 1];
    if (last && last.type === e.event_type) continue;
    seq.push({ type: e.event_type, date: e.date_start, event_id: e.id });
  }
  return seq;
}

/** Greedy earliest match of `pattern` (array of types) in `seq` under the
 * window constraint. Returns matched items or null. */
function matchPattern(seq, pattern, windowDays = WINDOW_DAYS) {
  const matched = [];
  let idx = 0;
  for (const type of pattern) {
    let found = null;
    while (idx < seq.length) {
      const item = seq[idx];
      idx += 1;
      if (item.type !== type) continue;
      if (matched.length > 0) {
        const gap = (Date.parse(item.date) - Date.parse(matched[matched.length - 1].date)) / DAY_MS;
        if (gap > windowDays) return null; // window broken; later restarts not attempted (greedy)
        if (gap < 0) continue;
      }
      found = item;
      break;
    }
    if (!found) return null;
    matched.push(found);
  }
  return matched;
}

/**
 * Mine frequent motifs across deals.
 * @param {Array} deals — [{deal_id, target, sequence}]
 * @returns [{pattern, support, support_count, deals: [{deal_id, target, event_ids}]}]
 */
function minePatterns(deals, opts = {}) {
  const minSupport = opts.minSupport ?? MIN_SUPPORT;
  const maxLen = opts.maxLen ?? MAX_LEN;
  const windowDays = opts.windowDays ?? WINDOW_DAYS;
  const total = deals.length;
  if (total === 0) return [];
  const minCount = Math.ceil(minSupport * total);

  // Frequent single types seed the search (apriori pruning).
  const typeDeals = new Map();
  for (const d of deals) {
    for (const t of new Set(d.sequence.map((i) => i.type))) {
      typeDeals.set(t, (typeDeals.get(t) || 0) + 1);
    }
  }
  const frequentTypes = [...typeDeals.entries()]
    .filter(([, c]) => c >= minCount)
    .map(([t]) => t)
    .sort();

  const results = [];
  const grow = (pattern, supporters) => {
    if (pattern.length >= maxLen) return;
    for (const type of frequentTypes) {
      // Each type appears at most once per motif: repeats are the spec's
      // "x N" notation (a Level 1 count), and allowing them floods the
      // output with board/negotiation permutations.
      if (pattern.includes(type)) continue;
      const next = [...pattern, type];
      const matches = [];
      for (const d of supporters) {
        const m = matchPattern(d.sequence, next, windowDays);
        if (m) matches.push({ deal: d, matched: m });
      }
      if (matches.length >= minCount) {
        if (next.length >= 2) {
          results.push({
            pattern: next,
            support: Number((matches.length / total).toFixed(3)),
            support_count: matches.length,
            total_deals: total,
            deals: matches.map(({ deal, matched }) => ({
              deal_id: deal.deal_id,
              target: deal.target,
              event_ids: matched.map((i) => i.event_id),
            })),
          });
        }
        grow(next, matches.map((m) => m.deal));
      }
    }
  };
  grow([], deals);

  // Keep only closed patterns: drop any motif that has a frequent
  // super-pattern with identical support (pure noise reduction).
  const closed = results.filter(
    (r) =>
      !results.some(
        (other) =>
          other !== r &&
          other.support_count === r.support_count &&
          other.pattern.length > r.pattern.length &&
          isSubsequence(r.pattern, other.pattern)
      )
  );
  return closed.sort((a, b) => b.support - a.support || b.pattern.length - a.pattern.length);
}

function isSubsequence(small, big) {
  let i = 0;
  for (const t of big) if (t === small[i]) i += 1;
  return i === small.length;
}

/** Deals that skipped a common step: absences of high-support motifs. */
function findAbsences(patterns, deals, opts = {}) {
  const absenceSupport = opts.absenceSupport ?? ABSENCE_SUPPORT;
  const out = [];
  for (const p of patterns) {
    if (p.support < absenceSupport) continue;
    const present = new Set(p.deals.map((d) => d.deal_id));
    for (const d of deals) {
      if (!present.has(d.deal_id)) {
        out.push({
          deal_id: d.deal_id,
          target: d.target,
          pattern: p.pattern,
          support: p.support,
          support_count: p.support_count,
          total_deals: p.total_deals,
        });
      }
    }
  }
  return out;
}

module.exports = {
  buildSequence,
  matchPattern,
  minePatterns,
  findAbsences,
  WINDOW_DAYS,
  MIN_SUPPORT,
  ABSENCE_SUPPORT,
};
