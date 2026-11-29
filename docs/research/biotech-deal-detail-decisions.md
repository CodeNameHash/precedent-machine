# Biotech deal detail design decisions

This register records which proposed changes were adopted, which were narrowed, and which must wait for stronger source material. The data observations describe the supported field shapes. Generic examples in the regression fixtures can be distributed with the software. The private SQLite snapshot and browser captures stay outside the repository.

| # | Research question or usability hypothesis | Observation from records or interaction | Decision |
|---|---|---|---|
| 1 | Can two offers for one target share a page? | The workbook uses distinct transaction IDs and records the particular buyer. | Address each transaction by deal ID and show both parties. |
| 2 | Can the title drop a qualifier? | Names include legal entity names and acquisition subsidiaries. | Preserve the supplied party names with wrapping for long names. |
| 3 | How much consideration belongs in the header? | Some strings enumerate cash, stock and multiple contingent milestones. On a phone one took sixteen lines in half the width. | Put the complete text in a full-width native disclosure with a source link. |
| 4 | Is raw equity value easy to scan? | Recorded amounts are expressed in millions, including five-digit values. | Scale only the header amount, show its currency and unit, and retain the exact underlying field. |
| 5 | Can all per-share figures be rounded? | Small and fractional per-share figures are valid. | Preserve reported per-share precision. |
| 6 | Can one premium convey every benchmark? | Separate fields describe unaffected, one-day and 30-day premiums. | Name the headline unaffected benchmark and preserve the other bases in Economics. |
| 7 | Should missing headline metrics become zero? | Recorded zero and absent data have distinct meanings. | Render zero as given and label a missing metric “Not recorded.” |
| 8 | Which sequence helps a lawyer navigate? | The export mixes economics, process, legal terms, advisers, compensation and audit metadata. | Show each research topic in an outline ahead of source administration. |
| 9 | Should empty topics disappear? | Compensation and agreement coverage are materially uneven. | Retain the topic and display its recorded count and empty state. |
| 10 | Is a horizontal tab bar sufficient on a phone? | Nine topic names cannot fit in a single row at 390 pixels. | Use wrapping native buttons without horizontal page scrolling. |
| 11 | Can a claimant find the original field again? | Comparing fees or counsel commonly links back to a named source field. | Support an exact field-label link and a more precise observation ID link. |
| 12 | Can repeated labels be merged? | Bid rows can have the same date and different prices. | Keep individual IDs and show every original record in order. |
| 13 | Should an evidence inspection navigate away? | Reading a term and checking its source are one task. | Keep the evidence beside the rows on desktop and move focus to it on compact screens. |
| 14 | Should internal controls imply external navigation? | A northeastern arrow on a field row incorrectly suggested leaving the page. | Use a selection chevron internally and reserve external arrows for source documents. |
| 15 | Can lengthy records be fully displayed in the list? | Legal readings and narratives can run to multiple paragraphs. | Limit the row excerpt and show the complete selected value in the inspector. |
| 16 | Can a description of a clause be put in quotation marks? | Records separate draft interpretation from verified excerpt text. | Style only the dedicated quotation field as a quotation. |
| 17 | Can a page citation stand in for a quote? | Several imported process readings carry only a document locator. | Display the page location and source note, with no invented quotation. |
| 18 | Are relative dates safe to sort into a calendar? | Process passages use phrases such as “from time to time.” | Preserve source narrative order and its original date label. |
| 19 | Can bid prices reconstruct the full sale narrative? | Bid rows record dates and low/high figures, without a complete event history. | Give bid history and document chronology separate headings. |
| 20 | What belongs in the milestone list? | Signed, announced, NDA and closing fields are dated; party names also occur in the process group. | Sort only recorded date-bearing fields and link each event to its source. |
| 21 | Can month- or year-only dates be expanded? | Some bids record only a month or year, and a signed-price row has no date. | Format at the original precision and retain non-date labels. |
| 22 | Should a summary displace signed-draft readings? | Antitrust and MAE summaries have different source chains from signed-agreement readings. | Give regulatory summaries and draft legal readings their own sections. |
| 23 | Can every deal link to a full agreement? | The agreement archive is optional and varies by target. | Display the full-document link only when the specific deal has an archive record. |
| 24 | Should the first price win if records differ? | Some observations have unresolved competing values. | Surface conflict links on Overview, show the recorded value and preserve attached alternatives. |
| 25 | Do all confirmations come from an outside filing? | The workbook contains supplied checks as well as independent sources. | Identify the provenance of each attached check; its status is separately visible. |
| 26 | What if the upstream source is blank? | Records can have a workbook cell but no separate citation. | Show the actual record location and explicitly state when a supporting check is absent. |
| 27 | Should an adviser name have only one role? | The data distinguishes target and buyer banks and counsel. | Keep advisers in party-side groups and carry the selected role into benchmarking. |
| 28 | Should all payout figures share one list? | The source distinguishes total executive payouts from individual named executives. | Split compensation terms from named-person rows and retain source units. |
| 29 | Can a local term be placed in market context? | Term-occurrence and benchmark views accept exact field and basis filters. | Link each field to exact cross-deal occurrences and supported premiums, fees or adviser comparisons. |
| 30 | Can directory filters be recovered? | A lawyer may enter through a filtered directory or an exact evidence result. | Use the caller-supplied return location and keep dedicated browser-history entries for field selections. |
| 31 | Can a bad request masquerade as empty coverage? | Resource-not-found, temporary failures, no data and search misses have different actions. | Give them different feedback, with retry on recoverable reads. |
| 32 | Should native file bytes be sent to the browser for provenance? | The archive contains original workbook and backup blobs, while facts already carry names and locators. | Return only selected deal fields and related citations from a read-only cohort-scoped connection. |
| 33 | Can reviewers save or send an exact pointer to a term? | Different observations can share their label and value. | Copy a URL containing deal ID, section, full label and numeric observation ID. |
| 34 | Should a new document schema break old records? | Earlier snapshots lack separate quotation fields and may lack a full-document table. | Read both schema variants without interpreting unmarked legacy text as a verified quote. |

## Verification evidence

The synthetic tests in `tests/research-seed-detail.test.js` exercise duplicate bids, zeros, decimal precision, dates, scoped rows, exact excerpts, source notes, optional document availability and historical SQLite shapes. Browser acceptance used an owner test session and a local copy of the enriched private snapshot. It checked stored quotations and exact locators against the screen, opened real narratives, inspected conflicts and empty sections, followed label and ID deep links, and checked overflow at 390 pixels. Desktop captures used 1440 pixels.
