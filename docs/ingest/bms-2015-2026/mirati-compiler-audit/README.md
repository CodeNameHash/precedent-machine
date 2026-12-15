# Mirati §1.5 from model answer to table

Two fresh ChatGPT readers independently answered the same pinned Mirati consideration request. One received inline text and one received exact text references. The request sizes were 74,165 and 71,633 UTF-8 bytes respectively. We held the section, schema, assigned family and provider system instruction constant. The upstream routing and residual responses were fixed fixtures. Both answers were shuffled again for a separate reviewer, who fixed the [source-based scoring key](scoring-key.md) before seeing either answer.

Both readers earned 10/10 for ordinary-share legal propositions and 10/10 for their citations. Against the complete signed section, each scored 13/14. Both omitted the one-for-one Merger Sub stock conversion in §1.5(a)(v), which the assigned consideration family did not own. The [blinded scorecard](blind-score.md) calls the exact-reference answer X and the inline answer Y. This was a one-section ChatGPT simulation. The hosted subscription experiment did not run, and no lawyer accepted or published these drafts.

| Result on the unchanged answers | Inline | Exact references |
|---|---:|---:|
| Proposed facts | 15 | 13 |
| Admitted by compiler before local reference repair | 10 | 9 |
| Held by compiler before repair | 5 | 4 |
| Admitted after local reference repair | 15 | 13 |
| Separate supported $58 cash and one-CVR component rows before repair | 0 of 2 | 0 of 2 |
| Separate supported $58 cash and one-CVR component rows after repair | 2 of 2 | 2 of 2 |

Every affected proposal cited “clauses (i), (ii) and (iii) above” in §1.5(a)(iv). The signed clauses distinguish shares that cancel from subsidiary-held shares that roll over. The new resolver requires earlier, uniquely identified siblings under the same parent and checks the authored text. It retains the text of every named sibling. The resulting preview shows a $58 cash row and a separate one-CVR row, each per share of Company Common Stock. The recorded answers are unchanged, so the improvement cost zero additional generations.

From the repository root, pass the seven-deal preparation directory. An optional second argument selects another engine checkout for comparison. The script checks the canonical source and the original wire-request hashes. It supplies the stored answers to the normal draft builder, then constructs the review preview and provision tables.

```sh
node docs/ingest/bms-2015-2026/mirati-compiler-audit/replay.js /path/to/prepared-bms-filings
```

Across all seven signed agreements, nine indexed sites matched this specific wording pattern. Only Mirati had sufficient evidence to resolve it automatically.

Before repair, each mixed preview already exposed its held facts under Consideration. The family was marked unresolved even though the broad cash-consideration fact type had other valid proposals and read FOUND. A separate control keeping only the held proposals revealed that the read-only preview hid the reasons when no valid rows remained. The repaired preview shows those holds in their provision group. The analysis draft still has a family-level unresolved assertion. Admission establishes that a proposal met the tested rules. It cannot establish that every deal term was proposed, correctly displayed or accepted by a reviewer.
