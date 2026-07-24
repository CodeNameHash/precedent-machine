// WP-V5-011 — step-7 machine pre-labeler (roadmap VII.3 step 6 mechanism (c)).
// Pure: rules over a row's verbatim language; no DB, no LLM. For each
// adjudication-disposition row (process_paused ~22, outreach_by_target ~148,
// announcement ~27) propose a label with the boundary-rule reference and the
// verbatim quote, at confidence high|medium|low. The output artifact
// (db/crosswalk/adjudication-list.json) is what Ben reviews in step 7; his
// decisions come back as versioned crosswalk overrides, never silent edits.
//
// Rule sources: db/seeds/vocab/boundary_rules.json (BR-3, BR-4, BR-5, BR-10)
// as revised by taxonomy-v1.1-amendments.md §D, plus §F item 37 (cause is
// REQUIRED-if-stated on F10 types).

'use strict';

const { sanitizeQuote } = require('./lineage');

// ---- cause detection (amendments §F item 37; registry dimension 'cause') ----
const CAUSE_RULES = [
  { key: 'price_disagreement', re: /inability to agree on price|disagree(?:ment)? (?:on|over|as to) (?:price|valuation)|gap (?:in|on) (?:price|valuation)|price expectations/i },
  { key: 'market_volatility', re: /market volatility|volatilit|market conditions|macroeconomic/i },
  { key: 'financing', re: /financing|funding|did not have the financ/i },
  { key: 'regulatory', re: /regulatory|antitrust|FTC|DOJ|HSR/i },
  { key: 'timeline', re: /timeline|timing|schedule|due to (?:the )?time/i },
];

function detectCause(text) {
  for (const c of CAUSE_RULES) if (c.re.test(text)) return c.key;
  return null;
}

// ---- BR-3: process_paused -> paused | terminated | withdrew | bid_withdrawn ----
function prelabelProcessPaused(text) {
  const cause = detectCause(text);
  const attrs = cause ? { cause } : {};

  // Explicit terminate/cease language = discussions_terminated (BR-3).
  if (/terminat\w*\s+(?:the\s+|all\s+|further\s+)?(?:negotiations|discussions|talks|its participation)|(?:negotiations|discussions|talks) (?:were|was|had been) terminated|ceas\w+ (?:all\s+)?(?:negotiations|discussions)|end(?:ed)? (?:the\s+)?(?:negotiations|discussions)/i.test(text)) {
    return { proposed_action_type: 'discussions_terminated', proposed_attrs: attrs, rule_ref: 'BR-3', confidence: 'high' };
  }
  // A proposal/bid/offer being pulled = bid_withdrawn.
  if (/withdr\w+ (?:its|his|her|their|the) (?:proposal|bid|offer|indication)|(?:proposal|bid|offer) (?:was|had been) withdrawn|would not be (?:continuing|proceeding) .{0,40}(?:proposal|bid|offer)/i.test(text)) {
    return { proposed_action_type: 'bid_withdrawn', proposed_attrs: attrs, rule_ref: 'BR-3', confidence: 'high' };
  }
  // One party exiting a (multi-party) process = party_withdrew_from_process.
  if (/withdr\w+ from (?:the\s+)?process|exit\w* (?:the\s+)?process|no longer (?:interested in |wished to )?(?:participat|pursu)|declin\w+ to (?:continue|proceed|participate)|would not be continuing (?:in\s+)?(?:the\s+)?(?:discussions|process)/i.test(text)) {
    return { proposed_action_type: 'party_withdrew_from_process', proposed_attrs: attrs, rule_ref: 'BR-3', confidence: 'medium' };
  }
  // Deferral qualifiers ('at that time', 'at this time') = discussions_paused.
  if (/at (?:that|this|the) time|for the time being|did not intend to (?:submit|make|pursue)|defer\w*|paus\w*|postpon\w*|tabl(?:e|ed|ing)|put .{0,20}on hold|suspend\w*/i.test(text)) {
    const strong = /at (?:that|this) time|did not intend to submit/i.test(text);
    return { proposed_action_type: 'discussions_paused', proposed_attrs: attrs, rule_ref: 'BR-3', confidence: strong ? 'high' : 'medium' };
  }
  return { proposed_action_type: 'discussions_paused', proposed_attrs: attrs, rule_ref: 'BR-3', confidence: 'low' };
}

// ---- BR-4/BR-10: outreach_by_target 4-way ----------------------------------
function prelabelOutreachByTarget(text) {
  // Information-access transfer is a diligence-family action, never outreach
  // (BR-4 as revised, amendments item 25). scope per the revised rule.
  if (/data\s?room|virtual data room|\bVDR\b|diligence materials|due diligence (?:access|materials|information)|granted .{0,40}access|provided access to|access to (?:certain|its|the) (?:non-?public )?(?:information|materials|documents)/i.test(text)) {
    const scope = /full access|fully? open/i.test(text)
      ? 'full'
      : /certain|limited|specific/i.test(text)
        ? 'limited'
        : null;
    return {
      proposed_action_type: 'diligence_access_granted',
      proposed_attrs: scope ? { scope } : {},
      rule_ref: 'BR-4',
      confidence: 'high',
    };
  }
  // Formal process letter.
  if (/process letter/i.test(text)) {
    return { proposed_action_type: 'process_letter_issued', proposed_attrs: {}, rule_ref: 'BR-4', confidence: 'high' };
  }
  // Canvass of multiple parties = market check (amendments §B item 12).
  if (/contact\w* (?:\d+|several|numerous|various|other potential|a number of)|reached out to (?:\d+|several|numerous|various|four|five|six)|solicit\w* (?:interest|indications) from|canvass\w*|potential (?:counterparties|bidders|acquirers|buyers)/i.test(text)) {
    const hard = /process letter|formal|solicit/i.test(text);
    return {
      proposed_action_type: 'market_check_outreach_made',
      proposed_attrs: { check_type: hard ? 'hard' : 'soft' },
      rule_ref: 'BR-4',
      confidence: 'medium',
    };
  }
  // Default: a plain (re-)approach by the target side.
  const re = /re-?engag|re-?approach|re-?open|resum/i.test(text);
  return {
    proposed_action_type: 'approach_made',
    proposed_attrs: re ? { first_contact: 'false' } : {},
    rule_ref: 'BR-10',
    confidence: re ? 'medium' : 'low',
  };
}

// ---- BR-5: announcement -> party vs press -----------------------------------
const PRESS_ORG_RE = /\b(?:Bloomberg|Reuters|The Wall Street Journal|WSJ|Financial Times|CNBC|Dealreporter|DealReporter|Axios|New York Times|Betaville)\b/;

function prelabelAnnouncement(text) {
  // Press / third-party report without party authorization.
  if (PRESS_ORG_RE.test(text) || /media (?:report|outlet)|press report|news (?:article|report)|published an article|it was reported|reported that|rumors?/i.test(text)) {
    const named = PRESS_ORG_RE.test(text) || /published an article/i.test(text);
    return { proposed_action_type: 'media_report_published', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', confidence: named ? 'high' : 'medium' };
  }
  // Deal-party release announcing the transaction itself.
  if (/announc\w+ (?:the\s+)?(?:execution|entry into|signing) of|announc\w+ the (?:proposed\s+)?(?:merger|transaction|acquisition|deal)|joint(?:ly)? (?:issued|announced)|press release announcing/i.test(text)) {
    return { proposed_action_type: 'transaction_announced', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', confidence: 'high' };
  }
  // Other party statements (responses to rumors, intention statements, ...).
  if (/press release|public(?:ly)? (?:stated|announced|confirmed|disclosed)|issued a statement|does not intend to/i.test(text)) {
    return { proposed_action_type: 'public_statement_issued', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', confidence: 'medium' };
  }
  return { proposed_action_type: 'transaction_announced', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', confidence: 'low' };
}

const PRELABELERS = {
  process_paused: prelabelProcessPaused,
  outreach_by_target: prelabelOutreachByTarget,
  announcement: prelabelAnnouncement,
};

/**
 * Pre-label one adjudication-type row. Returns null for non-adjudication
 * types. `occ` needs {event_type, verbatim_span}.
 */
function prelabelOccurrence(occ) {
  const fn = PRELABELERS[occ.event_type];
  if (!fn) return null;
  const quote = sanitizeQuote(occ.verbatim_span || '');
  return { ...fn(quote), quote };
}

/**
 * Build the step-7 review artifact rows for db/crosswalk/adjudication-list.json.
 * `occurrences` rows need {id, deal_id, event_type, date_start, verbatim_span}.
 */
function buildAdjudicationList(occurrences) {
  const rows = [];
  for (const occ of occurrences) {
    const p = prelabelOccurrence(occ);
    if (!p) continue;
    rows.push({
      occurrence_id: occ.id,
      deal: occ.deal_id,
      date: occ.date_start || null,
      old_event_type: occ.event_type,
      quote: p.quote,
      proposed_action_type: p.proposed_action_type,
      proposed_attrs: p.proposed_attrs,
      rule_ref: p.rule_ref,
      confidence: p.confidence,
    });
  }
  // Deterministic review order: deal, then date, then id.
  rows.sort(
    (a, b) =>
      a.deal.localeCompare(b.deal) ||
      String(a.date || '9999').localeCompare(String(b.date || '9999')) ||
      String(a.occurrence_id).localeCompare(String(b.occurrence_id))
  );
  return rows;
}

module.exports = { prelabelOccurrence, buildAdjudicationList, detectCause, PRELABELERS };
