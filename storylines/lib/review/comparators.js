// WP10 Section 6 — corpus comparators. For each event type in the draft,
// retrieve 1-2 cited corpus events of the same type (cohort-preferred) so
// the reviewer can compare phrasing. Evidence-quality gate per spec: when
// the corpus is thin for a type, say so explicitly instead of stretching.
//
// Retrieval is deterministic type+cohort matching, not vector search — the
// corpus carries no embeddings yet (embedding posture is decided by
// ENTERPRISE-CLAUDE.md §5). Same output contract either way: verbatim
// quote + filing_version_id + char span.

const MAX_PER_TYPE = 2;
const MIN_SPAN = 40;
const MAX_SPAN = 500;

/** Candidate quality: verified, dated, span in a quotable range, from a
 * different deal than the one under review. */
function scoreCandidate(e, cohortDealIds) {
  let score = 0;
  if (cohortDealIds.has(e.deal_id)) score += 4;
  if (e.date_start) score += 2;
  const len = (e.verbatim_span || '').length;
  if (len >= MIN_SPAN && len <= MAX_SPAN) score += 2;
  else if (len > 0) score += 1;
  return score;
}

/**
 * @param {Array} items parsed draft items
 * @param {object} corpus {events: allEvents (WP5 loader shape), dealsById: Map}
 * @param {object} opts {cohortDealIds: Set, excludeDealId, totalDeals}
 * @returns {{byType: Array<{event_type, available, comparators?, present_in, total_deals, note?}>}}
 */
function corpusComparators(items, corpus, opts = {}) {
  const cohortDealIds = opts.cohortDealIds || new Set();
  const totalDeals = opts.totalDeals || corpus.dealsById.size;
  const types = [...new Set(items.map((it) => it.event_type).filter(Boolean))];

  const byType = types.map((type) => {
    const all = corpus.events.filter(
      (e) =>
        e.event_type === type &&
        e.hallucination_check_passed &&
        e.verbatim_span &&
        e.deal_id !== opts.excludeDealId
    );
    const presentIn = new Set(all.map((e) => e.deal_id)).size;

    if (all.length === 0) {
      return {
        event_type: type,
        available: false,
        present_in: presentIn,
        total_deals: totalDeals,
        note: `No corpus comparator available for ${type} (present in ${presentIn}/${totalDeals} deals). Manual review suggested.`,
      };
    }

    // Best two, from distinct deals where possible.
    const ranked = [...all].sort(
      (a, b) => scoreCandidate(b, cohortDealIds) - scoreCandidate(a, cohortDealIds) || String(a.id).localeCompare(String(b.id))
    );
    const picked = [];
    const usedDeals = new Set();
    for (const e of ranked) {
      if (picked.length >= MAX_PER_TYPE) break;
      if (usedDeals.has(e.deal_id) && ranked.length > MAX_PER_TYPE) continue;
      usedDeals.add(e.deal_id);
      picked.push(e);
    }

    return {
      event_type: type,
      available: true,
      present_in: presentIn,
      total_deals: totalDeals,
      comparators: picked.map((e) => {
        const deal = corpus.dealsById.get(e.deal_id) || {};
        return {
          event_id: e.id,
          deal_id: e.deal_id,
          target: deal.target || null,
          acquirer: deal.acquirer || null,
          date_start: e.date_start || null,
          verbatim_span: e.verbatim_span,
          filing_version_id: e.filing_version_id,
          char_start: e.char_start,
          char_end: e.char_end,
          in_cohort: cohortDealIds.has(e.deal_id),
        };
      }),
    };
  });

  return { byType };
}

module.exports = { corpusComparators, MAX_PER_TYPE };
