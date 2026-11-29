// WP10 corpus norms. WP9/WP10 spec a `background_norms.yaml` auto-derived
// from WP5 mining output; until that YAML lands with WP9, the same numbers
// are computed here directly from the corpus contexts (deterministic, pure:
// same corpus in, same norms out). Cohort selection mirrors WP5's sector
// stratification with the n>=3 sufficiency guard.

const { buildSequence, minePatterns } = require('../mining/motifs');

const MIN_COHORT_N = 3;

/** Pick the comparison cohort: same-sector deals when there are enough of
 * them, otherwise the whole corpus. The deal under review is excluded so a
 * self-audit never compares a deal to itself. */
function selectCohort(ctxs, dealFacts = {}) {
  const others = ctxs.filter((c) => !dealFacts.deal_id || c.deal.deal_id !== dealFacts.deal_id);
  const sector = dealFacts.sector ? String(dealFacts.sector).toLowerCase() : null;
  if (sector) {
    const same = others.filter((c) => String(c.deal.sector || '').toLowerCase() === sector);
    if (same.length >= MIN_COHORT_N) {
      return { ctxs: same, dimension: 'sector', value: dealFacts.sector, n: same.length };
    }
  }
  return { ctxs: others, dimension: 'all', value: 'full corpus', n: others.length };
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Build norms for a cohort of deal contexts (the WP5 loader shape).
 * @returns {{n: number, presence: Map<string, {rate: number, deal_count: number, example: object}>, motifs: Array, negotiation_median: number}}
 */
function buildNorms(cohortCtxs) {
  const n = cohortCtxs.length;

  // Presence rate per event type: share of cohort deals with >=1 verified
  // event of that type, plus one cited example for "consider X's phrasing".
  const presence = new Map();
  for (const ctx of cohortCtxs) {
    const seen = new Set();
    for (const e of ctx.events || []) {
      if (!e.hallucination_check_passed || seen.has(e.event_type)) continue;
      seen.add(e.event_type);
      if (!presence.has(e.event_type)) {
        presence.set(e.event_type, { deal_count: 0, example: null });
      }
      const p = presence.get(e.event_type);
      p.deal_count += 1;
      if (!p.example || (!p.example.date_start && e.date_start)) {
        p.example = {
          deal_id: ctx.deal.deal_id,
          target: ctx.deal.target,
          event_id: e.id,
          date_start: e.date_start || null,
        };
      }
    }
  }
  for (const p of presence.values()) p.rate = n ? p.deal_count / n : 0;

  // Sequence motifs (WP5 Level 2 semantics, run over the cohort).
  const seqDeals = cohortCtxs.map((ctx) => ({
    deal_id: ctx.deal.deal_id,
    target: ctx.deal.target,
    sequence: buildSequence(ctx.events || []),
  }));
  const motifs = n >= MIN_COHORT_N ? minePatterns(seqDeals) : [];

  const negotiation_median = median(
    cohortCtxs.map(
      (ctx) => (ctx.events || []).filter((e) => e.hallucination_check_passed && e.event_type === 'negotiation_meeting').length
    )
  );

  return { n, presence, motifs, negotiation_median };
}

module.exports = { selectCohort, buildNorms, median, MIN_COHORT_N };
