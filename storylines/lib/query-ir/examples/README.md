# Query IR worked examples (WP-V5-009)

Five validator-clean examples of the one query language (REBUILD-ROADMAP.md
III.0). Every compiled query, concept predicate, and `drill_query`/saved-query
payload is this JSON dialect; `lib/query-ir/validate.js` is the single entry
point and executors reject un-validated IR. All examples are exercised by
`tests/query-ir/validate.test.js`.

| File | Kind | Shows |
|---|---|---|
| `exclusivity-declined-union.json` | PHRASEBOOK | The `exclusivity_declined` two-substrate union (actions selector ∪ `proposal_response_given[valence∈{reject,counter}]` with exclusivity term via positions join ∪ position-pattern decline-by-shortening), each branch annotated with its thread-precondition note per taxonomy v1.1 amendments item 28 |
| `sequence-dormant-resumed.json` | SEQUENCE | Fuzzy-date sequence (dormant → discussions_resumed, `min_days` 60) with notes walking fixture rows through the III.0 interval algorithm: MATCH vs POSSIBLE vs NO |
| `phrasebook-concept-ref.json` | PHRASEBOOK | Query by `concept_ref` only — server-side expansion to the pinned concept version |
| `aggregate-cohort-drill.json` | AGGREGATE | `stat_key` + cohort predicates + a nested drill query (itself full IR) that must reproduce the published n |
| `filter-list-tender-multitrack.json` | FILTER_LIST | Deal list purely from `deal_filters` (structure=tender_offer, track_count≥3) |

## Conventions used (and where they come from)

- **`note` fields** are allowed on every object as documentation; they carry no
  execution semantics. Schema forbids all other unknown properties.
- **Dotted field paths** (`positions.term_key`, `action.valence`) denote exactly
  one hop across a fixed FK the executor knows (actions↔positions/postures,
  track_phases↔track). One-to-many hops mean EXISTS. No arbitrary joins in the
  IR; per-deal candidate sets stay index-bounded (III.0).
- **`requires_prior`** on a selector encodes a thread precondition: the matched
  row must belong to an `action_links` thread of the given `link_type` that
  contains an earlier row matching the inner selector. Added so amendments item
  28 ("REQUIRE a prior exclusivity_requested in the same responds_to thread")
  is expressible in the IR instead of in prose. One level only.
- **Sequence gaps** evaluate pairwise over `[lo,hi]` date intervals:
  `min_days` uses `later.lo − earlier.hi`, `max_days` uses
  `later.hi − earlier.lo`. MATCH iff every consistent assignment satisfies;
  POSSIBLE iff some but not all (unresolved dates always POSSIBLE); else NO.
  `track_phases` steps pick their boundary interval via `anchor: start|end`
  (default `start`).
- **Kind-conditioned fields**: `sequence` only on SEQUENCE, `aggregate` only on
  AGGREGATE, `deal_id` only on DEAL_VIEW, `text` only on TEXT_SEARCH.
  `select` and `concept_ref` are mutually exclusive everywhere.
- **`limit_contract`** (`page_size` required, `per_deal_cap` optional) may
  appear on any query; executors apply registry defaults when absent.
