# Extraction economy on seven signed BMS agreements

New Claude subscription runs on the extraction engine can send one inline copy of an identical passage. Other occurrences keep their own role, span ID and canonical coordinates. On seven real extraction requests this reduced system-plus-user UTF-8 input from **2,020,047 to 1,713,231 bytes**, or **15.2%**. The four sections held out when the encoding was designed fell from **1,321,491 to 1,085,712 bytes**, or **17.8%**. Exact reconstruction recovered every original field. The earlier independent reader exercise returned seven correct legal answers and seven correct citations in each format on one separate provision. [Reader exercise](../span-reference-trials.md)

The default applies when duplicate text saves more space than the instruction explaining how to use references. Compact requests retain the first inline source text. Earlier stored runs keep their prior model and input configuration. `PRODUCT_REQUEST_PROFILE=INLINE` selects the earlier Sonnet wire format for a new CLI run. An interruption reuses a matching completed compact call. Changing an exception caused a fresh dispatch in the integration regression. API providers, routing and residual calls keep their existing profiles.

## What the experiments measured

The inventory records **50 methods**, each with its own hypothesis, executed test, disposition, rationale and measurements. Three additional controls test role loss when deleting physical duplicates, further narrowing the owned section to operative paragraphs, and recovery after a truncated JSON line. Seven existing builder flags were executed separately through the real request path. Changing only a size threshold, effort level or test deal does not create a new method. Previously proposed methods are marked in the inventory. No external model was invoked. [Machine-readable inventory](results.json)

| Experiment | Observed result | Decision |
|---|---|---|
| Keep only owned text or use the top three lexical matches | Both strategies lost 21 of 24 verified quotations already present at their selected source coordinates. | Reject for complete extraction. |
| Follow direct numbered references only | Lost 10 of 24 selected quotations. | Retain transitive context in the normal profile. |
| Keep likely duplicates by trigram similarity | All 24 selected quotations survived, while 27 of 289 full role and range records disappeared. | Reject from the legal extraction input. |
| Build a glossary menu and defer complete references | The first requests totaled 448,202 bytes. When every packet needed a stateless follow-up, the total rose to 2,468,249. | Defer until actual follow-up frequency is measured. |
| Batch routing across deals | Seven reconstructed routing messages occupied 31,643 bytes in a shared envelope versus 107,901 individually. | Trial separately for mixed-deal attribution and partial failures before use. |
| Combine residual and extraction questions | Actual calls fell from 21 to 14. Total input fell from 2,161,372 to 2,141,200 bytes. | Retain the ablation until independent paragraph coverage has been scored. |
| Route by deterministic evidence | Rules skipped routing on two of seven sections. | Remains an ablation. The production routing record still expects a model call. |
| Include all extraction families in each prompt | Total three-stage input rose from 2,161,372 to 4,568,977 bytes. | Requires a separate measured cache benefit. |
| Reuse a stable prefix | Three different prefixes occurred. After first use, 109,913 of 191,605 prefix bytes were repeated. | Provider-specific cache eligibility and actual usage remain to be measured. |
| Locate citations using exact text | Of 44 indexed excerpts, 31 had a unique match. Taking the first hit attributed six excerpts to different source positions from the selected operative citation. | Use coordinates and retain multiple candidates for ambiguous text. |
| Reuse by section title and family | All seven coarse keys accepted a hypothetical added exception. The full-input keys rejected all seven. | Reject coarse answer reuse. |
| Use a common canonical byte buffer | Each byte slice from the shared buffer equaled its independently converted original. | Local preprocessing candidate. Input conversion bytes and model input are separate metrics. |

## Scope and reproduction

Mirati §1.5, RayzeBio §8.2 and Karuna §7.1 are the initial cases. Celgene §2.03, 2seventy §3.5, MyoKardia §6.01 and Turning Point §2.5 are the original held-out cases for exact text encoding. The broader experiments now use all seven as a development sample. The evidence selection checks cover 24 independently pinned quotations in these seven baseline closures and 289 source role entries. Those quotations cover selected terms. They cannot establish recall of all material facts.

The default cost baseline is the earlier inline Sonnet configuration. The CLI adapter captures actual system and user request inputs locally. It supplies the specified family when a routing answer is needed and stops when extraction would begin. The seven additional builder profiles go through the same draft builder. Representation candidates reconstruct the entire captured message. Experimental encodings other than the two reference variants omit the explanation a reader would need, so their byte savings are optimistic. Queue scenarios inject explicit duplicate requests, edits, partial failures or a known reset. Their assumptions are visible beside each result. No elapsed model time, accepted fact counts, subscription quota, billed tokens, queue incidence or paid savings can be inferred from these byte measurements.

From the research repository, pass the directory containing the pinned per-deal intake packages. The runner verifies the raw and canonical digests recorded for the seven agreements. Each deal directory contains `source.json.gz`, `structure.json.gz` and the canonical UTF-8 `canonical.txt`. It writes JSON to standard output. To rebuild the packages, save each original SEC exhibit as `<raw-directory>/<target>/raw.htm` using the names and URLs in the [filing manifest](../source-verification.json). The preparation command checks both hashes for every source and creates a new directory.

```sh
node docs/ingest/bms-2015-2026/economy-lab/prepare.js /path/to/raw /path/to/new-prepared-directory
```

```sh
node docs/ingest/bms-2015-2026/economy-lab/run.js /workspace/bms-prep > /tmp/bms-economy.json
cmp /tmp/bms-economy.json docs/ingest/bms-2015-2026/economy-lab/results.json
node docs/ingest/bms-2015-2026/economy-lab/check-engine.js /path/to/worker-checkout /workspace/bms-prep
```

A prospective calibration can pair inline and compact on the same model and source, with identical routing and an independent reviewer. Charge failed attempts and cache traffic to each arm and count correctly cited accepted facts per metered input and output token. The request and reader trials support the narrow exact-reference representation. Its effect on subscription usage and accepted production extractions still requires observed provider results.
