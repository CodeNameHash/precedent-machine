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

/* ---------------- positions layer: term_key registry ----------------
 * Open taxonomy (DATA-MODEL-V2 §9): extraction is CONSTRAINED to these keys
 * plus the 'other' escape valve (with proposed_label); candidates surfaced by
 * the escape valve / mining are promoted HERE after human review, then
 * targeted re-extraction picks them up. Seeded by the Phase-1 corpus scan —
 * docs/reports/term-posture-vocabulary.md (2026-07-10, 1,139 mention spans,
 * 12 deals; deterministic keyword families + quote-verified LLM sweep).
 * corpus_mentions / corpus_deals are scan-time keyword-family frequencies
 * (documentation, not logic; sweep-derived entries marked freq 'sweep').
 * example = one verbatim corpus snippet (truncated), with the deal.
 */
const TERM_KEY_REGISTRY = [
  // -- consideration ---------------------------------------------------------
  { key: 'price_per_share', label: 'Per-share consideration', corpus_mentions: 141, corpus_deals: 12,
    example: { deal: 'Cooper Tire', quote: 'Goodyear’s written non-binding proposal to acquire all of the issued and outstanding shares of common stock of Cooper Tire in a cash and stock transaction' } },
  { key: 'aggregate_value', label: 'Aggregate deal value', corpus_mentions: 31, corpus_deals: 7,
    example: { deal: 'Kraft', quote: 'aggregate consideration' } },
  { key: 'consideration_mix', label: 'Cash/stock mix, exchange ratio, election mechanics', corpus_mentions: 39, corpus_deals: 8,
    example: { deal: 'Covance', quote: 'a price of $80 per share, with the consideration consisting of 85% cash and 15% LabCorp stock' } },
  { key: 'cvr', label: 'Contingent value right / milestone or earnout consideration', corpus_mentions: 38, corpus_deals: 2,
    example: { deal: 'Dyax', quote: 'contingent value right, representing the right to receive $3.00 per share in cash upon the FDA approval of DX-2930' } },
  { key: 'collar', label: 'Collar / pricing mechanism on stock consideration', corpus_mentions: 14, corpus_deals: 2,
    example: { deal: 'Redfin', quote: 'adjusted the Redfin Termination Fee to 2.85% of the implied, fully diluted equity' } },
  { key: 'premium', label: 'Premium over unaffected price (as bargained)', corpus_mentions: 12, corpus_deals: 4,
    example: { deal: 'Dyax', quote: 'The upfront cash portion represented a premium of 67% over Dyax’s closing share price on September 9, 2015' } },
  // -- deal protection / fees ------------------------------------------------
  { key: 'termination_fee', label: 'Company termination / break-up fee', corpus_mentions: 60, corpus_deals: 9,
    example: { deal: 'Covance', quote: 'a termination fee of 3.0% of equity value' } },
  { key: 'reverse_termination_fee', label: 'Reverse / regulatory termination fee', corpus_mentions: 19, corpus_deals: 5,
    example: { deal: 'Forest City', quote: 'a reverse termination fee payable by the Brookfield Parties' } },
  { key: 'expense_reimbursement', label: 'Expense reimbursement (amount, cap, triggers)', corpus_mentions: 7, corpus_deals: 4,
    example: { deal: 'Covance', quote: 'an expense reimbursement to LabCorp of 50% of LabCorp’s expenses (up to $40 million)' } },
  { key: 'ticking_fee', label: 'Ticking fee', corpus_mentions: 0, corpus_deals: 0, example: null },
  { key: 'no_shop', label: 'No-shop / non-solicitation covenant', corpus_mentions: 3, corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'revised draft merger agreement' } },
  { key: 'go_shop', label: 'Go-shop provision', corpus_mentions: 0, corpus_deals: 0, example: null },
  { key: 'matching_rights', label: 'Matching rights / match period', corpus_mentions: 4, corpus_deals: 2,
    example: { deal: 'Covance', quote: 'LabCorp match rights of five business days, with two business days for subsequent matches' } },
  { key: 'fiduciary_out', label: 'Fiduciary out / superior-proposal termination right', corpus_mentions: 3, corpus_deals: 3,
    example: { deal: 'Covance', quote: 'a proposal to finalize the open terms in the merger agreement' } },
  { key: 'board_recommendation_change', label: 'Change-of-recommendation / force-the-vote', corpus_mentions: 1, corpus_deals: 1,
    example: { deal: 'TopBuild', quote: 'reciprocal “force the vote” provisions' } },
  // -- process terms ---------------------------------------------------------
  { key: 'exclusivity', label: 'Exclusivity period / agreement (length, extensions)', corpus_mentions: 62, corpus_deals: 7,
    example: { deal: 'Covance', quote: 'LabCorp said it would require a period of exclusivity' } },
  { key: 'confidentiality_terms', label: 'Confidentiality / NDA terms', corpus_mentions: 51, corpus_deals: 12,
    example: { deal: 'Cooper Tire', quote: 'subject to entering into a customary confidentiality agreement, to share limited information' } },
  { key: 'nda_standstill', label: 'Standstill (incl. fall-away)', corpus_mentions: 12, corpus_deals: 7,
    example: { deal: 'Cooper Tire', quote: 'a confidentiality agreement, which included customary non-disclosure provisions and a standstill arrangement' } },
  { key: 'due_diligence_scope', label: 'Due diligence access / scope / period', corpus_mentions: 55, corpus_deals: 11,
    example: { deal: 'Cooper Tire', quote: 'the companies would move forward with engaging in due diligence and negotiation of a definitive merger agreement' } },
  { key: 'reverse_due_diligence', label: 'Reverse due diligence on the acquirer', corpus_mentions: 'sweep', corpus_deals: 2,
    example: { deal: 'SkyWater', quote: 'completion of SkyWater’s reverse due diligence on IonQ’s business' } },
  // -- certainty / conditionality --------------------------------------------
  { key: 'financing_condition', label: 'Financing condition (presence/absence, marketing period)', corpus_mentions: 'sweep', corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'did not accept the Marketing Period Proposal' } },
  { key: 'financing_commitment', label: 'Financing commitments (debt/equity, commitment letters)', corpus_mentions: 26, corpus_deals: 5,
    example: { deal: 'Forest City', quote: 'fully financed, binding proposal' } },
  { key: 'guarantee', label: 'Sponsor / parent guarantee', corpus_mentions: 2, corpus_deals: 2,
    example: { deal: 'Envestnet', quote: 'the parties and their respective legal advisors exchanged several drafts' } },
  { key: 'specific_performance', label: 'Specific performance / remedies', corpus_mentions: 6, corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'our sole recourse in the event all conditions precedent to the Brookfield Parties’ obligation to close the merger were satisfied' } },
  { key: 'antitrust_efforts', label: 'Antitrust / regulatory efforts covenant (incl. hell-or-high-water)', corpus_mentions: 4, corpus_deals: 4,
    example: { deal: 'Dyax', quote: 'Shire had been steadfast during the negotiations that it would not agree to a “hell-or-high-water” obligation' } },
  { key: 'divestiture_cap', label: 'Divestiture / remedy cap', corpus_mentions: 1, corpus_deals: 1,
    example: { deal: 'Dyax', quote: 'was willing to divest certain products of Dyax' } },
  { key: 'outside_date', label: 'Outside / end date', corpus_mentions: 2, corpus_deals: 2,
    example: { deal: 'Prometheus', quote: 'included seller-friendly provisions' } },
  { key: 'mac_definition', label: 'MAC/MAE definition and carveouts', corpus_mentions: 3, corpus_deals: 1,
    example: { deal: 'Metsera', quote: 'no commitment as to the efforts required to consummate the transactions' } },
  { key: 'closing_conditions', label: 'Closing conditions (consents, minimum tender, majority-of-minority)', corpus_mentions: 2, corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'our procurement of consents from certain joint venture partners to a change of control' } },
  { key: 'stockholder_approval_mechanics', label: 'Stockholder approval mechanics (written consent, vote structure)', corpus_mentions: 'sweep', corpus_deals: 1,
    example: { deal: 'SecureWorks', quote: 'Dell delivered the Written Consent adopting the Merger Agreement' } },
  // -- ancillary / people ----------------------------------------------------
  { key: 'voting_support', label: 'Voting / support agreement terms', corpus_mentions: 29, corpus_deals: 5,
    example: { deal: 'Forest City', quote: 'Brookfield would require that a merger support agreement be entered into by certain Ratner family stockholders' } },
  { key: 'rollover', label: 'Equity rollover', corpus_mentions: 3, corpus_deals: 3,
    example: { deal: 'Envestnet', quote: 'exchanged several drafts of, and engaged in numerous discussions and negotiations concerning the terms of' } },
  { key: 'management_retention', label: 'Management retention / employment / severance terms', corpus_mentions: 4, corpus_deals: 2,
    example: { deal: 'Covance', quote: 'the change of control severance and other benefits that might be implicated in an acquisition of Covance' } },
  { key: 'treatment_of_awards', label: 'Treatment of equity awards', corpus_mentions: 1, corpus_deals: 1,
    example: { deal: 'TopBuild', quote: 'the rollover of TopBuild equity awards into corresponding equity awards of QXO' } },
  { key: 'dividend_policy', label: 'Dividends pending closing / special dividends', corpus_mentions: 13, corpus_deals: 4,
    example: { deal: 'Forest City', quote: 'our cessation of future quarterly dividend payments' } },
  { key: 'interim_operating_covenants', label: 'Interim operating covenants (consent rights pending closing)', corpus_mentions: 'sweep', corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'a decrease from the $25.00 per share as provided in the March 13 proposal' } },
  { key: 'governance_social_terms', label: 'Governance / social terms (board composition, HQ, name)', corpus_mentions: 'sweep', corpus_deals: 2,
    example: { deal: 'Kraft', quote: 'an 11 member board of directors for the combined company' } },
];

/* ---------------- positions layer: posture_type registry ----------------
 * Same governance as TERM_KEY_REGISTRY (constrained + 'other' escape valve).
 * A posture is a negotiating MOVE stated in the narrative — leverage, threat,
 * pressure — as opposed to a position on a term.
 */
const POSTURE_TYPE_REGISTRY = [
  { key: 'best_and_final', label: 'Best-and-final / final-offer claim', corpus_mentions: 21, corpus_deals: 9,
    example: { deal: 'Envestnet', quote: 'Bain would increase its offer from $62.75 to $63.15 per share as its “best and final” offer' } },
  { key: 'walk_away_threat', label: 'Threat (or act) of terminating discussions / withdrawing', corpus_mentions: 'sweep', corpus_deals: 5,
    example: { deal: 'Covance', quote: 'the parties terminated negotiations due to an inability to agree on price' } },
  { key: 'deadline_ultimatum', label: 'Deadline / expiring-offer ultimatum', corpus_mentions: 'sweep', corpus_deals: 6,
    example: { deal: 'Metsera', quote: 'the terms of the November 7 Pfizer Proposal being open only until 12:01 a.m. Eastern Time on November 8, 2025' } },
  { key: 'price_ceiling_claim', label: 'Price ceiling / cannot-pay-more claim', corpus_mentions: 'sweep', corpus_deals: 3,
    example: { deal: 'Redfin', quote: 'Rocket was willing to increase its offer, but would not exceed $13 per share of Redfin common stock' } },
  { key: 'price_floor_demand', label: 'Price floor / will-not-engage-below demand', corpus_mentions: 5, corpus_deals: 4,
    example: { deal: 'Covance', quote: 'Company B would not engage in discussions with Covance unless Covance increased its indication of interest' } },
  { key: 'competing_alternative_leverage', label: 'Leverage via competing bidders / standalone alternatives', corpus_mentions: 8, corpus_deals: 6,
    example: { deal: 'Cooper Tire', quote: 'representatives of Goldman Sachs reached out to four potential other bidders as directed by the Cooper Tire Board' } },
  { key: 'public_pressure', label: 'Pressure via public disclosure / leak / open letter', corpus_mentions: 'sweep', corpus_deals: 3,
    example: { deal: 'Metsera', quote: 'threatened to take legal action against Metsera, the Board and Novo Nordisk' } },
  { key: 'exclusivity_demand', label: 'Exclusivity as condition of proceeding', corpus_mentions: 5, corpus_deals: 2,
    example: { deal: 'Covance', quote: 'LabCorp said it would require a period of exclusivity' } },
  { key: 'urgency_pressure', label: 'Speed / certainty-of-execution pressure', corpus_mentions: 10, corpus_deals: 5,
    example: { deal: 'SkyWater', quote: 'IonQ would not be prepared to proceed with a transaction unless a definitive agreement was entered into no later than January 30, 2026' } },
  { key: 'take_it_or_leave_it', label: 'Take-it-or-leave-it / refusal to negotiate / package proposal', corpus_mentions: 'sweep', corpus_deals: 4,
    example: { deal: 'SkyWater', quote: 'delivered to Foley in a telephone call the following “package” proposal of IonQ addressing the key open items' } },
  { key: 'information_leverage', label: 'Withholding / conditioning information access as leverage', corpus_mentions: 'sweep', corpus_deals: 3,
    example: { deal: 'Covance', quote: 'declining to provide such information unless LabCorp submitted an improved proposal' } },
  { key: 'closing_certainty_demand', label: 'Demanding assurances / deterrent fees for closing certainty', corpus_mentions: 'sweep', corpus_deals: 2,
    example: { deal: 'Metsera', quote: 'it would need to significantly improve its proposal and agree to pay a very large termination fee' } },
  { key: 'improved_terms_signal', label: 'Signal of willingness to improve terms', corpus_mentions: 4, corpus_deals: 3,
    example: { deal: 'Redfin', quote: 'Rocket was willing to increase its offer' } },
  { key: 'stalling_tactic', label: 'Delay / deferral as tactic', corpus_mentions: 'sweep', corpus_deals: 2,
    example: { deal: 'Redfin', quote: 'Rocket would need to assess the commercial partnership with Zillow and accordingly would not be able to propose a revised valuation until after February 12, 2025' } },
  { key: 'retrade_attempt', label: 'Attempt to reprice after terms agreed (retrade)', corpus_mentions: 'sweep', corpus_deals: 2,
    example: { deal: 'Redfin', quote: 'said it might be appropriate for Rocket to revisit the price to be paid to Redfin stockholders' } },
  { key: 'bypass_board_threat', label: 'Hostile / direct-to-shareholders / proxy-contest threat', corpus_mentions: 2, corpus_deals: 1,
    example: { deal: 'Forest City', quote: 'each of Starboard and Scopia confirmed that it was considering a proxy contest to replace a majority of our Board' } },
  { key: 'litigation_threat', label: 'Threat of legal action as pressure', corpus_mentions: 'sweep', corpus_deals: 1,
    example: { deal: 'Metsera', quote: 'threatened to take legal action against Metsera, the Board and Novo Nordisk' } },
];

const TERM_KEYS = TERM_KEY_REGISTRY.map((e) => e.key);
const POSTURE_TYPES = POSTURE_TYPE_REGISTRY.map((e) => e.key);

module.exports = {
  ADVISOR_ROLES,
  COUNSEL_ROLES,
  DIRECTOR_ROLES,
  MGMT_ROLES,
  INTEREST_INCLUSIONS,
  INTEREST_EXCLUSIONS,
  RELATED_PARTY_HOLDER_ROLES,
  TERM_KEY_REGISTRY,
  POSTURE_TYPE_REGISTRY,
  TERM_KEYS,
  POSTURE_TYPES,
};
