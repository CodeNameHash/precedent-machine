# Research report: Draft Action taxonomy from corpus (agent C)

Sources: norms/background_norms.yaml, docs/reports/term-posture-vocabulary.md(+json), rules/*.yaml (24), lib/extract/constants.js + prompts.js, lib/resolve/taxonomy.js, exports/deal-objects.json (12 deals, 1,327 events, 616 term positions, 173 posture markers, 274 documents). Export drops event_type (only 6 coarse categories survive: other 620, board 317, document 176, bid 158, conflict 28, exclusivity 28); per-type counts reconstructed (≈) by reversing title templates in lib/export/deal-object.js.

## 1. Corpus inventory

Extractor enum (44 types) with ≈counts:
board_meeting ≈281 · negotiation_meeting ≈211 · outreach_by_target ≈148 · draft_shared ≈126 (+35 markup, +4 comments_shared) · outreach_by_bidder ≈121 · indication_received ≈106 · document_agreed ≈46 · special_committee_meeting ≈38 · financial_advisor_engaged ≈32 · announcement ≈27 · process_paused ≈22 · management_projections_delivered ≈22 · exclusivity_requested ≈21 · fairness_opinion_delivered ≈17 · fa_disclosure_letter_delivered ≈17 · agreement_signed ≈13 · legal_counsel_engaged ≈12 · conflict_cleared ≈12 · conflict_disclosed ≈8 · special_committee_formed ≈6 · activist_position_disclosed ≈5 · litigation_filed ≈4 · exclusivity_granted ≈3 · exclusivity_extended ≈3 · related_party_agreement_disclosed ≈3 · process_resumed ≈2 · director_ownership_disclosed ≈2 · contingent_payout_disclosed ≈2 · exclusivity_terminated ≈1 · legal_counsel_role_change ≈1 · family_member_relationship_disclosed ≈1.
Zero hits: nda_signed (retired), director_recusal, management_side_agreement_signed, 280g_analysis_delivered, activist_opposition_filed, counter_proxy_filed, contingent_financing_signed, director_conflict_disclosed.

Positions layer: 616 positions across 33 term_keys (price_per_share 142, other 80, consideration_mix 70, termination_fee 48, cvr 37, exclusivity 35, reverse_termination_fee 24, nda_standstill 19). Postures: 173 markers, 17-type registry (price_floor_demand 31, deadline_ultimatum 22, other 21, price_ceiling_claim 15, best_and_final 15, exclusivity_demand 13, urgency_pressure 12, competing_alternative_leverage 9, walk_away_threat 8). Channel on postures: call 42, meeting 13, letter 9, press_release 1, videoconference 1, null 107. Document versionKind: execution 93, revised_draft 56, initial_draft 22, markup 17, unknown 86.
~13% "other" rate in positions/postures; 47% "other" event category = open-world pressure signal.

## 2. Draft Action taxonomy — 78 keys, 16 families
(dir: B=bilateral, I=internal, M=market-facing, T=third-party, A=advisor↔principal)

F1 Process initiation & outreach: approach_made (B; ≈121+subset of ≈148) · meeting_requested (B; new) · process_letter_issued (B; 1 doc + posture, SecureWorks) · market_check_outreach_made (B one-to-many; Cooper "reached out to four potential other bidders", SecureWorks "contacted 70 potential…counterparties") · reengagement_proposed (B; TopBuild "proposed to re-engage in dialogue", Forest City Sponsor E) · interest_declined_at_outreach (B; Cooper Party E).

F2 IOIs & bids: ioi_submitted (B; ≈106) · bid_revised (B; bidHistory rounds) · counterproposal_made (B; postures board_counter_proposal etc.) · bid_withdrawn (B; Envestnet Sponsor A "would not be continuing discussions…due to timeline" — mistyped process_paused today) · topping_bid_submitted (B/M; Metsera) · bid_guidance_given (B; "board would support $104.50").

F3 Responses & price negotiation: proposal_response_given (B; valence attr accept/reject/counter/decline_to_respond/defer/conditional_accept; Covance "declined to counter or otherwise reply"; SkyWater conditional accept w/ 25% collar) · negotiation_session_held (B; ≈211) · term_position_stated (B; 616 positions, 33 term_keys) · improvement_demanded (B; price_floor_demand 31) · deadline_imposed (B; deadline_ultimatum 22) · terms_agreed_in_principle (B; SkyWater).

F4 Exclusivity: exclusivity_requested (≈21) · exclusivity_granted (≈3) · exclusivity_declined (NEW — today only reachable via posture/position: Prometheus "was not willing to enter into an exclusivity agreement, but…would be willing to move rapidly"; Covance counter "with no exclusivity period"; Envestnet decline-by-shortening "with one week of exclusivity") · exclusivity_extended (≈3) · exclusivity_terminated (≈1; Envestnet auto-termination if Bain cut price).

F5 NDA: nda_executed (≈46 document_agreed; 29 nda agreements) · nda_negotiated (draft_shared×nda; nda_standstill 19 positions).

F6 Diligence: diligence_access_granted (currently mistyped as outreach: Covance data room; Metsera VDR example is norms' own outreach example!) · diligence_session_held (110 events mention diligence) · diligence_request_issued (Cooper) · information_withheld (postures information_leverage; "declining to provide such information unless LabCorp submitted an improved proposal") · projections_delivered (≈22) · reverse_diligence_conducted (Cooper + SkyWater).

F7 Board & committee: board_met (I; ≈281; topic attr) · special_committee_met (≈38) · special_committee_formed (≈6) · board_authorized_action (I; NEW split — "authorized management to pursue", "Morgan Stanley was authorized by the Board to counter") · board_determination_made (I; valence; "unanimously determined not to accept") · board_recommendation_changed (I/M; Metsera) · director_recused (0 corpus, keep) · fairness_opinion_delivered (A→I; ≈17).

F8 Advisors & conflicts: advisor_engaged (advisor_kind attr; FA ≈32 + LC ≈12) · advisor_conflict_disclosed (≈8) · advisor_conflict_cleared (≈12) · advisor_disclosure_letter_delivered (≈17) · advisor_role_changed (≈1) · advisor_pressure_applied (postures; consider via_advisor attr instead).

F9 Alternatives & go-shop: market_check_forgone (I; SkyWater, Dyax) · go_shop_solicitation_conducted (B/M; 0 corpus) · alternative_transaction_considered (I; Metsera IPO alternative, Forest City standalone leverage).

F10 Interruption/termination/resumption: discussions_paused (B; subset of ≈22; "did not intend to submit a revised proposal at that time") · discussions_terminated (B; conflated into process_paused today: Covance "the parties terminated negotiations due to an inability to agree on price"; TopBuild "was terminating further discussions") · party_withdrew_from_process (B; Envestnet, SecureWorks Parties B/C/D) · discussions_resumed (B; ≈2 vs 22 pauses — systematically under-extracted; Covance 2013→2014, TopBuild, Forest City).

F11 Leaks & public: media_report_published (T/M; currently mistyped announcement: Bloomberg/Forest City, Bloomberg/Envestnet, Reuters/SecureWorks) · public_statement_issued (M; Novo "does not intend to make an increased offer") · unaffected_price_established (M; new, derivable).

F12 Documentation/execution/announcement: draft_exchanged (≈126+35+4; stage + agreement_type attrs) · document_executed (≈46; agreements: nda 29, disclosure_letter 12, voting_support 6, exclusivity 5, financing_commitment 2, cvr 1, process_letter 1) · merger_agreement_executed (≈13) · transaction_announced (≈27, noisy — includes leaks).

F13 Post-signing: merger_agreement_amended (Metsera fee $190M→$242M) · superior_proposal_determined (Metsera 4-business-day notice) · match_right_exercised (new; matching_rights positions 6) · merger_agreement_terminated (new; 0 corpus) · retrade_attempted (postures retrade_attempt 3; Rocket).

F14 Financing: financing_commitment_delivered (4 docs; SecureWorks Party A DCL) · financing_arrangement_failed (Envestnet "did not have the financing necessary") · financing_introduction_facilitated (SecureWorks).

F15 Regulatory & litigation: litigation_filed (≈4) · litigation_threatened (postures 2) · regulatory_filing_made (new as action; rules key off filing existence) · regulatory_clearance_received (new; 0 corpus).

F16 Shareholders/activists/interests: activist_position_disclosed (≈5) · proxy_contest_threatened (posture bypass_board_threat) · shareholder_consent_delivered (SecureWorks/Dell) · interest_disclosed (consolidates 7 thin types; kind attr: ownership/family/side agreement/contingent payout/related-party/280G) · interest_cleared_or_recused (≈12).

Total 78 keys; ~58 with direct corpus evidence, ~20 proposed-new/zero-count for owner review.

## 3. Attribute dimensions (NOT action types)
1. channel: call/email/letter/meeting/videoconference/filing/press_release (existing CHANNELS enum; 66 non-null).
2. actor direction: initiator/recipient/both/present (existing ACTOR_DIRECTIONS) — lets approach_made replace outreach_by_bidder/target.
3. response_valence: accept/reject/counter/decline_to_respond/defer/conditional_accept.
4. posture (multi-valued modifiers, reuse 17-key registry): best_and_final, deadline_ultimatum, walk_away_threat, urgency_pressure, take_it_or_leave_it, competing_alternative_leverage, information_leverage, stalling_tactic, retrade_attempt, litigation_threat, public_pressure, price_floor_demand, price_ceiling_claim, improved_terms_signal, closing_certainty_demand, bypass_board_threat. (Evidence: single Envestnet sentence = bid_revised + best_and_final + exclusivity condition.)
5. term payload: term_key (37-key registry) + value_text/value_numeric/unit; proposalGroupId groups.
6. agreement_type: merger_agreement/nda/exclusivity/process_letter/disclosure_letter/voting_support/financing_commitment/cvr_agreement/other.
7. document_stage: initial_draft/revised_draft/markup/execution (22/56/17/93).
8. bindingness/finality: non_binding/binding; is_final; solicited/unsolicited.
9. price payload: price_per_share/price_total_usd/premium/price_note (v0.3.0 structure).
10. conditionality: conditioned_on ∈ {exclusivity, diligence_access, financing, board_approval, improved_terms, signing_deadline}.
11. cause (pause/termination/withdrawal): price_disagreement/financing/timeline/market_volatility/regulatory.
12. publicity: private/public; date_kind (stated/inferred/unresolved); is_background_statement.

## 4. Flagship query coverage
- "Turning down exclusivity" → exclusivity_declined (new) + proposal_response_given[valence=reject|counter, term=exclusivity]. UNANSWERABLE in current model (only requests/grants exist). Real phrasings found: Prometheus, Covance, Envestnet examples above.
- "Process ending phrasing" → discussions_terminated ∪ party_withdrew_from_process ∪ bid_withdrawn (+cause).
- "Paused for months then restarted" → sequence discussions_paused → discussions_resumed with min-gap (existing walk_and_return rule shape, min_days 30). DATA CAVEAT: 22 pauses vs 2 resumes — resumption systematically under-extracted today.
- "% of deals with go-shop" → NOT an action query: termination-fee tier attribute / deal-level terms (TERMINATION_FEE_TIERS + go_shop_included rule). 0/12 currently. Same pattern for CVR-present (2/12).

## 5. Ten hardest boundary cases + rules
1. approach_made vs ioi_submitted: stated economics/intent+terms = ioi; contact w/o terms = approach; both → both.
2. board_met vs negotiation_session_held: counterparty (or its advisor) present = negotiation; else board. Own-side advisor never flips.
3. discussions_paused vs terminated: explicit terminate/cease/refusal = terminated; deferral qualifiers ("at that time") = paused; one party exiting multi-party process = party_withdrew_from_process.
4. diligence_access_granted vs outreach: any info-access transfer = diligence family, never outreach.
5. transaction_announced vs media_report_published: deal party issuing release = announced/public_statement; press/third-party w/o authorization = media_report (anchors unaffected-price stats).
6. exclusivity_granted vs document_executed(exclusivity): lifecycle keys win; drafting = draft_exchanged×exclusivity; execution moment = exclusivity_granted only.
7. exclusivity_requested action vs exclusivity_demand posture: always emit action; coercive framing = posture/conditionality attrs on same action; never two records for one utterance.
8. Multi-payload sentence (Bain $62.75→$63.15 best-and-final if exclusivity): primary = bid_revised; posture=best_and_final; conditioned_on=exclusivity; + linked exclusivity_requested sharing proposal_group_id. Price movement always determines primary type.
9. fairness_opinion_delivered vs board_met same moment: emit both; board_met = container, opinion = advisor→board act.
10. discussions_resumed vs approach_made re-contact: prior pause/termination/withdrawal for same party-pair → reengagement_proposed, discussions_resumed when counterparty engages; first-ever contact = approach_made.
(Runner-up: projections_delivered vs diligence_session_held — forecasts win.)

## 6. Types mapping nowhere / open-world
- nda_signed: drop (retired).
- Zero-corpus enum types → demote to open-world candidates: director_recusal, management_side_agreement_signed, 280g_analysis_delivered, activist_opposition_filed, counter_proxy_filed, contingent_financing_signed, legal_counsel_conflict_cleared. (Recusal + 280G legally salient — owner confirm pre-approve.)
- Standing-interest disclosures aren't actions: director_ownership_disclosed, family_member_relationship_disclosed, contingent_payout_disclosed, related_party_agreement_disclosed → collapse to interest_disclosed(kind) or move out of action stream (resolver INTEREST_INCLUSIONS already routes).
- announcement as populated: must split (party vs press leak); ≈27 need re-triage.
- process_paused as populated: conflates pause/termination/withdrawal — Family-10 split.
- outreach_by_target (≈148): single noisiest type — conflates market-check, diligence-access, responses, re-engagement. Strongest argument for redesign.
- Open-world volume to plan for: ~10–15% of ingested actions (positions other 80/616 = 13%, postures other 21/173 = 12%, event category other 620/1327).
