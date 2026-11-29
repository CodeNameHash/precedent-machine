# Where to spend the next extraction call

The product turns a signed exhibit into canonical text and section structure, assembles each section with its definitions and cross-references, routes it to legal families and asks the extractor for coded facts with evidence spans. Local code resolves the spans, validates the proposed facts and builds the summary table. The table can be replayed from a recorded proposal. A seed value can identify an interesting clause or discrepancy. The agreement and its cited wording control the legal reading.

| Decision | Test and result |
|---|---|
| Use source identity to reuse prior work | The BMS cohort has seven filed agreements and four existing Sale Process readings. Pinned transaction and revision links reopen the readings. A competing bid on the same target retains its own row. |
| Keep the linear byte-offset walk | On seven source documents all 4,969 paragraph records matched. Median local paragraph-building time fell from 8.352 s to 0.692 s. This saving is local CPU time. |
| Follow narrowly identified definition pointers | Mirati common-share consideration depended on two missing passages in the introduction and glossary. Restoring 502 source bytes cost 1,030 serialized extraction bytes. Six control deals retained their original contexts. |
| Recognize unambiguous external regulatory references | The 2seventy source cited federal patent rules. Three checked sections no longer hold on that citation. Missing internal section controls still hold. Incomplete coverage remains visible for review. |
| Check the named payer on fee rows locally | Seven correct recorded fees passed. The old validator passed all seven payer flips. The revised validator rejected all seven. Swapping both the payer and row can still evade the check. |
| Check the table against the recorded proposal first | On Metsera a deliberately removed conclusion disappeared from its named table row although the same legal term survived elsewhere on screen. Searching the whole page would have missed the error. |
| Keep actor, operation and exception together | An isolated fragment in NCS appeared affirmative. The joined record and table correctly preserved its negative subject. A fragment-only polarity warning would have added review work. |
| Pilot exact reuse of repeated text | Four held-out extraction inputs shrank by 17.9%. One blinded seven-question exercise preserved all answers and requested cites for both readers. Production acceptance, tokens and retries need a paired run. |
| Keep nested byte-range references experimental | They saved a further 8,983 input bytes across the four requests. The added model task of identifying substrings has no demonstrated benefit in accepted facts per token. |
| Retain cross-family contract vocabulary | Pruning saved 36,560 bytes across the same four requests but removed an available fee link on RayzeBio. |
| Keep broad trimming out of the default | In a three-section trial it saved 40.8% of input bytes but hid a Karuna deadline extension and reverse fee from the closing-conditions context. Filtering direct definitions saved zero in the same sample. |
| Resolve conflicts at the field and version level | The seed work checked original filings and announcements independently, retained rival bids and correction history, and attached draft readings to exact source sections. The recurring import, cohort screen and median computation use zero model calls. |

**Next subscription experiment.** Use the checked-in paired CLI variants on the same four sections and the same model. Review outputs blind to variant. Score payer, amount, timing, exceptions, coverage and exact quotation independently. Record input, cache reads and writes, output, failed attempts, elapsed time and cost per accepted cited fact. Change the default only if the compact variant preserves every material qualification and cited party on these cases and uses fewer measured resources per accepted fact. A wider held-out sample is appropriate before a corpus-wide rollout.

[Input sizes and reader exercise](span-reference-trials.md) · [Table and provision replays](provision-simulations.md) · [Source inventory and local timings](README.md) · [End-date controls](end-date-replay.md)
