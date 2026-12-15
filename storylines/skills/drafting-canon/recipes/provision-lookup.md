# Recipe — provision phrasing lookup

For questions like "how do we phrase a two-tier termination fee tied to a
window shop?" — merger-agreement clause language.

1. Parse the question (`prompts/query-parse.md`). Expect `intent: provision`.
2. Load the provision corpus: PM `provisions` (read-only) via
   `loadProvisionCorpus` in `lib/canon/load.js`.
3. Retrieve + rank as in the narrative recipe. Provision rows have no WP5
   phrasing stats; ranking is relevance-only with per-deal diversity.
4. LLM re-rank + synthesis identically.
5. Render citations as `PM provision <id> (deal <pm_deal_id>, <type> /
   <category>)`.

## Provenance caveat (recorded deviation)

The WP8 spec cites PM `evidence_quotes` as the provision corpus. The PM
instance reachable from this environment exposes `provisions`
(id, deal_id, type, category, full_text) but no `evidence_quotes` or regions
table, so provision-mode citations carry the PM provision id and deal rather
than a filing char span. Surfaces must label these as PM-provenance. If PM
later exposes evidence_quotes with spans, switch `loadProvisionCorpus` to it
and citations become uniform with narrative mode.

CLI equivalent:

```
node scripts/canon-query.js --q "two-tier termination fee window shop" --mode provision
```
