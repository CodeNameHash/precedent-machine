# Can the extractor read less while keeping the evidence?

An opt-in experiment sends one copy of each identical passage in the same extraction request. Every occurrence keeps its source span ID, role and UTF-8 range. On three held-out deals this cut the serialized input by **19.3%**. Reconstructing each request from the references produced the original fields and text exactly. A model's ability to follow the references and produce correct facts still needs a paired extraction trial.

## Evidence and alternatives

The first three rows are the sections used to develop the approach. The remaining cases were chosen from four other BMS targets before measuring their payloads. Sizes count UTF-8 bytes of the CLI adapter's system and user inputs for one unsplit extraction. The local transport supplied the same section family throughout. Six sections reached extraction.

| Target and section | Default | Identical text reference | Containing byte range | Keep only routed families' cross-section target contracts |
|---|---:|---:|---:|---:|
| Mirati §1.5 | 74,165 | 71,633 | 68,940 | 64,940 |
| RayzeBio §8.2 | 310,717 | 292,648 | 290,744 | 301,716 |
| Karuna §7.1 | 313,674 | 263,238 | 261,676 | 304,789 |
| Celgene §2.03 | 421,588 | 314,207 | 310,550 | 412,363 |
| MyoKardia §6.01 | 281,782 | 216,786 | 216,040 | 272,897 |
| Turning Point §2.5 | 278,362 | 261,371 | 259,328 | 269,137 |
| 2seventy §3.5 | Held | Held | Held | Held |

The baseline here includes the Mirati definition fix. Its §1.5 source includes the introduction defining the $58.00 closing payment. 2seventy §3.5 reached routing and residual review, then the source-closure check held extraction on an unresolved reference to §1.56. The sole occurrence in the canonical filing cites 37 C.F.R. §1.56, a U.S. patent regulation. The held-out denominator is three measured extractions among four attempts.

- **Identical text references.** The three held-out requests fell from 981,732 to 792,364 bytes, a saving of 189,368 bytes. The experiment prioritizes operative and chapeau passages for inline text, changes only exact duplicates, and skips encoding if explaining the references would consume the savings. Recording and replay distinguish this variant from the original request.
- **Containing byte ranges.** A second prototype referenced longer passages that contained a span at exactly its recorded UTF-8 offsets. Reconstruction verified every span. It saved another 6,446 bytes across the three held-out requests, at the cost of asking the model to identify exact substrings within larger passages.
- **Dropping off-route target contracts.** Restricting cross-section target contracts to the routed families saved 27,335 bytes on the held-out requests. This removes legal vocabulary. For example, RayzeBio §8.2 routes to termination and refers to §8.3. The restricted request omits the termination-fee family as a permissible link target although the source still contains the fee terms. This prototype is limited to measurement.

Seven held-out wording checks matched the original canonical byte ranges after both reversible encodings. They covered Celgene's $50.00 payment, single CVR and fractional-share cross-reference, MyoKardia's waiver and tender qualifications, and Turning Point's dissenting-share and withholding qualifications. Each check rejected a changed amount, count, section number or qualification. Corrupting a text pointer also failed validation. These checks test input integrity. Model output quality, lost or misattributed facts, output tokens, retries and subscription usage remain unmeasured.

## Reproduction

Run from the repository root with the prepared SEC source and structure bundles. The probe needs no credentials. Its JSON includes the filing hash and the canonical byte ranges for the held-out checks.

```sh
node docs/ingest/bms-2015-2026/measure-prompt-bytes.js /workspace/bms-prep --encodings
node --test tests/product-cost-ablation.test.js
```

The cost-ablation CLI exposes the paired variants `span_reference_control` and `exact_span_references`. Both use the same stored routing and residual answers and the same high-effort Sonnet extraction model. A paired evaluation on an existing snapshot can therefore compare legal facts, span attribution, retries and recorded token counts. Both variants are opt-in. The estimates budget a full extraction until provider measurements are available.
