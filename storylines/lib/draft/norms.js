// Corpus-norm driver (WP9 spec "Corpus-norm driver"). background_norms.yaml
// is auto-derived from the events corpus + WP5 mining output by
// scripts/derive-background-norms.js and checked in; attorneys can override
// per draft by passing a different path. This module only reads it.

const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

// NB: not under rules/ — that directory is the WP4 rule-DSL pack and its
// loader globs every YAML in it.
const DEFAULT_NORMS_PATH = path.join(require('../root').storylinesRoot(), 'norms', 'background_norms.yaml');

// Canonical Background section order (WP9 spec "Method" step 4) and which
// event types narrate each section.
const SECTION_ORDER = [
  'initial_engagement_with_advisors',
  'first_bidder_contact',
  'nda',
  'management_projections_delivery',
  'board_committee_formation',
  'competing_outreach_summary',
  'price_negotiation_rounds',
  'exclusivity_period',
  'fairness_opinion',
  'final_terms_and_signing',
];

const EVENT_TYPE_SECTION = {
  financial_advisor_engaged: 'initial_engagement_with_advisors',
  legal_counsel_engaged: 'initial_engagement_with_advisors',
  financial_advisor_conflict_disclosed: 'initial_engagement_with_advisors',
  financial_advisor_conflict_cleared: 'initial_engagement_with_advisors',
  financial_advisor_disclosure_letter_delivered: 'initial_engagement_with_advisors',
  legal_counsel_conflict_disclosed: 'initial_engagement_with_advisors',
  legal_counsel_conflict_cleared: 'initial_engagement_with_advisors',
  legal_counsel_role_change: 'initial_engagement_with_advisors',
  outreach_by_bidder: 'first_bidder_contact',
  indication_received: 'first_bidder_contact',
  nda_signed: 'nda',
  management_projections_delivered: 'management_projections_delivery',
  special_committee_formed: 'board_committee_formation',
  special_committee_meeting: 'board_committee_formation',
  director_conflict_disclosed: 'board_committee_formation',
  director_conflict_cleared: 'board_committee_formation',
  director_recusal: 'board_committee_formation',
  director_ownership_disclosed: 'board_committee_formation',
  outreach_by_target: 'competing_outreach_summary',
  negotiation_meeting: 'price_negotiation_rounds',
  board_meeting: 'price_negotiation_rounds',
  process_paused: 'price_negotiation_rounds',
  process_resumed: 'price_negotiation_rounds',
  exclusivity_granted: 'exclusivity_period',
  exclusivity_terminated: 'exclusivity_period',
  fairness_opinion_delivered: 'fairness_opinion',
  agreement_signed: 'final_terms_and_signing',
  announcement: 'final_terms_and_signing',
};

// Suggested deal-team questions per missing element (WP9 spec Zone 3).
const SUGGESTED_QUESTIONS = {
  nda_signed: 'When was the confidentiality agreement executed, and did it include a standstill?',
  management_projections_delivered: 'When were management projections delivered to the bidder and to the financial advisor? Required for the fairness opinion narrative.',
  financial_advisor_engaged: 'When was the financial advisor formally engaged, and by which body (board or committee)?',
  financial_advisor_conflict_cleared: 'Did the financial advisor confirm on the record that it had no prior or concurrent engagements with the bidder (relationship/clearance disclosure)?',
  financial_advisor_disclosure_letter_delivered: 'Did the financial advisor deliver a customary relationship disclosure letter?',
  legal_counsel_engaged: 'When was outside M&A counsel engaged, and is regular outside counsel also involved?',
  fairness_opinion_delivered: 'When did the financial advisor deliver its fairness opinion (oral and written)?',
  board_meeting: 'On which dates did the board meet to consider the transaction?',
  special_committee_formed: 'Was a special committee formed? If related-party conflicts exist, one may be required.',
  special_committee_meeting: 'Did the special committee meet separately from the full board?',
  director_conflict_cleared: 'Did the board consider and clear director conflicts of interest on the record?',
  outreach_by_bidder: 'How did the bidder first make contact, and with whom?',
  outreach_by_target: 'Did the target or its advisor contact other potential acquirers (market check)?',
  indication_received: 'When was the first written indication of interest received, and at what price?',
  negotiation_meeting: 'What were the key negotiation sessions between the parties?',
  exclusivity_granted: 'Was exclusivity requested or granted, and for what period?',
  agreement_signed: 'When was the merger agreement executed?',
  announcement: 'When was the transaction publicly announced?',
  management_projections_delivery: 'When were management projections prepared and shared?',
};

function loadNorms(normsPath) {
  const p = normsPath || DEFAULT_NORMS_PATH;
  const doc = YAML.parse(fs.readFileSync(p, 'utf8'));
  if (!doc || typeof doc !== 'object' || !doc.cohorts) {
    throw new Error(`background norms at ${p}: missing cohorts`);
  }
  return doc;
}

/**
 * Pick the norm cohort for the deal. Cohort keys are derived strata
 * (e.g. "sector:Biopharma"). A stratum below min_n falls back to all_deals —
 * same insufficient-data posture as WP5 mining — but we report which cohort
 * was attempted so the attorney sees why.
 */
function selectCohort(norms, dealFacts, { minN = 8 } = {}) {
  const attempted = [];
  const candidates = [];
  if (dealFacts && dealFacts.industry) candidates.push(`sector:${dealFacts.industry}`);
  if (dealFacts && dealFacts.structure) candidates.push(`structure:${dealFacts.structure}`);
  for (const key of candidates) {
    const c = norms.cohorts[key];
    attempted.push(key);
    if (c && c.n >= minN && !c.insufficient_data) return { key, cohort: c, attempted };
  }
  const all = norms.cohorts.all_deals;
  if (!all) throw new Error('background norms: no all_deals cohort');
  return { key: 'all_deals', cohort: all, attempted };
}

function sectionForEventType(eventType) {
  return EVENT_TYPE_SECTION[eventType] || null;
}

module.exports = {
  DEFAULT_NORMS_PATH,
  SECTION_ORDER,
  EVENT_TYPE_SECTION,
  SUGGESTED_QUESTIONS,
  loadNorms,
  selectCohort,
  sectionForEventType,
};
