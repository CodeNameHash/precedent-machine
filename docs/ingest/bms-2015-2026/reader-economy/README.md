# Filing and chronology trials

The private research store can retain normalized exhibit text, a section index and signed-source quotations independently of the coded agreement findings. These scripts use the same deterministic sectionizer and exact-span encoding as the agreement pipeline. They do not issue model calls.

## Produce a source index

1. Run `scripts/registry/export-process-readings.py PRIVATE_DATABASE` and save its JSON privately. It resolves each pinned process reading to the exact transaction and revision, validates every emitted quotation against its SEC filing bytes, and includes page-cited BMS draft histories. Supply this file and the regenerated output of `export-agreement-readings.py` as evidence inputs to the seed importer. Sequence by the filing narrative retains relative and imprecise dates.
2. Create an offline copy of the resulting SQLite file. Run `node scripts/registry/attach-research-agreements.js OFFLINE_COPY PRIVATE_MANIFEST`. The manifest is a JSON array. Each entry supplies `deal`, an SEC exhibit `url`, a private path to the raw filing as `raw`, and its `raw_sha256`. For previously prepared canonical text, also supply `canonical` and `canonical_sha256`. The loader requires a pre-existing independent source link between each deal and its exhibit, checks the hashes, and commits the tables together. The original files and archived seed inputs remain retained.
3. Verify the resulting file with `python docs/ingest/bms-2015-2026/reader-economy/audit.py OFFLINE_COPY`. This recomputes every filing hash and reconstructs all source bytes from the ordered reader passages. The result also compares display, retrieval and citation choices on the actual corpus.

## Blind reading trial

The portable test uses the withholding provisions of two independent agreements plus the first agreement's appraisal clause. Run `node docs/ingest/bms-2015-2026/reader-economy/withholding-trial.js OFFLINE_COPY FIRST_DEAL SECOND_DEAL PRIVATE_OUTPUT_DIRECTORY` using the relevant seed IDs. One reader received the inline packet and another received the encoded packet. Neither reader received the scoring key or the other packet. They answered 12 questions about payment scope, remittance timing, cooperation, appraisal and settlement and supplied the requested citation roles.

| Format | Packet bytes | Legal answers correct | Questions with all required source-role citations |
|---|---:|---:|---:|
| Inline | 9,246 | 12/12 | 12/12 |
| Exact text references | 5,890 | 12/12 | 12/12 |

This 36.3% difference measures the two portable packets. The seven actual extraction requests and the held-out four are separately measured in the [economy lab](../economy-lab). Two readers and a small question set cannot establish a production error rate, elapsed time improvement or subscription saving.
