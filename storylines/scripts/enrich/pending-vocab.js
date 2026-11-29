// step-6/7 enrichment — PENDING VOCABULARY report for Ben (Principle 7 /
// VII.1 rule 8). Nothing here is minted: these are gaps the filing text or the
// committed resolver seeds require and attributes.json v1.4 does not carry.
'use strict';
module.exports = (usage) => ({
  report: 'pending-vocab',
  vocab_version_reviewed: 'v1.4',
  produced_by: 'scripts/enrich/build-plans.js (step-6/7 ledger enrichment pass)',
  note: 'Ben-only. No agent may add any of these to db/seeds/vocab/*.json.',
  usage_counts: usage,
  items: [
    {
      id: 'notice_basis',
      kind: 'missing_attribute_dimension',
      status: 'PENDING — carried forward unchanged from the step-8 co-emission gap',
      requested: 'notice_basis (e.g. non_solicit) on process_update_given / superior_proposal_notice_given',
      evidence: 'Metsera Oct 25: "representatives of Metsera (i) notified Pfizer of the receipt of the October 25 Novo Nordisk Proposal and (ii) negotiated a waiver to participate in discussions and negotiations with Novo Nordisk … which was executed that evening." Ben (round-4 fixture 6c5d235e) asks the row to say the notice was provided UNDER A NON-SOLICIT.',
      why_not_minted: 'v1.4 has no attribute dimension for the contractual basis of a notice. This pass left the rows unattributed rather than inventing one.',
    },
    {
      id: 'process_vs_process_scope',
      kind: 'registry_resolver_mismatch',
      status: 'PENDING — the enrichment pass wrote BOTH keys so neither consumer breaks',
      requested: 'Reconcile attrs.process with the registered process_scope dimension.',
      evidence: 'lib/resolve/tracks.js processLabelOf() reads attrs.process, and the pre-registered fixture tests/gold/phases/envestnet.expected.json uses attrs.process="divestiture" on the parallel divestiture track. attributes.json v1.4 registers process_scope {main_deal|divestiture|other_corporate} ("applies_to: actions and tracks") and no dimension named process.',
      why_not_minted: 'Renaming a registered dimension, or adding an unregistered one, is a vocabulary change (VII.1 rule 8). Ben should choose: (a) rename process_scope -> process, (b) add process as an alias dimension, or (c) have step 8 read process_scope.',
      recommendation: 'Option (c) is the smallest change and keeps the registry authoritative.',
    },
    {
      id: 'scope_process_value',
      kind: 'missing_attribute_value',
      status: 'PENDING — written because the committed transition seed instructs it',
      requested: 'scope += "process"; scope.applies_to += discussions_terminated',
      evidence: 'db/seeds/vocab/phase-transitions.json carries discussions_terminated[scope=process] -> deal_effect concluded_standalone with the note "OWNER REVIEW: \'scope=process\' reuses the registered scope attr on an F10 type to mark process-wide terminations; the step-7 adjudication should stamp it on full-process rows." attributes.json registers scope = {specific_items|limited|full} applies_to diligence_access_granted only.',
      why_not_minted: 'The value was stamped on the one row the seed describes (Forest City, "our Board had concluded the strategic process") because the transition seed is a committed vocab artifact that explicitly directs it, but attributes.json was NOT edited. Ben should either register the value or split a new dimension (e.g. termination_scope).',
    },
    {
      id: 'party_role_column',
      kind: 'schema_gap',
      status: 'PENDING — blocks the rest of the cohort_note clean-up',
      requested: 'A place to store the participant party-role taxonomy currently squatting in action_participants.cohort_note.',
      evidence: 'cohort_note holds 3,371 role labels (bidder, target_financial_advisor, target_legal_counsel, bidder_legal_counsel, management, director, special_committee_member, activist, financing_source, regulator, litigant, …). This pass recovered the SIDE from those labels and cleared cohort_note only where it merely restated the side; the finer advisor/counsel typology was left in place because deleting it would lose data and II.5 party_relationships (the correct home, kind {financial_advisor, ma_counsel, board_member, management, holder, activist, …}) is empty and outside this packet.',
      why_not_minted: 'Writing party_relationships is II.5/step-5 territory, and adding a column is a migration.',
      recommendation: 'Backfill party_relationships from the cohort_note labels in a dedicated packet, then clear cohort_note wholesale for cardinality=1 rows.',
    },
    {
      id: 'proposal_nature_multivalue',
      kind: 'dimension_shape',
      status: 'PENDING — information dropped this pass',
      requested: 'Allow proposal_nature to carry both the bindingness and the solicitation facet, or split solicited {solicited|unsolicited} into its own dimension.',
      evidence: 'ioi_submitted definition: "with solicited {solicited|unsolicited} carried as an attribute". Metsera\'s topping bids are narrated as "unsolicited non-binding proposal" / "unsolicited binding proposal" — both facets are stated in one clause, but proposal_nature is single-valued and holds both binding/non_binding and solicited/unsolicited. This pass recorded the bindingness and dropped the solicitation facet rather than guessing a precedence rule.',
      why_not_minted: 'Splitting a registered dimension is a vocabulary change.',
    },
  ],
});
