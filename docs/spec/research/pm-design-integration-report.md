# Research report: PM design language + integration (agent D)

## Design language
Stack: Next.js 14.2 Pages Router, React 18.3, Tailwind 3.4 + rec-* CSS + styled-jsx. Same versions in DS.
TWO coexisting skins sharing CSS var names: "Corpus" (globals.css :root; legacy pages) and "Mergertrace" (.mtx scope, components/review-v2/MergertraceStyles.jsx; current first-class surfaces: /, /review/[id], /query/*).
Tokens: paper #FAFAF9|#FFFFFF, ink #1A1A18|#1F1F1F, line #E8E7E3|#E0E0E0, accent #1B3FA0 royal blue | #1F1F1F monochrome; buyer green #2F6B43 / seller red #9A3326; 14 --type-* provision colors (Corpus). Fonts: Corpus = Hanken Grotesk everywhere; Mergertrace = Tinos serif (document body 13.5px/1.75) / Inter sans (bold = headings, PARTY NAMES, metric values) / IBM Plex Mono tabular-nums. Radius: Corpus 13px cards; Mergertrace 0 sharp corners forced. RGB triplet vars for Tailwind alpha (tailwind.config.js maps rgb(var(--*-rgb)/<alpha>)).
Fonts SELF-HOSTED (styles/mtx-fonts.css + public/fonts) after a 12.7s Google Fonts hang — DS still uses the @import PM removed; DS must copy self-hosted approach.
Typography roles: Mergertrace party names = Inter bold 16-18px tracking-tight; "ACQUIRED BY" eyebrow = .mtx-meta-label Inter 700 9px uppercase 0.14em #6B6B6B; metrics Inter bold 12-14px.
Chrome: chrome/AppHeader.jsx 64px sticky masthead, brand "Corpus" + 8px accent square, nav Corpus/Query/Library active underline; chrome/TopBar.jsx 56px legacy bar + ViewModeToggle + initials avatar.
Deal header: review-v2 DealHeader.jsx sticky 108px .mtx-masthead — target name, "ACQUIRED BY {acquirer}" + status chip, horizontally scrolling metric columns with priority-based responsive dropping, reads metadata.target_display/acquirer_display. NOT editable inline.
THE EDITABLE BANNER Ben referenced is review-v1/[id].js ~11480-11640: deal header + advisor/person chip row (uppercase pills "FIRM · Party · Partner"), edit-gated "+ Add advisors" → AdvisorsEditorModal (metadata.advisors[] {firm, partner, party, role}, merged PATCH /api/deals) + DealDataEditorModal (deal value + source URL/label/quote → metadata.deal_facts.value_usd, provenance-locked). Edit gating via ViewModeContext (localStorage corpus.viewMode, ?mode=edit; UX split NOT security).
Shared components: UI.js (Skeleton/EmptyState/ErrorState/Breadcrumbs/AIBadge), DealsTable.js (Excel-style sort/filter/chips/shareable URL state), query building blocks (QueryLaunchBox, QueryFilterControls, DealPicker, CanonicalMarketRange), evidence tiers: TermCell "see text" → DocPopUnder (half-screen bottom sheet, auto-scroll to span, windowed ±6000 chars with "show more") → SourceOverlay.jsx (full-screen exact {start,end} highlight, lib/doc-match.js locateQuoteInText). TrustStrip.js per-deal self-audit (% text covered, % quotes verified).
Recommendation: NO extracted package exists; copy don't package — tokens sheet + tailwind theme + UI.js + ViewModeContext + chrome (nav-prop) + DealsTable filter engine; reimplement SourceOverlay/DocPopUnder patterns against DS data. DS's newer components/merger/* + components/ui/* use a shadcn/radix hsl scheme that does NOT match PM — consolidate on PM tokens, drop shadcn parallel system.

## Features to mirror
- Review: /review/[id] card-based, ClauseSidebar with Correct tab; v1 has full EditPanel/edit-schema.
- Corrections: POST /api/corrections/submit; x-editor-key vs EDITOR_KEYS env → auto-apply for approved editors, else weekly queue pages/corrections-review.js; every PATCH auto-logs to corrections table (before/after/context jsonb + reason).
- Query: /query NL box → POST /api/query/interpret (Claude tool-call intent + deterministic fast path) → /api/query/run with 5 typed kinds (DEAL_COMPARE, PROVISION_CROSS_CUT, MARKET_RANGE, FILTER_THEN_LIST, DEAL_TO_MARKET); result pages /query/[kind]/[id] with Share/Export CSV/Save/Duplicate strip. Model for DS rebuild.
- Saved views: saved_queries table (owner, kind, payload jsonb, is_public/is_featured, run_count) on /library.
- Auth: essentially NONE — localStorage pm_user default "Reviewer"; edit mode client toggle; real credentials = EDITOR_KEYS + CRON_SECRET; RLS locked down, all access via service-role server routes. DS should not build heavier.

## Integration surfaces
- PM deals: uuid PK (Metsera 885edae5-49e8-464a-9f33-edd229119d7c), text party columns + metadata jsonb (target_display/acquirer_display, deal_facts.*, advisors[]). agreement_sources (full_text + sha256 + source_url), deal_candidates (EDGAR catalogue via daily cron /api/cron/edgar-watch, status pending→ingested).
- DS→PM hook (one-directional; PM has zero DS references): lib/pm.js client → resolve-deal.js (ilike target ±30d; ambiguous=error; miss→pm_resolution_misses, never mint) → deals_local cache (pm_* cols) + deal_id_aliases (PM re-mints, v3 defect #22) + hourly retry cron.
- Topology: TWO separate Supabase projects. DS uses PM's SERVICE-ROLE key as workaround (PM RLS blocks anon reads on deals) — standing risk; cleanest ask = read-only view/policy on PM.
- PM API routes callable externally: GET/POST/PATCH /api/deals (deep-merge PATCH), /api/provisions, /api/home (CDN 300s), /api/review/[id]/cards, /api/agreement-source, /api/trust/report, /api/query/interpret|run, /api/saved-queries, /api/corrections/submit, /api/search, /api/ask, /api/redline, /api/compare/*; /api/market-stats DISABLED.
- Cross-links: PM review/{uuid} ↔ DS deals/{uuid} pure URL construction (DS already keys on PM uuid); DS deep-links /deals/<id>?tab=background&event=<id>#mk-<id>; DS event citing merger agreement → PM SourceOverlay offsets; deals_local.pm_* cache renders PM-styled headers without cross-DB join.

## State/risk
- /api/market-stats emergency-contained (enabled:false). Don't couple.
- Codex-program governance live and blocking on PM; canonical_v2_staging.* schemas staging/unapproved — DS couples ONLY to serving tables (deals, provisions, provision_cards, agreement_sources).
- Two design systems mid-transition; editable banner only in v1. Adopt token-variable convention, not either skin's hexes.
- deal_id re-mint risk → keep alias table.
