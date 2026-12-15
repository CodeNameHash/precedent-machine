# Full agreement ingestion CPU measurements

Each section request starts by validating its agreement structure. Previously, that validation reparsed the source and reconstructed all source-derived nodes, annotations and diagnostics for every section. Many byte-range checks also encoded the entire canonical agreement again for each short slice. Both costs occurred before a model could answer.

The structure builder and validator now pass the original UTF-8 buffer through checked byte-range reads. After validation succeeds, a weakly held entry retains the independently derived structure fields and the immutable source string. Each reuse compares the current string and all nine protected structure fields, including the complete nested nodes, diagnostics and annotations. A changed input runs the complete validator again. A new hydrated object gets its own initial check, including when a worker restarts. Failed validation writes no entry. Reuse works on database-hydrated objects without treating object identity, an input-supplied hash or an earlier successful validation as sufficient.

## Whole agreements

The source-stage timing begins with a hydrated source and structure and includes every substantive section, its model-facing source closure, its residual paragraphs and hashing of their serialized outputs. Source download and bundle decoding precede the timer. Values below are process CPU seconds for fresh processes.

| Agreement | Sections | Residual paragraphs | Before | After | Complete output |
|---|---:|---:|---:|---:|---|
| RayzeBio | 87 | 607 | 76.630 | 2.928 | Identical SHA-256 |
| MyoKardia | 89 | 508 | 74.987 | 2.112 | Identical SHA-256 |

Using only the shared UTF-8 buffer took 13.498 CPU seconds on RayzeBio and produced the same output. Repeating the complete before/after comparison in the opposite order yielded 74.614 and 3.294 CPU seconds, again with the same digest. Each digest covers actual text and role data, UTF-8 ranges, section and span identifiers, definitions, references, diagnostics, provenance, model-facing closure fields and every residual paragraph. [Raw observations](observations.json)

## Complete Modiv recorded ingest

On the held-out Modiv agreement, the final recorded draft took **296.058 CPU seconds before and 9.051 after**, a 32.7-fold speedup on this fixture. Elapsed time fell from 240.496 to 8.995 seconds. The complete test, including evidence adaptation, both draft passes, validation and the in-memory Review publication, took 486.775 seconds before and 24.535 after.

Both final drafts had the same content ID and the same SHA-256 over their complete serialized objects. They contained 106 sections, 297 logical model calls and 114 proposals. Each run yielded 42 valid and published proposals and 72 rejected proposals. Validation, evidence provenance and rejected output are part of the measured result. This fixture uses the repository's recorded 25-family evidence and its existing version 1 legal schema.

## Cold reproduction

Run against the same seven-agreement prepared package used by the extraction economy experiments. The runner checks each source against the pinned exhibit and canonical hashes. To prepare the package from original SEC HTML, use the [offline preparation instructions](../economy-lab/README.md). Supply each checkout's ordinary dependencies. Neither test sends any requests to a model or writes a live analysis.

From the research checkout, set `source_bench` to this directory and supply the paths to a baseline checkout and a checkout containing the optimization. The evidence was captured against baseline `db7b3c14` and the source changes in `a8529b72`. The controlled full-draft comparison adds only the three changed library files to the baseline.

```sh
source_bench="$PWD/docs/ingest/bms-2015-2026/full-ingest-cpu"
node "$source_bench/measure-closures.js" /path/to/before /path/to/prepared rayzebio
node "$source_bench/measure-closures.js" /path/to/after /path/to/prepared rayzebio
node "$source_bench/measure-closures.js" /path/to/before /path/to/prepared myokardia
node "$source_bench/measure-closures.js" /path/to/after /path/to/prepared myokardia
```

In each checkout, run the existing Modiv fixture with the observation script. The test uses an actual filed agreement and repository-recorded provider responses. It constructs a routing/bootstrap draft, replays the recorded requests through the normal builder, validates the final draft and exercises its Review publication path in memory. The observer prints timing and hashes without changing the draft. The stable comparison is the second output line. The first pass obtains wall-clock durations for the bootstrap calls, which enter its draft IDs.

```sh
node --require "$source_bench/observe-draft.cjs" --test --test-isolation=none \
  --test-name-pattern='real Modiv SEC source replays through' tests/product-phase-4.test.js
```

CPU time excludes hosted-model inference and database/network latency. A worker can spend much less CPU preparing the exact same inputs while sending the same number of model calls. The process retains the expected structure while its corresponding input object is live. The serialized structures in the two BMS measurements were 286,165 and 295,189 bytes. These serialized sizes are a guide to the data retained. JavaScript heap usage was not measured.
