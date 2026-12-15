# Research report: Action schema vs real corpus (agent A)

Corpus: exports/deal-objects.json — 12 deals, 1,327 events (resolver v2.0.0). Covance/LabCorp 121, Kraft/Heinz 84, Dyax/Shire 60, Forest City/Brookfield 215, Cooper/Goodyear 102, Prometheus/Merck 64, Envestnet/Bain 117, SecureWorks 95, Redfin/Rocket 118, Metsera/Pfizer 178, SkyWater/IonQ 95, TopBuild/QXO 78.
DB richer than export: ~45-value event_type enum, char offsets into immutable filing_version_id, 3-part guard (pass 97–98%; failures were citation-construction, "Notably absent: fabricated events"), channel, event_actors.direction (initiator/recipient/both/PRESENT), mention→occurrence resolution (event_references: recap/pluperfect_backstory/cross_reference/duplicate + recapped_in_occurrence_id), agreements(82)/agreement_versions(181), positions ledger (616 rows, 33 term_keys, proposal_group_id, 93.3% attributed), postures (196 rows, 17 types), interests(17)/holdings(16), resolver_flags. Date kinds: stated 932 / contained 283 / interval 75 / unresolved 37 (18 in Metsera).
Classification of 1,327: board-internal 317 (24%); bilateral 713 (54%); durative 41; regulator/court 42; media 3; explicit on-behalf 46; passive 17; ≥3 pseudonymous parties 20.

## Per-deal highlights
- Metsera: ~53% clean bilateral; ~27% board-internal; ~8% rows that are POSITIONS of one action not actions (term sheet decomposed into 5 rows 76-80; proposals into price+condition rows 121-124); 18 undated tail events incl. near-duplicates. Signature matching-rights chain fully verbatim-supported (Novo $77.75 → waiver → Pfizer dispute+threat → +$3.00 conditioned on press release rejecting Novo → SCP determination → 4-day notice → Pfizer 9am-expiry counter → Nov 7 match → Amendment → Novo public stand-down).
- Forest City: 215 events, 42% board-internal (69 board + 21 SC meetings, corpus outlier). Announced strategic process, 44-party outreach with AGGREGATE actor ("Nineteen of the 44 contacted parties…executed confidentiality agreements"), process letters/rounds, bidder-partnering permission asked→denied→REVERSED (82/84/85-86), Bloomberg leak (89), activist parallel track (proxy-contest threat → settlement → board reconstitution), FULL process termination → standalone (157) → unsolicited restart at LOWER price ($24.50 vs $25.00) (159), 7-5 approval with dissent + advisor fee-conflict allegation (208-210).
- TopBuild: two pause/restart cycles (Jul 2025 reject → dormant 5mo → Jan 2026 re-engage; Mar 2026 "not to proceed…due to market volatility" → "terminating discussions" → CEO back-channel → 24-hour take-it-or-leave-it). Anonymous market check DURING live negotiation (35). Acquirer board meetings mis-titled as target's.
- Envestnet: multi-year on/off (2020→2022 "process ended without a deal"→2023 failed consortium→2024 auction). PARALLEL divestiture track (D&A sale) interleaved in same Background, Bain in both. Withdrawals typed "Process paused".
- Dyax: CVR invented mid-negotiation ($38.00+$3.00 CVR counter; "best and final" $37.30+$4.00 CVR). Duplicate rows (15/16; 17/18/20 oral raise + written confirmation). 43 mis-typed.
- SecureWorks: staged auction (70 contacted, 28 mgmt presentations, process letter to 21), Dell controlled-company (Board Observer at every meeting; Party D partial-stake bid for Dell's shares only, rebuffed).
- Cooper: bilateral CEO-channel from "a dinner"; actor-canonicalization bug ("The contacts Cooper" — Goodyear truncated to "The").

## Awkward-case catalogue
1. Board deliberations no counterparty — 24% of corpus; some have legal effect on counterparty (SCP determinations). Needs nullable counterparty + deliberation/determination class.
2. Fan-out: one narration = N actions ("both Pfizer and Party 2 sent proposals"; 7 NDAs in one sentence — export already fans to 7 rows sharing quote).
3. Fan-in: one action = N rows (term sheets/proposals decomposed) — these are positions of one action; action must own many positions or row inflation returns.
4. Passive/aggregate actors ("was granted access"; "Nineteen of 44…"; "70 potential counterparties" cohort).
5. Media events (Bloomberg leaks) mis-typed announcement; no party actor.
6. Regulators/courts: FTC early termination (mislabeled), FTC calls/letters, Chancery TRO denial, Bureau of Competition threat, Sherman Act complaint — litigation_filed stretched over 4 shapes.
7. Advisor agency both directions (Jones Day↔Paul, Weiss): on_behalf needed on counterparty side too (or principal-resolved counterparty + via-agent fields).
8. Conditional/failed/negative actions: expiring offers (pseudo-events dated at deadline), refusals, withdrawals typed as pause, decisions-not-to-act, reported non-interest. FLAGSHIP QUERIES LIVE EXACTLY HERE — need first-class refuse/withdraw/lapse.
9. Hearsay/forecast ("Board was told Pfizer might pursue alternative targets") — attributing as Pfizer action = fabrication; needs reported-statement wrapper.
10. Intra-party actions (organs of same party): chairman→directors, comp committee, board reconstitution.
11. Third-party-subject actions ("Brookfield asked Lazard for permission to share info with Sponsor A") — needs subject_party slot.
12. Duplicates — resolver mention→occurrence merge handles; raw actions table re-inherits them without that layer.
13. Actor-resolution noise: "The contacts Cooper"; "D&A Business engaged as financial advisor"; unsplit advisor strings; "Board (Metsera)" as individual; competingBidder errors (LabCorp on Covance; 3G on Kraft).
14. One statement directed at two parties (posture directedAt Pfizer AND Novo, actor null).

## Link-type verdict
responds_to/supersedes/triggered_by/implements/concurrent_with cover majority. MISSING, evidenced:
- part_of (occasion containment) — 283 occurrences dated contained_in_dated_occasion (21% of corpus).
- matches (cross-thread counter) — Pfizer Nov 7 simultaneously responds_to SCP notice + supersedes own bid + MATCHES Novo bid.
- refuses/declines typed negative-response (queryable refusal).
- withdraws_from / terminates — target is process/track/agreement, not an action.
- expires/lapse — validity deadlines that pass.
- conditioned_on — conditions referencing future/third-party acts (press-release condition, 14.9% stake sale condition, 45-day exclusivity contingency).
- retells (mention→action) — 44 event_references, 20 recapped_in; must survive or double-counting + recap analytics lost.
- action→agreement links — waiver under Original MA, notices under matching-rights provisions; edges into agreements lineage.

## Economics verdict
Metsera $62.20: bidHistory stores Novo Nov 4 price 62.2 but event reads "up to $86.20 per share" — 62.20 is company-paid special dividend funded by preferred issuance, plus CVR up to $24.00. Aug 17 stored 86.68 = total incl CVR from aggregate $10.5B ("$6.5B cash + CVR up to $4B") → priceChart double-counts CVR and confuses $4B aggregate with $4/share (cvrTop 90.68). metrics.priceIncreasePct 210.5 inconsistent. Round labels wrong post-signing. termsEvolution contains degenerate "+CVR". Dyax cvrs.present FALSE despite $4.00 CVR signature feature; Dyax perSharePrice=38 is the counter not final. Kraft perSharePrice null.
→ Validates "headline always derived". NOTE _basis already implements formula+cited-inputs pattern — adopt.
Component-model gaps (all observed): ranges ("$57.00–$62.00"); aggregate-only bids; exchange-ratio consideration (Redfin — ratio is the negotiated object); collars w/ reference mechanics (25% symmetrical collar on 20-day VWAP; VWAP-vs-closing dispute); stock-for-stock + sponsor-funded special dividend + ownership split (Kraft 47%); target-as-payer structures (Novo preferred/dividend); partial-stake offers (Party D/Dell); conditional alternates (FC "$22.60 if spin-off, equating to ~$25.71 aggregate"); CVR milestone schedules as sub-components with own trigger+deadline (Novo $7.50/$7.50/$11/$11 dated); package-level covenants carrying value (Pfizer $1.5B toward CVR milestones, efforts standards); fees as sweeteners ($500M RTF inside a bid); premium-framed and NPV-framed values; validity deadlines.
→ Components need {form, amount|range, unit(usd|usd_per_share|ratio|pct_ownership|pct_premium), payer, contingency, deadline, reference_price{source,date}}; package-level conditions[], valid_until, value_basis(nominal|npv|implied_at_reference). KEEP positions ledger as substrate (70 consideration_mix + 37 cvr + 14 collar rows already handle all cases).

## Phase-state verdict
exploratory→negotiating→exclusive→paused→resumed→signed INSUFFICIENT:
(a) Phases are PER-COUNTERPARTY-TRACK not per-deal (Metsera simultaneously exclusive w/ Party 2, dormant w/ Pfizer, courting Parties 3-7; Envestnet parallel auction + divestiture; FC M&A + activist tracks).
(b) Missing states (observed): process_concluded_standalone ≠ pause; reopened_by_unsolicited_approach; signed_contested/topping_period → amended (ENTIRE Metsera endgame after "signed"); announced_process vs quiet exploration; auction round substates (round1_iois→round2→final_bids, process-letter deadlines as boundaries); withdrawn per-track terminal. Go-shop: ZERO instances in 12 deals — don't build states yet.
(c) Boundary dating: 37 unresolved + 75 interval dates — phases must tolerate fuzzy/unresolved boundaries.
→ Proposed: per-(deal × counterparty) track states pre_contact→contacted→nda/diligence→bidding(round_n)→negotiating_documents→exclusive(holder)→withdrawn|declined|signed→topping_period→amended|terminated, plus thin derived deal-level overlay (quiet_exploration|announced_process|paused|concluded_standalone|signed|contested_post_signing). Exclusivity intervals derived from agreements lineage (FC 8-version chain assembled by resolver R3).

## Value-at-risk (must survive rebuild)
1. positions + postures ledgers (616 + 196; flagship queries answered by THESE, not action_type; actions own N positions/M postures).
2. Date-resolution machinery: date_kind {stated, contained, interval, unresolved} + method + anchor mention; 0 invariant violations; "never guessed".
3. Mention/occurrence split + retellings (1,404→1,327; recap analytics: 13/20 retellings at board meetings).
4. mention_kind=background_statement (33 off-timeline statements, queryable but excluded from timelines).
5. Agreements/versions lineage (82/181, typed stages; FC 8-version exclusivity chain; Dyax CVR agreement).
6. Interests + holdings with inclusion taxonomy (17 interests with named exclusion reasons; 16 holdings — Dell, 3G 49%, Ratner family, Starboard/Scopia). party_relationships as proposed does NOT cover holdings/activist stakes/family/status lifecycle (disclosed→cleared).
7. Guard + review-queue discipline; verbatim replay; resolver_flags; punctuation-folding locator.
8. channel + direction='present' (powers advisorCoverage / who-was-in-the-room).
9. _basis/_provenance derived-metric pattern (formula + cited inputs + nullReason) — existing implementation of "derived, never naked".
10. Norms/motifs + funnel counts + deepLink/mentionId URLs.
