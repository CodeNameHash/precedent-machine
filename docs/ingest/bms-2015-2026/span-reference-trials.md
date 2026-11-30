# Can the extractor read less while keeping the evidence?

The reference encoding sends one copy of each identical passage in the same extraction request. Every occurrence keeps its source span ID, role and UTF-8 range. On four held-out deals this cut the serialized input by **17.9%**. Reconstructing each request from the references produced the original fields and text exactly. A model's ability to follow the references and produce correct facts still needs a paired extraction trial.

## One complete historical ingest

The Pfizer–Metsera ingest stored **309 calls across 85 agreement sections** under run `07922e92-a778-483a-b843-96f230050e9c`. Reapplying the exact-text encoder to those recorded prompts cut **5,027,259 UTF-8 bytes (19.644%)** across the entire run. The denominator includes every recorded invocation, including split or repeated calls to the same section. Sizes include the original system prompt and serialized user message sent to the CLI.

| Stage | Calls measured | Calls shortened | Recorded bytes | Encoded bytes | Reduction |
|---|---:|---:|---:|---:|---:|
| Routing | 87 | 0 | 1,490,974 | 1,490,974 | 0% |
| Extraction | 135 | 128 | 23,511,608 | 18,484,349 | 21.382% |
| Residual | 87 | 0 | 588,714 | 588,714 | 0% |
| **Whole ingest** | **309** | **128** | **25,591,296** | **20,564,037** | **19.644%** |

The 128 shorter requests replaced 388 repeated passages with exact references. Seven extraction calls stayed inline under the encoder's size check. Routing and residual calls also stayed inline under the CLI's extraction-only rule. After decoding the changed requests, the full serialized system and user inputs matched the recorded bytes for all 309 calls. Independent database counts, byte totals and SHA-256 fingerprints agreed with the local replay for each stage and the whole run.

This offline measurement uses one historical agreement. It measures prompt size and reconstruction. Provider token usage, extraction accuracy, retries, wall time and subscription consumption under the alternative encoding require model runs.

The probe accepts a standard product run snapshot or reads recorded requests with sequential 12-row database pages. It emits only aggregate results and SHA-256 fingerprints. The optional final argument checks the historical set of call IDs and their original system and user message bytes.

```sh
node docs/ingest/bms-2015-2026/measure-stored-span-references.js --run 07922e92-a778-483a-b843-96f230050e9c 877b542caba5c1bf0aa59edd33a2691245cdf829633e59c6221f174c9668fa5e
```

### Hosted worker database reads

The same run's stored source document occupies 2,717,793 bytes as PostgreSQL JSON text and its structure occupies 312,012 bytes. The hosted section worker now shares those two immutable payloads across concurrent section loops in one invocation. Every advance still rereads the run, its structure mapping, and both payload identities. A changed version triggers a new payload read. A later invocation starts with an empty cache.

For one invocation advancing each of the 85 sections once, the worker would fetch each large payload once, saving **168 large row reads and 254,503,620 bytes of repeated JSON payload**. The old context loader made four queries per advance. The new loader makes four shallow queries per advance in two parallel pairs and two further queries per distinct immutable version. The projection uses the stored JSON sizes, before HTTP compression. Actual worker restarts, retries, database latency and interleaved work determine the transfer and timing seen in production.

## Evidence and alternatives

The first three rows are the sections used to develop the approach. The remaining cases were chosen from four other BMS targets before measuring their payloads. Sizes count UTF-8 bytes of the CLI adapter's system and user inputs for one unsplit extraction. The local transport supplied the same section family throughout. All seven sections reached extraction on rerun.

| Target and section | Default | Identical text reference | Containing byte range | Keep only routed families' cross-section target contracts |
|---|---:|---:|---:|---:|
| Mirati §1.5 | 74,165 | 71,633 | 68,940 | 64,940 |
| RayzeBio §8.2 | 310,717 | 292,648 | 290,744 | 301,716 |
| Karuna §7.1 | 313,674 | 263,238 | 261,676 | 304,789 |
| Celgene §2.03 | 421,588 | 314,207 | 310,550 | 412,363 |
| MyoKardia §6.01 | 281,782 | 216,786 | 216,040 | 272,897 |
| Turning Point §2.5 | 278,362 | 261,371 | 259,328 | 269,137 |
| 2seventy §3.5 | 338,227 | 291,816 | 289,279 | 329,002 |

The baseline here includes the Mirati definition fix. Its §1.5 source includes the introduction defining the $58.00 closing payment. The first attempt held 2seventy §3.5 on an apparently unresolved reference to §1.56. The canonical filing cites 37 C.F.R. §1.56, a U.S. patent regulation. The corrected reference resolver allowed the same source package to reach extraction.

- **Identical text references.** The four held-out requests fell from 1,319,959 to 1,084,180 bytes, a saving of 235,779 bytes. The experiment prioritizes operative and chapeau passages for inline text, changes only exact duplicates, and skips encoding if explaining the references would consume the savings. Recording and replay distinguish this variant from the original request.
- **Containing byte ranges.** A second prototype referenced longer passages that contained a span at exactly its recorded UTF-8 offsets. Reconstruction verified every span. It saved another 8,983 bytes across the four held-out requests, at the cost of asking the model to identify exact substrings within larger passages.
- **Dropping off-route target contracts.** Restricting cross-section target contracts to the routed families saved 36,560 bytes on the held-out requests. This removes legal vocabulary. For example, RayzeBio §8.2 routes to termination and refers to §8.3. The restricted request omits the termination-fee family as a permissible link target although the source still contains the fee terms. This prototype is limited to measurement.

Eight held-out wording checks matched the original canonical byte ranges after both reversible encodings. They covered Celgene's $50.00 payment, single CVR and fractional-share cross-reference, 2seventy's irrevocable tender acceptance, MyoKardia's waiver and tender qualifications, and Turning Point's dissenting-share and withholding qualifications. Each check rejected a changed amount, count, section number or qualification. Corrupting a text pointer also failed validation. These checks test input integrity. Model output quality, lost or misattributed facts, output tokens, retries and subscription usage remain unmeasured.

## Reproduction

Run from the repository root with the prepared SEC source and structure bundles. The probe needs no credentials. Its JSON includes the filing hash and the canonical byte ranges for the held-out checks.

```sh
node docs/ingest/bms-2015-2026/measure-prompt-bytes.js /workspace/bms-prep --encodings
node --test tests/product-cost-ablation.test.js
```

The cost-ablation CLI exposes the paired variants `span_reference_control` and `exact_span_references`. Both use the same stored routing and residual answers and the same high-effort Sonnet extraction model. A paired evaluation on an existing snapshot can therefore compare legal facts, span attribution, retries and recorded token counts. Both ablation variants are opt-in. New Claude subscription runs on the research branch use version 4 of the provider configuration, which applies this encoding only to profitable extraction requests. Set `PRODUCT_REQUEST_PROFILE=INLINE` for new runs requiring the earlier inline Sonnet configuration. Historical runs retain their recorded configuration and API providers keep their own profiles. The estimates budget a full extraction until provider measurements are available.

## Two independent readers of the same provisions

Two ChatGPT agents answered the same seven closed questions on a section outside the size experiments, MyoKardia §2.04. The packet included that payment section, the award rules in §2.03 and the separate fee-tail provision in §7.03. One reader received each text in full. The other received the exact-reference encoding. The assignment used neutral filenames. Readers worked separately, saw only their assigned packet, and had no access to the answer key through their instructions. The format itself was visible. The scoring key was fixed before the questions went out.

| Packet | Bytes including identical questions | Complete legal answers | Correct citations to requested span IDs |
|---|---:|---:|---:|
| Plain | 16,565 | 7/7 | 7/7 |
| Exact references | 11,930 | 7/7 | 7/7 |

Both readers correctly identified who pays, the payment channel and the general deadline, then distinguished the PSU’s vesting-based deadline, option and RSU consideration, continuing acceleration terms, and the ESPP participation and contribution rules. In the separate fee question, both distinguished signing in the twelve-month tail from payment within two business days of subsequent consummation and identified the 50% replacement threshold. Both rejected the false premise that the merger extinguished outstanding PSU vesting conditions.

Two questions tested the difference between the span providing the displayed words and the span supporting the requested citation. The compact reader followed the text references and cited `s30` (payment section) and `s28` (fee cross-reference), preserving the requested evidence roles. Both readers also gave both required citations for the question combining §2.03(a)(iii) and §2.04.

This packet was 28.0% smaller. The two agents had worked elsewhere on the broader BMS research. Both reported that they had not previously read this awards provision or these questions. The compact reader reported prior exposure to MyoKardia’s fee figures. There was one agent per format, one question set, one scorer and no random assignment. This supports a limited conclusion about two readers on this material. It does not measure the production extractor’s accuracy, billing, retries or weekly quota.

The first command below regenerates the exact packets. The second checks the frozen scoring key. The SHA-256 digests are `4237d63d6d5f3cc5c08b4a928a70fffad25f1457814e9b505b5f3fcbe1c12724` for `j5.json`, `3854822b302f492cdd7e10a7468ecf11323196e39598c4ef310203a915c4a2f2` for `r8.json`, and `5cc9376231e3dde351b4ddda5ef2c8d8658154d79b1df7331eed2e3dea5ae935` for the scoring key.

```sh
node docs/ingest/bms-2015-2026/reader-trial/make-packets.js /workspace/bms-prep/myokardia /tmp/reader-packets
sha256sum docs/ingest/bms-2015-2026/reader-trial/scoring.txt
```
