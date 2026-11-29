// WP6 UI constants: display labels, swim-lane and section-browser configuration.
// EVENT_TYPES below lags the event_type enum (drift, not a recorded choice): it omits
// exclusivity_extended, draft_shared, comments_shared and document_agreed and
// orders exclusivity_granted before exclusivity_requested. It feeds the
// review-chronology prompt (lib/review/parse.js), so aligning it with the enum
// changes a prompt and awaits the owner (docs/governance/TASK-POOL.md).
// tests/vocabulary-single-source.test.js pins that gap.

const EVENT_TYPES = [
  'outreach_by_bidder',
  'outreach_by_target',
  'nda_signed',
  'indication_received',
  'exclusivity_granted',
  'exclusivity_requested',
  'exclusivity_terminated',
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
  'special_committee_formed',
  'process_paused',
  'process_resumed',
  'management_projections_delivered',
  'fairness_opinion_delivered',
  'agreement_signed',
  'announcement',
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  '280g_analysis_delivered',
  'contingent_payout_disclosed',
  'financial_advisor_engaged',
  'financial_advisor_conflict_disclosed',
  'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered',
  'legal_counsel_engaged',
  'legal_counsel_conflict_disclosed',
  'legal_counsel_conflict_cleared',
  'legal_counsel_role_change',
  'activist_position_disclosed',
  'activist_opposition_filed',
  'counter_proxy_filed',
  'litigation_filed',
  'related_party_agreement_disclosed',
  'contingent_financing_signed',
];

// Actor roles have one source: lib/extract/constants.js (checked against the
// actor_role enum by tests/vocabulary-single-source.test.js).
const { ACTOR_ROLES } = require('../extract/constants');

// Swim lanes (WP6-ui.md: one per major actor group).
const LANES = [
  { id: 'target', label: 'Target / Board' },
  { id: 'bidder', label: 'Bidder' },
  { id: 'target_advisors', label: 'Target advisors' },
  { id: 'bidder_advisors', label: 'Bidder advisors' },
  { id: 'other', label: 'Activists / Other' },
];

const ROLE_TO_LANE = {
  target: 'target',
  target_shareholder: 'target',
  director: 'target',
  special_committee_member: 'target',
  management: 'target',
  bidder: 'bidder',
  bidder_shareholder: 'bidder',
  financing_source: 'bidder',
  target_financial_advisor: 'target_advisors',
  target_legal_counsel: 'target_advisors',
  target_specialty_counsel: 'target_advisors',
  target_regular_counsel: 'target_advisors',
  target_accountant: 'target_advisors',
  conflicts_counsel: 'target_advisors',
  bidder_financial_advisor: 'bidder_advisors',
  bidder_legal_counsel: 'bidder_advisors',
  bidder_specialty_counsel: 'bidder_advisors',
  bidder_regular_counsel: 'bidder_advisors',
  bidder_accountant: 'bidder_advisors',
  activist: 'other',
  litigant: 'other',
  regulator: 'other',
  other: 'other',
};

// Event types whose lane is fixed regardless of attached actors.
const EVENT_TYPE_LANE = {
  outreach_by_bidder: 'bidder',
  outreach_by_target: 'target',
  indication_received: 'bidder',
  board_meeting: 'target',
  special_committee_meeting: 'target',
  special_committee_formed: 'target',
  management_projections_delivered: 'target',
  fairness_opinion_delivered: 'target_advisors',
  director_conflict_disclosed: 'target',
  director_conflict_cleared: 'target',
  director_recusal: 'target',
  director_ownership_disclosed: 'target',
  activist_position_disclosed: 'other',
  activist_opposition_filed: 'other',
  counter_proxy_filed: 'other',
  litigation_filed: 'other',
};

// Prefix for advisor-conflict event families that split by side.
const ADVISOR_EVENT_PREFIXES = ['financial_advisor_', 'legal_counsel_'];

// Canonical sections (WP6-ui.md section browser) in tab order. Extra keys found
// in a filing's section_map are appended after these.
const CANONICAL_SECTIONS = [
  'background',
  'reasons_for_the_merger',
  'recommendation_of_the_board',
  'interests_of_directors_and_officers',
  'opinion_of_financial_advisor',
  'prospective_financial_information',
];

const SECTION_LABELS = {
  background: 'Background',
  reasons_for_the_merger: 'Reasons for the Merger',
  recommendation_of_the_board: 'Recommendation of the Board',
  interests_of_directors_and_officers: 'Interests of Directors and Officers',
  opinion_of_financial_advisor: 'Opinion of Financial Advisor',
  opinion_of_financial_advisor_2: 'Opinion of Financial Advisor (2)',
  opinion_of_financial_advisor_3: 'Opinion of Financial Advisor (3)',
  prospective_financial_information: 'Prospective Financial Information',
  regulatory_approvals: 'Regulatory Approvals',
  litigation_related_to_the_merger: 'Litigation Related to the Merger',
};

// Sections a form type is known to omit (empty-state reason, PLAN.md #6).
const FORM_TYPE_OMISSIONS = {
  DEFM14C: {
    recommendation_of_the_board:
      'DEFM14C is an information statement (majority consent already delivered); it typically omits a board recommendation solicitation section.',
  },
  'SC 14D9': {
    prospective_financial_information:
      'SC 14D9 recommendations often incorporate financial information by reference rather than as a standalone section.',
  },
};

function sectionLabel(name) {
  return SECTION_LABELS[name] || name.replace(/_/g, ' ');
}

function eventTypeLabel(type) {
  return String(type).replace(/_/g, ' ');
}

function roleLabel(role) {
  return String(role).replace(/_/g, ' ');
}

module.exports = {
  EVENT_TYPES,
  ACTOR_ROLES,
  LANES,
  ROLE_TO_LANE,
  EVENT_TYPE_LANE,
  ADVISOR_EVENT_PREFIXES,
  CANONICAL_SECTIONS,
  SECTION_LABELS,
  FORM_TYPE_OMISSIONS,
  sectionLabel,
  eventTypeLabel,
  roleLabel,
};
