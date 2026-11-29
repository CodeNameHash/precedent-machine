# M1 gate package — 2026-07-25

> Historical gate evidence. This file describes the product at M1 and contains
> status statements that later commits superseded. It is not a current
> implementation brief. Read `CLAUDE.md`, `docs/core/*` and `docs/PLAN.md` for
> current authority.

Branch `claude/reengineer-ground-up-fvp47j`. Prepared for Ben's M1 demo per
REBUILD-ROADMAP VII (gates G0–G5); this documents the M1 state, the demo
path, the disclosures that must accompany it, and the sign-off queue.

## What is live (project ngbhshfsnghfwsoemshf)

- **Ledger**: 1,345 actions / 3,429 participants across 12 deals, every row
  with verbatim-span provenance (filing_version_id, char offsets, context
  window, guard flags) and full lineage (produced_by_run_id + one explaining
  l2_revisions row per row_version bump; ~6,900 revisions, zero orphans).
- **Vocabulary v1.4 (signed)**: 84 action types, 38 dims / 195 attribute
  keys, 21 concepts (13 active / 7 active_amended / 1 proposed — activated
  live 2026-07-25 per the signed seed), 13 link types, 11 boundary rules,
  14 signed stats.
- **Resolved layers**: 72 tracks (incl. Forest City 44→19 cohort split) /
  257 track phases / 36 deal phases / 105 typed links; 618 positions
  (536 stanced, 82 typed-null); 136 consideration packages (headline always
  derived with basis, or typed-null — the Metsera $62.20 dividend can no
  longer appear as price); 60 deal facts; 96 comparability rows.
- **Published L3**: releases 1–3 with per-deal watermarks (r3 =
  `1c951c2a…`); 1,345 phrase_index rows (deterministic MinHash clustering,
  cluster-id stability across releases); 14 agg_stats (13 numeric with
  drill-reproduces-n verified, 1 suppressed — see sign-off queue);
  42 coverage_index rows; 12 deal summaries; trust report (96.9% quotes
  verified, chain intact, 12/12 watermarked).
- **Query engine**: typed Query IR + executors (phrasebook / sequence /
  filter / aggregate / deal view / text search), release-pinned as-of
  serving with l2_revisions rewind, low-recall banner on by default.
- **NL front door**: deterministic lexicon compiler — 25/25 answerable
  golden questions compile with zero LLM calls; 5/5 unanswerable questions
  refuse with typed reasons and nearest-concept suggestions.
- **UI** (`/storylines`): phrasebook, deal pages (banner, tracks chart,
  action inspector), library + market stats, trust page — Mergertrace
  tokens, server-rendered, ~2–10 kB page JS.
- **Tests**: 1,074 passing (0 fail); `npm run build` green.

## Demo script

1. `/storylines` — ask **"How do people phrase turning down exclusivity?"**
   → 5 cited verbatim examples across 4 deals (Prometheus ×2, Covance,
   Envestnet, Metsera), each with exact char-offset citation, stance,
   guard status; TrustStrip shows coverage + release stamp (pinned to
   release 3). Copy/export produces the citation block; the share link
   carries the compiled IR.
2. Try a question the system must refuse: *"Which advisors gave the most
   aggressive advice?"* → typed refusal (subjective characterization) with
   nearest concepts — the system does not guess.
3. `/storylines/deals` — library with headline typed facts + the 13 market
   stats (six-count denominators disclosed; the suppressed stat renders its
   dispute reason, not a number). Drill links open the phrasebook with the
   stat's stored evidence query.
4. `/storylines/deals/[metsera]` — banner: $65.60 cash + CVR (to $20.65)
   excluded from headline with typed reason; $62.20 appears only as a
   target-paid dividend component of the superseded Nov 4 package. Tracks
   chart: topping period, match-right exercise (Nov 7), amendment.
5. `/storylines/deals/[forest-city]` — 44-party cohort track with the
   19-party child split. `[topbuild]` — dormant intervals and restart
   (the "paused for months then restarted" storyline).
6. `/storylines/trust` — the full trust report.

## Disclosures (must accompany the demo)

1. Every answer carries the **low-recall banner**: extraction recall is
   uncertified until Phase 3 — zero results mean "nothing typed in the
   ledger", never "this didn't happen".
2. ~~Exclusivity-declined stat suppressed~~ RESOLVED: Ben ruled option A
   (2026-07-25) — express refusals + counterproposals with a shorter period.
   Reinstated at release 4: 66.7% (4 of 6), drill cites the decline
   positions themselves.
3. **Edit mode saves nothing yet** (overlay write path is a later packet);
   **narrated storylines are not built** (WP-V5-013b); **saved queries are
   browser-local** (share links carry the query).
4. Serving is **pinned to the latest release** with a rendered stamp; the
   deal page reads L2 directly and is labeled "not pinned".
5. ~~As-of matrix pending~~ RESOLVED: both verifiers (per-deal replay and
   corpus-wide serving path) report ZERO DRIFT across releases 1-4, all 12
   deals, all 21 concepts (SEQUENCE concepts baselined at release 4).
   r1/r2/r3 each still answer exactly what they published; r4 == live head.
6. Minor: stance-correction revisions reuse the pass version string in
   cause_ref (adjudication note lives in the receipt); 4 SEQUENCE concepts
   have no coverage baseline yet (publisher follow-up).

## Gate history (VII.1 rule 5)

Adversarial review 1 (design), 2, 3 — closed pre-build. M1 gate review at
`a113892`: **FAIL** (stat inversion B1, two mislabeled flagship rows B2,
dead recall banner M1, unpinned serving M2). All four fixed
(`3147fa3`, `856a752`, `34d913a`, `d4f3b9f`, `4d65a97`). Re-verification:
B1/B2/M1 **hold** under fresh adversarial attack; M2's fix exposed a
candidate-fetch truncation — fixed in `b5a8474` (paged-to-exhaustion,
typed loud disclosure, corpus-wide serving verifier added).

## Ben's sign-off queue

1. **Exclusivity-declined stat substrate ruling**: widen the signed measure
   to the position substrate (stat would read 4/6 cohort deals) or keep the
   action-substrate measure and wait for Phase-3 extraction of
   `exclusivity_declined` actions. Stat stays suppressed until ruled.
2. **`notice_basis` attribute** (notice under a non-solicit) — vocabulary
   gap; Metsera Oct 25 waiver/notice rows unattributed until added.
3. **Two `proposed` action types used in the ledger** await activation:
   `strategic_review_initiated` (×4), `deadline_lapsed` (×2 — these two
   rest on a documented supersession inference, confidence 0.6; delete
   instead if you prefer silence).
4. **Your 5 undecided adjudication rows** (BR-10, pending_adjudication:
   Envestnet/Financial Sponsor A ×2, TopBuild, Metsera, Forest City) —
   open, non-blocking.
5. **Spec-level items from the NL goldens** (all disclosed, none blocking):
   no actor-identity predicate in the IR ("bidders/targets" not filtered),
   party_relationships not a selector source, no GROUP BY (rendering-side),
   no prior-vs-current attribute on advisor disclosures.
6. **Board deliberations carry no stance** by design (77 rows typed-null
   `deliberative_no_speech_act`) — say if you want an owner rule instead.

## Sign-off dispositions — Ben, 2026-07-25

Ben's export of 2026-07-25 rules on the queue above. It is the Principle-7
owner approval for the vocabulary changes below. Applied by
`scripts/enrich/apply-m1-signoff.js` from the plan document
`db/crosswalk/m1-signoff-2026-07-25.json`; pipeline_runs receipt
`8bf0baac-3c1e-4e80-9d38-d346b7682cde` (ok), 14 `l2_revisions` rows, every
`cause_ref` carrying `ben-signoff-2026-07-25`.

1. **Exclusivity-declined stat substrate** — not in this export; still open.
2. **`notice_basis`** — ruled **FREE TEXT** (over the enum). Registered in
   `attributes.json` v1.5 (`value_type: text`, scoped to `process_update_given`,
   `superior_proposal_notice_given`, `document_executed`) and applied live. Both
   waiting Metsera rows now carry it: `5293c0e2` = "Metsera’s obligations under
   the Original Merger Agreement", `f31cd533` = "certain determinations
   otherwise required by the Original Merger Agreement". The illustrative value
   `non_solicit` was deliberately **not** written — the filing never uses the
   word, and a free-text dimension carries the narrated words only (IV.5).
3. **Proposed types**:
   - `strategic_review_initiated` — **ACTIVATED** per Ben. His caveat ("redfin
     is just forming a committee to do the review") was resolved on the row, not
     the definition: Redfin `3988bbe1` retyped to the existing
     `special_committee_formed`, because its span is committee *formation*
     ("the Redfin Board established the Strategic Matters Committee"), not review
     *initiation*. No `committee_formed` pending-vocab item was needed — the
     registry already had the faithful type. Type now carries 3 rows.
   - `deadline_lapsed` — **NOT activated**, per Ben: "these are deadlines being
     imposed." Both rows were superseded rather than retyped, because
     `deadline_imposed` rows already existed on the *identical* spans and attrs
     (`a6b401bf` → `b205b210`, `66d6741a` → `5dd41e53`). The type stays
     `proposed` with **zero rows**. The 2 `expires` links were retired with
     them: `link_types.expires` is by definition `deadline_lapsed` → the
     `deadline_imposed` it expires, so with no lapse rows no faithful expires
     link exists. This subsumes the earlier review note about repointing one of
     them to `b205b210`. Zero dangling links corpus-wide, verified.
4. **The 5 BR-10 adjudication rows** — all decided; `pending_adjudication` is
   now **0 corpus-wide**.
   - `f59c7d7b` (Envestnet/FS-A) — Ben: "this is reaching out to them again
     about a process / diligence matter". Retyped `approach_made` →
     `process_update_given`.
   - `61f7e60d` (Envestnet/FS-A) — Ben: "its both". Co-emitted per BR-8:
     `approach_made` kept (stamped `first_contact=false` per BR-10) plus a new
     `party_withdrew_from_process` (`f58d0bb9`) on the same span with full
     provenance, joined `concurrent_with`.
   - `77f69dd5` (TopBuild) — confirmed `approach_made`; guard cleared.
   - `0b241769` (Metsera) — confirmed `diligence_information_provided`. Ben:
     "make sure there is a sub type of new data to be clear on what is being
     provided" → v1.5 registers `information_kind` (5-key enum, multi-valued)
     + `information_detail` (free text). Row stamped
     `["new_data","clinical_data"]` / "new, non-public, clinical data".
   - `640c9485` (Forest City) — confirmed `approach_made`; guard cleared.
5. **Spec-level NL items** — all four approved to backlog; see
   `docs/phase3-backlog.md`.
6. **Board deliberations** — typed-null stance **kept** (decided, no data
   change). Ben separately flagged a data-quality bug in the artifact's example
   spans: "you have a busted 'TABLE OF CONTENTS' in there". See below.

### Data-quality finding: page furniture in context windows

Ben's flag lands on the **Redfin** example — position `09027988`, backing action
`241ef31a` (`special_committee_met`, 2025-02-01). The Envestnet (`0f986175` /
`e83af984`) and SkyWater (`95c1fdaa` / `17c25bff`) examples are clean.

Scope of the sweep (whole `actions` table, 1,345 rows at the time):

- **`verbatim_span` contamination: 0 rows.** No stored span contains page
  furniture. The extraction offsets are sound.
- **Rendered context-window contamination: 450 rows (33.5%).** The furniture
  lives in the normalized filing text as
  `<h_synth level=N>Table of Contents</h_synth>` preceded by a bare page number
  (e.g. `… Following  43  <h_synth level=4>TABLE OF CONTENTS</h_synth>
  discussion, the Strategic Matters Committee reached …`). It appears **3,543
  times across all 26 filings**, so any ±600-char context window that straddles
  a page break picks it up.
- Only 17 of 1,345 rows persist `context_start`/`context_end`; the rest have the
  window derived at render time, which is why this is a *rendering* exposure and
  not a stored-data one.

**Not fixed here, deliberately.** Rewriting spans or offsets silently is
exactly the wrong move: the contamination is upstream in normalization, and the
remediation is a normalization fix (strip page-furniture headers and the bare
page numbers that precede them) followed by a re-offset pass over every stored
`char_start`/`char_end` — materially bigger than this packet. Two options for
Ben, in increasing cost:

1. **Cheap, rendering-only**: have the artifact/UI clamp the context window at a
   furniture marker. Since spans are clean, this removes the entire visible
   symptom without touching data.
2. **Proper**: normalization fix + re-offset pass + replay, in its own packet.

## M1 CLOSED — 2026-07-25

Release 4 `bd346625` is the M1 release. Final state: 1,344 actions /
120 current links / pending_adjudication 0; vocabulary v1.5 (41 dims /
200 keys, notice_basis + information_kind per Ben's rulings); 21/21
concepts activated live per the signed seed; GIN span indexes applied;
all 14 stats numeric with drill-reproduces-n (exclusivity_declined_rate
0.667 n=4 per ruling A, approved_by ben/2026-07-25); both as-of verifiers
zero-drift r1-r4; typo-tolerant NL front door; UI restyled to the legacy
design system with dark mode and mobile fixes; deployed to Vercel behind
Vercel Authentication. npm test 1,128 (0 fail). Ben's sign-off export
applied in full (receipt 8bf0baac); remaining open items live in
docs/phase3-backlog.md.
