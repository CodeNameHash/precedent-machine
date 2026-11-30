# Agreement ingest verification

The product database held five analysis runs for four targets on November 29, 2026. The worker completed all 471 scheduled sections. Only the first Apogee generation had a current release. Its 733 accepted proposals matched 733 facts in publication version 1. The second Apogee generation produced a new draft and did not supersede that publication.

| Target and source generation | Complete section work | Proposed facts | Stored review | Accepted proposals | Published facts in current release |
|---|---:|---:|---|---:|---:|
| Apogee, 1 | 97/97 | 859 | Published, agreement coverage accepted | 733; 126 rejected | 733 |
| Apogee, 2 | 97/97 | 914 | Draft, 2,113 items pending | 0 | 0 |
| Skechers, 1 | 121/121 | 1,176 | No stored review | 0 | 0 |
| TopBuild, 1 | 71/71 | 1,167 | No stored review | 0 | 0 |
| Metsera, 1 | 85/85 | 865 | Draft, 1,948 items pending | 0 | 0 |

Metsera's normal product analysis RPC returned a `draftAnalysis` with 85 routed sections, 865 proposals and 6,137 coverage assertions. One section assertion remained unresolved or not run. Apogee generation 1 records 2,838 accepted review items overall. Only 733 of those are proposal decisions; the overall review counter includes other item kinds. No BMS-target analysis run was present in this product database. The BMS research dossiers and their public source material form a separate collection.

## Recorded cost per accepted fact

Apogee generation 1 used paid DeepSeek API models. Its 733 accepted and released facts cost **$17.093921 in the call ledger, or $0.02332 per released fact**. This measures the entire run, including routing, residual analysis and proposals the reviewer rejected. It does not allocate a marginal cost to any individual fact or measure ChatGPT or Claude subscription consumption.

| Recorded measure | Whole run | Per released fact |
|---|---:|---:|
| Input tokens | 22,000,265 | 30,014.00 |
| Output tokens | 3,840,500 | 5,239.43 |
| Input + output tokens | 25,840,765 | 35,253.43 |
| Call records | 379 | 0.517 |
| Metered calls | 351 | 0.479 |

The denominator is the current release's 733 facts. The numerator includes all 379 persisted call rows without a status filter. Of these, 28 were resumed results recorded with zero additional tokens and cost. Zero call rows had missing input or output token columns and zero carried the pipeline's failed-response marker. Section work nevertheless records 15 retries across 15 sections. The ledger cannot price a failed provider attempt for which no call was persisted. The dollar numerator is the recorded provider-cost estimate; an invoice was not inspected.

```sql
SELECT provider_id, model_id, count(*) AS call_rows,
       count(*) FILTER (WHERE response->>'schema_version' = 'PRODUCT_MODEL_FAILURE_RESPONSE/V1') AS failed_rows,
       count(*) FILTER (WHERE input_tokens IS NULL OR output_tokens IS NULL) AS missing_usage,
       count(*) FILTER (WHERE resumed_from_model_call_id IS NOT NULL) AS resumed_rows,
       sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
       sum(cost_microusd) AS recorded_microdollars
FROM product_model_calls
WHERE run_id = '03e04ede-f4e4-432a-8d13-41ae84b33c38'
GROUP BY provider_id, model_id;
```

## Recheck a run

On a processing deployment containing the status route, run `node scripts/product/check-preview.js --base-url <processing-url> --run <run-id>` with the existing product access credential. The command checks the preview twice, reads analysis and reads the existing review status. The four reads must return their expected representations for a successful exit. A successful exit verifies the reads. The report separately lists worker progress, section assertion coverage, review decisions and the active publication for this run. A draft with a readable preview can still have pending work. The status route returns an empty review when none has been initialized; it never opens a review session.

The following read-only query reproduces the table directly from the product schema. The release-head join is scoped to the same run's release, so a newer draft cannot inherit an older run's published count.

```sql
SELECT a.run_id, company.target, a.source_generation, a.status AS worker_status,
       work.completed, work.scheduled, proposals.total AS proposed,
       r.status AS review_status, r.state #>> '{agreement_coverage,decision}' AS coverage_decision,
       decisions.accepted_proposals, decisions.pending_items, h.release_id,
       CASE WHEN h.release_id IS NOT NULL THEN (
         SELECT sum(jsonb_array_length(family->'facts'))
         FROM jsonb_array_elements(release.summary->'families') AS family
       ) END AS published_facts
FROM product_analysis_runs AS a
JOIN product_source_documents AS d USING (source_document_id)
LEFT JOIN LATERAL (
  SELECT party->>'name' AS target FROM jsonb_array_elements(d.payload->'parties') AS party
  WHERE party->>'role' = 'COMPANY' LIMIT 1
) AS company ON true
LEFT JOIN product_review_sessions AS r ON r.run_id = a.run_id
LEFT JOIN product_agreement_release_heads AS h ON h.source_document_id = a.source_document_id
  AND EXISTS (SELECT 1 FROM product_agreement_releases AS own WHERE own.release_id = h.release_id AND own.run_id = a.run_id)
LEFT JOIN product_agreement_releases AS release ON release.release_id = h.release_id
CROSS JOIN LATERAL (
  SELECT count(*) AS scheduled, count(*) FILTER (WHERE status = 'COMPLETE') AS completed
  FROM product_section_work WHERE run_id = a.run_id
) AS work
CROSS JOIN LATERAL (
  SELECT count(*) AS total FROM product_proposals WHERE run_id = a.run_id
) AS proposals
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE item->>'kind' = 'PROPOSAL' AND item->>'decision' = 'ACCEPTED') AS accepted_proposals,
         count(*) FILTER (WHERE item->>'decision' = 'PENDING') AS pending_items
  FROM jsonb_array_elements(r.state->'items') AS item
) AS decisions
ORDER BY a.created_at;
```
