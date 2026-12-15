# WP4 — YAML rule DSL and seed rule pack

## Goal

Ship the storyline-detection rule engine as a versioned, testable YAML pack. Rules query the event graph declaratively; the engine (a) evaluates rules against a deal's events, (b) emits `storylines` rows on fire, (c) exposes each rule's provenance.

## Rule file format

`rules/<rule_name>.yaml`. One rule per file.

```yaml
name: exclusivity_ultimatum
version: 1
description: |
  Bidder conditions further engagement or resource commitment on target's
  acceptance of exclusivity by a hard deadline.
applies_when:
  event_type_any_of: [indication_received, negotiation_meeting]
  verbatim_span_matches_any:
    - "unless the parties reached agreement.*by \\d{1,2}:\\d{2}"
    - "unable to (?:continue|commit|devote) resources"
    - "final .* offer"
  # Optional structural constraints
  actor_role_any_of: [bidder]
severity:
  base: 0.6
  boost_if_actor_size_asymmetric: 0.2   # small target, mega-cap bidder (computed feature)
  boost_if_deadline_hours_lt: 24        # from date_expression parse
requires_verbatim_quote: true
fires_storyline:
  headline_template: |
    {bidder} demanded exclusivity by {deadline} — {target} had {reaction_window} to decide.
  supporting_event_roles:
    - {role: trigger, event_type: indication_received}
    - {role: context, event_type: board_meeting, within_days: 7}
tests:
  positive:
    - fixture: apogee_abbvie_exclusivity_ultimatum
      expected_severity_min: 0.7
  negative:
    - fixture: staar_alcon_process_pause
      note: "process pause, not an ultimatum"
```

## Seed rule pack (ship in v1 with fixtures from real deals)

Each rule below has a corresponding YAML file + at least one positive fixture and one negative fixture in `APPENDIX-fixtures.md`.

### Process rules

1. **exclusivity_ultimatum** — bidder makes exclusivity a hard precondition (Apogee/AbbVie).
2. **walk_and_return** — a bidder pauses ≥ 30 days and returns with revised terms; requires `process_paused` + `process_resumed` by same actor (STAAR/Alcon).
3. **price_ratchet_by_target** — target counter-proposes higher price in ≥ 3 rounds; delta > cohort median (Apogee).
4. **failed_market_check** — target contacts ≥ N alternatives, none proceed to a bid (Apogee: 4 alternatives, none proceeded).
5. **advisor_swap_mid_process** — target's *primary* financial advisor changes mid-process. Refinement (v3-fix): requires prior advisor stops appearing for ≥ 30 days AND transition not phrased as "in addition to".
6. **dual_advisor_engagement** — target retains two financial advisors on same side from day one (Apogee: Jefferies + Goldman). Tagging rule only.

### Conflicts & interests rules (v4 focus)

7. **financial_advisor_conflict_disclosed_but_not_cleared** — advisor conflict event exists with no paired clearance event within 30 days (Covance-style ambiguity resolved).
8. **advisor_disclosure_letter_only** — `financial_advisor_disclosure_letter_delivered` event with no companion `actor_relationships` rows populated; flag for reviewer.
9. **legal_counsel_dual_role** — same law firm has an `actor_relationships(concurrent_legal_representation)` row spanning both sides.
10. **director_conflict_undisclosed_until_late** — an `actor_relationships` row's `source_event_id.date_start` is > 30 days after `deals.announce_date` OR > 60 days after the first negotiation event.
11. **regular_counsel_did_the_deal** — target's `legal_counsel_engaged` events use `target_regular_counsel` role but no `target_legal_counsel` (M&A) role appears. Not a defect, a data point ("bet-the-firm counsel handled it").
12. **family_member_at_bidder** — `family_member_relationship_disclosed` where the family member's actor is on the bidder side (Apogee: director's ex-spouse at AbbVie).

### Terms rules

13. **two_tier_termination_fee** — `termination_fees` has ≥ 2 rows for the same deal + `target_pays` direction; STAAR pattern.
14. **reverse_termination_fee_present** — `termination_fees` has any `buyer_pays` row; Duckhorn pattern.
15. **cvr_present** — `price_terms.cvr_present = true`; Dyax pattern.
16. **go_shop_included** — presence of "go-shop" tier in `termination_fees`.
17. **management_rollover_disclosed** — `contingent_arrangements` row with `arrangement_type=management_rollover`.
18. **contingent_payout_concentrated_at_target_leadership** — payout beneficiaries of contingent arrangements overlap with target board or C-suite.

### Contested-deal rules

19. **activist_opposition_present** — any `activist_position_disclosed` or `counter_proxy_filed` event exists (STAAR).
20. **litigation_related_to_merger_filed** — `litigation_filed` events present pre-close.

### Structural rules

21. **stock_for_stock_via_s4** — filing scope indicates Background lives in acquirer S-4 (SkyWater).
22. **majority_consent_via_defm14c** — filing is DEFM14C, no shareholder vote (SecureWorks).
23. **tender_offer_via_sc14d9** — SC 14D9 present; two-step transaction.

## Rule engine behavior

- Rules evaluate per deal, after all extraction is complete for that filing_version.
- Deal-level re-evaluation triggers on: new `filing_versions` row, new events, rule pack version bump.
- Each fire produces one `storylines` row + N `storyline_events` rows.
- Old storylines from a superseded extraction get `superseded_by_id` set — never deleted.
- Rule engine is pure — no LLM in the loop for firing decisions.

## Prompts (LLM used only for headline generation)

Headline template variables (`{bidder}`, `{target}`, `{deadline}`, etc.) are resolved from event context. If a template can't be resolved, the storyline still fires with a fallback `headline` = the rule name + verbatim span.

## Verify

- [ ] Every rule has ≥ 1 positive fixture in APPENDIX-fixtures.md pointing at a real deal.
- [ ] Every rule has ≥ 1 negative fixture (a real deal where it should NOT fire).
- [ ] Rule pack unit tests run in < 30s locally.
- [ ] Running the seed pack against Apogee produces at least: `exclusivity_ultimatum`, `dual_advisor_engagement`, `family_member_at_bidder`, `contingent_payout_concentrated_at_target_leadership`.
- [ ] Running against SecureWorks produces `majority_consent_via_defm14c` and a `walk_and_return` if the withdraw-return event was captured.

## Exit criteria

Rule engine v0.1 runs against a deal's events and produces the expected storyline set within seconds. YAML pack lives at `rules/` with version pinning; no hardcoded rule logic in TypeScript.
