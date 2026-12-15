# Research report: Compiled pipeline inventory (agent B)

## Pipeline map
EDGAR fetch (lib/edgar.js) → ingest (lib/ingest.js): sha256 → immutable filing_versions + Supabase Storage (storage://filings/raw|normalized/{hash}) → normalize (normalize.js, <h_synth> markers, offsets frozen, normalize-v1) → locator (locate-sections.js, locator-v1) → paragraph classifier (heuristic-v1, $0) → LLM extractor (extractor-v0.4.0) writes L1 events + side tables + guarded positions/postures payloads → resolver v2.0.0 (pure passes R1–R6) writes L2 (occurrences, event_references, agreements, positions, postures, interests, holdings, resolver_flags) via persist.js (same-version replay delete; cross-version supersede) → rules engine (23 YAML) → storylines → export (deal-object.js + enrich + basis) → COMMITTED static JSON exports/deal-objects.json → UI/API. deal_id authority = PM Supabase (lib/pm.js, pm_resolution_misses retry cron).

## Verdicts (subsystem table)
- EDGAR client: REUSE AS-IS (in-process token bucket 5rps; needs shared limiter for multi-worker).
- Ingest: REUSE AS-IS (hash-dedupe, immutable versions, ingest_log no silent drops).
- Normalizer: REUSE AS-IS (deterministic, version bump contract).
- Section locator: REUSE AS-IS (per-form branching: proxy family, S-4 family incl F-4, SC 14D9 Item 4, opposition loose+human_review; TOC-vs-body disambiguation). Real corpus exercised: DEFM14A ×10, DEFM14C ×1, S-4/A ×1, DEFA14A ×1; SC 14D9 + opposition fixture-only.
- Paragraph classifier: REUSE/ADAPT (only event+related_party paragraphs reach LLM = major cost lever).
- Extractor prompt (prompts.js, 17 rules + 7-point self-check, verbatim-span contract): ADAPT (architecture carries; enum → action types is the core change).
- Hallucination guard (guard.js/parse.js): REUSE AS-IS. 3-part deterministic post-check + punctuation-fold span location; LLM offsets never trusted; failures stored flagged never dropped; amountInSpan grounds bid numbers; 92.5→98% pass.
- Extract orchestrator (extractor.js/ledger/retry/llm): ADAPT (batching, eager parallel + in-order apply, checkpoint/resume, quarantine, idempotent upserts keyed (fv,span,type,version)).
- Actor resolution: REUSE AS-IS (canonical→alias(scoped)→fuzzy(flag-only)→create; deal-scoped pseudonyms; merges move references, names→aliases).
- Resolver v2 (~1,980 ln): ADAPT — CLOSEST ANCESTOR of new model: positions/postures ledgers + occurrences ≈70% of "actions ledger + typed links"; missing = phase state machine + typed action links. R1 dates (stated/contained/interval/unresolved + 3-tier escalation), R2 mention→occurrence, R3 agreement lineages, R4 positions/postures + proposal bundling, R5 interests, R6 holdings. LLM assist gated, yes/no only. 0 invariant violations.
- Taxonomy (taxonomy.js): ADAPT — 36 term_keys + 17 posture_types as in-code JS data; move to versioned tables.
- Rules engine: ADAPT engine / REWRITE rule pack (all 23 rules key on event_type).
- Mining: ADAPT (framework/persistence good; features re-derive from actions/phases).
- Export: ADAPT basis/enrich pattern; REPLACE Halcyon projection (1,538-ln single file; fmtPrice strips cents at export :118-121).
- Draft/Review/Canon/Feedback: Feedback ADAPT (supersede/correction contract keeper); Draft/Review/Canon ADAPT-or-DEFER (port after query engine).
- UI/API: REPLACE (fixed 3-filter query page reading rules dir from disk per SSR request; 2.3MB committed JSON statically required into lambda; CORS *). Keep citation/deep-link affordances (EventCite, #mk-<id> anchors, "no data is first-class" empty states).

## Current schema (net)
L0: filings (accession-unique, deal_id text), filing_versions (content_hash unique, raw/normalized URLs, section_map), section_paragraphs, ingest_log.
L1: events = mentions (provenance quintuple, event_type PG ENUM 41 values, dates + date_expression, verbatim_span, mention_kind, channel, agreement_type, price fields, positions/postures payload jsonb, guard flag + required unverified_reason, supersede triple, unique key scoped by _extractor_version). Side: event_actors (23-value actor_role + direction), actor_relationships, contingent_arrangements, termination_fees, price_terms (SINGLE MUTABLE merge-upsert surface — debt), actors/actor_aliases.
L2 (regenerable, _resolver_version + superseded_at): occurrences, date_resolutions, event_references (+recapped_in), agreements/agreement_versions, positions (term_key escape-valve constraint, proposal_group_id, value_numeric/unit, proposed_by/directed_at, date_kind), postures, interests, holdings, resolver_flags. bid_terms/term_positions created then dropped.
Product/ops: deals_local, pm_resolution_misses, deal_id_aliases, storylines/storyline_events, storyline_embeddings (pgvector), deal_overviews, event_corrections/storyline_feedback, mining tables, schema_migrations. RLS on, zero policies (service-role only).

## LLM usage & cost
Anthropic only (llm.js): API claude-sonnet-4-5 iff ANTHROPIC_API_KEY else claude CLI 'sonnet'. Extraction ~6–10 batch calls/deal (118 calls / 11 deals; ~95s/call CLI). Resolver assist opt-in. Export enrich 1/deal. Overview 1/deal. No prompt caching despite ~5k-token constant system prompt. ~10–15 Sonnet calls/deal end-to-end; single-digit $/deal at API prices; ~3–8 min/deal wall.

## Env/credentials (names only)
SET: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (but live REST test → 401 "Legacy API keys are disabled" since 2026-07-22 — key DEAD until rotated/re-enabled).
UNSET: SUPABASE_DB_URL, SUPABASE_DB_PASSWORD, SUPABASE_ANON_KEY, PM_SUPABASE_URL, PM_SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY, SEC_USER_AGENT, DS_LLM_*, CRON_SECRET.
→ Migrations CANNOT run from here (run-migration needs SUPABASE_DB_URL/PASSWORD); node_modules not installed. Implementation prerequisites: key rotation, DB conn string, SEC_USER_AGENT, LLM backend.

## Debts the redesign must not repeat
1. Committed-JSON serving (2.3MB git artifact statically required into API; freshness = commit+deploy; ?full=1 ships whole corpus).
2. Corpus-proportional request work (query page reads rules dir from disk per SSR; cross-deal query scans whole corpus per request).
3. Precision lost at render/export (fmtPrice strips cents; pervasive toFixed/toLocaleString → formatted strings not numeric+unit in artifact).
4. Unversioned in-code vocabularies (event_type PG enum additive-only, nda_signed zombie; term/posture registries in JS; UI category taxonomy duplicated twice).
5. price_terms mutable merge-upsert (contradicts append-only discipline).
6. Dual DB access paths (REST client vs raw pg) with hand-rolled retry; RLS-on/no-policies.
7. Dead/duplicate branches (positions-source fallback, v1 export projection, /classic pages).
8. In-process EDGAR rate limiter (needs shared state for parallel ingest).
9. No prompt caching.
10. Filing-type coverage debt (SC 14D9/opposition never validated on real filings; DEFM14C, S-4 one deal each).

## Survival estimate
~15.7k lines lib + ~2.5k pages/components: REUSE AS-IS ≈25% (L0/L1 provenance spine), ADAPT ≈30%, REPLACE ≈45% (enum + everything keyed on it, Halcyon projection, deal-view UI, fixed-filter query, static serving). Roughly half the code and ALL the invariants survive.
