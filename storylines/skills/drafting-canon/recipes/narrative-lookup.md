# Recipe — Background-narrative phrasing lookup

For questions like "how do we phrase 'the board considered X and dismissed
it'?" — process/board narrative, not clause mechanics.

1. Parse the question (`prompts/query-parse.md`). Expect `intent: narrative`.
2. Load the narrative corpus: Storylines `events` (non-superseded) joined to
   `phrasing_stats` and `deals_local` — `loadNarrativeCorpus` in
   `lib/canon/load.js`.
3. Retrieve + rank:
   ```js
   const { retrieveExemplars } = require('lib/canon/pipeline');
   const result = retrieveExemplars(docs, request);
   ```
   - unverified events (failed WP3 guard) and phrasing anomalies are never
     exemplars;
   - low perplexity = corpus-typical = preferred;
   - cohort filters ({sector, era_min}) narrow the corpus first.
4. LLM re-rank (`prompts/rerank.md`), then synthesis (`prompts/synthesize.md`)
   only if >= 3 exemplars survive.
5. Render: canonical pattern, then each exemplar as
   `[Target / Acquirer (year)] "verbatim span" — fv <filing_version_id> @
   <char_start>-<char_end>`, then drafting notes, then confidence with count.
6. If fewer than 3 exemplars: report `insufficient_corpus` with the count and
   what WAS found. Do not pad with off-subject spans.

CLI equivalent:

```
node scripts/canon-query.js --q "how do we say the board considered and dismissed X" \
  [--cohort sector=biopharma,era=2022+] [--no-llm] [--json]
```
