# PLAN — Deal Storylines v4 (Codex handoff)

This is the composite handoff for building the **Deal Storylines** system as a sibling application to Precedent Machine (PM). It supersedes v1–v3 and reflects a stress test against a random sample of 10 real PM deals + earlier hand-picked filings.

**Read this file first.** Each workpackage (WP) below points to a per-step file under `wp/`. Do not skip to the WP files; the ordering constraints and shared conventions live here.

---

## Product statement

Build a queryable, cited event graph of M&A negotiation histories, sourced from SEC proxy filings (DEFM14A / PREM14A / SC 14D9 / DEFM14C / S-4 / DEFA14A / opposition filings). Surface "storylines" — named patterns of interest to an M&A partner — with verbatim citations. Support cross-deal comparison and corpus mining for what is normal vs. unusual.

Sibling to Precedent Machine. Same `deal_id` namespace. Different section focus (Background / Reasons / Fairness Opinion / Prospective Financials / Interests of Directors), different consumers.

---

## Non-negotiables (freeze before any code)

1. **`deal_id` authority = Precedent Machine.** Deal Storylines resolves via PM; PM wins on collisions. Never mint a `deal_id` outside PM.
2. **Every stored fact carries provenance.** `(filing_version_id, char_start, char_end, extractor_version, confidence)` on every extracted row. If we can't cite it, we don't store it.
3. **Immutable filing versions.** Char offsets pin to `filing_versions.id`, never to a mutable `filings.id`. Re-fetches produce new versions.
4. **YAML DSL for rules.** Not Python. Rules are declarative, versioned, and unit-tested against verbatim fixtures.
5. **Three-part hallucination guard on every extraction.** Date-in-span + actor-in-span + span ≤ 800 chars. Fail any → `unverified` flag; never silently drop.
6. **Attorney-facing UI treats "no data" as first-class.** Empty states name why (section not present, section not extracted yet, extraction unverified) — never a blank card.

---

## Corpus reality check (findings from PM sample of 10 deals)

Sample method: random pick from PM's 40 seed deals; DSL will operate on the same corpus PM operates on. Filings normalized to the target company's Background section (proxy or, for stock-for-stock, the acquirer S-4).

**Structural diversity we hit in 10 deals:**

| Deal | Announce | Filing type used | Structure notes |
|---|---|---|---|
| QXO / TopBuild | 2026-04-18 | DEFM14A | Reverse triangular, cash |
| BCPE / Envestnet | 2024-07-11 | DEFM14A | PE take-private |
| Goodyear / Cooper Tire | 2021-02-22 | DEFM14A (source URL for exhibit) | Older, structural test |
| Rocket / Redfin | 2025-03-09 | DEFM14A | Stock-for-stock, S-4 involved |
| Merck / Prometheus | 2023-04-15 | DEFM14A | Biotech, single-asset |
| Antlia (Brookfield) / Forest City | 2018-07-30 | DEFM14A | REIT, activist-adjacent |
| LabCorp / Covance | 2014-11-02 | DEFM14A | Older filing (pre-iXBRL era) |
| H.J. Heinz / Kraft | 2015-03-24 | DEFM14A | Merger of equals-adjacent |
| Shire / Dyax | 2015-11-02 | DEFM14A | Biotech + CVR |
| Sophos / SecureWorks | 2024-10-21 | **DEFM14C** (majority consent) | *Information statement, not proxy* |
| IonQ / SkyWater | 2026-01-25 | **S-4/A** | Stock-for-stock, Background in acquirer S-4 |

Two of ten did not fit the "target files a proxy" default:
- **SecureWorks**: majority holder consent → `DEFM14C` information statement, not `DEFM14A`.
- **SkyWater**: stock-for-stock → Background lives in acquirer's `S-4/A`, not a target proxy.

**The section locator, extractor, and event-graph must handle all four filing paths from day one** (see WP2). Assuming DEFM14A only will silently miss ~20% of real deals.

**Other patterns confirmed in the sample:**
- Every deal names 5–40 law firm mentions; typically two per side plus specialty counsel (tax, regulatory).
- "Party A/B/C" pseudonymous bidder naming is universal for competing bids. Frontier had 5 distinct parties (A–E); Prometheus had 5 (V–Z).
- Financial advisor **relationship disclosure letters** are standard practice (Redfin: Goldman sent Rocket a customary disclosure letter; Dyax: Centerview confirmed no prior work for Shire on the record).
- "**Regular outside counsel**" vs. "**M&A counsel**" is a distinction the filings themselves draw (SkyWater: Paul, Weiss as M&A counsel + Foley as regular counsel).
- Director conflicts are called out but usually dismissed on the record ("*no director had any conflict that would prevent him or her from fulfilling his or her fiduciary duties*"). The dismissal itself is a first-class disclosure event.
- Older filings (2014-2018) have lower-quality HTML and use plain-text-ish structures — the parser must not assume modern iXBRL styling (see WP2).

---

## Delta from v3

v3 added: `actor_relationships`, `contingent_arrangements`, `termination_fees`, process-pause events, contested-deal filings, YAML DSL. All retained.

v4 adds, on top of v3:

- **Law firm and financial advisor conflict / clearance events** as first-class event types (WP3, WP4). Motivated by user request and confirmed by evidence in Dyax, Covance, Redfin, SkyWater.
- **Counsel role typology** (M&A counsel / regular outside counsel / specialty counsel / co-counsel / conflicts counsel), attached to `event_actors` and `actor_relationships` (WP1).
- **Filing-type coverage matrix** — DEFM14A + PREM14A + SC 14D9 + **DEFM14C** + **S-4/A** + PREC14A/DFAN14A + DEFA14A. The section-locator pipeline branches per filing type (WP2).
- **Ambiguity handling in "Party A/B/C" pseudonyms** — resolve to internal `actor_id` and carry the pseudonym as an alias, since the pseudonym recurs across events within a filing (WP3).
- **Bidder-clearance events distinct from bidder-conflict events** — "we checked and there is no conflict" is a different event from "there is a conflict, here is how we managed it" (WP3, WP4).

---

## Workpackage ordering

Strict dependency graph:

```
WP0 (repo scaffold)
   │
WP1 (schema DDL) ────────────┐
   │                          │
WP2 (ingest + locator)        │
   │                          │
WP3 (extractor prompts) ──────┤
   │                          │
WP4 (YAML rule DSL) ──────────┤
   │                          │
WP5 (mining subsystem) ───────┤
   │                          │
WP6 (UI / query surface) ─────┘
   │
WP7 (feedback loop + eval)

            ── attorney tooling track (depends on WP1 + WP5) ──
            WP8  (drafting canon)
            WP9  (background drafter)
            WP10 (chronology reviewer)

            ── deployment track (blocks WP8/9/10 go-live) ──
            ENTERPRISE-CLAUDE (privilege-preserving local deployment)
```

Codex should complete each WP in the extraction track (WP0→WP7) fully, run its `verify` steps, and land a PR before starting the next. WP1 and WP2 have hard schema gates; do not open WP3 until PR for WP1 is merged.

**Attorney tooling track (WP8/9/10)** is a parallel workstream. It depends only on WP1 (schema for provenance) and WP5 (mining/retrieval for the corpus index). It can start as soon as WP1 + WP5 are merged, in parallel with WP6/WP7. WP8/9/10 do **not** block MVP of the extraction track and are not required to render timelines.

**ENTERPRISE-CLAUDE** is a deployment gate, not a feature. WP8/9/10 must not go live until the rollout gates in `wp/ENTERPRISE-CLAUDE.md §12` pass, because they consume live matter data. WP0–WP7 operate on public EDGAR data only and are not blocked by the enterprise-deployment gates.

---

## Workpackage index

- [wp/WP0-scaffold.md](wp/WP0-scaffold.md) — repo layout, tooling, env vars, `deal_id` handshake with PM.
- [wp/WP1-schema.md](wp/WP1-schema.md) — Postgres/Supabase DDL for events, actors, filings, versions, contingent arrangements, termination fees, actor relationships, conflict events, storylines.
- [wp/WP2-ingest.md](wp/WP2-ingest.md) — EDGAR fetcher, filing-type branching (DEFM14A/PREM14A/SC 14D9/DEFM14C/S-4/A/opposition), section locator with DOM styling, paragraph classifier.
- [wp/WP3-extract.md](wp/WP3-extract.md) — LLM extractor prompts per event type, three-part hallucination guard, Party-X alias resolution.
- [wp/WP4-rules.md](wp/WP4-rules.md) — YAML rule DSL, seed rule pack, test fixtures pointing at real deals.
- [wp/WP5-mining.md](wp/WP5-mining.md) — 4-level mining (feature outliers via MAD, sequence motifs, phrasing anomalies, LLM concept discovery), stratified by structure/industry/size/era/contested.
- [wp/WP6-ui.md](wp/WP6-ui.md) — timeline UI, swim-lane rendering, storyline cards, cross-deal query.
- [wp/WP7-feedback.md](wp/WP7-feedback.md) — corrections table, storyline feedback, eval sets, re-extraction contract.
- [wp/WP8-drafting-canon.md](wp/WP8-drafting-canon.md) — "how do we phrase X?" tool. Uses PM + Storylines corpus as a canon of drafting patterns; retrieves cited exemplars.
- [wp/WP9-background-drafter.md](wp/WP9-background-drafter.md) — chronology → first-pass Background draft with 4-zone output (draft / provenance / gap report / omissions log).
- [wp/WP10-chronology-reviewer.md](wp/WP10-chronology-reviewer.md) — attorney submits draft chronology; system reviews across 6 dimensions (coverage matrix / sequence issues / ambiguity / privilege flags / storyline preview / comparators).
- [wp/ENTERPRISE-CLAUDE.md](wp/ENTERPRISE-CLAUDE.md) — privilege-preserving deployment for WP8/9/10 (and optionally the rest). Covers VPC posture, LLM allowlist, embeddings, privilege scanner, watermarking, audit logs. Signed off by privilege committee before WP8/9/10 go live.
- [wp/APPENDIX-fixtures.md](wp/APPENDIX-fixtures.md) — verbatim spans from real PM deals to use as unit-test fixtures for the extractor and rules.

---

## Success criteria before ship (MVP gates)

1. Every event stored resolves to a live `filing_version_id + char_span` and passes the three-part guard, or is flagged `unverified` with reason.
2. Every seed rule in WP4 has ≥1 positive fixture and ≥1 negative fixture from real filings.
3. UI can render Redfin's Background timeline without a schema fallback (proves stock-for-stock coverage).
4. UI can render SecureWorks's Background timeline without a schema fallback (proves DEFM14C coverage).
5. Cross-deal query "show deals with a financial advisor conflict clearance event" returns Dyax and Covance from the seed corpus with cited spans.
6. Mining Level 1 (feature outliers) produces an outlier report for the seed corpus with cohort strata that all have n ≥ 20 or are labeled `insufficient_data`.

**Additional gates for attorney tooling track (WP8/9/10):**

7. WP8 canon returns ≥ 3 cited exemplar phrasings for each of 10 seed phrasing questions (e.g. "how do we say the target refused to sign an NDA?"), each carrying `filing_version_id + char_span`.
8. WP9 draft, run on a redacted-to-public version of a sample chronology, produces a draft whose every factual sentence carries a chronology-line citation, plus a non-empty gap report.
9. WP10 review, run on a draft chronology with three intentionally-planted issues (a date inversion, an undefined party, a privileged quote), flags all three in the correct section.
10. Privilege scanner (per `ENTERPRISE-CLAUDE.md §7`) passes the fixture-set unit tests + at least one firm-provided sample set.
11. All rollout gates in `ENTERPRISE-CLAUDE.md §12` are green in staging + prod.

---

## What Codex should not do

- Do not import v1 or v2 architecture files into the code — treat them as history. v3 findings are folded into these WP files.
- Do not embed law firm names, bidder names, or advisor names in code. Everything goes through `actors` table.
- Do not pre-optimize for scale beyond ~5,000 deals; the corpus target is ~5,000 at GA per user.
- Do not build a second `deal_id` minter. PM is the source.
- Do not add UI polish before WP7 feedback loop is wired — corrections must land or extractor quality plateaus.

---

## Handoff to Codex

Read files in this order:

1. This `PLAN.md` (you are here).
2. `wp/WP0-scaffold.md` — start the repo.
3. `wp/WP1-schema.md` through `wp/WP7-feedback.md` in order, following the extraction-track dependency graph above.
4. `wp/WP8-drafting-canon.md`, `wp/WP9-background-drafter.md`, `wp/WP10-chronology-reviewer.md` — attorney tooling track. Start after WP1 + WP5 merged; can run in parallel with WP6/WP7.
5. `wp/ENTERPRISE-CLAUDE.md` — deployment posture. Infra team owns this; must be green before WP8/9/10 go live on any live matter.
6. `wp/APPENDIX-fixtures.md` — use these verbatim spans as unit tests, not as data to embed.

If any WP file conflicts with the non-negotiables in this PLAN, this PLAN wins. Flag the conflict in the PR description; do not resolve it silently.
