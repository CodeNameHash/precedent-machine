# WP6 — UI and query surface

## Goal

Attorney-facing UI that renders the event graph, storylines, and cross-deal queries. Same visual language as PM (Next.js pages router, minimal design). Every rendered fact carries a click-through to its cited verbatim span in the source filing.

## Views

### Deal timeline

- **Swim lanes** — one per major actor (target board, bidder, target advisors, bidder advisors, activists). Events render as points or bars (bars when `date_end > date_start`).
- **Process gaps** rendered as visible breaks with reason tooltip (`process_paused` → `process_resumed` pair).
- **Conflict badges** on actor names — click reveals related `actor_relationships` rows.
- **Contingent arrangement callouts** in a right-side rail — royalty financings, 280G, retention, rollovers.

### Storyline cards

- One card per fired storyline. Headline + severity meter + supporting event links + "why this fired" (rule name + version).
- **Empty states**: "No storylines fired for this deal" is a first-class state, not a placeholder.

### Cross-deal query

- Prompt bar accepts natural language ("show me deals with two-tier termination fees > 3.5% in biotech since 2022").
- LLM converts to a query against the event graph; UI shows the SQL/query object for lawyer review before running.
- Results render as a deal grid with the trigger event span quoted inline.

### Section browser

- Above the timeline, render sections (Background, Reasons, Interests, Fairness Opinion, Prospective Financials) as tabs, each with the verbatim text and events highlighted inline.

## Empty states — first class

- Section not present in filing → "Filing type `DEFM14C` typically omits section X." (Not a blank.)
- Section extracted but no events matched a rule → "Extraction complete. No storylines fired."
- Extraction not yet run → "Queued for extraction (run started at ...)."
- Extractor errored → surface the error type, offer re-run.

## Consumer of new features (WP8-WP10)

- Timeline view links out to WP9 (Background drafter) with the deal's chronology pre-loaded.
- Any storyline card can pivot into WP10 (Chronology reviewer) with the corresponding events pre-loaded.
- WP8 (drafting canon) lives at `/canon` as its own top-level route; results also embed inline as tooltips over provision clauses when viewing a merger agreement pulled from PM.

## Verify

- [ ] Redfin deal renders full timeline with two financial advisors on target side (Goldman + Morgan Stanley), disclosure-letter event visible.
- [ ] SecureWorks renders without special casing despite DEFM14C.
- [ ] SkyWater renders with note "Background sourced from acquirer S-4/A".
- [ ] Cross-deal query surface returns Apogee, Dyax, Covance for "financial advisor conflict discussed" prompt.

## Exit criteria

Attorney can find a specific deal, read the Background with events highlighted, view storylines with citations, and pivot to WP8/9/10 features from the deal view.
