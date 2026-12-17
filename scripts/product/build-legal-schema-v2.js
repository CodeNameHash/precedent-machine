#!/usr/bin/env node
'use strict';

// Builds contracts/product/legal-schema.v2.json from V1 plus the V2 overlay.
// V2 is the layered fact model decided on 2026-09-12 (plan Phase 5B). The
// transformation is deterministic so the output can be regenerated and
// diffed; legal content lives in the overlay below, not in the code.

const fs = require('node:fs');
const path = require('node:path');

const v1 = require('../../contracts/product/legal-schema.v1.json');

const GENERIC = ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT', 'TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS'];
const COVENANT_FAMILIES = new Set(['GENERAL_COVENANTS', 'ANTITRUST_REGULATORY', 'NO_SHOP', 'INTERIM_OPERATING', 'FINANCING_COVENANTS', 'EMPLOYEE_MATTERS', 'DNO_INDEMNIFICATION', 'TAX_MATTERS', 'PROXY_MEETING']);

function titleCase(key) {
  return key.toLowerCase().split('_').map((word, index) => (index === 0 ? word[0].toUpperCase() + word.slice(1) : word)).join(' ')
    .replace(/\bmae\b/i, 'MAE').replace(/\bdno\b/i, 'D&O').replace(/\bs4\b/i, 'S-4').replace(/\bcvr\b/i, 'CVR').replace(/\bhsr\b/i, 'HSR').replace(/\bfirpta\b/i, 'FIRPTA').replace(/\bvdr\b/i, 'VDR');
}

// Overlay: Ben's names and decisions from the 2026-09-12 review, and the
// headline and layer rules per family. `rename` maps V1 subtype to V2 key.
// `add` lists new subtypes. `labels` are human headline labels.
const GENERIC_LAYERS = 'One fact per independently operative unit. Components follow the sentence: actor, operation, object, then each condition, exception, threshold, period and qualifier as its own component; lists that vary between deals as LIST with LIST_ELEMENTs; synonym litanies as one LITANY. Nothing is invented for an absent timing, qualification or forum.';

const OVERLAY = {
  TERMINATION: {
    layers: 'One fact per termination right. Layer 1: trigger, terminating party, conditions to exercise, expiry of the right. Cure mechanics as a branch: breach that would fail a condition; curable or not; cure window measured from notice and capped at the outside date. Cross-reference the closing conditions the breach must fail. A BREACH fact is one right: Parent terminating for the Company\'s breach and the Company terminating for Parent\'s breach are two facts. Conditions on a right stated in a later section (the Company may terminate for a Superior Proposal only if it has complied with the no-shop and pays the fee concurrently) are facts of that right\'s subtype (SUPERIOR_PROPOSAL), never of another right. The formalities of terminating (written notice, board action, no stockholder approval needed) are TERMINATION_NOTICE facts. An outside-date extension (automatic or elective, to a later date) is a fact of OUTSIDE_DATE carrying the extended DATE (Metsera generation 3, 2026-09-14).',
    headline: { distinguishing: ['TRIGGER', 'ACTOR', 'CONDITION', 'EXCEPTION'], note: 'trigger, terminating party, cure right, and any condition or exception to exercise (Ben, 2026-09-12: e.g. no termination where the terminator primarily caused the outside date to be missed)' },
    rename: { VOTE_FAILURE: 'VOTE_FAILURE' },
    add: [
      { subtype_key: 'WRITTEN_CONSENT_NOT_DELIVERED', label: 'Written consent not delivered', required_roles: ['terminating_party', 'action', 'consent_deadline'], optional_roles: ['right_expiry', 'consenting_stockholders'], relationships: ['QUALIFIES', 'EXCEPTS', 'REQUIRES'] },
      { subtype_key: 'SUPPORT_AGREEMENT_NOT_DELIVERED', label: 'Support agreement not delivered', required_roles: ['terminating_party', 'action', 'delivery_deadline'], optional_roles: ['right_expiry', 'consenting_stockholders'], relationships: ['QUALIFIES', 'EXCEPTS', 'REQUIRES'] },
      { subtype_key: 'BESPOKE_DATE_RIGHT', label: 'Date-based termination right', required_roles: ['terminating_party', 'action', 'date_or_event', 'unmet_condition'], optional_roles: ['right_expiry'], relationships: ['QUALIFIES', 'EXCEPTS', 'REQUIRES'] },
    ],
    roles: {
      BREACH: { required_roles: ['terminating_party', 'breaching_party', 'action', 'breach_subject', 'closing_condition_failure_standard'], optional_roles: ['curability', 'cure_period', 'cure_period_end', 'terminator_breach_bar'], note: 'notice_period removed (the cure window runs from notice); outside_date_cap renamed cure_period_end; curability is a branch: curable or not.' },
    },
    labels: { VOTE_FAILURE: 'Stockholder vote failed', BREACH: 'Termination for breach', OUTSIDE_DATE: 'Outside date', LEGAL_RESTRAINT: 'Final legal restraint', SUPERIOR_PROPOSAL: 'Superior proposal', RECOMMENDATION_CHANGE: 'Adverse recommendation change', MUTUAL_CONSENT: 'Mutual consent' },
  },
  TERMINATION_FEE: {
    layers: 'One fact per fee amount, per trigger and per tail. A trigger with several limbs is one fact with one LIST_ELEMENT per limb; the tail is one fact whose components are the period, the qualifying event, the look-back condition and any deeming rule. The fee amount fact is cross-referenced from every trigger.',
    headline: { distinguishing: ['AMOUNT', 'ACTOR', 'TRIGGER', 'PERIOD'], note: 'amount, payer and trigger; a tail headline names its deeming mechanism when one exists (Ben, 2026-09-12: unusual, so flag it). The trigger is named, never summarised: which termination right, and any condition on it (Terns/Merck 2026-12-16: "after specified terminations" hid that the reverse fee is payable only when antitrust or legal-restraint conditions alone remain unsatisfied)' },
    add: [
      { subtype_key: 'FEE_ELECTION', label: 'Election to accept or decline fee', required_roles: ['electing_party', 'election_deadline', 'default_outcome'], optional_roles: ['waiver_scope'], relationships: ['QUALIFIES', 'TRIGGERS'] },
    ],
    labels: { FEE_AMOUNT: 'Termination fee amount', FEE_TRIGGER: 'Fee trigger', TAIL_PERIOD: 'Tail', EXPENSE_REIMBURSEMENT: 'Expense allocation', LATE_INTEREST: 'Late interest' },
  },
  NO_SHOP: {
    layers: 'One fact per duty. Prohibited actions are one LIST with one LIST_ELEMENT per verb (solicit, initiate, endorse, encourage, facilitate). Clean-up duties are their own subtypes. Notice duties carry the notice contents as LIST_ELEMENTs. Fiduciary exceptions carry each prerequisite as a CONDITION component. Periods are PERIOD components with canonical values. The words that bind the Company\'s Representatives ("shall cause its Representatives not to"; "shall not authorize or permit") are a PROHIBITED_ACTION fact of their own (the representative control standard). The superior-proposal path and the intervening-event path each carry their own NOTICE_PERIOD and INITIAL_MATCH_PERIOD facts when the agreement states them separately, each fact naming its path in the headline. The definition of an adverse recommendation change (the acts that count as one) is a RECOMMENDATION_CHANGE fact wherever the definition sits; what the agreement says is not such a change is a second RECOMMENDATION_CHANGE fact (decision 34). The notice duties of the no-shop are one fact each, never one fact for the clause (Ben, 2026-10-17: "A lot more detail required"): the initial notice of a proposal, inquiry or request (NOTICE_PERIOD; its trigger, knowledge of receipt by an executive officer or director, and its timing); the contents of that notice (one fact, one LIST with a LIST_ELEMENT per item: the identity of the person, a copy of a written proposal, inquiry or request, the material terms and conditions when oral, modifications); the duty to keep Parent reasonably informed (NOTICE_UPDATE_OBLIGATION; its timing, its scope, status and developments, draft documentation); the notice of a decision to provide information or negotiate (NOTICE_PERIOD); the right to ask that an oral proposal be made in writing; and the covenant not to enter into an agreement that would restrict the information the Company may give Parent (PROHIBITED_ACTION). A timing stated as "promptly, and in any event within 48 hours" is one PERIOD component in one fact, never two facts. The sentence deeming a breach by a Representative a breach by the Company is a PROHIBITED_ACTION fact of its own (the representative control standard\'s sub-item). The fiduciary standard the board must meet to change its recommendation for an Intervening Event ("would be, or would be reasonably likely to be, inconsistent with its fiduciary duties", after consultation with outside counsel) is a fact of its own on the intervening-event path, as the superior-proposal path\'s standard is (Ben, 2026-10-17: "you\'re missing the fiduciary standard required"). The permissions inside the no-shop are facts of their own (Metsera generation 8, 5.02; work package 7): the permission to contact a bidder solely to clarify the terms of its proposal and the permission to inform a bidder of the existence or terms of these provisions (EXCEPTION_PREREQUISITE, the core table\'s permitted-contact row); the permission to make disclosures the Board determines are required by applicable Law (EXCEPTION_PREREQUISITE) and the sentence that such a permission alone does not permit a change of recommendation (RECOMMENDATION_CHANGE), both on the change-of-recommendation table\'s Not a Change of Recommendation row; the permission to negotiate with the Person making a Qualifying Company Takeover Proposal (EXCEPTION_PREREQUISITE, the Engagement standard row); and the sentence that an Adverse Recommendation Change does not withdraw the board\'s approval for the takeover statutes (RECOMMENDATION_CHANGE, no readout: an other provision of that table). Every Board determination standard readout carries its code, read from the words of the standard.',
    headline: { distinguishing: ['OPERATION', 'PERIOD', 'LIST'], note: 'the duty or permission and its period' },
    add: [
      { subtype_key: 'CEASE_DISCUSSIONS_REQUIREMENT', label: 'Cease existing discussions', required_roles: ['covenant_obligor', 'required_action'], optional_roles: ['covered_representatives', 'timing'], relationships: ['QUALIFIES'] },
      { subtype_key: 'RETURN_OR_DESTROY_REQUIREMENT', label: 'Return or destroy confidential information', required_roles: ['covenant_obligor', 'required_action'], optional_roles: ['covered_representatives', 'look_back_period', 'timing'], relationships: ['QUALIFIES'] },
      { subtype_key: 'SUBSEQUENT_VDR_REMOVAL', label: 'Subsequent removal of data room access', required_roles: ['covenant_obligor', 'required_action', 'trigger'], optional_roles: ['covered_representatives', 'timing'], relationships: ['QUALIFIES'] },
    ],
    labels: { PROHIBITED_ACTION: 'No-shop prohibition', EXCEPTION_PREREQUISITE: 'Fiduciary exception', NOTICE_PERIOD: 'Notice of proposals', NOTICE_UPDATE_OBLIGATION: 'Keep informed', INITIAL_MATCH_PERIOD: 'Match right', SUBSEQUENT_MATCH_PERIOD: 'Subsequent match right', RECOMMENDATION_CHANGE: 'Change of recommendation' },
  },
  EMPLOYEE_MATTERS: {
    layers: 'One fact per independently operative unit. Components follow the sentence: actor, operation, object, then each condition, exception, threshold, period and qualifier as its own component; lists that vary between deals as LIST with LIST_ELEMENTs; synonym litanies as one LITANY. Nothing is invented for an absent timing, qualification or forum. A compensation covenant that lists several benefit elements (base salary, target cash incentive, equity or long-term incentive opportunities, other employee benefits, severance) is one fact per element, each carrying the comparison group, the standard and the protection period from the sentence, so the benefits table has a row per element (Ben, 2026-09-13, Metsera 6.04). EMPLOYEE_MATTERS is the post-closing compensation and benefits covenant only. The treatment of equity awards at the Effective Time (options, RSUs, PSUs, restricted stock, the ESPP: cancellation, conversion, cash-out, CVR entitlement, vesting, payroll payment, withholding on those amounts, board resolutions to effect it) is CONSIDERATION/EQUITY_AWARD, never EMPLOYEE_MATTERS (Metsera generation 5, 2.03). The disclaimers inside the employee covenant (no third-party beneficiaries, no plan amendment, no right to continued employment, no duplication of benefits) are EMPLOYEE_MATTERS facts on the other-protections rows, never MISC_BOILERPLATE (Metsera generation 5, 6.04).',
  },
  INTERIM_OPERATING: {
    layers: 'One fact per independently operative unit. Components follow the sentence: actor, operation, object, then each condition, exception, threshold, period and qualifier as its own component; lists that vary between deals as LIST with LIST_ELEMENTs; synonym litanies as one LITANY. Nothing is invented for an absent timing, qualification or forum. Interim operating covenants come only from the conduct-of-business covenant between signing and closing (the interim operations section and its exceptions). Pre-closing actions required by the equity award treatment section (ESPP suspension or termination, board resolutions, payroll payment of award amounts) are CONSIDERATION / EQUITY_AWARD facts, never interim operating covenants (Ben, 2026-09-13, Metsera 2.03: "you are seeing IOCs from Section 2.03 that is the employee comp section, not the IOC section").',
  },
  KEY_DEFINED_TERMS: {
    layers: 'Each definition is one fact. Layer 1: the defined term, the operation ("means"), the object, thresholds and deeming rules. Lists inside a definition are LISTs with LIST_ELEMENTs. A definition that is none of the named subtypes (Tax, Tax Return, Law, Person) is OTHER_DEFINED_TERM, never forced into a named one (Metsera generation 5, 3.09).',
    headline: { distinguishing: ['DEFINED_TERM', 'THRESHOLD', 'PERCENTAGE'], note: 'the term and its threshold' },
    // One add list: a second `add` key silently replaced the first, so
    // OTHER_DEFINED_TERM never reached the contract and every other
    // definition was refused as UNSUPPORTED_SUBTYPE (Metsera generation 7,
    // 3.09, 2026-09-14).
    add: [
      { subtype_key: 'OTHER_DEFINED_TERM', label: 'Other defined term', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'], relationships: ['QUALIFIES', 'EXCEPTS', 'DEFINED_BY'] },
      { subtype_key: 'ACCEPTABLE_CONFIDENTIALITY_AGREEMENT', label: 'Acceptable Confidentiality Agreement', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'], relationships: ['QUALIFIES', 'EXCEPTS', 'DEFINED_BY'] },
    ],
    add_fact_types: ['OTHER_DEFINED_TERM_RECORDED'],
  },
  ANTITRUST_REGULATORY: {
    layers: 'ANTITRUST_REGULATORY facts come only from the regulatory efforts covenant (the covenant to obtain antitrust and other governmental clearances: filings, efforts, remedies, litigation, control, consultation). The representation that lists the governmental filings and consents the transaction requires (the no-conflicts and consents representation) is a REPRESENTATIONS fact of that representation, never a filing obligation, and no timing is coded for it (Metsera generation 5, 3.05). Every covenant fact carries an EFFORTS_STANDARD component (a flat "agrees to take" is recorded as such) and a MATERIALITY_QUALIFIER when present. Remedy limitations are one LIST with one LIST_ELEMENT per action (sale, divestiture, licence, other disposition; restriction, limitation, condition; commence, participate in, defend). Deadlines are PERIOD components. Present every obligation as its own fact; the pre-product key-provisions page is the guide to the cut (Ben, 2026-09-12).',
    headline: { distinguishing: ['EFFORTS_STANDARD', 'LIST', 'PERIOD'], note: 'the obligation and its standard' },
    rename: { BURDEN: 'REMEDY_LIMITATION', LITIGATION: 'LITIGATION_OBLIGATION', COOPERATION: 'THIRD_PARTY_CONSENTS' },
    add: [
      { subtype_key: 'REMEDY_RESTRICTION', label: 'Restriction on proposing or agreeing to remedies', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'consent_requirement'], relationships: ['QUALIFIES', 'EXCEPTS', 'REQUIRES'] },
    ],
    labels: { EFFORTS: 'Efforts standard', REMEDY_LIMITATION: 'No divestiture, conduct or litigation commitment', LITIGATION_OBLIGATION: 'Obligation to litigate', THIRD_PARTY_CONSENTS: 'Third-party consents', STRATEGY_CONTROL: 'Regulatory strategy control', FILING_DEADLINE: 'Filing deadline', FILING_OBLIGATION: 'Filing obligation', CONSULTATION: 'Consultation right', INFORMATION_SHARING: 'Information sharing', NON_IMPEDIMENT: 'Non-impediment', REGULATORY_REQUEST_RESPONSE: 'Response to regulatory requests', TIMING_AGREEMENT: 'Timing agreement' },
  },
  SPECIFIC_PERFORMANCE_REMEDIES: {
    layers: 'One fact per clause. No timing or qualification is invented; the court is a FORUM component. Track "would occur" versus "may occur" as a STANDARD component.',
    headline: { distinguishing: ['STANDARD', 'FORUM'], note: 'the agreement or waiver and its standard' },
    rename: { GENERAL_EQUITABLE_RELIEF: 'AGREEMENT_TO_EQUITABLE_RELIEF', NON_OBJECTION: 'ADEQUATE_REMEDY_DEFENCE_WAIVER' },
    add: [
      { subtype_key: 'AGREEMENT_OF_IRREPARABLE_DAMAGE', label: 'Agreement of irreparable damage', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'], relationships: ['QUALIFIES', 'EXTENDS'] },
      { subtype_key: 'CUMULATIVE_RIGHTS', label: 'Rights are cumulative', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'], relationships: ['QUALIFIES', 'EXTENDS'] },
    ],
    labels: { AGREEMENT_TO_EQUITABLE_RELIEF: 'Agreement to equitable relief', ADEQUATE_REMEDY_DEFENCE_WAIVER: 'Waiver of adequate-remedy defence', BOND_SECURITY_WAIVER: 'Waiver of bond or security', REMEDY_COORDINATION: 'Fee and performance coordination', PAID_FEE_EXCLUSIVE_REMEDY: 'Fee as exclusive remedy', CLOSING_ENFORCEMENT: 'Enforcement of closing', REMEDY_ACTION_EXTENSION: 'Remedy action extension', COST_SHIFT: 'Cost shifting' },
  },
  CLOSING_CONDITIONS: {
    layers: 'Bring-down: one fact per tier. Components: the reps covered (one CROSS_REFERENCE per rep, resolved to the rep heading words), the standard ("in all respects", "in all material respects", "de minimis", MAE), the as-of date rule, and any scrape. A "remaining" or "other representations" tier keeps the words of the text in its headline, and its components carry one resolved CROSS_REFERENCE per representation in the complement so the system knows the standard each representation is brought down to (Ben, 2026-09-12: the rep table shows it). A tax opinion condition carries its exclusions as QUALIFIER components, not separate conditions. A chapeau is never a fact. The frustration rule (no party may rely on the failure of a condition its own breach caused) is a FRUSTRATION fact, one per party, never a no-MAE condition. A condition fact comes only from the conditions article or from words that make something a condition to a party\'s obligation to close; the closing clause\'s reference to satisfaction or waiver of the Article VII conditions is closing timing (MERGER_STRUCTURE_CLOSING / CLOSING), never a condition fact (Ben, 2026-09-13, Metsera 1.02).',
    headline: { distinguishing: ['STANDARD', 'CROSS_REFERENCE'], note: 'the condition and its standard' },
    labels: { BRINGDOWN: 'Bring-down of representations', GENERAL_CLOSING_CONDITION: 'Closing condition', STOCKHOLDER_APPROVAL: 'Stockholder approval', REGULATORY_APPROVAL: 'Regulatory approval', LEGAL_RESTRAINT: 'No legal restraint', S4_EFFECTIVENESS: 'Form S-4 effective', OFFICER_CERTIFICATE: 'Officer certificate', FRUSTRATION: 'No material adverse effect', TAX_OPINION: 'Tax opinion' },
    add: [
      { subtype_key: 'LISTING', label: 'Listing of shares', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS'], relationships: ['QUALIFIES', 'REQUIRES'] },
    ],
  },
  MAE_DEFINITION: {
    layers: 'A Material Adverse Effect definition with two limbs (an effect on the business; the ability to consummate the transaction) is two DEFINITION_PRONG facts, one per limb, each citing that limb\'s own words; the effect-on-the-business limb is never omitted in favour of the consummation limb (Metsera generation 7, 9.03: only the consummation limb was returned and the page read the Company definition as one limb). The definition prong is one fact with components: the affected-matters LITANY, the aggregation standard ("individually or in the aggregate"), the probability standard ("is or would reasonably be expected to be"), the materiality term, the affected-business LIST (business, assets, liabilities, condition, results of operations), and "taken as a whole". Each carve-out is one fact whose distinguishing component is the carve-out subject; list elements are LIST_ELEMENTs with nested inclusions nested. A carve-out that is itself one lettered element of the exclusion list is a fact whose root component is that LIST_ELEMENT (its own words), never the whole list. The disproportionality carve-back lists the clauses it applies to as CROSS_REFERENCEs.',
    headline: { distinguishing: ['LIST', 'LIST_ELEMENT', 'TERM'], note: 'the carve-out subject; when a carve-back restores part of the carve-out, the headline names the carve-back with its threshold (Terns/Merck 2026-12-16: a clinical hold counts only if it delays development twelve months or more)' },
    labels: { DEFINITION_PRONG: 'MAE definition', EXCLUSION: 'MAE carve-out', DISPROPORTIONALITY_CARVEBACK: 'Disproportionate effect carve-back', UNDERLYING_CAUSE_RESTORATION: 'Underlying cause counts', DEFINITION_INSTANCE: 'MAE definition instance' },
  },
  MATERIAL_CONTRACTS: {
    layers: 'Each category is one fact. Components: the category term, each THRESHOLD with its canonical value, each carve-out as EXCEPTION, and the disclosure-letter and SEC-document limitations inherited from the chapeau with origin CHAPEAU. Actor is the Company and its Subsidiaries (and the counterparty where the category names one); object is the contract. Status representations carry the materiality qualifier and knowledge qualifier as components. The representation\'s own limbs are facts of their own subtypes, never categories: the Disclosure Letter list of the Company\'s material contracts as of signing, with its stated exclusions (MATERIAL_CONTRACT_DISCLOSURE_LIST); the statement that they are valid, binding, enforceable and in full force (MATERIAL_CONTRACT_STATUS_REPRESENTATION); the no-default and no-event-that-would-become-a-default statements, one fact per sentence (MATERIAL_CONTRACT_BREACH_TERMINATION_RIGHT); each carrying its MAE or materiality qualifier as a MATERIALITY_QUALIFIER component. Their readouts go to the representations table\'s "Material Contracts" row as its sub-items (row_detail "Disclosure list", "Validity and enforceability", "No default"), never to the material contracts list table (Metsera generation 8, 3.13(b) and (c); work package 6, 2026-10-18).',
    headline: { distinguishing: ['TERM', 'THRESHOLD', 'EXCEPTION'], note: 'category plus threshold plus carve-out' },
    labels: { MATERIAL_CONTRACT_CATEGORY_CRITERION: 'Material contract category', MATERIAL_CONTRACT_DISCLOSURE_LIST: 'Material contract disclosure', MATERIAL_CONTRACT_STATUS_REPRESENTATION: 'Material contract status', MATERIAL_CONTRACT_BREACH_TERMINATION_RIGHT: 'No default under material contracts' },
  },
  CONSIDERATION: {
    // Ben, 2026-09-13 21:50 UTC, Metsera: "why is there a separate 'an
    // amount of cash' row and also why does it say 'any CVR' with a citation
    // into the exchange mechanic? The Merger Consideration definition was
    // found and is clear and there is a clear covenant on what shares are
    // converted into"; and on appraisal: "why isn't (d) the provision that
    // this attaches to".
    layers: 'One fact per independently operative unit. Components follow the sentence: actor, operation, object, then each condition, exception, threshold, period and qualifier as its own component; lists that vary between deals as LIST with LIST_ELEMENTs; synonym litanies as one LITANY. Nothing is invented for an absent timing, qualification or forum. The per-share components (CASH_COMPONENT, STOCK_COMPONENT, CVR_COMPONENT, CONSIDERATION_PACKAGE) come only from the conversion clause (what each share is converted into the right to receive) and the Merger Consideration definition. Exchange procedures are EXCHANGE_MECHANICS whatever they mention: the exchange agent, the exchange fund and its deposit, payment and delivery, surrender of certificates and book-entry shares, lost certificates, transfer books, and the withholding and no-interest words that sit in them. APPRAISAL_LINK is the appraisal-rights provision itself (shares held by holders who demand appraisal under the statute are not converted; loss of the right restores the Merger Consideration), never a sentence from another clause that mentions consideration. The conversion of Merger Sub\'s shares into shares of the Surviving Corporation is MERGER_STRUCTURE_CLOSING/LEGAL_EFFECT, never a STOCK_COMPONENT. Each class of equity award and its treatment at the Effective Time is an EQUITY_AWARD fact.',
  },
  PROXY_MEETING: {
    // Ben, 2026-09-13 21:55 UTC, Metsera 3.04(b) rendered as votes rows:
    // "this voting section is being pulled from a rep...!"
    layers: 'Written-consent deals use the consent subtypes; meeting deals use the meeting subtypes. Deadlines are PERIOD or DATE components. Track the Consenting Stockholders identity or percentage as a component. Consent facts do not cross-reference the termination, condition or fee provisions that depend on them (Ben, 2026-09-12). A PROXY_MEETING fact is an obligation in a covenant: to prepare or file the proxy statement, call or hold the meeting, set a record date, include or make the board recommendation, solicit proxies, adjourn. Board resolutions recited in a representation (the board has approved, declared advisable, directed that adoption be submitted to a vote, resolved to recommend) are REPRESENTATIONS facts of that representation, never votes, proxy or meeting facts.',
    headline: { distinguishing: ['OPERATION', 'DATE', 'PERIOD'], note: 'the mechanic and its deadline' },
    add: [
      { subtype_key: 'WRITTEN_CONSENT_SOLICITATION', label: 'Written consent solicitation', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'consenting_stockholders'], relationships: ['QUALIFIES', 'REQUIRES', 'TRIGGERS'] },
      { subtype_key: 'WRITTEN_CONSENT_DELIVERY', label: 'Written consent delivery', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'consenting_stockholders'], relationships: ['QUALIFIES', 'REQUIRES', 'TRIGGERS'] },
      { subtype_key: 'SUPPORT_AGREEMENT_DELIVERY', label: 'Support agreement delivery', required_roles: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'], optional_roles: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'consenting_stockholders'], relationships: ['QUALIFIES', 'REQUIRES', 'TRIGGERS'] },
    ],
  },
  MERGER_STRUCTURE_CLOSING: {
    layers: GENERIC_LAYERS + ' A MERGER_STRUCTURE_CLOSING fact comes from the merger article: the merger itself, the closing, the effective time, the legal effect of the merger, the surviving corporation\'s documents, directors and officers. A covenant in the additional agreements article that a party will do something (Parent, as sole stockholder of Merger Sub, adopting the agreement immediately after signing) is a GENERAL_COVENANTS fact (MERGER_SUB_OBLIGATION), never a transaction step (Metsera generation 5, 6.01: the same sentence came back under both families).',
  },
  MISC_BOILERPLATE: {
    coverage_only: true,
    layers: 'Coverage only: shown to the reader as one collapsed, expandable section after the operative families (Ben, 2026-09-12). Every construction rule gets a category label so boilerplate can be compared later.',
    headline: { distinguishing: ['TERM'], note: 'the rule category' },
  },
  REPRESENTATIONS: {
    layers: 'Each representation limb is one fact. Components: the subject, the standard, each materiality or knowledge qualifier, thresholds, look-back periods and carve-outs as separate components; disclosure-letter and SEC-document limitations inherited from the article intro with origin INTRO. A qualifier (knowledge, materiality, a look-back date, a disclosure exception) is never a fact of its own: it is a component of every limb it qualifies, and a limb\'s tree runs from the qualifiers through the subject to the operative words and their object, so the tree says what the representation is about. The subtype follows the representation\'s topic (its heading: anti-corruption, sanctions, permits and laws are COMPLIANCE_REPRESENTATION; organization, standing, authority and capitalization are STATUS_REPRESENTATION), never the grammatical form of a limb ("is the subject of an investigation" in an anti-corruption representation is compliance, not status) (Ben, 2026-09-13, Metsera 3.25). The article introduction ("Except as disclosed in the Filed Company SEC Documents ... or as set forth in the Company Disclosure Letter ..., the Company represents and warrants") is never a status or document representation: it is one REPRESENTATION_QUALIFICATION fact per source of exception (the SEC filings exception with its window and its exclusions as LIST elements: risk factors, forward-looking statements, exhibits, the historical-facts carve-back; the Disclosure Letter exception with its arrangement and cross-section rule), so the page can show the reader the categories first and the detail on opening (Ben, 2026-09-14: "we should be able to show the reader the general categories of the exceptions (SEC filings) and as they click into deeper levels show more detail (last X days) etc"). Two predicates of one subject joined by "or" or "nor" ("has not taken any action or knows of no fact, agreement, plan or other circumstance that would reasonably be expected to prevent the Merger from qualifying") are two facts, one per predicate, each repeating the subject, the shared standard and the shared object (the one-effect rule: one fact states one independently operative legal effect; work package 20, NCS 3.27 and 4.13). An enumerated exception to a representation ("except for (i) such filings as may be required under the Exchange Act, (ii) the filing of the Certificate of Merger, (iii) stock exchange filings and (iv) such other consents the absence of which would not have a Material Adverse Effect"; "except (a) to the extent accrued or reserved against, (b) for liabilities incurred in the ordinary course") is an EXCEPTION component of the representation it qualifies, a LIST with one LIST_ELEMENT per item, never a fact of its own: this table has one row per representation and no row per exception, so a proposal whose own words are only such an exception is held (REPRESENTATION_EXCEPTION_NOT_A_FACT); only a family whose table has a row per exception (the Material Adverse Effect definition and its carve-outs) keeps one fact per exception (work package 20, NCS 3.5, 3.7 and 4.4).',
    headline: { distinguishing: ['TERM', 'THRESHOLD', 'MATERIALITY_QUALIFIER'], note: 'subject plus qualifier plus threshold' },
    add: [
      { subtype_key: 'REPRESENTATION_QUALIFICATION', label: 'General qualification', required_roles: ['qualification_source', 'qualified_scope'], optional_roles: ['window', 'exclusions', 'standard'], relationships: ['QUALIFIES', 'EXCEPTS'] },
    ],
  },
};


function transformSubtype(family, subtype) {
  const overlay = OVERLAY[family.family_key] || {};
  const renamed = overlay.rename?.[subtype.subtype_key] || subtype.subtype_key;
  const isGeneric = GENERIC.every((role) => subtype.required_roles.includes(role));
  let required = subtype.required_roles;
  let optional = subtype.optional_roles || [];
  if (isGeneric) {
    required = ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'];
    optional = [...new Set([...optional.filter((r) => !GENERIC.includes(r)), 'TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'])];
  }
  const roleOverride = overlay.roles?.[subtype.subtype_key];
  if (roleOverride) { required = roleOverride.required_roles; optional = roleOverride.optional_roles; }
  const label = overlay.labels?.[renamed] || titleCase(renamed);
  const out = {
    subtype_key: renamed,
    ...(renamed !== subtype.subtype_key ? { renamed_from: subtype.subtype_key } : {}),
    label,
    ...(subtype.claim_definition_keys ? { claim_definition_keys: subtype.claim_definition_keys } : {}),
    required_roles: required,
    optional_roles: optional,
    ...(COVENANT_FAMILIES.has(family.family_key) ? { standard_components: ['EFFORTS_STANDARD', 'MATERIALITY_QUALIFIER'] } : {}),
    relationships: subtype.relationships,
    ...(roleOverride?.note ? { note: roleOverride.note } : {}),
  };
  return out;
}

function build() {
  const families = v1.families.map((family) => {
    const overlay = OVERLAY[family.family_key] || {};
    const subtypes = family.subtypes.map((subtype) => transformSubtype(family, subtype));
    for (const added of overlay.add || []) subtypes.push({ ...added, added_in: 'V2' });
    const keys = subtypes.map((subtype) => subtype.subtype_key);
    if (new Set(keys).size !== keys.length) throw new Error(`duplicate subtype in ${family.family_key}`);
    return {
      family_key: family.family_key,
      state: family.state,
      coverage_only: overlay.coverage_only === true,
      required_fact_types: [...family.required_fact_types, ...(overlay.add_fact_types || []).filter((type) => !family.required_fact_types.includes(type))].sort(),
      materiality_rules: overlay.coverage_only
        ? ['Coverage only. Categorise every rule for later comparison; do not show to the reader.']
        : ['Every independently operative unit is captured as one fact with its components. Reader-facing headline: ' + (overlay.headline?.note || 'the operative term and what distinguishes it from other deals') + '.'],
      layer_rules: overlay.layers || GENERIC_LAYERS,
      headline: { label_source: 'subtype_label', distinguishing_kinds: overlay.headline?.distinguishing || ['TERM', 'THRESHOLD', 'STANDARD', 'TRIGGER'], note: overlay.headline?.note || null },
      subtypes,
      summary_grammar: 'Headline: [subtype label]: [distinguishing components]. Layers beneath are verbatim components.',
      compact_omissions: family.compact_omissions,
      absence_semantics: family.absence_semantics,
      prompt_audit: family.prompt_audit,
    };
  });
  return {
    schema_version: 'LEGAL_SCHEMA/V2',
    schema_revision: 'LEGAL_SCHEMA/V2.0',
    based_on: 'LEGAL_SCHEMA/V1.2',
    status: 'DRAFT_FOR_BEN_REVIEW',
    decided: '2026-09-12, Ben: rebuild the fact model as layered components; plan Phase 5B',
    fact_rule: 'A fact is a headline plus an ordered tree of verbatim components (contracts/product/fact-components.v2.json). One independently operative unit is one fact. No role or component is forced: an absent timing, qualification or forum is absent, never invented. The V1 statement and roles are retained for comparison during Phase 5B only.',
    component_contract: 'FACT_COMPONENTS/V2',
    roles: {
      generic_required: ['LEGAL_ACTOR_OR_SUBJECT', 'LEGAL_OPERATION', 'OPERATIVE_OBJECT'],
      generic_optional: ['TEMPORAL_OR_TRIGGER_SCOPE', 'QUALIFICATIONS', 'FORUM'],
      covenant_standard_components: ['EFFORTS_STANDARD', 'MATERIALITY_QUALIFIER'],
      empty_role_allowed: true,
      forbidden_role_text: ['none', 'not applicable', 'n/a', 'none stated', 'section references alone'],
    },
    families,
    coverage: v1.coverage,
    issues: v1.issues,
  };
}

const schema = build();
const target = path.join(__dirname, '../../contracts/product/legal-schema.v2.json');
fs.writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`wrote ${target}: ${schema.families.length} families, ${schema.families.reduce((n, f) => n + f.subtypes.length, 0)} subtypes`);
