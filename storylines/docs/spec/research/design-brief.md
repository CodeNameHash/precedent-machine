# Deal Storylines rebuild — design brief (pre-adversarial-review)

## Owner requirements (Ben, M&A lawyer; decided in brainstorming)
1. Rebuild deal-storylines ground-up, QUERY-FIRST. Borrow Codex/Canonical-Corpus legal-semantic ideas (definitions-first rigor, party-specific instances, open-world candidates, "plausible-but-wrong is worst failure class") but NONE of its certification bureaucracy.
2. Corpus: ~500 deals v1 (build out slowly going back in time), architected for 5k+. All four filing paths (DEFM14A/PREM14A, DEFM14C, S-4, SC 14D9). Auto-ingest capability built but not enabled initially.
3. Query engine: typed action index precomputed at ingest + NL front door (LLM translates English → typed query ~1s; results instant DB hits, deterministic, cited). Pattern/sequence queries over phase intervals. NO RAG at query time.
4. Taxonomy: curated action taxonomy Ben approves (~78 keys drafted from corpus, 16 families) + open-world review queue (~10-15% expected volume). Attributes not types (channel, valence, posture, conditionality, cause, etc.).
5. Audience: Ben + colleagues soon. Light auth (PM-style: no heavy auth; edit-mode toggle, editor keys).
6. Editorial: edit-in-place for all signed-in users, every edit logged (who/when/what), review feed. Review tray must show disclosure text in place; disclosure dropdowns expand up/down for more context (stored wide context window).
7. Outputs: phrasebook results (grouped verbatim quotes w/ citations, deep-link to filing, expandable context); copy/export with citations (Word/email-pasteable); shareable saved queries (living links); market-stats aggregates with drill-down to cited actions; generated reports shareable via email/PDF.
8. v1 sections scope: Background of the Merger only. Drafting features (background drafter, chronology reviewer, canon pages) deferred to v2 but architecture must not preclude them (they exist in codebase, verdicts ADAPT/DEFER).
9. SPEED IS A FEATURE: no bloatware; bounded indexed queries only; nothing corpus-proportional at request time; PM was rewritten for query speed and DS must match.
10. FULL PM INTEGRATION: same design language (PM token system, Mergertrace direction), same features where sensible (editable party/advisor banner on deal header, corrections flow, saved queries/library, evidence overlay patterns), same deal_id namespace (PM uuid authority, never mint), cross-links both ways.
11. Fix-by-design (Metsera bugs observed): per-share vs aggregate vs dividend vs CVR confusion structurally impossible (headline derived, never naked); CVR first-class; who-does-what-to-whom precision at schema level.

## Core data model (Section 1 as approved directionally by Ben, amended by research)
- `actions` ledger: one party doing one thing to/with another at one moment. action_type (curated taxonomy), actor_id, counterparty_id (nullable for internal/board actions), on_behalf_of (both sides can act via agents), subject_party (third-party-subject actions), occurred_on + date_kind {stated, contained, interval, unresolved} (KEEP current 4-kind machinery + method + anchor; not a single precision flag), verbatim span char offsets into immutable filing_version + wide context window, guard flags, confidence.
- Actions OWN N positions + M postures (keep existing ledgers as substrate; 616 positions / 196 postures already answer the flagship phrasing queries).
- `action_links` typed directed: responds_to, supersedes, triggered_by, implements, concurrent_with + AMENDMENTS from corpus research: part_of (occasion containment — 21% of corpus), matches (cross-thread), conditioned_on, withdraws_from/terminates (targets process/track/agreement), expires, retells (mention→occurrence machinery must survive), action→agreement edges.
- `consideration_packages`: components {form: cash|stock|CVR|earnout|special_dividend|preferred, amount|range, unit: usd|usd_per_share|ratio|pct_ownership|pct_premium, per_share|aggregate, payer, contingency, deadline, reference_price}; package-level conditions[], valid_until, value_basis {nominal|npv|implied_at_reference}. Headline ALWAYS derived (_basis formula+cited-inputs pattern).
- `party_relationships` extended to cover holdings/activist stakes/family relationships + status lifecycle (disclosed→cleared), not just advisor/counsel roles.
- Derived phase layer: per-(deal × counterparty) TRACKS (pre_contact→contacted→nda/diligence→bidding(round_n)→negotiating_documents→exclusive(holder)→withdrawn|declined|signed→topping_period→amended|terminated) + thin deal-level overlay (quiet_exploration|announced_process|paused|concluded_standalone|signed|contested_post_signing). Fuzzy/unresolved boundary tolerance. No go-shop states yet (0 corpus instances).
- Provenance non-negotiables unchanged: immutable filing_versions, char offsets, extractor version, 3-part hallucination guard, store-flagged-never-drop, supersede-never-delete, mention/occurrence split with recap/retelling references.

## Serving/architecture direction
- Postgres/Supabase (DS project; PM stays separate project, read via cached deals_local + alias table).
- Precomputed indexed actions/positions/phase tables; query = NL → typed query compile (small LLM, PM interpret-style with deterministic fast path) → bounded indexed SQL → phrasebook cards.
- PM-style typed query kinds + saved_queries/library + share/export.
- UI: PM token system (self-hosted fonts), Mergertrace-direction chrome, editable party/advisor banner (v1-style AdvisorsEditorModal pattern), evidence tiers (see-text → bottom-sheet → full overlay with exact span highlight), TrustStrip-style per-deal audit, narrated storyline view retained as deal-page surface over the actions ledger.
- Reuse verdicts from inventory: L0/L1 spine (edgar, ingest, normalize, locator, classifier, guard) REUSE; extractor/resolver/taxonomy/rules/mining/feedback ADAPT; Halcyon export projection, fixed-filter query page, committed-JSON serving REPLACE.
- Known debts to kill: committed 2.3MB JSON serving, corpus-proportional SSR, render-time precision loss, unversioned in-code vocabularies, price_terms mutable upsert, dual DB paths, no prompt caching.
- Ops prerequisites: Supabase key rotation (legacy keys disabled), DB conn string, SEC_USER_AGENT, ANTHROPIC_API_KEY, pnpm install.
