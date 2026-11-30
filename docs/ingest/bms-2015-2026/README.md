# Bristol Myers Squibb acquisitions since 2015

The [acquisition inventory](acquisitions.csv) covers 14 publicly identified acquisitions of companies by Bristol Myers Squibb or its acquisition subsidiaries announced from January 1, 2015 through November 29, 2026. Seven have original SEC merger agreements and selected-term research drafts. Four have existing source-checked Sale Process readings and three have new draft chronologies. The [seven private targets](private-acquisitions.md) have disclosed transaction economics. Lawyer acceptance and publication remain separate product steps.

| Acquisition | Deal Terms | Sale Process |
|---|---|---|
| Celgene | [Agreement terms](terms/celgene.md) | [Negotiations and signing](process/celgene.md) |
| MyoKardia | [Agreement terms](terms/myokardia.md) | [Negotiations and signing](process/myokardia.md) |
| Turning Point | [Agreement terms](terms/turning-point.md) | [Negotiations and signing](process/turning-point.md) |
| Mirati | [Agreement terms](terms/mirati.md) | [Existing reading](../../../storylines/server-data/prepared-process-summaries/mirati.json) |
| Karuna | [Agreement terms](terms/karuna.md) | [Existing reading](../../../storylines/server-data/prepared-process-summaries/karuna.json) |
| RayzeBio | [Agreement terms](terms/rayzebio.md) | [Existing reading](../../../storylines/server-data/prepared-process-summaries/rayzebio.json) |
| 2seventy bio | [Agreement terms](terms/2seventy.md) | [Existing reading](../../../storylines/server-data/prepared-process-summaries/2seventy.json) |

The [source verification](source-verification.json) records parser coverage on all seven original exhibits. The [quote index](evidence-index.json) binds selected short quotations to SEC exhibit hashes and UTF-8 byte ranges. Each agreement draft names the sections governing its findings. A quote match verifies its location. Interpreting termination triggers, exceptions and remedies requires the surrounding provisions. Original agreements in this packet are a distinct document version from later amendments.

The inventory distinguishes the agreement's as-of date, announcement date and closing or reported completion date. Celgene's agreement is dated January 2, 2019 and its proxy describes execution early January 3. A blank date or contract URL means the research did not establish it. Private-company sources are identified per row. Minority investments, collaborations, licenses, individual assets, divestitures and deals announced by targets before BMS owned them fall outside this company-acquisition cohort. No new qualifying transaction was located in the 2026 search through November 29. [BMS third-quarter filing](https://www.sec.gov/Archives/edgar/data/14272/000001427226000024/bmy-20260930.htm) · [BMS announcements](https://investors.bms.com/iframes/press-releases/)

## Scaling the next acquirer

1. Index the supplied database once. Retain vendor deal ID, source row, buyer and target, announcement and agreement dates, and filing accession where supplied. Queue competing matches for review. A repeated target, amended bid or same-day competing bid can represent a different record. Keep each supplied premium's benchmark, lookback date, currency and consideration basis, and each advisor's client, side and role. Leave missing definitions unresolved. Linking an external observation should require zero extraction calls.
2. Group confirmed rows by agreement version. Fetch each unique exhibit once, preserve the response and hash, and build canonical text and structure locally. Inspect the principal contract boundaries before allocating workers. Private deals can contribute sourced economics even when contract text is unavailable.
3. Reuse readings and recorded results by source identity and version. Pass one agent only its assigned agreement sections plus definitions, chapeau and referenced provisions. Keep citations tied to that deal. Use the existing attempt-resume path for interrupted calls. New request, prompt or agreement bytes need a fresh result.
4. For hosted extraction, calibrate one representative agreement first. Record the account's weekly usage immediately before and after in an otherwise quiet window. Use the existing extraction cost ledger for calls and failed attempts, cache reads and writes, output per valid fact, and elapsed time per section. Use same-source recorded fixtures to compare changes in quality, especially missed clauses, unresolved coverage and citation validity. Scale to two concurrent deals once measurements fit the remaining allowance and database headroom. Stagger finalization on a shared small database. Pick the next batch from measured usage per comparable deal, reserving room for retries and other users.
5. Work on the largest measured waste first. The historical Metsera run made 309 calls for 85 sections. The 305 provider invocations recorded 9,980,647 cache-write tokens against 118,902 cache-read tokens across both models. Four additional records reused earlier responses. [Usage reconciliation](provider-usage-audit.md) Compare prefix ordering or shorter prompt contexts on representative sections before changing defaults. API estimates are a separate metric from actual subscription usage. [Run details, finding 313](../../codex-program/notes/PRODUCT-LAUNCH-IMPLEMENTATION-PLAN-2026-09-04.md) · [Cost ledger](../../../scripts/product/extraction-cost-ledger.js)

## What changed on this cohort

Three agreements exposed a false success in the structural check. The parser treated numbered divisions in the main contract as ordinary text and in two cases picked up articles in an ancillary agreement instead. Its revised heading recognition recovered all 81 Mirati, 83 Turning Point and 83 RayzeBio provisions listed in the respective tables of contents. Each original exhibit was rerun locally. The source-verification file records counts before and after and the canonical-text hash for replay.

Building residual paragraphs repeatedly allocated a buffer for the section and measured prefixes already traversed. Reusing the buffer and tracking byte offsets as each paragraph is visited reduced median runtime for this operation from 8.352 seconds to 0.692 seconds on the seven agreements, three passes per implementation. All 4,969 paragraph records across 792 sections produced identical serialized output. This measures local CPU work. Hosted extraction latency, token usage and review accuracy require separate measurements.

## Previewing an external database export

From the repository root, the local preview can use the BMS acquisition intake as its reference. For another buyer or the full corpus, pass a reference catalogue with `--catalog`. Supply a UTF-8 CSV for large exports. The JSON array reader loads its input into memory.

```sh
node scripts/registry/preview-external-deals.js --input vendor.csv --columns columns.json > preview.jsonl
```

Map the actual headers once the file is available. For example, a feed with one row per transaction and separate buyer and seller advisor columns could use the following configuration.

```json
{
  "target": "Target",
  "acquirer": "Buyer",
  "announced_on": "Announcement date",
  "external_id": "Deal ID",
  "facts": {
    "premium_one_day": "One-day premium",
    "premium_reference_date": "Reference date",
    "buyer_financial_advisor": "Buyer financial advisor",
    "target_financial_advisor": "Target financial advisor"
  }
}
```

Use the final summary to confirm successful completion, source file SHA-256, row counts and exceptions. A possible match is a review candidate. A different buyer, a rival offer or an inconsistent supplied transaction ID needs reconciliation. For a mixed feed, map `deal_type` and `eligible_types` to its own transaction classifications. The BMS test used 100,000 synthetic CSV records with distinct external IDs across the 14 catalogue targets, consumed the full JSONL output and finished in 9.05 seconds with zero model calls. This test measures local throughput on repetitive data. The actual three-file seed import and field-evidence model are documented in [Biopharma precedent research](../biopharma-seed.md).

[Provision-level simulations](provision-simulations.md) trace evidence into table cells and measure the wording retained by shorter requests.
