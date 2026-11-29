# APPENDIX — Verbatim fixtures from real PM deals

These are the ground-truth spans Codex should wire into unit tests for extractors (WP3) and rules (WP4). Every fixture is a real substring from a real filing; do not embed them in production code, only in test files.

Each fixture has: a stable ID, the source filing URL, the verbatim span (single-line), and the expected extractor output shape.

---

## fixture: dyax_centerview_conflict_cleared

**Source**: Dyax Corp. DEFM14A, [filed 2015-12-14](https://www.sec.gov/Archives/edgar/data/907562/000119312515402574/d63203ddefm14a.htm), Background of the Merger.

**Verbatim span** (~750 chars):

> A representative of Centerview confirmed for the board of directors that it had done no prior work for Shire and was not engaged on any current assignment for Shire. In addition, a representative of Centerview reviewed its prior relationships and work for the other parties who had been identified as potentially interested parties in a transaction with Dyax, and confirmed that neither Centerview nor any of the members of the Centerview team working with Dyax owned any securities in Dyax, Shire

**Expected extractor output**:
- `event_type = financial_advisor_conflict_cleared`
- `event_actors` = `[{actor_name: "Centerview", role: "target_financial_advisor"}]`
- `verbatim_span` = the above quote
- `narrative_summary` = "Centerview confirmed no prior work for Shire and no conflicts with other identified bidders."
- Companion `actor_relationships` rows: **none** (positive clearance, not a disclosed conflict).

**Rule expected to fire**: none directly, but the presence of this event is the *negative* fixture for `financial_advisor_conflict_disclosed_but_not_cleared`.

---

## fixture: dyax_director_ownership_cleared

**Source**: same as above.

**Verbatim span**:

> The board of directors was aware that one director had an ownership interest in a corporation that had been acquired by Shire more than two years prior to the date of this meeting of the board of directors and concluded that such ownership and the transaction did not raise any conflicts of interest as the board of directors did not believe such transaction or ownership interest was material.

**Expected extractor output**:
- `event_type = director_ownership_disclosed`
- `event_actors` = `[{actor_name: "Director (unnamed, Dyax)", role: "director"}, {actor_name: "Shire", role: "bidder"}]`
- Companion `actor_relationships` row: `{relationship_type: ownership_interest, disclosed_status: "immaterial", cleared_by: "board", verbatim_span: above}`

---

## fixture: dyax_director_conflict_blanket_clearance

**Source**: same.

**Verbatim span**:

> the board of directors confirmed again that there were no conflicts of interest among the directors that would prevent any director from complying with his or her fiduciary duties.

**Expected extractor output**:
- `event_type = director_conflict_cleared`
- `event_actors` = board members collectively (pseudonym `Board (Dyax)`)

---

## fixture: dyax_cvr

**Source**: same.

**Verbatim span**:

> outstanding shares of Dyax for (i) $37.00 per share in cash and (ii) one contingent value right, representing the right to receive $3.00 per share in cash upon the FDA approval of DX-2930.

**Expected extractor output**:
- `price_terms` row for the deal: `per_share_cash=37.00, cvr_present=true, cvr_max_value=3.00`
- Structure notes: milestone description

**Rule expected to fire**: `cvr_present`.

---

## fixture: covance_goldman_potential_conflict_discussed

**Source**: Covance Inc. DEFM14A, [filed 2015-01-16](https://www.sec.gov/Archives/edgar/data/1023131/000119312515013241/d853580ddefm14a.htm), Background.

**Verbatim span**:

> The Covance board discussed that while this could raise a potential conflict of interest for Goldman Sachs, it concluded that Covance was likely to make a decision between a transaction with Company A or Company B relatively quickly and therefore this potential conflict would be eliminated in the very near term.

**Expected extractor output**:
- `event_type = financial_advisor_conflict_disclosed`
- Followed later in narrative by a `financial_advisor_conflict_cleared` — extractor must produce both if both are present.

**Rule expected to fire**: `financial_advisor_conflict_disclosed_but_not_cleared` should NOT fire if the paired clearance event exists within 30 days.

---

## fixture: redfin_disclosure_letter

**Source**: Redfin Corporation DEFM14A, [filed 2025-05-05](https://www.sec.gov/Archives/edgar/data/1382821/000110465925044603/tm2513850-1_defm14a.htm), Background.

**Verbatim span**:

> On February 19, 2025, representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties.

**Expected extractor output**:
- `event_type = financial_advisor_disclosure_letter_delivered`
- `date_start = 2025-02-19`
- `event_actors` = `[{actor_name: "Goldman Sachs", role: "target_financial_advisor"}, {actor_name: "Redfin", role: "target"}, {actor_name: "Rocket", role: "bidder"}]`
- Companion `actor_relationships` rows: **empty** — the letter's contents aren't in Background; do not fabricate.

**Rule expected to fire**: `advisor_disclosure_letter_only` (letter delivered but no downstream relationships extracted).

---

## fixture: skywater_dual_counsel

**Source**: IonQ S-4/A, [filed 2026-03-27](https://www.sec.gov/Archives/edgar/data/1824920/000119312526129336/d88629ds4a.htm), Background of the Merger.

**Verbatim span**:

> IonQ, SkyWater, IonQ's outside legal counsel, Paul, Weiss, Rifkind, Wharton & Garrison LLP ("Paul, Weiss"), and SkyWater's regular outside legal counsel, Foley & Lardner LLP ("Foley"), negotiated, and the parties executed, a mutual confidentiality agreement on December 21, 2025.

**Expected extractor output**:
- Two `legal_counsel_engaged` events (or one with two `event_actors`):
  - `{actor_name: "Paul, Weiss", role: "bidder_legal_counsel", role_notes: "outside legal counsel"}`
  - `{actor_name: "Foley & Lardner LLP", role: "target_regular_counsel", role_notes: "regular outside legal counsel"}`
- Also emits `nda_signed` event, `date_start = 2025-12-21`.

**Rule expected to fire**: `regular_counsel_did_the_deal` (SkyWater's regular counsel handled M&A) — this is a *data point* rule, not a defect.

---

## fixture: skywater_reverse_termination_fee

**Source**: same.

**Verbatim span**:

> The draft Merger Agreement also provided for a reverse termination fee of 7.5% of SkyWater's fully diluted equity value payable by IonQ if the Merger Agreement were terminated as a result of a failure to obtain regulatory approval.

**Expected extractor output**:
- `termination_fees` row: `direction=buyer_pays, tier=full, amount_pct_of_equity=7.5, trigger_description="failure to obtain regulatory approval"`
- Also emits event `contingent_financing_signed` if the fee sits inside a broader hell-or-high-water package (check surrounding text).

**Rule expected to fire**: `reverse_termination_fee_present`.

---

## fixture: prometheus_no_exclusivity

**Source**: Prometheus DEFM14A, [filed 2023-05-16](https://www.sec.gov/Archives/edgar/data/1718852/000119312523146068/d489453ddefm14a.htm), Background.

**Verbatim span**:

> Prometheus was not willing to enter into an exclusivity agreement, but that Prometheus would be willing to move rapidly to negotiate transaction documents at such a price.

**Expected extractor output**:
- `event_type = exclusivity_terminated` (or an explicit refusal — extractor may use a `negotiation_meeting` with `narrative_summary` capturing refusal). Prefer: introduce `exclusivity_refused` if pattern recurs across corpus.

**Rule expected to fire** (negative fixture for): `exclusivity_ultimatum` — Prometheus explicitly said no; not an ultimatum imposed on target.

---

## fixture: prometheus_reverse_termination_fee_hell_or_high_water

**Source**: same.

**Verbatim span**:

> proposed a hell or high water standard for regulatory efforts with no reverse termination fee, (3) proposed a termination fee of 2.0% of the enterprise value of the potential transaction and (4) did not propose an outside date for a potential transaction.

**Expected extractor output**:
- `termination_fees` row: `direction=target_pays, tier=full, amount_pct_of_equity=2.0`
- Note about "hell or high water" absence of reverse termination fee → attach as a `narrative_summary` on the paired `negotiation_meeting` event.

---

## fixture: frontier_jana_activist

**Source**: Frontier Communications DEFM14A, [filed 2024-10-07](https://www.sec.gov/Archives/edgar/data/20520/000114036124042981/ny20035822x3_defm14a.htm), Background.

**Verbatim span**:

> managing partner of JANA Partners LLC ("JANA"), publicly called for the Company to sell itself at the 13D Monitor Active-Passive Investor Summit. On October 19, 2023, JANA delivered a letter to the Board (the "October JANA Letter") and Mr. Ostfeld held a telephonic meeting with representatives of Company management to express JANA's view that the Company should engage a financial advisor and publicly commit to a comprehensive review of strategic alternatives to maximize shareholder value.

**Expected extractor output**:
- `event_type = activist_position_disclosed`, actor JANA Partners
- `deals_local.is_contested` should not be set true unless the activist files opposition materials in the deal window; JANA drove the process, didn't oppose the outcome. Flag the distinction.

---

## fixture: covance_exclusivity_45d

**Source**: Covance DEFM14A, same URL as above.

**Verbatim span**:

> LabCorp also requested a 45-day exclusivity period.

**Expected extractor output**:
- `event_type = indication_received` (context) plus a `negotiation_meeting` with `narrative_summary` "LabCorp requested 45-day exclusivity"
- Later filing text should contain a follow-up `exclusivity_granted` event; if not, that's a data point.

---

## fixture: frontier_party_naming (multi-bidder)

**Source**: Frontier DEFM14A.

**Verbatim span** (representative):

> a potential joint venture partner that we refer to as "Party D" requested that the Company enter into an exclusivity agreement with Party D

**Expected extractor output**:
- Actor resolution: create `actors` row `{canonical_name: "Party D", is_pseudonym: true, deal_id: <frontier deal_id>}`.
- Within this deal, all subsequent "Party D" mentions collapse to the same actor.
- Frontier has Parties A–E; extractor should end up with 5 pseudonym actors scoped to this deal.

---

## Extractor negative fixtures (must NOT produce spurious events)

### neg_fixture: kraft_no_activist

Kraft Foods DEFM14A does not mention 13D filings, activist pressure, or reverse termination fee. Extractor should produce zero events of those types on Kraft's Background.

### neg_fixture: topbuild_no_cvr

TopBuild Background contains no CVR discussion. Extractor should not emit `cvr` events on that deal.

### neg_fixture: prometheus_no_exclusivity_ultimatum

Prometheus refused exclusivity (see above). Extractor should NOT emit `exclusivity_ultimatum`. Rule `exclusivity_ultimatum` should not fire.

---

## Rule test summary

Every seed rule in WP4 must have at least one positive fixture and one negative fixture drawn from this appendix. If it doesn't, add fixtures before merging WP4.
