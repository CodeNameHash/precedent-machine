// WP10 Section 5 — storyline preview. Dry-runs the WP4 rule pack against
// the draft as if it were a filed Background: parsed items become a
// rules-engine deal context, and any fire becomes a preview card mapping
// citations back to draft line numbers. Rules that read tables a draft
// chronology cannot carry (termination_fees, price_terms, contingent
// arrangements) simply never fire here — that is expected, not an error.

const { evaluatePack } = require('../rules/evaluate');

const LINE_ID_PREFIX = 'draft-L';

function slug(name) {
  return `draft-actor-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

/** Parsed draft items -> WP4 deal context. Draft lines are treated as
 * verified spans (the attorney wrote them; there is nothing to hallucinate). */
function draftToRuleContext(items, dealFacts = {}) {
  return {
    deal: {
      deal_id: dealFacts.deal_id || 'draft-review',
      target: dealFacts.target || null,
      acquirer: dealFacts.acquirer || null,
      announce_date: dealFacts.announce_date || null,
    },
    events: items
      .filter((it) => it.event_type)
      .map((it) => ({
        id: `${LINE_ID_PREFIX}${it.line}`,
        event_type: it.event_type,
        date_start: it.date,
        date_end: null,
        verbatim_span: it.text,
        char_start: null,
        char_end: null,
        hallucination_check_passed: true,
        filing_version_id: null,
        actors: (it.actors || []).map((a) => ({
          actor_id: slug(a.name),
          name: a.name,
          role: a.role,
          is_related_party: null,
          related_party_type: null,
          role_notes: null,
        })),
      })),
    termination_fees: [],
    price_terms: [],
    contingent_arrangements: [],
    actor_relationships: [],
    filings: dealFacts.filings || [],
  };
}

/**
 * @param {Array} items parsed draft items
 * @param {object} dealFacts {deal_id, target, acquirer, announce_date, filings}
 * @param {Array} rules loaded WP4 rule pack
 * @param {object} corpusFires rule_name -> [{deal_id, target, acquirer}] (deals where the rule really fired)
 * @returns {{fires: Array<{rule_name, severity, headline, lines, spans, corpus_deals}>}}
 */
function storylinePreview(items, dealFacts, rules, corpusFires = {}) {
  const ctx = draftToRuleContext(items, dealFacts);
  const fires = evaluatePack(rules, ctx).map((v) => {
    const lines = [
      ...new Set(
        (v.citations || [])
          .map((c) => c.event_id)
          .filter((id) => String(id).startsWith(LINE_ID_PREFIX))
          .map((id) => Number(String(id).slice(LINE_ID_PREFIX.length)))
      ),
    ].sort((a, b) => a - b);
    return {
      rule_name: v.rule_name,
      rule_version: v.rule_version,
      severity: v.severity,
      headline: v.headline,
      lines,
      spans: (v.citations || []).map((c) => c.verbatim_span).filter(Boolean),
      corpus_deals: (corpusFires[v.rule_name] || []).map((d) => ({
        deal_id: d.deal_id,
        target: d.target,
        acquirer: d.acquirer,
      })),
    };
  });
  return { fires };
}

module.exports = { storylinePreview, draftToRuleContext, LINE_ID_PREFIX };
