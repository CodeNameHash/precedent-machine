// WP8 drafting canon — exemplar ranking.
//
// Takes retrieval hits over the narrative corpus and turns them into ranked
// exemplars. Three rules, in order of authority:
//   1. Trust: unverified events (failed the WP3 three-part guard) and WP5
//      phrasing anomalies (is_anomaly) are excluded outright — the canon
//      only cites verified, non-anomalous phrasing.
//   2. Canonicality: among relevant hits, LOW perplexity under the WP5
//      domain LM is *more* canonical (boilerplate the corpus repeats is
//      exactly what "how do we usually phrase X" asks for), so relevance is
//      blended with a canonicality bonus.
//   3. Diversity: at most `maxPerDeal` exemplars per deal so one filing's
//      Background does not monopolize the answer.

const DEFAULT_CANON_WEIGHT = 0.15;
const DEFAULT_TYPE_BOOST = 1.25;
const DEFAULT_MAX_PER_DEAL = 2;
const DEFAULT_TOP_N = 10;

/**
 * hits: [{doc, score, matched_terms, anchor_terms}] where doc is an event
 * candidate carrying: id, deal_id, event_type, hallucination_check_passed,
 * perplexity (nullable), is_anomaly (nullable).
 * eventTypes: parsed event-type hints (boost, not filter — phrasing for
 * "board rejected the price" often lives on an indication_received span).
 */
function rankExemplars(hits, opts = {}) {
  const canonWeight = opts.canonWeight ?? DEFAULT_CANON_WEIGHT;
  const typeBoost = opts.typeBoost ?? DEFAULT_TYPE_BOOST;
  const maxPerDeal = opts.maxPerDeal ?? DEFAULT_MAX_PER_DEAL;
  const topN = opts.topN ?? DEFAULT_TOP_N;
  const eventTypes = new Set(opts.eventTypes || []);

  const trusted = hits.filter(
    (h) => h.doc.hallucination_check_passed !== false && h.doc.is_anomaly !== true
  );
  if (trusted.length === 0) return [];

  // Canonicality: percentile of perplexity among the trusted candidates
  // (lower perplexity -> higher bonus). Candidates without stats get the
  // median treatment (no bonus, no penalty).
  const perps = trusted.map((h) => h.doc.perplexity).filter((p) => p != null).sort((a, b) => a - b);
  const pctile = (p) => {
    if (p == null || perps.length < 2) return 0.5;
    let below = 0;
    for (const v of perps) if (v < p) below += 1;
    return below / (perps.length - 1 || 1);
  };
  const maxScore = Math.max(...trusted.map((h) => h.score));

  const scored = trusted.map((h) => {
    const relevance = h.score / (maxScore || 1);
    const canonicality = 1 - pctile(h.doc.perplexity);
    let final = relevance * (1 + canonWeight * (canonicality - 0.5) * 2);
    if (eventTypes.size && eventTypes.has(h.doc.event_type)) final *= typeBoost;
    return { ...h, relevance, canonicality, final_score: final };
  });
  scored.sort((a, b) => b.final_score - a.final_score);

  const perDeal = new Map();
  const out = [];
  const picked = new Set();
  for (const h of scored) {
    const n = perDeal.get(h.doc.deal_id) || 0;
    if (n >= maxPerDeal) continue;
    perDeal.set(h.doc.deal_id, n + 1);
    out.push(h);
    picked.add(h);
    if (out.length >= topN) break;
  }
  // Backfill: when the pattern lives in fewer deals than topN needs (a CVR
  // corpus of two deals is still a canon), relax the per-deal cap rather
  // than starve the answer. Relevance floor already passed for all of these.
  const relaxedCap = opts.maxPerDealRelaxed ?? Math.max(maxPerDeal, 4);
  if (out.length < topN) {
    for (const h of scored) {
      if (out.length >= topN) break;
      if (picked.has(h)) continue;
      const n = perDeal.get(h.doc.deal_id) || 0;
      if (n >= relaxedCap) continue;
      perDeal.set(h.doc.deal_id, n + 1);
      out.push(h);
    }
    out.sort((a, b) => b.final_score - a.final_score);
  }
  return out;
}

module.exports = { rankExemplars };
