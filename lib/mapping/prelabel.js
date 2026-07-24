// WP-V5-011 — step-7 machine pre-labeler (roadmap VII.3 step 6 mechanism (c)).
// Pure: rules over a row's verbatim language; no DB, no LLM. For each
// adjudication-disposition row (process_paused, outreach_by_target,
// announcement) propose a label with the boundary-rule reference and the
// verbatim quote, at confidence high|medium|low. The output artifact
// (db/crosswalk/adjudication-list-v2.json) is what Ben reviews in step 7; his
// decisions come back as versioned crosswalk overrides, never silent edits.
//
// Rule sources: db/seeds/vocab/boundary_rules.json (BR-3 as STRENGTHENED,
// BR-3b, BR-4, BR-5 + P2 addendum, BR-10) per taxonomy-v1.2-proposal.md
// P1–P4 (APPROVED — recorded in taxonomy-v1.1-amendments.md §I), on top of
// the v1.1 amendments (§D; §F item 37: cause is REQUIRED-if-stated on F10).
//
// v1.2 rule map (v12_rule_ref values):
//   P1      firmness {definitive|qualified|soft} on F10 end-language; soft
//           end-language = discussions_paused[firmness=soft] ("petered out");
//           reengagement_timeline captured on pauses where stated.
//   P1/BR-3b party_withdrew_from_process gated on deal-level formal-process
//           evidence; without it the utterance routes by firmness.
//   P2      statement_subject (multi) on public_statement_issued; report_kind
//           on media_report_published; catalyst_event_occurred co-emission
//           suggested where the subject is itself a corporate event.
//   P3      process_scope=divestiture tagged on sub-business-sale language.
//   P4      board resolution to take no action = board_determination_made
//           [valence=take_no_action], preferred over discussions_paused.
//
// v1.3 rule map (mapping-v1.3.0; v13_rule_ref values R1–R5, RULES over
// ALREADY-SIGNED action types only — no vocabulary additions):
//   R1  written-counterproposal upgrade: delivered/sent/made a (written)
//       counterproposal / term sheet / letter-outlining-a-proposal during a
//       contact -> counterproposal_made (written instrument per BR-1 -> high;
//       oral conveyance of a board-authorized counter -> medium);
//       "submitted a revised proposal/indication" as the party's own paper ->
//       ioi_submitted[revision=revised] (BR-1/BR-8 written-instrument rule).
//   R2  response conveyance (advisor-as-mouthpiece): conveyed/informed/
//       communicated the Board's response/feedback/determination, "the
//       proposal was insufficient", "would not ...", "would review and
//       revert" -> proposal_response_given with response_valence inferred
//       {counter|reject|defer|decline_to_respond|accept} and on_behalf_of
//       noted in proposed_attrs; a valence cue -> high, a bare
//       board-response noun without valence -> medium. Board-INTERNAL
//       resolutions stay board_determination_made per BR-3/P4 (the
//       process_paused router owns those).
//   R3  superior-proposal notices: "provided notice ... Superior (Company)
//       Proposal ... notice period" -> superior_proposal_notice_given
//       [context=topping].
//   R4  process deadlines: "final bids due by ...", "submit (revised)
//       proposals by ..." -> deadline_imposed with deadline_date extracted
//       into proposed_attrs where stated.
//   R5  affirmative info-sharing: diligence request list ->
//       diligence_request_issued; management presentation / diligence session
//       -> diligence_session_held; provided/delivered/shared projections ->
//       projections_delivered; shared data / delivered responsive materials
//       -> diligence_access_granted[scope].
//   v13_pending_vocab: v1.3-analysis items 6–8 need owner-approved vocabulary
//       additions and are NOT implemented; affected rows keep their v1.2
//       proposal as-is, with a note naming what they await:
//         item 6 process_update_given        (process-status / competing-
//                                             offer-receipt conveyed to a bidder)
//         item 7 consortium_permission_conveyed (club-deal / partnering
//                                             permission granted, denied or
//                                             structured)
//         item 8 financing_support_provided  (target-side support of a
//                                             bidder's financing beyond
//                                             financing_introduction_facilitated)

'use strict';

const { sanitizeQuote } = require('./lineage');

// ---- cause detection (amendments §F item 37; registry dimension 'cause') ----
const CAUSE_RULES = [
  { key: 'price_disagreement', re: /inability to agree on price|disagree(?:ment)? (?:on|over|as to) (?:price|valuation)|gap (?:in|on) (?:price|valuation)|price expectations/i },
  { key: 'market_volatility', re: /market volatility|volatilit|market conditions|macroeconomic/i },
  { key: 'financing', re: /financing|funding|did not have the financ/i },
  { key: 'regulatory', re: /regulatory|antitrust|FTC|DOJ|HSR/i },
  { key: 'timeline', re: /timeline|timing|schedule|due to (?:the )?time/i },
];

function detectCause(text) {
  for (const c of CAUSE_RULES) if (c.re.test(text)) return c.key;
  return null;
}

// ---- v1.2 P1: firmness lexicons --------------------------------------------
// Definitive we're-done language: the only route into discussions_terminated
// under BR-3 as strengthened.
const DEFINITIVE_END_RE = /terminat\w*|ceas\w+|\bend(?:ed|ing)?\b\s+(?:the\s+|all\s+)?(?:negotiations|discussions|talks)|would not be (?:continuing|proceeding)|determined not to proceed|no longer (?:interested|wished|willing|pursu|participat)|stopp(?:ed|ing) (?:further|all)|refus\w+ to (?:continue|proceed|engage)|would not (?:pursue|proceed with) (?:the|a|any)/i;

// Deferral qualifiers: qualified firmness.
const QUALIFIED_DEFERRAL_RE = /at (?:that|this|the) time|for the time being|\buntil\b|defer\w*|postpon\w*|suspend\w*|put .{0,20}on hold|\bon hold\b|tabl(?:e|ed|ing)|paus\w*|did not intend to (?:submit|make|pursue)/i;

// Soft-fade language: firmness=soft — Ben's "discussions petered out".
const SOFT_FADE_RE = /petered out|unlikely to (?:move forward|proceed|pursue|engage)|(?:discussions|talks|conversations|negotiations) (?:lapsed|faded|tapered|trailed off|did not (?:progress|advance|continue))|did not (?:respond|revert|hear back|follow up)|no (?:further|subsequent) (?:contact|discussions|communications) (?:occurred|took place|followed)|lost interest|interest (?:waned|cooled)|no transaction (?:ultimately |eventually )?resulted|nothing (?:ultimately |eventually )?came of|(?:ultimately|eventually) did not (?:result|materialize)/i;

// Hard terminate verbs that survive a deferral qualifier in the same
// utterance; softer not-proceed verbs ('determined not to proceed ... at that
// time ... discussions would need to be paused') do not.
const HARD_TERMINATE_RE = /terminat\w*|ceas\w+|\bend(?:ed|ing)?\b\s+(?:the\s+|all\s+)?(?:negotiations|discussions|talks)/i;

/**
 * v1.2 P1 firmness detection over end-language. Soft-fade wins (a fade is
 * never a definitive stop); a deferral qualifier downgrades otherwise-
 * definitive verbs to qualified unless a hard terminate verb is present.
 */
function detectFirmness(text) {
  if (SOFT_FADE_RE.test(text)) return 'soft';
  if (QUALIFIED_DEFERRAL_RE.test(text) && !HARD_TERMINATE_RE.test(text)) return 'qualified';
  if (DEFINITIVE_END_RE.test(text)) return 'definitive';
  if (QUALIFIED_DEFERRAL_RE.test(text)) return 'qualified';
  return null;
}

// v1.2 P1: stated re-engagement timeline/condition on pauses ("until ...").
function detectReengagementTimeline(text) {
  const m = text.match(/\buntil\b\s+([^.;]{3,160})/i);
  return m ? `until ${m[1].trim()}` : null;
}

// ---- v1.2 P4: board-resolution detection -----------------------------------
// A board DECIDING (internal resolution) to stand down, vs a party
// communicating a stop to the counterparty.
const BOARD_RESOLUTION_RE = /\b(?:board|committee)\b[^.]{0,60}\b(?:decided|determined|resolved|elected)\b[^.]{0,80}\b(?:suspend|not to pursue|take no (?:further )?action|discontinue|cease|pause|defer|not to proceed|forgo)|\b(?:board|committee)\b[^.]{0,80}(?:no need (?:for \w+ )?to respond|take no (?:further )?action)/i;

// ---- v1.2 P1/BR-3b: formal-process evidence (deal-level) --------------------
// Evidence that an ACTUAL formal process is running in this deal: process
// letter, bid rounds, bid procedures, a named strategic/sale process.
const FORMAL_PROCESS_RE = /process letter|bid procedures|strategic (?:alternatives? )?process|sale process|formal (?:sale )?process|\bround (?:1|2|one|two)\b|first[- ]round|second[- ]round|final bids?|round \d indication/i;

/**
 * BR-3b gate input: true when any verbatim span in the same deal's rows
 * evidences a formal process. Pure text check — deal_facts.formal_process is
 * the DB-side flag this mirrors.
 */
function dealHasFormalProcess(quotes) {
  return (quotes || []).some((q) => FORMAL_PROCESS_RE.test(q || ''));
}

// ---- v1.2 P3: divestiture / sub-business scope ------------------------------
const DIVESTITURE_SCOPE_RE = /\bsub[- ]?business\b|\bdivest\w*|\bcarve[- ]?outs?\b|process to sell (?:the |its )?[\w&’']+(?: [\w&’']+){0,3} ?(?:business|division|segment|unit)\b|sale of (?:the |its )(?:company['’]s )?[\w&]+(?: [\w&]+){0,3} (?:business|division|segment|unit)\b|\b(?:business|division|segment|unit) (?:sale )?process\b/i;

function detectProcessScope(text) {
  return DIVESTITURE_SCOPE_RE.test(text) ? 'divestiture' : null;
}

// ---- v1.2 P2: statement_subject (multi) + catalyst co-emission --------------
const STATEMENT_SUBJECT_RULES = [
  { key: 'earnings', re: /\bearnings\b|quarterly (?:results|report)|financial results|results for the (?:first|second|third|fourth) quarter|full[- ]year results/i },
  { key: 'financing', re: /(?:notes|equity|debt|securities) offering|private placement|financing (?:round|transaction|raised)|capital raise|raised \$|public offering|(?:common )?(?:stock|shares?) offering|credit (?:facility|agreement) entered/i },
  { key: 'clinical_results', re: /clinical (?:data|results|trial)|topline (?:data|results)|\bphase (?:1|2|3|i{1,3}b?)\b|trial (?:results|data)|study (?:results|data)|drug (?:results|data|candidate results)/i },
  { key: 'strategic_review_launched', re: /(?:launch|initiat|commenc|begin|announc)\w*[^.]{0,60}(?:strategic review|review of strategic alternatives|exploration of strategic alternatives)|exploring strategic alternatives/i },
  { key: 'strategic_review_concluded_no_deal', re: /conclud\w+[^.]{0,60}(?:strategic review|strategic process|review of strategic alternatives)|(?:strategic review|strategic process)[^.]{0,40}(?:concluded|terminated|ended)(?:[^.]{0,40}without)?/i },
  { key: 'director_nomination_window', re: /nomination (?:window|deadline|period)|deadline (?:for|to) nominat\w+|notice of nomination/i },
  { key: 'board_election', re: /election of directors|board election|annual meeting[^.]{0,60}(?:election|directors)|proxy contest|elected to (?:our|the) [Bb]oard|directors? (?:were|was) elected/i },
  { key: 'deal_rumor_response', re: /in response to (?:recent )?(?:press|media|market) (?:reports?|speculation|rumors?)|does not comment on[^.]{0,40}rumors|respon\w+ to (?:the )?(?:article|report|speculation)|confirm\w+ (?:that it had|receipt of)[^.]{0,40}(?:proposal|approach)/i },
  { key: 'process_update', re: /update (?:on|regarding) (?:the |its )?(?:strategic |sale )?process|process update/i },
];

// statement_subject -> catalyst_kind for the P2 co-emission suggestion.
const SUBJECT_CATALYST_MAP = {
  earnings: 'earnings',
  financing: 'financing',
  clinical_results: 'clinical_data',
  board_election: 'board_election',
  director_nomination_window: 'nomination_window',
};

function detectStatementSubjects(text) {
  const subjects = [];
  for (const s of STATEMENT_SUBJECT_RULES) if (s.re.test(text)) subjects.push(s.key);
  return subjects;
}

/**
 * v1.2 P2: where a statement's subject is itself a process-relevant corporate
 * event, suggest the catalyst_event_occurred co-emission for that row.
 */
function suggestCatalyst(subjects) {
  const kinds = subjects.map((s) => SUBJECT_CATALYST_MAP[s]).filter(Boolean);
  if (!kinds.length) return null;
  return { action_type: 'catalyst_event_occurred', catalyst_kind: kinds.length === 1 ? kinds[0] : kinds };
}

// ---- v1.2 P2: report_kind on media_report_published -------------------------
function detectReportKind(text) {
  if (/according to people familiar|details? of the (?:process|negotiations|talks)|specific terms|process detail/i.test(text)) return 'process_detail';
  if (/rumou?rs?|speculat|possible (?:sale|takeover|merger|acquisition)|exploring a (?:sale|strategic)|in talks|takeover (?:interest|approach)|approach\w* (?:by|from)|potential (?:sale|acquisition|deal)/i.test(text)) return 'deal_rumor';
  return 'other';
}

// ---- BR-3 (strengthened) + BR-3b + P4: process_paused router ---------------
// ctx.formal_process: BR-3b gate, computed per deal via dealHasFormalProcess.
function prelabelProcessPaused(text, ctx = {}) {
  const cause = detectCause(text);
  const base = cause ? { cause } : {};

  // P4 first: a board RESOLVING to take no action is a board determination,
  // not a communicated pause.
  if (BOARD_RESOLUTION_RE.test(text)) {
    return {
      proposed_action_type: 'board_determination_made',
      proposed_attrs: { valence: 'take_no_action', ...base },
      rule_ref: 'BR-3',
      v12_rule_ref: 'P4',
      confidence: 'high',
    };
  }

  // A proposal/bid/offer being pulled = bid_withdrawn (not an F10 type; no
  // firmness required).
  if (/withdr\w+ (?:its|his|her|their|the) (?:proposal|bid|offer|indication)|(?:proposal|bid|offer) (?:was|had been) withdrawn|would not be (?:continuing|proceeding) .{0,40}(?:proposal|bid|offer)/i.test(text)) {
    return { proposed_action_type: 'bid_withdrawn', proposed_attrs: base, rule_ref: 'BR-3', v12_rule_ref: null, confidence: 'high' };
  }

  // Exit-the-process language: BR-3b gates on formal-process evidence.
  if (/withdr\w+ from (?:the\s+)?(?:\w+\s+){0,2}process|exit\w* (?:the\s+)?(?:\w+\s+){0,2}process|no longer (?:interested in |wished to )?(?:participat|pursu)|declin\w+ to (?:continue|proceed|participate)|(?:did|does) not wish to (?:continue|participate|proceed)|no longer wish\w* to (?:continue|participate|proceed)|would not be continuing (?:in\s+)?(?:the\s+)?(?:discussions|process)/i.test(text)) {
    if (ctx.formal_process) {
      const attrs = { firmness: 'definitive', ...base };
      const scope = detectProcessScope(text);
      if (scope) attrs.process_scope = scope;
      return { proposed_action_type: 'party_withdrew_from_process', proposed_attrs: attrs, rule_ref: 'BR-3b', v12_rule_ref: 'P1/BR-3b', confidence: 'high' };
    }
    // No formal process on record: route by firmness (BR-3b fallback).
    const f = detectFirmness(text) || 'definitive';
    return f === 'definitive'
      ? { proposed_action_type: 'discussions_terminated', proposed_attrs: { firmness: 'definitive', ...base }, rule_ref: 'BR-3b', v12_rule_ref: 'P1/BR-3b', confidence: 'high' }
      : { proposed_action_type: 'discussions_paused', proposed_attrs: { firmness: f, ...base }, rule_ref: 'BR-3b', v12_rule_ref: 'P1/BR-3b', confidence: 'high' };
  }

  // BR-3 strengthened: route by firmness of the end-language.
  const firmness = detectFirmness(text);
  if (firmness === 'soft') {
    // Ben's "discussions petered out".
    return { proposed_action_type: 'discussions_paused', proposed_attrs: { firmness: 'soft', ...base }, rule_ref: 'BR-3', v12_rule_ref: 'P1', confidence: 'high' };
  }
  if (firmness === 'definitive') {
    return { proposed_action_type: 'discussions_terminated', proposed_attrs: { firmness: 'definitive', ...base }, rule_ref: 'BR-3', v12_rule_ref: 'P1', confidence: 'high' };
  }
  if (firmness === 'qualified') {
    const attrs = { firmness: 'qualified', ...base };
    const timeline = detectReengagementTimeline(text);
    if (timeline) attrs.reengagement_timeline = timeline;
    return { proposed_action_type: 'discussions_paused', proposed_attrs: attrs, rule_ref: 'BR-3', v12_rule_ref: 'P1', confidence: 'high' };
  }
  // No end-language lexicon hit: default to a soft pause at low confidence
  // (firmness stays REQUIRED, so the least-committal value is proposed).
  return { proposed_action_type: 'discussions_paused', proposed_attrs: { firmness: 'soft', ...base }, rule_ref: 'BR-3', v12_rule_ref: 'P1', confidence: 'low' };
}

// ---- v1.3 pending-vocab detection (items 6–8; NOT implemented as rules) -----
// These clusters need owner-approved vocabulary additions. Rows matching one
// keep their v1.2 proposal AS-IS (no v1.3 rule fires) and carry a
// v13_pending_vocab note naming what they await.
const PENDING_VOCAB_RULES = [
  {
    item: 6,
    awaiting: 'process_update_given',
    re: /notif\w+[^.]{0,60}of the receipt of|an offer to acquire[^.]{0,60}had been received|received another proposal|update on (?:the |its |our )?(?:Company['’]s )?ongoing process|Process Update|considering potential alternative transactions|considering different strategic alternatives|multiple parties had expressed interest|sharing the same business information/i,
    note: 'v1.3 analysis item 6: target-side conveyance of process status or competing-offer receipt to a bidder; awaits owner-approved action type process_update_given.',
  },
  {
    item: 7,
    awaiting: 'consortium_permission_conveyed',
    re: /bidding partnership|permit\w*[^.]{0,60}to partner\b|possibility of partnering|request to (?:share certain information|work with)|conveyed this approval/i,
    note: 'v1.3 analysis item 7: club-deal / bidder-partnering permission granted, denied or structured; awaits owner-approved action type consortium_permission_conveyed.',
  },
  {
    item: 8,
    awaiting: 'financing_support_provided',
    re: /alternative sources of financing|efforts to secure (?:the )?financing|equityholders regarding additional equity investment/i,
    note: 'v1.3 analysis item 8: target-side support of a bidder’s financing beyond financing_introduction_facilitated; awaits owner-approved action type financing_support_provided.',
  },
];

function detectPendingVocab(text) {
  for (const p of PENDING_VOCAB_RULES) {
    if (p.re.test(text)) return { item: p.item, awaiting: p.awaiting, note: p.note };
  }
  return null;
}

// ---- v1.3 R1: written-counterproposal upgrade -------------------------------
// Written instrument (BR-1) -> high; oral conveyance of a board-authorized
// counter -> medium.
const R1_COUNTERPROPOSAL_RE = /(?:delivered|sent|made|submitted|convey\w+|communicat\w+)[^.]{0,80}counter-?proposal|counter-?proposal to (?:Mr\.|Ms\.|Dr\.|representatives)|the [“"][^”"]{0,60}Counter-?proposal[”"]|(?:sent|delivered|provided)[^.]{0,140}term sheet|letter outlining a proposal/i;
const R1_WRITTEN_RE = /written counter-?proposal|term sheet|letter outlining a proposal|delivered a [“"]?(?:written|revised)/i;
const R1_IOI_REVISED_RE = /submitted (?:a|an|its) (?:updated |further )?revised (?:proposal|indication|offer|bid|IOI)/i;

// ---- v1.3 R3: superior-proposal notice --------------------------------------
// "Super Company Proposal" (sic) appears verbatim in one proxy — keep it.
const R3_SP_NOTICE_RE = /provided notice[^.]{0,140}(?:Superior|Super) (?:Company )?Proposal|(?:Superior|Super) (?:Company )?Proposal[^.]{0,100}notice period/i;

// ---- v1.3 R4: process deadlines ---------------------------------------------
const R4_DEADLINE_RE = /(?:final bids?|revised proposals?|proposals?|bids?|offers?)[^.]{0,50}(?:would be |were |are )?due (?:by|on|no later than)|submit (?:a |their |its )?(?:revised |final |updated )?(?:proposals?|bids?|offers?) (?:by|no later than)|provide a proposal for[^.]{0,80}? by [A-Z][a-z]+ \d|process letter[^.]{0,80}deadline/i;

function detectDeadlineDate(text) {
  const m = text.match(/(?:by|on|no later than)\s+([A-Z][a-z]+ \d{1,2}, \d{4})/);
  return m ? m[1] : null;
}

// ---- v1.3 R5: affirmative info-sharing lexicons -----------------------------
const R5_REQUEST_RE = /(?:due )?diligence request list|request\w*[^.]{0,40}reverse diligence information|delivered the diligence request/i;
const R5_PROJECTIONS_RE = /(?:provided|delivered|shared|furnished)[^.]{0,60}projections/i;
const R5_SESSION_RE = /management presentation|(?:due )?diligence (?:call|session)s? (?:was |were )?held|held a (?:due )?diligence (?:call|session)/i;
// Windows use `.` (not [^.]) — honorifics ("Mr.") sit inside these spans.
const R5_SHARED_RE = /shared[^.]{0,60}(?:data|information|materials)|(?:delivered|provided).{0,80}materials responsive to|provided the requested.{0,40}information|provided.{0,60}with (?:limited |certain |updated )?(?:additional )?(?:non-?public |nonpublic )?(?:information|materials)|update on preliminary interim data/i;

function detectSharedScope(text) {
  if (/limited|certain/i.test(text)) return 'limited';
  if (/responsive to|requested|specific|clinical data|interim data/i.test(text)) return 'specific_items';
  if (/full access|fully open/i.test(text)) return 'full';
  return null;
}

// ---- v1.3 R2: response conveyance (advisor-as-mouthpiece) -------------------
const R2_CONVEY_RE = /\binform\w*|\bnotif\w*|\bconvey\w*|\bcommunicat\w*|\bappris\w*|\brelay\w*|\breiterat\w*|\brespond\w*|\bencourag\w+|\bnoted to\b|provided the feedback|let (?:him|her|them) know/i;

// Valence cues in precedence order (counter > reject > defer >
// decline_to_respond > accept): a counter-invitation is more informative than
// the rejection it rides on. Inbound bidder declines ("not interested in
// acquiring/submitting") are deliberately NOT cued — interest_declined_at_
// outreach territory, outside the v1.3 rule set.
const R2_VALENCE_RULES = [
  { valence: 'counter', re: /improved? (?:proposal|offer)|improve\w* (?:its|the|their) (?:proposal|offer|terms|financial terms)|need to (?:move|improve|increase)|move substantially higher|may consider a higher offer|best and final|obtain any improvement|encourag\w+[^.]{0,50}to improve/i },
  { valence: 'reject', re: /insufficient|inadequate|not sufficient|undervalue|did not meet[^.]{0,40}expectations|not an adequate basis|not interested in discussing|would not (?:accept|be willing)|not willing to pursue|was not at a level|did not reflect a sufficient|terminat\w+ (?:further )?discussions/i },
  { valence: 'defer', re: /would review[^.]{0,80}revert|revert in due course|was considering the|considering the [A-Z][\w ]{0,40}[Pp]roposal/ },
  { valence: 'decline_to_respond', re: /declin\w+ to respond|would not be responding|no need (?:for \w+ )?to respond/i },
  { valence: 'accept', re: /proceed with discussions|acceptance of|prepared to continue discussions/i },
];

function detectResponseValence(text) {
  for (const v of R2_VALENCE_RULES) if (v.re.test(text)) return v.valence;
  return null;
}

// Bare board-response noun (no valence stated) — enough for a medium R2 fire.
const R2_RESPONSE_NOUN_RE = /(?:board|committee)(?:['’]s)?[^.]{0,40}\b(?:response|feedback|determination|conclusion|decision|message)\b|response of the [\w ]{0,30}board|convey\w* (?:th(?:e|is|ese)|its) (?:response|feedback|messages?|decision|determination|conclusion)|provided the feedback|inform\w*[^.]{0,40}of th(?:e|is|eir) (?:decision|determination)/i;

// on_behalf_of (free-text note attr, like reengagement_timeline): the
// principal whose response the mouthpiece conveys, when direction/behalf
// framing is present.
const R2_BEHALF_FRAME_RE = /direct\w+|instruct\w+|authoriz\w+|on behalf of|upon instruction|['’]s (?:response|feedback|determination|conclusion|decision|message)|response of the/i;

function detectOnBehalfOf(text) {
  if (!R2_BEHALF_FRAME_RE.test(text)) return null;
  if (/committee/i.test(text)) return 'committee';
  if (/\bboard\b/i.test(text)) return 'board';
  if (/management/i.test(text)) return 'management';
  return null;
}

/**
 * v1.3 decisive pre-pass over outreach_by_target rows (rules R1–R5). Returns
 * null when no v1.3 rule fires; the caller falls through to the v1.2 flow.
 * Never called on rows matched by detectPendingVocab (items 6–8 stay as-is).
 */
function prelabelOutreachV13(text) {
  // R3: superior-proposal notice (most specific).
  if (R3_SP_NOTICE_RE.test(text)) {
    return { proposed_action_type: 'superior_proposal_notice_given', proposed_attrs: { context: 'topping' }, rule_ref: 'BR-10', v12_rule_ref: null, v13_rule_ref: 'R3', confidence: 'high' };
  }
  // R5: diligence request list / reverse-diligence information request.
  if (R5_REQUEST_RE.test(text)) {
    return { proposed_action_type: 'diligence_request_issued', proposed_attrs: {}, rule_ref: 'BR-4', v12_rule_ref: null, v13_rule_ref: 'R5', confidence: 'high' };
  }
  // R5: projections delivered.
  if (R5_PROJECTIONS_RE.test(text)) {
    return { proposed_action_type: 'projections_delivered', proposed_attrs: {}, rule_ref: 'BR-4', v12_rule_ref: null, v13_rule_ref: 'R5', confidence: 'high' };
  }
  // R5: management presentation / diligence session held.
  if (R5_SESSION_RE.test(text)) {
    return { proposed_action_type: 'diligence_session_held', proposed_attrs: {}, rule_ref: 'BR-4', v12_rule_ref: null, v13_rule_ref: 'R5', confidence: 'high' };
  }
  // R5: affirmative sharing of data/materials -> access granted.
  if (R5_SHARED_RE.test(text)) {
    const scope = detectSharedScope(text);
    return {
      proposed_action_type: 'diligence_access_granted',
      proposed_attrs: scope ? { scope } : {},
      rule_ref: 'BR-4',
      v12_rule_ref: null,
      v13_rule_ref: 'R5',
      // The interim-data-update pattern rides a long board-narrative span;
      // decisive but reviewed at medium.
      confidence: /update on preliminary interim data/i.test(text) ? 'medium' : 'high',
    };
  }
  // R4: process deadline (before R1 — "should submit a revised proposal by
  // May 20" is a deadline, not a submission).
  if (R4_DEADLINE_RE.test(text)) {
    const date = detectDeadlineDate(text);
    return { proposed_action_type: 'deadline_imposed', proposed_attrs: date ? { deadline_date: date } : {}, rule_ref: 'BR-10', v12_rule_ref: null, v13_rule_ref: 'R4', confidence: 'high' };
  }
  // R1: written counterproposal / term sheet / own revised paper.
  if (R1_IOI_REVISED_RE.test(text)) {
    return { proposed_action_type: 'ioi_submitted', proposed_attrs: { revision: 'revised' }, rule_ref: 'BR-1', v12_rule_ref: null, v13_rule_ref: 'R1', confidence: 'high' };
  }
  if (R1_COUNTERPROPOSAL_RE.test(text)) {
    return { proposed_action_type: 'counterproposal_made', proposed_attrs: {}, rule_ref: 'BR-1', v12_rule_ref: null, v13_rule_ref: 'R1', confidence: R1_WRITTEN_RE.test(text) ? 'high' : 'medium' };
  }
  // R2: response conveyance. A valence cue -> high (medium without a
  // conveyance verb, e.g. mid-sentence fragments); a bare board-response noun
  // -> medium.
  const valence = detectResponseValence(text);
  const hasVerb = R2_CONVEY_RE.test(text);
  const noun = R2_RESPONSE_NOUN_RE.test(text);
  if ((valence && (hasVerb || noun)) || (hasVerb && noun)) {
    const attrs = {};
    if (valence) attrs.response_valence = valence;
    const behalf = detectOnBehalfOf(text);
    if (behalf) attrs.on_behalf_of = behalf;
    return {
      proposed_action_type: 'proposal_response_given',
      proposed_attrs: attrs,
      rule_ref: 'BR-10',
      v12_rule_ref: null,
      v13_rule_ref: 'R2',
      confidence: valence && hasVerb ? 'high' : 'medium',
    };
  }
  if (valence) {
    // Valence content with neither conveyance verb nor response noun — a
    // fragment; still decisively response-shaped, at medium.
    const attrs = { response_valence: valence };
    const behalf = detectOnBehalfOf(text);
    if (behalf) attrs.on_behalf_of = behalf;
    return { proposed_action_type: 'proposal_response_given', proposed_attrs: attrs, rule_ref: 'BR-10', v12_rule_ref: null, v13_rule_ref: 'R2', confidence: 'medium' };
  }
  return null;
}

// ---- BR-4/BR-10 (+P3) + v1.3 R1–R5: outreach_by_target ---------------------
function prelabelOutreachByTarget(text) {
  const scope_tag = detectProcessScope(text); // P3
  const withScope = (r) => {
    if (scope_tag) {
      r.proposed_attrs = { ...r.proposed_attrs, process_scope: scope_tag };
      r.v12_rule_ref = r.v12_rule_ref ? `${r.v12_rule_ref}+P3` : 'P3';
      // The scope tag resolves the "which process" ambiguity for the row.
      if (r.confidence === 'low') r.confidence = 'medium';
    }
    return r;
  };

  // v1.3: pending-vocab clusters (items 6–8) are never carved by a rule —
  // the row keeps its v1.2 proposal AS-IS plus a v13_pending_vocab note.
  const pending = detectPendingVocab(text);
  if (!pending) {
    const v13 = prelabelOutreachV13(text);
    if (v13) return withScope(v13);
  }
  const attachPending = (r) => {
    if (pending) r.v13_pending_vocab = pending;
    return r;
  };
  return attachPending(prelabelOutreachV12(text, withScope));
}

// The v1.2 flow, unchanged — the v1.3 layer above falls through to it.
function prelabelOutreachV12(text, withScope) {
  // Information-access transfer is a diligence-family action, never outreach
  // (BR-4 as revised, amendments item 25). scope per the revised rule.
  if (/data\s?room|virtual data room|\bVDR\b|diligence materials|due diligence (?:access|materials|information)|granted .{0,40}access|provided access to|access to (?:certain|its|the) (?:non-?public )?(?:information|materials|documents)/i.test(text)) {
    const scope = /full access|fully? open/i.test(text)
      ? 'full'
      : /certain|limited|specific/i.test(text)
        ? 'limited'
        : null;
    return withScope({
      proposed_action_type: 'diligence_access_granted',
      proposed_attrs: scope ? { scope } : {},
      rule_ref: 'BR-4',
      v12_rule_ref: null,
      confidence: 'high',
    });
  }
  // Formal process letter.
  if (/process letter/i.test(text)) {
    return withScope({ proposed_action_type: 'process_letter_issued', proposed_attrs: {}, rule_ref: 'BR-4', v12_rule_ref: null, confidence: 'high' });
  }
  // Canvass of multiple parties = market check (amendments §B item 12).
  if (/contact\w* (?:\d+|several|numerous|various|other potential|a number of)|reached out to (?:\d+|several|numerous|various|four|five|six)|solicit\w* (?:interest|indications) from|canvass\w*|market check|(?:conducted|initiated|began|commenced) (?:broad )?outreach|outreach to (?:\d+|[a-z]+teen|several|numerous|various|multiple|potential|prospective|strategic|financial)|potential (?:\w+ ){0,3}(?:counterparties|bidders|acquirers|buyers)/i.test(text)) {
    const hard = /process letter|formal|solicit/i.test(text);
    return withScope({
      proposed_action_type: 'market_check_outreach_made',
      proposed_attrs: { check_type: hard ? 'hard' : 'soft' },
      rule_ref: 'BR-4',
      v12_rule_ref: null,
      confidence: 'medium',
    });
  }
  // Default: a plain (re-)approach by the target side.
  const re = /re-?engag|re-?approach|re-?open|resum/i.test(text);
  return withScope({
    proposed_action_type: 'approach_made',
    proposed_attrs: re ? { first_contact: 'false' } : {},
    rule_ref: 'BR-10',
    v12_rule_ref: null,
    confidence: re ? 'medium' : 'low',
  });
}

// ---- BR-5 (+P2): announcement ----------------------------------------------
const PRESS_ORG_RE = /\b(?:Bloomberg|Reuters|The Wall Street Journal|WSJ|Financial Times|CNBC|Dealreporter|DealReporter|Axios|New York Times|Betaville)\b/;

function prelabelAnnouncement(text) {
  // Press / third-party report without party authorization.
  if (PRESS_ORG_RE.test(text) || /media (?:report|outlet)|press report|news (?:article|report)|published an article|it was reported|was reported (?:by|in)|rumors?/i.test(text)) {
    const named = PRESS_ORG_RE.test(text) || /published an article/i.test(text);
    return {
      proposed_action_type: 'media_report_published',
      proposed_attrs: { publicity: 'public', report_kind: detectReportKind(text) },
      rule_ref: 'BR-5',
      v12_rule_ref: 'P2',
      confidence: named ? 'high' : 'medium',
    };
  }
  // Deal-party release announcing the transaction itself — transaction_announced
  // stays FIRST-CLASS (v1.2 §I; not a public_statement subtype).
  if (/announc\w+ (?:the(?:ir)?\s+)?(?:execution|signing) of|announc\w+ (?:the(?:ir)?\s+)?entry into|announc\w+ the (?:proposed\s+)?(?:merger|transaction|acquisition|deal)|joint(?:ly)? (?:issued|announced)|joint press release announcing|press release announcing (?:the(?:ir)?\s+)?(?:proposed\s+)?(?:merger|transaction|acquisition|entry|execution)/i.test(text)) {
    return { proposed_action_type: 'transaction_announced', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', v12_rule_ref: null, confidence: 'high' };
  }
  // P2: a party release with a detected statement_subject.
  const subjects = detectStatementSubjects(text);
  if (subjects.length) {
    return {
      proposed_action_type: 'public_statement_issued',
      proposed_attrs: { publicity: 'public', statement_subject: subjects },
      catalyst_suggestion: suggestCatalyst(subjects),
      rule_ref: 'BR-5',
      v12_rule_ref: 'P2',
      confidence: 'high',
    };
  }
  // Other party statements (responses to rumors, intention statements, ...).
  if (/press release|public(?:ly)? (?:stated|announced|confirmed|disclosed)|issued a statement|does not intend to/i.test(text)) {
    return { proposed_action_type: 'public_statement_issued', proposed_attrs: { publicity: 'public', statement_subject: ['other'] }, rule_ref: 'BR-5', v12_rule_ref: 'P2', confidence: 'medium' };
  }
  return { proposed_action_type: 'transaction_announced', proposed_attrs: { publicity: 'public' }, rule_ref: 'BR-5', v12_rule_ref: null, confidence: 'low' };
}

const PRELABELERS = {
  process_paused: prelabelProcessPaused,
  outreach_by_target: prelabelOutreachByTarget,
  announcement: prelabelAnnouncement,
};

/**
 * Pre-label one adjudication-type row. Returns null for non-adjudication
 * types. `occ` needs {event_type, verbatim_span}; `ctx` optionally carries
 * {formal_process} (BR-3b gate, deal-level).
 */
function prelabelOccurrence(occ, ctx = {}) {
  const fn = PRELABELERS[occ.event_type];
  if (!fn) return null;
  const quote = sanitizeQuote(occ.verbatim_span || '');
  const p = fn(quote, ctx);
  if (!('catalyst_suggestion' in p)) p.catalyst_suggestion = null;
  if (!('v12_rule_ref' in p)) p.v12_rule_ref = null;
  if (!('v13_rule_ref' in p)) p.v13_rule_ref = null;
  if (!('v13_pending_vocab' in p)) p.v13_pending_vocab = null;
  return { ...p, quote };
}

/**
 * Build the step-7 review artifact rows (v1.1-shape helper, kept for the v1
 * artifact and existing tests). `occurrences` rows need {id, deal_id,
 * event_type, date_start, verbatim_span}.
 */
function buildAdjudicationList(occurrences) {
  const rows = [];
  const byDeal = new Map();
  for (const occ of occurrences) {
    if (!byDeal.has(occ.deal_id)) byDeal.set(occ.deal_id, []);
    byDeal.get(occ.deal_id).push(occ.verbatim_span || '');
  }
  for (const occ of occurrences) {
    const p = prelabelOccurrence(occ, { formal_process: dealHasFormalProcess(byDeal.get(occ.deal_id)) });
    if (!p) continue;
    rows.push({
      occurrence_id: occ.id,
      deal: occ.deal_id,
      date: occ.date_start || null,
      old_event_type: occ.event_type,
      quote: p.quote,
      proposed_action_type: p.proposed_action_type,
      proposed_attrs: p.proposed_attrs,
      catalyst_suggestion: p.catalyst_suggestion,
      rule_ref: p.rule_ref,
      v12_rule_ref: p.v12_rule_ref,
      confidence: p.confidence,
    });
  }
  // Deterministic review order: deal, then date, then id.
  rows.sort(
    (a, b) =>
      a.deal.localeCompare(b.deal) ||
      String(a.date || '9999').localeCompare(String(b.date || '9999')) ||
      String(a.occurrence_id).localeCompare(String(b.occurrence_id))
  );
  return rows;
}

/**
 * v1.2 rerun over the round-1 artifact (roadmap VII.3 step 7, round 2 input).
 * `listRows` are db/crosswalk/adjudication-list.json rows; `overrides` is the
 * parsed db/crosswalk/adjudication-overrides.json. Ben's decided rows are
 * LOCKED — carried as {locked: true, decided_action_type}, never re-proposed —
 * with a non-binding `second_look` note added where the v1.2 rules disagree
 * with the locked decision (suggestion only; the decision stands). The
 * remaining rows are re-proposed under the v1.2 rules with the BR-3b
 * formal-process gate computed per deal from all of that deal's quotes.
 */
function buildAdjudicationListV2(listRows, overrides) {
  const decidedType = new Map();
  for (const id of overrides.accepted_ids || []) decidedType.set(id, null); // accepted = original proposal
  for (const o of overrides.overrides || []) decidedType.set(o.occurrence_id, o.decided_action_type);

  const quotesByDeal = new Map();
  for (const r of listRows) {
    if (!quotesByDeal.has(r.deal)) quotesByDeal.set(r.deal, []);
    quotesByDeal.get(r.deal).push(r.quote);
  }

  const rows = [];
  for (const r of listRows) {
    const ctx = { formal_process: dealHasFormalProcess(quotesByDeal.get(r.deal)) };
    const p = prelabelOccurrence({ event_type: r.old_event_type, verbatim_span: r.quote }, ctx);
    if (decidedType.has(r.occurrence_id)) {
      const decided = decidedType.get(r.occurrence_id) || r.proposed_action_type;
      const row = {
        occurrence_id: r.occurrence_id,
        deal: r.deal,
        date: r.date,
        old_event_type: r.old_event_type,
        quote: r.quote,
        locked: true,
        decided_action_type: decided,
      };
      // P2 catalyst co-emission is orthogonal to the decided type (the event
      // tracked separately, as Ben asked) — carried on locked rows too.
      if (p && p.catalyst_suggestion) row.catalyst_suggestion = p.catalyst_suggestion;
      // Non-binding v1.2 second look on locked rows: note disagreement only,
      // and only when a v1.2 rule actually fired (a low-confidence default is
      // not the rules disagreeing).
      if (p && p.proposed_action_type !== decided && p.confidence !== 'low') {
        row.second_look = {
          suggested_action_type: p.proposed_action_type,
          suggested_attrs: p.proposed_attrs,
          v12_rule_ref: p.v12_rule_ref || p.rule_ref,
          reason: `v1.2 rules (${p.v12_rule_ref || p.rule_ref}) read this utterance as ${p.proposed_action_type} at ${p.confidence} confidence; Ben's decision stands.`,
        };
      }
      rows.push(row);
      continue;
    }
    rows.push({
      occurrence_id: r.occurrence_id,
      deal: r.deal,
      date: r.date,
      old_event_type: r.old_event_type,
      quote: r.quote,
      proposed_action_type: p.proposed_action_type,
      proposed_attrs: p.proposed_attrs,
      catalyst_suggestion: p.catalyst_suggestion,
      rule_ref: p.rule_ref,
      v12_rule_ref: p.v12_rule_ref,
      confidence: p.confidence,
    });
  }
  return rows;
}

/**
 * v1.3 rerun over the v2 artifact (roadmap VII.3 step 7, round 3 input).
 * `v2Rows` are db/crosswalk/adjudication-list-v2.json rows. Locked rows
 * (Ben's 59 round-1 decisions, incl. second_look and catalyst_suggestion
 * fields) are preserved VERBATIM — never re-proposed, never re-annotated.
 * The 116 open rows are re-proposed under the v1.2+v1.3 rules combined, with
 * v13_rule_ref where a v1.3 rule fired and v13_pending_vocab where a row
 * awaits an item-6/7/8 vocabulary addition (kept as-is at its v1.2 result).
 */
function buildAdjudicationListV3(v2Rows) {
  const quotesByDeal = new Map();
  for (const r of v2Rows) {
    if (!quotesByDeal.has(r.deal)) quotesByDeal.set(r.deal, []);
    quotesByDeal.get(r.deal).push(r.quote);
  }
  const rows = [];
  for (const r of v2Rows) {
    if (r.locked) {
      rows.push(JSON.parse(JSON.stringify(r))); // preserved exactly
      continue;
    }
    const ctx = { formal_process: dealHasFormalProcess(quotesByDeal.get(r.deal)) };
    const p = prelabelOccurrence({ event_type: r.old_event_type, verbatim_span: r.quote }, ctx);
    const row = {
      occurrence_id: r.occurrence_id,
      deal: r.deal,
      date: r.date,
      old_event_type: r.old_event_type,
      quote: r.quote,
      proposed_action_type: p.proposed_action_type,
      proposed_attrs: p.proposed_attrs,
      catalyst_suggestion: p.catalyst_suggestion,
      rule_ref: p.rule_ref,
      v12_rule_ref: p.v12_rule_ref,
      confidence: p.confidence,
    };
    if (p.v13_rule_ref) row.v13_rule_ref = p.v13_rule_ref;
    if (p.v13_pending_vocab) row.v13_pending_vocab = p.v13_pending_vocab;
    rows.push(row);
  }
  return rows;
}

module.exports = {
  prelabelOccurrence,
  buildAdjudicationList,
  buildAdjudicationListV2,
  buildAdjudicationListV3,
  detectCause,
  detectFirmness,
  detectReengagementTimeline,
  detectStatementSubjects,
  detectReportKind,
  detectProcessScope,
  dealHasFormalProcess,
  suggestCatalyst,
  detectPendingVocab,
  detectResponseValence,
  detectOnBehalfOf,
  detectDeadlineDate,
  detectSharedScope,
  PRELABELERS,
};
