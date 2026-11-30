# What the final Review rows say

The complete Modiv replay carries historical provider responses from the admitted merger agreement through all 25 legal families, section coverage, proposal validation, Review decisions and publication. The fixture accepts valid proposals and rejects invalid proposals. No provider or database was contacted. The audit also recompiled the recorded NCS §6.4 extraction and exercised a citation edit through the Review and publication interfaces. Neither exercise represents a new lawyer sign-off.

## Modiv

| Published result | Before | After |
|---|---:|---:|
| Proposed facts | 114 | 117 |
| Rejected facts | 72 | 72 |
| Published facts | 42 | 45 |
| Published statements present verbatim in their own citations | 40 | 45 |
| Knowledge observations with a citation containing the stated rule | 0 of 2 | 5 of 5 |

Every referenced byte range matched the signed source in both runs. That test alone missed a material error in §8.12(cc). Two published rows cited only **“know” or “knowledge” means**, bytes 385404–385439. Neither citation contained the Company's knowledge standard it purported to support. A first-observation-per-type shortcut also suppressed the Parent standard and its duty of inquiry.

The historical recording had already supplied the definition head and each operative limb. The adapter now checks both against the recording and binds the contiguous passage, including any intervening party designation and qualifier, to the live section. An incomplete or ambiguous match stays unresolved. Distinct supported knowledge observations survive deduplication. This change affects historical recording replay.

The Company's person-source and standard point to §8.12(cc) of its disclosure letter, with supporting bytes 385404–385566. Parent's person-source and standard require actual knowledge **after due inquiry of direct reports** and identify Schedule A, supported by bytes 385404–385697. The separately recorded inquiry language ends at byte 385653. These five observations describe two parties, and some cited passages overlap. The 40 other rows preserved their statements, roles, canonical values and citations. [All 45 published rows and exact byte ranges](modiv-accepted-rows.json) · [Signed exhibit](https://www.sec.gov/Archives/edgar/data/1645873/000114036126018656/ef20072329_ex2-1.htm)

Three additional checkpoints trace legal qualifications into the final rows. The §6.2 officer certificate must be dated as of closing and cover §§6.2(a), (b) and (e). Section 5.4 conditions the Company Recommendation on the absence of an adverse change under §5.6. The thirty-calendar-day filing language in the same section is an efforts undertaking. A verbatim match establishes textual support, while some published statements still need surrounding context. For example, the short §5.4 statement “(ii) for the absence of a quorum” identifies an adjournment ground without independently stating who may adjourn. [Full agreement regression](../../../../tests/product-phase-4.test.js)

## NCS

The NCS generation 5 recording yielded three valid §6.4 facts. The words prohibit Parent, Merger Sub and the Company from relying on a failed Article VI condition when the party's own breach caused it. Each original fact cited the prohibition and causation separately. In the controlled review action, the reviewer revised the Parent statement and selected the whole section. Publication retained that selection. The interactive Review evidence panel previously displayed the two superseded excerpts at fixture-window bytes 8908 and 9036 alongside the revised statement. It now displays the selected text beginning at byte 8861. The other two parties retain both original citations. The fixture's byte window starts at original byte 245481. [Source-to-Review regression](../../../../tests/product-reviewed-evidence.test.js)

Reproduce the checks locally with Node 24.

```sh
node --test --test-isolation=none tests/product-phase-4.test.js tests/product-reviewed-evidence.test.js tests/product-provisions-preview.test.js
```
