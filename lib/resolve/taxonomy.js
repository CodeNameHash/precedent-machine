// Resolver taxonomy — the reviewable/adjustable surface of the v2 model.
// Interest-kind inclusion/exclusion rules (R5) and the term_key seed list
// (term_positions, D8) live HERE, as data, not in resolver logic: adjusting
// the taxonomy after user review must never require touching resolver code.
// Enum values must stay in step with the check constraints in
// migrations/202607100900_data_model_v2.sql.

/* ---------------- shared role families ---------------- */

const ADVISOR_ROLES = ['target_financial_advisor', 'bidder_financial_advisor'];
const COUNSEL_ROLES = [
  'target_legal_counsel',
  'bidder_legal_counsel',
  'target_specialty_counsel',
  'bidder_specialty_counsel',
  'target_regular_counsel',
  'bidder_regular_counsel',
  'conflicts_counsel',
];
const DIRECTOR_ROLES = ['director', 'special_committee_member'];
const MGMT_ROLES = ['management'];

/* ---------------- R5 interests: inclusion rules ----------------
 * event_type -> { roles: acceptable holder roles, family: kind-derivation
 * family ('advisor'|'director'|'management'), kind?: explicit interest_kind
 * override, status?: explicit status override }.
 * An event type absent from BOTH maps below simply never reaches interests.
 */
const INTEREST_INCLUSIONS = {
  financial_advisor_conflict_disclosed: { roles: ADVISOR_ROLES, family: 'advisor' },
  financial_advisor_conflict_cleared: { roles: ADVISOR_ROLES, family: 'advisor', status: 'cleared' },
  legal_counsel_conflict_disclosed: { roles: COUNSEL_ROLES, family: 'advisor' },
  legal_counsel_conflict_cleared: { roles: COUNSEL_ROLES, family: 'advisor', status: 'cleared' },
  director_conflict_disclosed: { roles: DIRECTOR_ROLES, family: 'director' },
  director_conflict_cleared: { roles: DIRECTOR_ROLES, family: 'director', status: 'cleared' },
  director_recusal: { roles: DIRECTOR_ROLES, family: 'director', status: 'recused' },
  director_ownership_disclosed: {
    roles: DIRECTOR_ROLES,
    family: 'director',
    kind: 'director_ownership',
  },
  family_member_relationship_disclosed: {
    roles: [...DIRECTOR_ROLES, ...MGMT_ROLES, 'other'],
    family: 'director',
    kind: 'family_relationship',
  },
  management_side_agreement_signed: { roles: MGMT_ROLES, family: 'management' },
  '280g_analysis_delivered': {
    roles: MGMT_ROLES,
    family: 'management',
    kind: 'management_coc_benefits',
  },
};

/* ---------------- R5 interests: exclusion rules ----------------
 * Applied BEFORE inclusion. `always: true` excludes the event type outright;
 * `spanRe` excludes only mentions whose span matches. `reason` feeds the
 * validation diff and review queue.
 */
const INTEREST_EXCLUSIONS = [
  {
    event_type: 'contingent_payout_disclosed',
    always: true,
    reason: 'deal_mechanic_contingency', // CVR spend / milestone commitments are deal terms (D5)
  },
  {
    event_type: 'related_party_agreement_disclosed',
    spanRe: /voting (?:and support )?agreement|support agreement/i,
    reason: 'voting_support_agreement', // shareholder support -> holdings + documents, not divided loyalty
  },
  {
    event_type: 'contingent_financing_signed',
    always: true,
    reason: 'financing_term', // price/fee/financing terms are never interests
  },
  {
    event_type: 'financial_advisor_disclosure_letter_delivered',
    always: true,
    reason: 'process_document', // the letter is a document (R3 disclosure_letter lineage)
  },
];

/* related_party_agreement_disclosed survivors still need a divided-loyalty
 * cue in the span plus one of these holder roles (invariant §5.4). */
const RELATED_PARTY_HOLDER_ROLES = [...DIRECTOR_ROLES, ...MGMT_ROLES, 'target_shareholder'];

/* ---------------- term_positions: term_key seed list ----------------
 * §4.1 DDL comment, verbatim. No §4.2 resolver populates term_positions in
 * M2; the seed list is fixed here so the future pass and any UI dropdowns
 * share one source.
 */
const TERM_KEYS = [
  'termination_fee',
  'reverse_fee',
  'matching_period',
  'exclusivity',
  'mac_carveouts',
  'financing_condition',
  'efforts_covenant',
  'go_shop',
  'fiduciary_out',
  'consideration_mix',
];

module.exports = {
  ADVISOR_ROLES,
  COUNSEL_ROLES,
  DIRECTOR_ROLES,
  MGMT_ROLES,
  INTEREST_INCLUSIONS,
  INTEREST_EXCLUSIONS,
  RELATED_PARTY_HOLDER_ROLES,
  TERM_KEYS,
};
