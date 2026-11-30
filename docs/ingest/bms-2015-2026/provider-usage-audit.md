# Provider usage and reviewed facts

A resumed section attempt can retrieve a completed response from storage. The stored row preserves the original request and response for replay. Its top-level tokens, duration and cost record zero. The old cost report also read the original provider's nested token breakdown, which counted the same work twice. The corrected report counts both logical records and shows how many reached the provider. It measures traffic, cache use, generated text and provider elapsed time on the latter.

## Comparison by stage

The figures below come from read-only queries on November 30, 2026. Each pair shows the previous report followed by the corrected count. A single number indicates agreement. DeepSeek supplied no thinking-token breakdown for Apogee. The dollar amounts below are the existing provider ledger estimates.

| Run and stage | Records / provider calls | Fresh input | Cache reads | Cache writes | Reported thinking tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Apogee extraction | 155 / 141 | 16,775,616 → 14,631,159 | 6,679,552 | 0 | — |
| Apogee residual | 112 / 105 | 129,814 → 107,468 | 47,232 → 44,288 | 0 | — |
| Apogee routing | 112 / 105 | 108,812 → 91,334 | 476,032 → 446,464 | 0 | — |
| Metsera extraction | 135 / 133 | 270 → 266 | 108,532 | 9,036,558 → 8,859,764 | 1,025,312 → 1,007,422 |
| Metsera residual | 87 / 86 | 174 → 172 | 1,587 | 275,799 → 271,149 | 62,390 → 61,146 |
| Metsera routing | 87 / 86 | 174 → 172 | 8,783 | 860,835 → 849,734 | 43,096 → 42,084 |

All 309 stored Metsera requests still reconstruct exactly. Restricting the encoding benchmark to the 305 requests that actually went to Claude gives 25,120,080 original UTF-8 bytes and 20,176,969 compact bytes, a **19.678% reduction**. All 305 decoded originals matched. Raw bytes establish neither metered tokens after compaction nor subscription savings. Run `measure-stored-span-references.js --run 07922e92-a778-483a-b843-96f230050e9c` for both populations. Older snapshots without the resume marker report a null provider subset.

## Where another experiment could pay off

Extraction consumed **$16.912594 of $17.093921** (98.94%) on the published Apogee run. Its ten most expensive sections supplied **292 of 733** accepted facts (39.84%) for **$5.628531** (32.93% of the run). The seven sections that produced zero proposals together cost **$0.435292** (2.55%). Those outcomes were known only after review. They do not justify skipping whole sections on a new agreement.

Metsera extraction used **8,968,562 of 10,100,159** input tokens and **1,898,999 of 2,102,852** output tokens. Thinking accounted for **1,007,422** extraction output tokens (53.05%). Comparing effort settings on the same clauses, with independent review of exceptions, party roles and missing obligations, would test how much of that effort buys legal accuracy. The published Apogee and pending Metsera runs used different providers.

The following read-only query reproduces the old and corrected stage counts. Both runs have zero provider-failure rows requiring a nested raw-response lookup.

```sql
WITH calls AS (
  SELECT run_id, call_kind, resumed_from_model_call_id IS NULL AS sent,
         (response #>> '{usage,input_tokens}')::bigint AS fresh,
         (response #>> '{usage,cache_read_input_tokens}')::bigint AS reads,
         (response #>> '{usage,cache_creation_input_tokens}')::bigint AS writes,
         (response #>> '{usage,output_tokens_details,thinking_tokens}')::bigint AS thinking
  FROM product_model_calls
  WHERE run_id IN ('03e04ede-f4e4-432a-8d13-41ae84b33c38', '07922e92-a778-483a-b843-96f230050e9c')
)
SELECT run_id, call_kind, count(*) AS records, count(*) FILTER (WHERE sent) AS provider_calls,
       sum(fresh), sum(fresh) FILTER (WHERE sent), sum(reads), sum(reads) FILTER (WHERE sent),
       sum(writes), sum(writes) FILTER (WHERE sent), sum(thinking), sum(thinking) FILTER (WHERE sent)
FROM calls GROUP BY 1, 2 ORDER BY 1, 2;
```

The section-yield calculation groups all Apogee model-call costs by `structure_node_id` and left-joins the same run's `product_review_sessions.state.items` aggregated by that node, filtering items to `kind='PROPOSAL'`. The join reconciles to 97 sections, 859 proposals and 733 accepted proposals. The ten-section ranking uses descending total cost with node ID as the tie-break.
