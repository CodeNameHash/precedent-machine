# Legal extraction and review experiments

Three BMS merger sections promised the Offer Price without stating its cash amount in the context supplied to extraction. In each signed contract the cash tender recital defines that price and describes how it can change. The targeted retrieval adds the entire defining sentence. It requires either an explicit common-stock conversion in the operative clause or a recital that expressly defines those common shares as “Shares.” It withholds this supplement on duplicate definitions and on an award conversion alone. The existing section, exclusions and paths to other cited provisions stay available.

| Signed contract and conversion section | Price recovered | Added UTF-8 bytes |
|---|---:|---:|
| 2seventy bio §3.5 | $5.00 | 487 |
| RayzeBio §2.5 | $62.50 | 468 |
| Turning Point §2.5 | $76.00 | 519 |

Four other agreements retained identical source-closure IDs. Those controls include Mirati §1.5, which already had its own $58 and CVR pointer resolution, and its separate §1.8 equity-award section. The additional bytes measure source text. Subscription usage depends on provider input encoding, output and retries. [Pinned source ranges and all eight section comparisons](signed-offer-results.json)

A second experiment reversed both the fee row and its payer code. Row-based validation alone accepted all seven reversed examples from TopBuild, Skechers, Metsera, Red Hat and SkyWater. The revised validator compares the payer cell with a single explicitly named Company or Parent ACTOR in the cited evidence. The seven correct examples still pass and all seven reversed examples are flagged. An active compiler replay confirms that a contradictory fee row loses its coded readout, including the amount that would otherwise land on the wrong party's row. Its cited fact remains available for review. Joint actors, ambiguous prose, a mis-cited payee, missing payer cells and party aliases need separate evidence. [Recorded fee checks](../../../../tests/product-fact-conclusions.test.js) · [Extraction admission test](../../../../tests/product-fact-components-extraction.test.js)

## Paired comparisons

Each of the 50 registered hypotheses changes one behavior in one process, while holding the test input and its assertions fixed in both arms. The program refuses to apply a counterfactual if its source instruction no longer matches uniquely. The alternatives cover evidence retrieval, contract and exhibit scope, cross-section links, exceptions, payer and currency, typed values, row assignment, inadequate evidence and review dispositions. A fixture can contain several deals or assertions. Each hypothesis counts once.

Forty-five alternatives failed an assertion that the retained code passed. Five alternatives produced the same results on their selected fixtures. These include disabling the single-component substring route while a different verbatim route remained, and removing the separate review-layer check for a reasoned omission. The latter also has downstream validation. The page-footer, exhibit-scope and duplicate-resolution fixtures also failed to distinguish the alternatives. No code removal follows from an indistinguishable test. The full artifact records each alternative, its actual test selection, failing assertions and module digest. [Registered interventions](hypotheses.json) · [Paired outcomes](results.json)

The comparisons measure deterministic behavior against existing assertions, including synthetic edge cases and historical recording adapters. The signed-offer replay separately verifies exact UTF-8 locations against pinned SEC canonical-text hashes. These tests establish source availability and admission behavior. Model accuracy, human legal acceptance and subscription cost per accepted fact require an independently scored paired run.

## Reproduction

From the repository root, run the following commands. Set the optional PRECISION_CHECKOUT environment variable to replay the same hypotheses against a separate engine checkout. The second reads the original admitted source and structure files under a supplied intake directory, with one subdirectory per deal.

```sh
python docs/ingest/bms-2015-2026/precision-trials/replay.py
node docs/ingest/bms-2015-2026/precision-trials/signed-offer-prices.cjs /path/to/bms-prep
node --test --test-isolation=none tests/product-phase-1.test.js tests/product-fact-conclusions.test.js tests/product-fact-components-extraction.test.js
node --test --test-isolation=none --test-name-pattern='actual provider responses for all 25' tests/product-phase-4.test.js
```

The source resolver builds context before the extraction request. The payer check runs through the normal extraction compiler's conclusion validator before a coded row can be accepted. The static seed research import has a separate role. The local integration on the active preview engine base 2ace6129 carries these changes in commit 7828194b. Running the 50 paired experiments against that checkout produced identical results. This experiment made no deployment or database write.
