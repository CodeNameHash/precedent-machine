// Data Model v2 resolvers (docs/architecture/DATA-MODEL-V2.md §4.2).
// Shared constants + deterministic cue lexicons. The DB check constraints in
// migrations/202607100900_data_model_v2.sql are the source of truth for enums.

const RESOLVER_VERSION = 'v1.0.0';

// R2 matcher: event-type compatibility groups. A retrospective mention may
// fold into an occurrence only within its group ("compatible event_type-group",
// §4.2 R2 step 3).
const TYPE_GROUPS = {
  outreach_by_bidder: 'outreach',
  outreach_by_target: 'outreach',
  nda_signed: 'nda',
  indication_received: 'bid',
  exclusivity_requested: 'exclusivity',
  exclusivity_granted: 'exclusivity',
  exclusivity_extended: 'exclusivity',
  exclusivity_terminated: 'exclusivity',
  negotiation_meeting: 'meeting',
  board_meeting: 'board',
  special_committee_meeting: 'board',
  special_committee_formed: 'board',
  process_paused: 'process',
  process_resumed: 'process',
  management_projections_delivered: 'projections',
  fairness_opinion_delivered: 'opinion',
  agreement_signed: 'signing',
  announcement: 'announcement',
  director_conflict_disclosed: 'director_interest',
  director_conflict_cleared: 'director_interest',
  director_recusal: 'director_interest',
  director_ownership_disclosed: 'director_interest',
  family_member_relationship_disclosed: 'director_interest',
  management_side_agreement_signed: 'management_interest',
  '280g_analysis_delivered': 'management_interest',
  contingent_payout_disclosed: 'deal_mechanic',
  financial_advisor_engaged: 'fa_engagement',
  financial_advisor_conflict_disclosed: 'fa_conflict',
  financial_advisor_conflict_cleared: 'fa_conflict',
  financial_advisor_disclosure_letter_delivered: 'fa_conflict',
  legal_counsel_engaged: 'lc_engagement',
  legal_counsel_conflict_disclosed: 'lc_conflict',
  legal_counsel_conflict_cleared: 'lc_conflict',
  legal_counsel_role_change: 'lc_engagement',
  activist_position_disclosed: 'activist',
  activist_opposition_filed: 'activist',
  counter_proxy_filed: 'activist',
  litigation_filed: 'litigation',
  related_party_agreement_disclosed: 'related_party',
  contingent_financing_signed: 'financing',
};

function typeGroup(eventType) {
  return TYPE_GROUPS[eventType] || 'other';
}

// R2 step 2 — retrospection cues, checked on the first 200 chars of the span
// (deterministic; the doc's forensic set: pluperfect, "previously",
// "as described above"). "prior to" alone is too weak (forward narration uses
// it constantly), so it only counts alongside a pluperfect.
const RETRO_WINDOW_CHARS = 200;
const PLUPERFECT_RE = /\bhad\s+(?:been|previously\s+\w+|\w+(?:ed|en|ade|eld|ent|ept|old|ung|un|wn))\b/;
const RETRO_CUE_RE = /\bpreviously\b|\bas (?:described|discussed|noted|summarized) (?:above|earlier|previously)\b|\bas part of the (?:process|events) described\b/i;

// R1 step 2 — discourse cues that tie an undated mention to the surrounding
// dated occasion ("At this meeting", "The board also…"). Checked on the first
// 160 chars of the undated mention's span.
const OCCASION_CUE_RE = new RegExp(
  [
    '^\\s*(?:at|during) (?:this|that|the same) (?:meeting|session|call|discussion)',
    '^\\s*at the meeting\\b',
    '^\\s*also (?:at|during) (?:this|that|the) meeting',
    '^\\s*the (?:board|special committee|transaction committee|committee) (?:also|then|further|next)\\b',
    '^\\s*(?:also|additionally) (?:at|during)\\b',
    '\\b(?:later|earlier) (?:that|the same) (?:day|morning|afternoon|evening)\\b',
    '\\bthat (?:same )?(?:day|morning|afternoon|evening)\\b',
    '^\\s*following (?:this|that|the) (?:discussion|presentation|update|meeting)',
    '^\\s*after (?:this|that|the) (?:discussion|presentation|meeting)',
    '^\\s*at (?:this|that) point\\b',
  ].join('|'),
  'i'
);
const OCCASION_CUE_WINDOW_CHARS = 160;

// Meeting-ish anchors whose paragraph block an undated sub-event can inherit
// a date from (R1 step 2 "same meeting/session").
const OCCASION_TYPES = new Set([
  'board_meeting',
  'special_committee_meeting',
  'negotiation_meeting',
  'special_committee_formed',
]);

// R2 step 3 date window (days) for matching a dated retrospective mention to
// an existing occurrence.
const MATCH_WINDOW_DAYS = 3;

// R2 date-regression cue: a stated date this much earlier than the narrative
// position marks the mention as retrospective backstory.
const REGRESSION_DAYS = 14;

module.exports = {
  RESOLVER_VERSION,
  TYPE_GROUPS,
  typeGroup,
  RETRO_WINDOW_CHARS,
  PLUPERFECT_RE,
  RETRO_CUE_RE,
  OCCASION_CUE_RE,
  OCCASION_CUE_WINDOW_CHARS,
  OCCASION_TYPES,
  MATCH_WINDOW_DAYS,
  REGRESSION_DAYS,
};
