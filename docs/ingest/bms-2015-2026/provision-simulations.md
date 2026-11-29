# Provision-level economy and precision experiments

The experiments use recorded extraction results or the actual request builders over signed agreements. None ran a hosted model. A request capture establishes what a particular section could see. A replay establishes what the compiler and table do with a particular response. A change in the response a model would generate needs a separate measurement.

## Where the wording can be lost

| Provision | Experiment | Consequence |
|---|---|---|
| Metsera §1.01, effects of merger | Render the recorded proposal, then remove only its coded conclusion. “DGCL” remains in the source text in both cases. Only the recorded case produces the named “Effects of Merger” answer with the supporting component. The UI places it in Other provisions. | Test the named answer, evidence IDs and source bytes together. Searching the rendered text for “DGCL” would approve the omission. [Table regression](../../../tests/product-table-view.test.js) |
| NCS §6.4, frustration of conditions | Recompile the recorded response. Its operation component begins “may rely”, while the preceding actor component begins “None of”. The actual table summary says that the party cannot rely on a failure its own breach caused. The reason panel preserves the negative subject and qualification. | A negative-polarity warning triggered by the operation fragment alone would send a correct result for unnecessary review. [Recorded response](../../../tests/fixtures/product/ncs-generation-5-6-4-extraction-call.json) |
| Karuna §§8.1(c), 9.13, litigation extension | The termination section’s source context omits the jurisdiction clause’s extension. The jurisdiction section's own routing request includes it. The absence of a deterministic family hint does not establish which families a hosted router selected. | Find candidates locally, show the whole sentence with its section, and compare it with the saved facts. A sentence-overlap check can clear when only its date name is cited. [End-date experiment and controls](end-date-replay.md) |
| Mirati §1.5, consideration | The original section request contained the conversion rule and dissenting-share exception but lacked the $58 cash definition. Exhibit A points to the Introduction, where the cash and one CVR per eligible common share are defined. The $12 contingent payout belongs to a separate form of CVR agreement. Options have different economics. | The 97-byte glossary pointer plus the 405-byte Introduction passage supplies the missing common-share definition. Both ranges are checked against the pinned document. A global dollar search can land on an ancillary recital or an award provision. The resolver now includes both passages. The three active CLI profiles gained 1,030 encoded extraction bytes. The final deal-wide table was not observed. [Request experiment](measure-prompt-bytes.js) · [Signed agreement](https://www.sec.gov/Archives/edgar/data/1576263/000119312523253090/d558787dex21.htm) |

Three other agreements exposed a weakness in the first wording check. Concho §9.11 says “enforce specifically” in the reverse word order. TopBuild §7.6 points back to “the remedies provided for in this Section” and extends the date of a pending termination. That can qualify a termination on grounds other than the outside date. The revised check surfaces both for review and leaves the SkyWater regulatory-extension control unflagged. These are regression examples used to refine the check. They do not estimate recall on unseen agreements. [Control replay](check-enforcement-controls.js)

## What the shorter requests retain

These historical figures predate the Mirati definition fix. [Updated measurements and blind reader trial](span-reference-trials.md) cover the current resolver. Figures are serialized UTF-8 extraction input bytes with the routed family held fixed across profiles. Exact-text reuse encodes a repeated passage by reference while retaining its source identity and location.

| Section | Default CLI | Existing trimmed profile | Exact-text reuse experiment |
|---|---:|---:|---:|
| Mirati §1.5 | 73,135 | 72,276 | 70,397 |
| RayzeBio §8.2 | 310,717 | 181,367 | 292,432 |
| Karuna §7.1 | 313,674 | 159,205 | 263,031 |
| Total | 697,526 | 412,848 | 625,860 |

Trimming saved 40.8% across the three extraction inputs. In RayzeBio it retained the two fee amounts and the nine-month tail, while reducing full references from 41 to 14. In Karuna the vote and reasonable-best-efforts language survived, while the June 2025 extension and $600m reverse fee disappeared from the closing-condition context. Those terms could still be extracted in their own sections. Direct-definition filtering saved zero bytes in these cases.

Exact-text reuse removed eight repeated text payloads, saving 10.3% across extraction and 9.5% including routing and residual input. All fields including source text and offsets reconstructed exactly. A model's ability to follow those references, provider tokenization, cache hit rate, output tokens and retries remain unmeasured. Production prompt settings were unchanged.

On the output side, the NCS §6.4 replay reduced a stored V9 answer from 9,619 bytes to 6,013 bytes using short anchors and span aliases. All three facts retained their recorded status, statement, headline, component text and byte coordinates, and coded cell values under the comparator. The CLI default already requests anchors. This measures a historical answer representation and supplies a regression check for future changes.

## Lowest-cost diagnostic sequence

1. Rebuild the disputed cell from a stored proposal and inspect its own evidence links. Fixing presentation or validation can use the same answer on every iteration.
2. If wording is missing, inspect the section request, the controlling source and other sections that could supply the fact. Reverse references, recital-defined terms and remedies buried in jurisdiction provisions warrant particular attention.
3. If changing what the model sees, compare the production and candidate prompts on selected sections with the same model, route and source. Score actor, negation, operative trigger, exceptions and cited bytes before comparing actual input/output tokens and retries. A full-agreement regeneration would make the effect of the prompt change harder to isolate.

Run these from the repository root:

```sh
node --test --test-isolation=none tests/product-table-view.test.js
node scripts/product/replay-answer-forms.js --fixture tests/fixtures/product/ncs-generation-5-6-4-extraction-call.json --aliases letters
node docs/ingest/bms-2015-2026/replay-end-date.js /workspace/bms-prep
node docs/ingest/bms-2015-2026/measure-prompt-bytes.js /workspace/bms-prep
```
