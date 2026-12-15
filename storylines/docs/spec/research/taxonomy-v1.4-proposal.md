# Taxonomy v1.4 — disposition of Ben's round-3 comments (every comment, explicitly)

2026-07-24. Source: Ben's round-3 adjudication export (16 comments). Status:
PROPOSED for one-tap approval except where marked ALREADY-DESIGNED (those get
verification tasks, not votes).

## Theme 1 — "Capture the content of the response" (4 comments: a2f9bb7d,
a701b61e, d6ad3501, 7882b1a8)

"Do we capture the content of the response as well? We should..!" / "Do we
capture terms of the counterproposal?" / "capture the content of the reply
too" / "we need to pick up what the content of that was from earlier/other
paras".

DISPOSITION — partly ALREADY-DESIGNED, partly new binding rule:
- Terms stated IN the utterance: already captured — positions (term_key +
  value + value_struct) attach to the response/counter action itself. VERIFY
  task: mapping actually attached positions to these 61 newly typed rows
  (spot-check in the G1 data).
- Content that lives in NEIGHBORING paragraphs (the board decision the advisor
  then conveys — his 7882b1a8 and 3322dee4 comments): NEW RULE R-CONTENT —
  every proposal_response_given/counterproposal_made emitted from a conveyance
  utterance gets an `implements` link to the board_determination_made /
  board_authorized_action that produced it (same deal, nearest preceding, same
  thread), so the response's substance is one link away and query results can
  surface both spans together. The step-8 link resolver gains this rule; the
  Phase-3 extractor prompt encodes it.
- No generated summaries — the content is the linked verbatim spans (IV.5:
  no unlabeled prose). The "wait and see" nuance (e4344768) is exactly
  response_valence=defer + the quote itself.

## Theme 2 — Diligence granularity (3 comments: bd54275b, 45a37009, ba4bcbf4)

"Need to be clear about how much diligence access given… track what was given
vs what was asked for" / "I wouldn't say this is ACCESS this is providing
diligence INFO" / "Need a code for saying not enough value but giving
diligence access — it's a common occurrence".

DISPOSITION — three additions [APPROVE]:
1. NEW TYPE `diligence_information_provided` (F6, B): providing specific
   information/materials to a counterparty, distinct from OPENING access
   (diligence_access_granted keeps scope {specific_items|limited|full} for
   genuine access grants). Ben's 45a37009 is the type specimen.
2. Requested-vs-given tracking: diligence_request_issued ↔ the
   access/info action linked responds_to; a partial grant is visible as
   request → info_provided[scope&lt;requested]. Query: "what was asked vs what
   was given" becomes a thread walk. (Link-resolver rule, no new vocab.)
3. NEW CONCEPT `reject_but_engage` [APPROVE]: the common pattern "price
   insufficient BUT here's (limited) diligence" — co-emitted
   proposal_response_given[valence=reject] + diligence_access_granted/
   information_provided linked concurrent_with, from one utterance or
   adjacent ones. Ben's ba4bcbf4 names it; the corpus has it repeatedly
   (Covance information_withheld inverse included).

## Theme 3 — Session kind (bc03fa22)

"I'd track if it is a management presentation… common and often important."

DISPOSITION [APPROVE]: attribute `session_kind {management_presentation |
site_visit | expert_session | negotiation_adjacent | other}` on
diligence_session_held.

## Theme 4 — Deadlines: for WHAT, and co-set with responses (3c00b41c,
ccf75e4b context, c2aeb844)

"Need to track also a deadline for WHAT" / "Deadline also being set [on a
response row]".

DISPOSITION [APPROVE]: attribute `deadline_subject {revised_proposal |
final_bids | ioi | signing | response | exclusivity_expiry | other}` on
deadline_imposed (+deadline_lapsed). CO-EMISSION RULE: an utterance that both
responds and sets a deadline emits both actions linked concurrent_with (the
existing multi-payload discipline, BR-8 family).

## Theme 5 — Stated exit vs. silent no-bid (f01e3e9c)

"I'd track if they affirmatively say they're out or, like here, just don't bid."

DISPOSITION [APPROVE]: attribute `withdrawal_mode {stated | lapsed}` on
party_withdrew_from_process and bid_withdrawn. `lapsed` pairs naturally with
deadline_lapsed via expires links (a no-show at a bid deadline is
withdrawal_mode=lapsed with the deadline as evidence anchor).

## Theme 6 — Guidance vs. counterproposal (27cbc758)

"It's not quite a counterproposal — it's more pronged guidance?"

DISPOSITION — ALREADY IN VOCAB, routing fix: `bid_guidance_given` exists
(his own v1.1 request). Rule update (prelabel + extractor): target-side
steers on price/structure WITHOUT a formal counter instrument route to
bid_guidance_given; formal written/board-directed counters stay
counterproposal_made. His row gets re-flagged for that one-tap change.

## Theme 7 — Evidence-visibility honesty (3322dee4, cb302fe2)

"We can't see here what was said on Aug 8 board" / "we have [only] the very
last bit of language which says it happened."

DISPOSITION — no vocab change; two disciplines affirmed: (a) the R-CONTENT
implements-link makes the unseen board content one hop away where it was
extracted; (b) trailing-confirmation spans are exactly why mentions/retells
exist — the confirmation quote anchors the action, the substantive span links
in. VERIFY task: both his cited rows get correct links after the link
resolver runs.

## Theme 8 — Firmness confirmation (2520fd3a "A soft one….")

v1.2's firmness=soft working as intended. No change.

## Approval ask (one tap covers all)

NEW: diligence_information_provided (type) · reject_but_engage (concept) ·
session_kind, deadline_subject, withdrawal_mode (attributes) · R-CONTENT +
co-emission + guidance-routing rules. Everything else is verification tasks
on already-designed machinery, tracked to the step-8/Phase-3 packets.

## Addendum — context-reasoning pass signals (round 4; strengthens the ask)

Corpus confirmation for the three pending types (16 of the 55 rows):
process_update_given (10 rows — process-status/competing-offer-receipt
conveyances, incl. Metsera notifying Pfizer of the Novo topping proposal),
consortium_permission_conveyed (5 Forest City club-deal rows — plus proposed
attribute `permission_outcome {granted|denied|proposed}`),
financing_support_provided (SecureWorks support campaign).

Additional [APPROVE] items surfaced by reasoning over the residue:
9. `bid_solicited` (F1/F3, B) — target affirmatively urges a party to submit
   an offer ("encouraged X to submit a proposal quickly") — neither guidance
   on terms nor a bare approach (Prometheus Parties W/X).
10. `decline_mode {stated | silent}` attribute on interest_declined_at_outreach
    — narrated silent non-engagement (Dyax Party A) vs affirmative decline
    (pairs with withdrawal_mode, Theme 5).
11. `shareholder_engagement_conducted` (F16, B) — target-initiated
    solicitation of holder/activist feedback (Starboard/Scopia rows); F16 is
    currently disclosure-shaped only.
12. Reverse-direction flag on diligence_request_issued (target→acquirer
    requests; SkyWater/Cooper reverse diligence), term_key addition
    `failed_deal_economic_interest` (Metsera Party 1 50% clause).
