# WP8 — Drafting canon: "how do we typically phrase X?"

## Goal

Turn PM's corpus of extracted provisions into a queryable drafting canon. An attorney can ask "how do we typically phrase a two-tier termination fee tied to a window shop?" and get canonical drafting examples pulled from real precedents, ranked by cohort relevance, with citations.

This is a **read-only** consumer of PM's schema and Storylines' event graph. It does not mutate either. It runs entirely against the enterprise Claude endpoint (see `ENTERPRISE-CLAUDE.md`) so no privileged text leaves the firm.

## Scope

Two request modes:

1. **Provision phrasing lookup** — "how do we phrase X provision?" → returns canonical clauses from PM + variants + rationale.
2. **Background-narrative phrasing lookup** — "how do we phrase 'the board considered X and dismissed it'?" → returns real Background verbatim spans matching the intent.

## Data sources

- PM `provisions` + `evidence_quotes` (canonical clauses PM already extracts).
- Storylines `events.verbatim_span` (Background narrative language).
- PM `deals` for cohort filtering.

Both source tables carry provenance. Every returned drafting example carries a citation link back to the source filing.

## Retrieval architecture

Vector search (pgvector) over two corpora:

1. **Provision corpus** — one embedding per `evidence_quote` from PM.
2. **Narrative corpus** — one embedding per `events.verbatim_span` from Storylines.

Embedding is done via the enterprise Claude endpoint (or a local sentence-transformer if the endpoint doesn't expose embeddings — see `ENTERPRISE-CLAUDE.md` for the fallback). Model + dimension stored on each row (WP1 defect fix).

At query time:

1. LLM parses the user's question into a structured request: `{intent: provision|narrative, provision_type?: TERMF|GO-SHOP|..., topic?: string, cohort?: {...}}`.
2. Vector search returns top ~50 candidates.
3. Re-ranker (small LLM) narrows to top 8-12, filters out low-relevance hits.
4. LLM synthesizes an answer showing 3-5 example clauses, notes their differences, and cites each.

## Output format

```
Question: "How do we phrase a two-tier termination fee tied to a window shop?"

Canonical pattern:
  A "window shop" tier reduces the target's termination fee if the target accepts a
  superior proposal from a party the target contacted during a defined post-signing
  window (typically 30-45 days).

Corpus examples:
  1. [STAAR Surgical / Alcon (2025)] — full fee $43.4M, reduced $14.5M during 45-day window.
     Verbatim: "The reduced fee is payable if the Company enters into a Superior Proposal with a
     party from whom the Company has received a written acquisition proposal during the 45-day
     period following the date of this Agreement..."
     [link to source]

  2. [Duckhorn / Butterfly (2024)] — go-shop tier variant. Verbatim: "..."

  3. [SkyWater / IonQ (2026)] — no two-tier, single fee; useful counter-example.

Drafting notes:
  - Trigger conditions differ: some tie to "party contacted during window", others to
    "acquisition proposal received during window."
  - Fee ratio (reduced/full) in the corpus ranges from ~30% to ~50%.
  - Absent a window-shop tier, corpus norm is single-tier target-pays 2-3.5% of equity.

Confidence: MEDIUM (3 corpus examples in the last 3 years).
```

The output always shows:
- The **canonical pattern** (LLM's synthesis).
- 3-5 **corpus examples** with verbatim quotes and citations.
- **Drafting notes** on variants.
- **Confidence** with the count backing it.

## As a skill file (for enterprise Claude consumers)

Package this as a first-class skill for Claude for Enterprise:

```
skills/drafting-canon/
├── SKILL.md                 # description + usage
├── prompts/
│   ├── query-parse.md
│   ├── rerank.md
│   └── synthesize.md
└── recipes/
    ├── provision-lookup.md  # step-by-step for provision phrasing
    └── narrative-lookup.md  # step-by-step for Background phrasing
```

Enterprise Claude loads the skill when a user asks a drafting question. The skill runs the pipeline locally against the firm's PM + Storylines Supabase (both in the firm's VPC).

## Query surface

Web UI at `/canon` with:
- Free-text prompt bar.
- Cohort filter chips (industry, size, era, structure).
- Result cards with verbatim quote + citation + "add to draft" button (copies text).

CLI (for the Codex workflow): `node scripts/canon-query.js --q "two-tier termination fee window shop" --cohort industry=biopharma,era=2022+`

## Cost / performance

- Embedding refresh: overnight cron; incremental (only new PM provisions and new Storylines events).
- Query latency target: p95 < 3s.
- Cost per query at enterprise Claude Sonnet pricing: < $0.02.

## Verify

- [ ] Ask "how do we phrase a CVR tied to FDA approval?" — returns Dyax as top hit with the FDA-approval CVR clause.
- [ ] Ask "how do we phrase a reverse termination fee for antitrust failure?" — returns SkyWater (7.5%) and (from broader corpus) hell-or-high-water alternatives.
- [ ] Ask "how do we phrase 'no director had a conflict'?" — returns Dyax's blanket clearance language.
- [ ] Every returned example includes a working citation link to the source filing.
- [ ] "Empty" queries (no matches) return a candid "no examples in the corpus for this pattern" instead of hallucinating.

## Exit criteria

Skill file loads in enterprise Claude, `/canon` route serves queries against the corpus, output always cites, cohort filters affect results, and pipeline never sends user's own draft text to any outbound service (see `ENTERPRISE-CLAUDE.md`).
