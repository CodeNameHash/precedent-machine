# M1 gate package — 2026-07-25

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
2. The **exclusivity-declined stat is suppressed** (typed null): the signed
   measure names an action substrate (0 rows exist) while the phrasebook's
   position substrate shows declines in 4 deals. Needs Ben's ruling (below).
3. **Edit mode saves nothing yet** (overlay write path is a later packet);
   **narrated storylines are not built** (WP-V5-013b); **saved queries are
   browser-local** (share links carry the query).
4. Serving is **pinned to the latest release** with a rendered stamp; the
   deal page reads L2 directly and is labeled "not pinned".
5. Final as-of verification matrix (17 concepts × 12 deals × 3 releases via
   the real serving path) was still printing at package time; the 5 concepts
   that ever showed a deficit are verified clean, flagship exact at all
   three releases. Result lands in this doc when the run completes.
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
