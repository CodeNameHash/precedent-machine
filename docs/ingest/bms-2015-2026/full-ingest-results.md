# Full-ingest results

The production run, the recorded-answer replay and the concurrency simulation answer different questions. Only the production run has a provider usage ledger. The BMS cohort below was exercised through source preparation.

| Question | Test | Result |
|---|---|---|
| How much input does exact text reuse save across an entire ingest? | Re-encode every stored request from the real Pfizer–Metsera run, then reconstruct and verify each original request. Include routing, residual review and extraction. | 309 of 309 matched. Total system-plus-user UTF-8 bytes fell from 25,591,296 to 20,564,037 (19.64%). The trial did not measure new answers, billed tokens or a weekly subscription balance. |
| Can the full source be prepared faster without losing a cross-reference or an operative word? | Compare the serialized source context and residual paragraphs for every section in two signed agreements. | RayzeBio fell from 76.6 to 2.9 CPU seconds and MyoKardia from 75.0 to 2.1. The 176 sections and 1,115 paragraphs produced the same digests. The new path also prepared all 792 sections and 4,969 residual paragraphs across the seven public-target BMS agreements. |
| Does the source optimization survive a complete draft? | Isolate the CPU-only change and replay the entire Modiv recording through validation and in-memory Review. | Final draft CPU fell from 296.1 to 9.1 seconds. Both versions produced the same serialized draft and draft ID across 106 sections and 297 recorded calls. This test preceded the separate citation repair below. |
| Can a code fix be tested without another generation? | Build and replay a complete Concho agreement from recorded fixture answers through the compact CLI format. Change a material qualifier in a separate strict-match regression. | All 272 requests matched with zero live calls. The draft ID and all 3,844 coverage assertions matched. The changed qualifier caused an exact-match miss. |
| Can several workers finishing together multiply the cost of finalization? | Make eight loops reach the last section together within one hosted worker invocation. | The graph load, finalization and final read each ran once, down from eight. This result does not establish how much of the historical Metsera delay was due to concurrent loops. |
| Can accurate source offsets still support the wrong summary? | Trace every accepted Modiv replay row to its source bytes, including both parties’ definition of knowledge. Exercise an edited citation in the Review sidebar with the NCS fixture. | The original Modiv recording adapter retained the definition head and lost the operative party-specific wording. After repair, all 45 accepted replay statements occur in their linked source passages, including Parent’s inquiry requirement. Acceptance was simulated. The Review sidebar also follows the reviewer’s selected citation. |
| What is a measured cost per published fact? | Reconcile all 379 Apogee generation 1 paid DeepSeek API call records with its active release. | The ledger records $17.093921 and 733 released facts, or $0.02332 per fact. Unpersisted failed usage is unknown. The database distinguishes a ready extraction draft from an accepted and published release. |

The 201-entry earlier register included product design, usability and archival decisions. It was not a set of 201 whole-agreement extraction experiments. For future subscription comparisons, retain the same source version and score clause coverage, materially correct wording, citation support and accepted facts alongside actual metered usage.

[Full-run prompt replay](span-reference-trials.md) · [Source preparation benchmark](full-ingest-cpu/) · [Final Review trace](final-review/README.md) · [Real run and publication audit](../analysis-run-status.md)

## What to optimize across deals

The corrected [provider usage audit](provider-usage-audit.md) separates 305 actual Metsera sends from four locally resumed records. Across those 305 requests, exact wording references reduced serialized input by 19.678%, with identical reconstruction. The old ledger counted original cache and reasoning usage again on a resumed record.

Extraction took $16.912594 of the $17.093921 recorded on the published Apogee generation (98.94%). Even eliminating routing and residual costs there would have saved at most $0.181327. On the independent Metsera run, extraction accounted for 8,968,562 of 10,100,159 recorded input tokens (88.8%) and 1,898,999 of 2,102,852 output tokens (90.3%). The jobs used different providers. The dollar amount belongs to the paid Apogee run.

Grouping by call kind reproduces these totals from the product ledger:

```sql
SELECT run_id, call_kind, count(*) AS calls, sum(input_tokens) AS input_tokens,
       sum(output_tokens) AS output_tokens, sum(cost_microusd) AS recorded_microusd
FROM product_model_calls
WHERE run_id IN ('03e04ede-f4e4-432a-8d13-41ae84b33c38', '07922e92-a778-483a-b843-96f230050e9c')
GROUP BY run_id, call_kind
ORDER BY run_id, call_kind;
```

The ten most expensive Apogee sections supplied 292 of 733 published facts (39.8%) for $5.63 (32.9% of the run). The seven sections that yielded zero proposals cost $0.44 altogether. Even perfect foreknowledge would have saved only 2.55% by skipping those sections. The 133 metered Metsera extraction calls attributed 1,007,422 of 1,898,999 output tokens to thinking. That makes reasoning effort worth a controlled comparison, particularly where the source contains nested conditions. Neither run establishes which lower-effort model preserves legal recall.

### Can one deal supply another deal’s answer?

Across seven signed BMS agreements, 62 of 792 substantive sections had an exactly identical text in another agreement. When we also required identical wording and order for the operative passages, chapeaux, definitions and cross-references supplied to the model, only 32 qualified. Those 32 account for 12,726 of 2,326,764 section bytes (0.55%), counting both copies of every match. Allowing whitespace and section-number differences in the section text alone increased that count to 66. Across paragraphs, 1,211 of 4,969 had exact counterparts, representing 158,146 of 2,321,810 bytes (6.81%).

These are generous candidate counts. They include the first occurrence, disregard source-specific IDs and do not establish that a conclusion, citation or coverage decision will transfer. Reusing a tested extractor and its vocabulary across deals has a broader application than copying signed conclusions. Reproduce the counts with [the cross-deal comparison](measure-cross-deal-reuse.js) and the seven [hash-pinned filing bundles](source-verification.json).

```sh
node docs/ingest/bms-2015-2026/measure-cross-deal-reuse.js /path/to/prepared-bms-filings
```

### Mirati’s $58 and one CVR disappeared between proposal and preview

Two independent readers each correctly extracted and cited all ten tested ordinary-share terms from Mirati §1.5. Both original preview tables lost the $58 cash and one-CVR component rows. The compiler could not resolve the phrase “clauses (i), (ii) and (iii) above.” Resolving the uniquely identified, hash-checked preceding siblings restored both component rows in both drafts, without generating either answer again. Each reader independently omitted a separate Merger Sub share-conversion term outside the assigned family. This illustrates why the published table and the signed source are the proper endpoints for evaluation. [Blind scoring, complete recordings and replay](mirati-compiler-audit/)

### Cost and correctness after the extractor returns

* A correct location alone did not establish that a table cell represented the clause. For each of the seven signed BMS agreements, two controlled reversals kept the genuine citation and flipped the reading of payment without interest or mutual written termination consent. Before the change all 14 reversals passed. All 14 now fail, and all 14 correctly coded examples still pass. The compiler retains the underlying wording when it rejects a contradictory cell. These two field-specific checks do not estimate the frequency of mistakes across fields.
* Restart and replay tests found that a valid multiline extraction could trigger a second invocation and that a one-line coverage answer could change shape. The stored response now uses the same decoder as the live adapter. An eligibility experiment over 309 stored Metsera requests matched all unchanged requests and rejected all 309 after only the provider system instructions changed. The historical requests in that sample used the ordinary JSON protocol.
* An individual reviewer save previously returned another complete copy of the draft analysis. The read-only analysis representations measured 16,306,221 bytes on Apogee and 14,854,231 on Metsera in PostgreSQL’s JSON text representation. A browser holding the same draft now receives the freshly read review, with version and conflict checks, and retains the loaded agreement. Network compression, elapsed reviewer time and remaining review-state transfer are unmeasured.
* Grouping every approved Apogee fact that cites exactly the same evidence would offer little relief. The 733 published facts had 731 distinct complete citation sets, identified by structure node, closure and sorted span IDs. The largest possible reduction in changes of evidence set was two. The unresolved question is how quickly a reviewer can identify an omitted qualifier.

### Decision rule for a broader rollout

Fix the source and schema version, record the incumbent’s results, and set aside entire agreements before tuning. Independently mark material propositions in the signed sections, including the actor, obligation or permission, conditions, exceptions and controlling definitions. Grade both directions: which claims in the output are fully supported, and which material source propositions are missing from the table. Reusing the extractor’s own proposals as the answer key would make omissions invisible.

Compare one change at a time on the same clauses, including difficult and ordinary examples. Count every attempted generation, cache read/write, output and retry, along with elapsed reviewer minutes and time to publication. Report cost per correctly cited accepted fact **alongside** source-based recall, material reversals and citation support. Analyze at the agreement level so a deal with hundreds of repetitive facts cannot dominate the result. The seven source-prepared BMS agreements have yet to pass that end-to-end comparison.
