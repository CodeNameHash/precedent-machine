# Karuna’s end date in the source and routing requests

Karuna §8.1(c) gives a regulatory extension to June 23, 2025. A separate sentence in §9.13 changes the End Date when a party brings an action for specific enforcement. It gives twenty business days after resolution or another period set by the court, with an exception for enforcement of a provision that expressly survives termination. A review of §8.1 alone can miss that second rule. [Signed agreement](https://www.sec.gov/Archives/edgar/data/1771917/000119312523302210/d630414dex21.htm)

The replay rebuilt the product structure and source closures from the seven hash-verified exhibits, then intercepted six real V2 routing requests at the model interface using the default CLI request profile. The table reports serialized UTF-8 bytes. The source closure can carry overlapping spans and mapping metadata. Its size is a diagnostic and cannot be used as a token bill.

| Section | Source bytes | Routing JSON bytes | Closure JSON bytes | Deterministic family evidence | Agreement-specific passage in routing / closure |
|---|---:|---:|---:|---|---|
| Karuna 8.1, termination | 6,088 | 19,089 | 279,579 | Termination | No / no |
| Karuna 9.12, specific performance | 2,282 | 15,127 | 272,593 | None | No / no |
| Karuna 9.13, jurisdiction | 3,390 | 16,234 | 279,638 | None | Yes / yes |
| 2seventy 8.1, termination | 8,669 | 21,669 | 307,236 | Termination | Yes / yes |
| 2seventy 9.5, jurisdiction | 2,096 | 14,941 | 293,553 | None | No / yes |
| 2seventy 9.11, specific performance | 3,151 | 16,160 | 297,379 | Specific performance and remedies | No / yes |

Karuna’s 1,501-byte §8.1(c) limb produced a 274,846-byte closure without the 515-byte enforcement sentence. The complete sentence reached the §9.13 router as part of the jurisdiction provision. No deterministic family label pointed that request toward termination.

The control agreement lets either party extend the date in specified regulatory circumstances by timely written notice. Section 8.1(b) contains the March 10, 2026 endpoint and the party election. The control passage was present in the 300,742-byte closure of the 2,401-byte §8.1(b) limb. The jurisdiction and enforcement closures also carried the text as context. Their own routing inputs omitted it. A shared context span by itself is insufficient evidence of a second operative extension. [2seventy signed agreement](https://www.sec.gov/Archives/edgar/data/1860782/000119312525051427/d905827dex21.htm)

## A low-cost check for the lawyer

Scan the substantive sections once for sentences that mention a termination, outside or end date together with extension or tolling language and specific enforcement or performance. Also consider an action seeking remedies under that same numbered section when the section expressly supplies an enforcement remedy. Present the matching sentence beside the end-date draft with its originating section and canonical byte range. On these seven agreements, that scan yielded a single 515-byte passage at Karuna canonical bytes [294232, 294747). The proposed review supplement would add just that passage and its citation. A reviewer would determine its legal effect.

The evaluation covered all 792 section work items. In the 13 individually assessed sections there was one true positive, twelve true negatives, zero false positives and zero misses. The controls cover jurisdiction and enforcement sections in each agreement and two termination sections with regulatory extensions. The positive also informed the rule. This measures recovery of a known omission. Recall for the remaining sections and differently phrased clauses is unmeasured. For example, a trigger and its timing rule may be in different sentences. The replay made zero hosted calls and provides no result for how a model would classify §9.13 after reading it.

## Independent agreements that exposed two misses

The first check looked for “specific performance” or “specifically enforce” in the sentence. It missed both additional positive controls. Concho §9.11 uses “enforce specifically” and gives the court authority to establish the extension period. TopBuild §7.6 refers to a pending action seeking “the remedies provided for in this Section ‎7.6” and delays a termination until five business days after dismissal, settlement or final order. Its text speaks of the date of **any termination**. A reviewer should distinguish this effect from an extension of a named outside date. [Concho agreement](https://www.sec.gov/Archives/edgar/data/1358071/000119312520271642/d32162dex21.htm) · [TopBuild agreement](https://www.sec.gov/Archives/edgar/data/1236275/000110465926045111/tm2612209d1_ex2-1.htm)

The revised check accepts the reversed wording and resolves a narrow same-section reference when the sentence names an action and points to the remedies in that numbered section. On replay across all 282 substantive sections of the three additional agreements, it returned Concho §9.11 and TopBuild §7.6. SkyWater’s antitrust provisions remained unflagged. The first pass missed two of two known positives. The revision recovered both and yielded zero other candidates in these three agreements. They served as development examples for the revision, so additional lawyer-labelled agreements are needed to estimate accuracy on new deals. [SkyWater agreement](https://www.sec.gov/Archives/edgar/data/1819974/000119312526022750/d32015dex21.htm) · [Offline controls](check-enforcement-controls.js)

## What citation coverage measures

An artificial control isolated the Karuna sentence and ran the product’s existing uncited-sentence check. With zero citations it returned one uncited sentence. A synthetic citation to only “End Date” at canonical bytes [294503, 294511) reduced that count to zero. Those eight bytes identify the defined term. A legally complete draft still needs the enforcement trigger, survival exception, twenty-business-day rule and court-set alternative. This control used synthetic citation coordinates solely for evaluation.

## Reproduce

From the repository root, run the replay with the directory containing the original staged captures. The script also accepts `--fetch` to read the seven pinned exhibits from the SEC. It fails on a changed source hash.

```sh
node docs/ingest/bms-2015-2026/replay-end-date.js /workspace/bms-prep
```

The output includes each request’s evidence, the independent limb closures for Karuna §8.1(c) and 2seventy §8.1(b), the exact candidate sentence and byte coordinates, and the per-section labels. [Replay script](replay-end-date.js)

For a different agreement, run the read-only audit on its stored product source and optionally its structure. An exact SEC exhibit URL also works in place of the source file. Results give the canonical SHA-256, structure node ID, citation bytes and exact words. Zero candidates leaves legal coverage unassessed.

```sh
node scripts/product/audit-enforcement-extensions.js source.json.gz structure.json.gz
```

The additional agreements use the repository’s pinned SEC fixtures and can be replayed offline.

```sh
node docs/ingest/bms-2015-2026/check-enforcement-controls.js
```
