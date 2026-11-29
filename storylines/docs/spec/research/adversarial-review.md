# Adversarial Fable review — surviving findings (condensed)

FATAL 1: No versioned concept layer between NL front door and the two substrates (actions + positions). Flagship answers are per-query LLM improvisations over a union (e.g. "turning down exclusivity" = exclusivity_declined ∪ proposal_response_given[reject|counter, term=exclusivity] ∪ adverse positions ∪ decline-by-shortening). Different days → differently incomplete answers. FIX: curated versioned `concepts` table (concept → typed-predicate union, owner-approved); compiler must hit a concept or say so. Also bridges old 12-deal corpus to new taxonomy.

S2: Open-world/flagged rows invisible to typed queries → silent incompleteness (5.5–8k dark rows at 500 deals). FIX: mandatory coverage footer on every result set ("N unclassified/flagged candidates matched text filters, excluded — view"), via lightweight text/attribute index over open-world pool.

S3: "Paused→restarted" query built on missing data (22 pauses vs 2 resumes; resumption under-extracted 10x; process_paused conflates pause/termination/withdrawal). FIX: F10 split + resumption recall as extractor eval target with measured bar before the sequence query ships; "coverage: low" banner until then.

S4: No compiler behavior for out-of-taxonomy questions; no-RAG removes safety net. FIX: 3-outcome contract: (a) concept hit; (b) legible typed query echoed for confirmation; (c) explicit "not answerable from typed index" + bounded BM25 verbatim-text search (canon machinery, indexed not RAG).

M5: Fan-out rows share one quote → phrasebook repeats; Forest City dominates top-K. FIX: dedupe on (filing_version, span); cap per-deal contribution (max 2) before filling K.

S6: Review queue corpus-proportional, no reviewer assigned (45–140 hrs at 500 deals; infeasible at 5k). FIX: triage tiers (auto-park low-signal), batch adjudication UI (approve-as-type clusters), stated displayed unresolved-rate as product metric.

S7: Taxonomy churn forces full re-extraction ($2.5–5k + days per bump at 500; $25–50k at 5k); version skew correlates with deal era, corrupting era cohorts. FIX: freeze taxonomy v1 after 25-deal pilot burn-in BEFORE backfill; type promotions as resolver-layer relabels over stored spans (no LLM re-run); stats stratify by extractor major version.

M8: SC 14D9 + opposition paths never validated on real filings (DEFM14C, S-4 one deal each) — quietly thin deals skew stats. FIX: 10-real-filing validation per path with per-path coverage metrics vs DEFM14A baseline before bulk backfill on that path.

m9: Backfill throughput: 25–67 hrs sequential; shared EDGAR limiter + prompt caching (5k-token constant prompt) needed.

S10: positions/actions/consideration-packages triality → double-count risk; four homes for exclusivity. FIX: packages = derived projection materialized from positions (with _basis provenance), never independently written; per-concept authority order (agreements lineage > action > position); compiler honors it.

S11: Sequence semantics over fuzzy dates unspecified (30% fuzzy; Metsera endgame 18 undated). FIX: three-valued logic; conservative interval evaluation (match if any consistent assignment, flagged); results report matched / excluded-as-unknowable counts.

M12: Aggregate/cohort actors vs per-track phases (FC 44 parties, 19 NDAs in one sentence). FIX: cohort tracks first-class (one row, cardinality N, member resolution optional); explicit level: track|deal parameter on sequence/phase kinds, echoed in results.

M13: 13+ link types exceed extraction recall → sparse-graph queries look authoritative. FIX: per-link-type recall in eval; traversal query kinds ship only above recall bar; others banner-flagged.

M14: Phrasebook grouping result-proportional → corpus-proportional in disguise at 5k. FIX: precompute phrasing-cluster IDs per (action_type, attrs) at ingest (L3 REUSE machinery); query-time = indexed top-K per cluster. Market-stats = precomputed aggregates + indexed drill.

m15: NL compile nondeterministic. FIX: echo compiled query legibly; cache compile keyed on normalized question; saved queries as sharing primitive.

S16: DS holding PM service-role key = cross-project write credential in near-zero-auth product. FIX: PM read-only policy/view as HARD prerequisite; never store PM service key in DS. DS own key dead (rotate first).

M17: deal_id re-mint + shareable links = link rot. FIX: saved queries/deep links store DS-stable ids, resolve through alias table at run time; report "1 deal unresolvable" not silent drop.

m18: Token drift — follow report (adopt var convention, copy-don't-package, drop shadcn).

S19: Edit-in-place collides with replay-delete L2 regeneration — corrections silently lost, audit log misleads. FIX: edits NEVER in-place on L2; overlay rows (human-attested, version-prefixed); resolver re-applies after every replay; conflict queue when regeneration contradicts an edit. Schema from day one.

S20: Eval/merge-gate dataset dies with the enum (fixtures keyed on event_type) — gate empty exactly when new 78-key extractor ships. FIX: gold-set task before backfill — relabel 12-deal corrections corpus + stratified sample incl. all 10 boundary pairs under new taxonomy; gate extractor on it.

M21: "Who" column is fiction (localStorage names, shared keys); no concurrency control. FIX: per-person editor keys; optimistic concurrency (row version, conflict on mismatch).

M22: Market stats from Background-only misstate term-level facts (go-shop, fee tiers live in agreement sections; taxonomy §4 says so). FIX: v1 stats restricted to process-conduct stats genuinely Background-derivable (outreach counts, pause/restart rates, exclusivity grant/decline); term-level stats labeled out-of-scope or sourced from PM provisions.

m23: Deferred list honest (canon returns quickly; drafter genuinely better at 500 deals).

S24: "Ground-up rebuild" is the wrong frame. REUSE 25/ADAPT 30/REPLACE 45; resolver v2 = ~70% of target model, 0 invariant violations; naive rebuild re-inherits solved bugs (duplicates without mention→occurrence). FIX: reframe as "new query/serving layer + taxonomy v2 migration on existing L0–L2 spine"; resolver passes modified not rewritten unless eval forces; SHIP QUERY ENGINE AGAINST EXISTING 12-DEAL CORPUS (old taxonomy through concept layer) BEFORE 500-deal backfill.

Top-3 pre-code fixes: concept layer (1); edit-overlay semantics (19); gold eval set (20). Fourth pre-backfill: review triage (6).

Verdict: design delivers fast+cited at 500 deals but not authoritative-as-briefed without the epistemic plumbing (concept layer, coverage contract, eval set, edit survival). Cheap now, near-impossible to retrofit. Fix first and the design holds.
