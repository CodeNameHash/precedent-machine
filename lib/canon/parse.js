// WP8 — query parse: free-text question -> structured retrieval request
//   { intent: 'narrative'|'provision', terms: [...], event_types: [...], cohort: {...} }
//
// Two paths:
//   - parseWithLlm(backend, question): the spec's step 1, via the shared LLM
//     backend (claude CLI or Anthropic API). Prompt lives in
//     skills/drafting-canon/prompts/query-parse.md (kept in sync).
//   - fallbackParse(question): deterministic — content terms from the
//     question plus a keyword->event-type/synonym map. Used when no LLM is
//     wanted (the /canon page, tests, the reproducible gate-7 harness).

const { contentTerms } = require('./retrieve');

// Keyword -> {types, expand} map. Keys are matched as whole content terms.
const KEYWORD_MAP = [
  { match: ['nda', 'confidentiality', 'standstill'], types: ['nda_signed'], expand: ['confidentiality', 'agreement', 'nda', 'execute'] },
  { match: ['exclusivity', 'exclusive'], types: ['exclusivity_requested', 'exclusivity_granted', 'exclusivity_terminated'], expand: ['exclusivity', 'negotiate', 'grant'] },
  { match: ['advisor', 'banker', 'fairness'], types: ['financial_advisor_engaged', 'financial_advisor_conflict_cleared', 'financial_advisor_disclosure_letter_delivered', 'fairness_opinion_delivered'], expand: ['financial', 'advisor', 'relationships', 'disclosure'] },
  { match: ['conflict', 'conflicts'], types: ['financial_advisor_conflict_cleared', 'director_conflict_cleared', 'director_conflict_disclosed'], expand: ['conflicts', 'material', 'relationships'] },
  { match: ['inadequate', 'undervalues', 'undervalued', 'lowball'], types: ['board_meeting', 'indication_received'], expand: ['inadequate', 'undervalued', 'insufficient', 'rejected'] },
  { match: ['market', 'solicitation', 'solicit', 'outreach'], types: ['outreach_by_target', 'outreach_by_bidder'], expand: ['market', 'check', 'contacted', 'solicit', 'parties'] },
  { match: ['projections', 'forecasts', 'forecast'], types: ['management_projections_delivered'], expand: ['projections', 'management', 'provided', 'financial'] },
  { match: ['fiduciary'], types: ['board_meeting'], expand: ['fiduciary', 'duties', 'superior', 'proposal'] },
  { match: ['cvr', 'contingent', 'milestone', 'earnout'], types: ['negotiation_meeting', 'indication_received', 'contingent_payout_disclosed'], expand: ['contingent', 'value', 'right', 'milestone'] },
  { match: ['committee'], types: ['special_committee_formed', 'special_committee_meeting'], expand: ['special', 'committee', 'independent', 'formed'] },
  { match: ['termination', 'breakup'], types: ['negotiation_meeting', 'board_meeting'], expand: ['termination', 'fee', 'reduced', 'negotiated'] },
  { match: ['board'], types: ['board_meeting'], expand: ['board', 'directors'] },
  { match: ['recusal', 'recused'], types: ['director_recusal'], expand: ['recused', 'recusal', 'abstained'] },
  { match: ['activist', 'opposition'], types: ['activist_position_disclosed', 'activist_opposition_filed'], expand: ['activist', 'opposition'] },
];

const PROVISION_HINTS = ['provision', 'clause', 'covenant', 'section', 'definition', 'shop', 'no-shop'];

// Stance facets: when the question carries one of these stances, exemplars
// must contain at least one term from the group (require group, see
// lib/canon/retrieve.js) — otherwise "refused to sign an NDA" happily
// returns NDAs that were signed.
const STANCE_GROUPS = [
  {
    match: ['refused', 'refuse', 'declined', 'decline', 'rejected', 'reject', 'unwilling', 'denied', 'rebuffed'],
    // filings phrase rejection adjectivally as often as verbally
    // ("determined the proposal was inadequate"), so both registers count
    group: ['declined', 'refused', 'rejected', 'denied', 'unwilling', 'not', 'without', 'inadequate', 'insufficient'],
  },
  {
    match: ['reduced', 'lowered', 'down', 'decrease', 'decreased'],
    group: ['reduced', 'reduce', 'lower', 'lowered', 'decreased', 'decrease'],
  },
  {
    match: ['increased', 'raised', 'up', 'improved', 'bump'],
    group: ['increased', 'increase', 'raised', 'raise', 'improved', 'higher'],
  },
];

function fallbackParse(question) {
  const baseTerms = contentTerms(question);
  const termSet = new Set(baseTerms);
  const types = [];
  for (const entry of KEYWORD_MAP) {
    if (entry.match.some((m) => termSet.has(m))) {
      for (const t of entry.types) if (!types.includes(t)) types.push(t);
      for (const e of entry.expand) termSet.add(e);
    }
  }
  const require = [];
  for (const stance of STANCE_GROUPS) {
    if (stance.match.some((m) => baseTerms.includes(m))) {
      require.push(stance.group);
      for (const t of stance.group) termSet.add(t);
    }
  }
  const intent = PROVISION_HINTS.some((h) => termSet.has(h)) ? 'provision' : 'narrative';
  return { intent, terms: [...termSet], event_types: types, require, cohort: {}, parser: 'fallback' };
}

function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON object in LLM reply');
  return JSON.parse(body.slice(start, end + 1));
}

const PARSE_SYSTEM = `You turn an M&A attorney's drafting question into a structured retrieval request over a corpus of SEC proxy-filing Background sections. Reply with ONLY a JSON object:
{"intent": "narrative" | "provision",
 "terms": [8-15 lowercase single-word search terms: the question's key words plus synonyms proxy filings actually use],
 "event_types": [0-4 of: outreach_by_bidder, outreach_by_target, nda_signed, indication_received, exclusivity_requested, exclusivity_granted, exclusivity_terminated, negotiation_meeting, board_meeting, special_committee_meeting, special_committee_formed, process_paused, process_resumed, management_projections_delivered, fairness_opinion_delivered, agreement_signed, announcement, director_conflict_disclosed, director_conflict_cleared, director_recusal, financial_advisor_engaged, financial_advisor_conflict_disclosed, financial_advisor_conflict_cleared, financial_advisor_disclosure_letter_delivered, legal_counsel_engaged, activist_position_disclosed, litigation_filed, contingent_payout_disclosed],
 "stance_terms": [words the exemplar MUST contain when the question asks for a directional outcome (refusal, reduction, increase); [] when the question is stance-neutral],
 "cohort": {"sector": string?, "era_min": number?}}
"provision" intent is only for merger-agreement clause language (no-shop, termination fee mechanics, covenants); board/process narrative is "narrative". Do not invent cohort filters the user did not ask for.`;

async function parseWithLlm(backend, question) {
  const raw = await backend.complete({ system: PARSE_SYSTEM, prompt: question });
  const parsed = extractJson(raw);
  const fb = fallbackParse(question);
  const stance = (Array.isArray(parsed.stance_terms) ? parsed.stance_terms : [])
    .map((t) => String(t).toLowerCase())
    .filter(Boolean);
  return {
    intent: parsed.intent === 'provision' ? 'provision' : 'narrative',
    // union with the deterministic terms so a lazy LLM parse can only add recall
    terms: [...new Set([...(Array.isArray(parsed.terms) ? parsed.terms : []).map((t) => String(t).toLowerCase()), ...fb.terms, ...stance])],
    event_types: Array.isArray(parsed.event_types) ? parsed.event_types.map(String) : fb.event_types,
    // union of LLM stance facet and deterministic stance facets
    require: [...(stance.length ? [stance] : []), ...fb.require],
    cohort: parsed.cohort && typeof parsed.cohort === 'object' ? parsed.cohort : {},
    parser: `llm:${backend.name}`,
  };
}

module.exports = { fallbackParse, parseWithLlm, extractJson, KEYWORD_MAP, PARSE_SYSTEM };
