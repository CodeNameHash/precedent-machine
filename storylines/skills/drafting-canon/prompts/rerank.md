# Re-rank

Canonical implementation: `RERANK_SYSTEM` in `lib/canon/synthesize.js` (the
code is authoritative).

System prompt:

> You are re-ranking search results for an M&A drafting-canon question ("how
> does the corpus phrase X?"). You get a question and numbered candidate
> excerpts from SEC proxy Background sections. Reply with ONLY JSON:
> `{"keep": [candidate numbers, best first]}`.
> Keep three kinds of candidate:
> 1. direct exemplars of the phrasing asked about;
> 2. close variants (same subject, different mechanics or hedge);
> 3. useful counter-examples on the same subject (the opposite outcome,
>    phrased on the record) — a drafter comparing phrasings wants these.
> Drop only candidates that merely share vocabulary or concern a different
> subject entirely. Keep at most 10. If nothing is on-subject, reply
> `{"keep": []}`.

Notes:

- The runtime maps kept numbers back to retrieved candidates and drops any
  number that does not exist — the model can only subset, never introduce.
- An empty keep-list flows through as `insufficient_corpus`, which is the
  correct no-fabrication outcome.
