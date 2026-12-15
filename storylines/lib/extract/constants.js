// WP3 extractor constants. Spec: docs/spec/wp/WP3-extract.md.
// Enum values mirror migrations/202607081930_wp1_schema.sql exactly; the DB
// enums are the source of truth. Update both together or inserts will fail.

const EXTRACTOR_VERSION = 'extractor-v0.4.0'; // semver, stored on every row
// 0.4.0: positions + posturing layer (DATA-MODEL-V2 §9 addenda).
//        - positions[]: any stated position on any deal term (term_key from
//          the lib/resolve/taxonomy.js registry + 'other'/proposed_label
//          escape valve); value_text verbatim-checked against the span in
//          parse.js (dropped + logged when not grounded).
//        - postures[]: negotiating moves (posture_type registry + escape
//          valve); description verbatim-checked the same way.
//        - actors[].direction (initiator|recipient|both|present).
//        - event-level channel (call/email/letter/meeting/videoconference/
//          filing/press_release), only when stated.
//        - documentation verbs draft_shared / comments_shared /
//          document_agreed x agreement_type (nda_signed retired in favour of
//          document_agreed on an nda; agreement_signed stays reserved for the
//          definitive transaction agreement).
//        - is_background_statement: general-practice narration stored with
//          mention_kind='background_statement' (off-timeline, queryable).
// 0.3.0: extraction-quality follow-up from user review of Metsera.
//        - Structured per-event bid pricing (price_per_share /
//          price_total_usd / price_note) with deterministic in-span amount
//          grounding in parse.js; break-fee / reverse-termination-fee
//          proposals are never bid prices (they map to termination_fees).
//        - exclusivity_requested event type (request != grant).
//        - price_terms (deal-level) restricted to definitive agreed terms.
//        - Numeric party pseudonyms ("Party 1") are recognized and
//          deal-scoped like lettered ones.
// 0.2.0: prompt hardening from the WP3 guard-failure audit (date-in-span span
//        construction, no stitched spans, named-actor-in-span, final
//        self-check); locateSpan folds curly/straight punctuation before
//        matching. Version bump invalidates extractor run checkpoints.
// 0.1.1: guard actor matcher also tries the last distinctive token (surname),
//        so "Mr. Hughes" spans verify actors stored as "Bradley Hughes".

const EVENT_TYPES = [
  // process
  'outreach_by_bidder',
  'outreach_by_target',
  'nda_signed',
  'indication_received',
  'exclusivity_requested',
  'exclusivity_granted',
  'exclusivity_extended',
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
  // documentation verbs (v0.4.0, §9 re-typing) x agreement_type
  'draft_shared',
  'comments_shared',
  'document_agreed',
  // interests / conflicts
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  '280g_analysis_delivered',
  'contingent_payout_disclosed',
  // law firm / financial advisor conflicts
  'financial_advisor_engaged',
  'financial_advisor_conflict_disclosed',
  'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered',
  'legal_counsel_engaged',
  'legal_counsel_conflict_disclosed',
  'legal_counsel_conflict_cleared',
  'legal_counsel_role_change',
  // contested / activist
  'activist_position_disclosed',
  'activist_opposition_filed',
  'counter_proxy_filed',
  'litigation_filed',
  // related-party / financing
  'related_party_agreement_disclosed',
  'contingent_financing_signed',
];

const ACTOR_ROLES = [
  'target', 'bidder', 'target_shareholder', 'bidder_shareholder',
  'target_financial_advisor', 'bidder_financial_advisor',
  'target_legal_counsel', 'bidder_legal_counsel',
  'target_specialty_counsel', 'bidder_specialty_counsel',
  'target_regular_counsel', 'bidder_regular_counsel',
  'conflicts_counsel',
  'target_accountant', 'bidder_accountant',
  'director', 'special_committee_member', 'management',
  'regulator', 'litigant', 'activist', 'financing_source', 'other',
];

const RELATIONSHIP_TYPES = [
  'affiliated_entity',
  'family_member',
  'former_employer',
  'shared_investor',
  'contingent_financial_interest',
  'prior_legal_representation',
  'concurrent_legal_representation',
  'prior_financial_advisory',
  'concurrent_financial_advisory',
  'ownership_interest',
  'board_service_other_company',
  'other',
];

const ARRANGEMENT_TYPES = [
  'royalty_financing',
  '280g_gross_up',
  'retention_bonus',
  'change_in_control_severance',
  'management_rollover',
  'tax_receivable_agreement',
  'earnout_side_letter',
  'other',
];

const TERMINATION_FEE_DIRECTIONS = ['target_pays', 'buyer_pays'];
const TERMINATION_FEE_TIERS = ['full', 'reduced', 'window_shop', 'go_shop'];

// v0.4.0 positions layer enums (kept in step with the check constraints in
// migrations/202607101400_v2_positions.sql).
const CHANNELS = ['call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release'];
const ACTOR_DIRECTIONS = ['initiator', 'recipient', 'both', 'present'];
const AGREEMENT_TYPES = [
  'merger_agreement', 'nda', 'exclusivity', 'process_letter', 'disclosure_letter',
  'voting_support', 'financing_commitment', 'cvr_agreement', 'other',
];
const VALUE_UNITS = ['usd', 'usd_per_share', 'pct', 'days', 'business_days', 'ratio', 'shares', 'other'];

const MAX_SPAN_CHARS = 800; // guard part 3 (PLAN.md non-negotiable #5)

// Deal-scoped pseudonym patterns (WP3 "Party-pseudonym handling").
// Filings use lettered ("Party A") and numeric ("Party 1") pseudonyms —
// Metsera's DEFM14A numbers its parties 1-7.
const PARTY_PSEUDONYM_RE = /^(?:Part(?:y|ies)|Compan(?:y|ies)|Bidder|Sponsor|Investor|Fund|Financial Buyer|Strategic Party) (?:[A-Z]|\d{1,2})\b$/;
// Collective / unnamed actors ("Board (Dyax)", "Director (unnamed, Dyax)") are
// also deal-scoped pseudonyms per APPENDIX fixtures.
const COLLECTIVE_PSEUDONYM_RE = /^(?:Board|Directors?|Management|Special Committee)\s*\(|\(unnamed/i;

function isPseudonym(name) {
  return PARTY_PSEUDONYM_RE.test(name) || COLLECTIVE_PSEUDONYM_RE.test(name);
}

module.exports = {
  EXTRACTOR_VERSION,
  EVENT_TYPES,
  ACTOR_ROLES,
  RELATIONSHIP_TYPES,
  ARRANGEMENT_TYPES,
  TERMINATION_FEE_DIRECTIONS,
  TERMINATION_FEE_TIERS,
  CHANNELS,
  ACTOR_DIRECTIONS,
  AGREEMENT_TYPES,
  VALUE_UNITS,
  MAX_SPAN_CHARS,
  PARTY_PSEUDONYM_RE,
  COLLECTIVE_PSEUDONYM_RE,
  isPseudonym,
};
