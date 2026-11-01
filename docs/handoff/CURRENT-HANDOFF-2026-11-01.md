# Deal Storylines handoff

Snapshot: 1 November 2026, final local eight-deal QA. Branch: `codex/baseline-audit-20260903`.

This file replaces the 28 October handoff for current work. It records the release candidate before deployment. All six requested Metsera and Johnson & Johnson packages are installed. Inphi remains available through its existing registered reader. SecureWorks uses the same existing reader and hashes, with its eight required files copied unchanged into a self-contained hosted directory.

## Result visible to Ben

- `/storylines/deals` is the deal index. It shows verified completed readings and links to each Timeline, Process and Search page. It includes Metsera, Momenta, Omrix, Intra-Cellular, Ambrx, Cougar, Inphi and SecureWorks. Failed verification is shown as unavailable, not as an empty deal.
- `/storylines/explore` searches across completed deals. Filters and ordered fact patterns have stable URLs. Searches can be saved in the current browser or copied as links. These browser saves are not a shared server account.
- Timeline, Proposals, Process, Board meetings, Documents, Advisers, Background and Search retain the navy, white and grey design. Proposals has Price terms, Non-price terms and Both controls.
- Process shows each bidder's proposal count, number of comparable increases, each increase and opening-to-final movement. It favours the negotiation period near signing. Older approaches are commentary. Missing or incompatible values are not counted as increases. Inphi shows three increases, $145 to the last stated $163, with a clear warning that the later final proposal has no comparable stated total.
- Compact Search results no longer repeat an identical subject beneath the title. Full event detail remains unchanged. Mobile document tables scroll within the page instead of widening it. Inphi's 7.5% regulatory fee retains the additional-fee qualification for specified circumstances.

## Ordered fact patterns

An ordered pattern is a saved rule that finds one supported event followed by another. Definitions are in `lib/storylines/ordered-query-patterns.js`. Source matching and ordering are in `lib/server/ordered-pattern-query.js`.

1. Exclusivity resisted, then granted. Includes rejected exclusivity followed by a later agreement. A conditional permission alone is not a grant.
2. Bid rejected or inadequate, then raised by the same bidder. An undisclosed earlier amount remains undisclosed. No numerical increase is invented.
3. Termination fee changed in a later merger-agreement draft. Prior and new values appear only when disclosed, with qualifications intact.

Results show both events, dates, parties, quotations, source-event links and elapsed days. Unknown dates, held fields, unclear bidders and unsupported quotations are excluded from ordering. Same-day ambiguity is stated. No match is explicit and separate from a failed search.

The source audit confirmed exclusivity sequences for Metsera / Party 2, 12 to 17 August 2025, five days, and Inphi / Marvell, 30 September to 10 October 2020, ten days. The other six deals returned explicit no-match results. The rejected-then-raised pattern returns one Metsera / Pfizer sequence, 16 August to 21 September 2025, with no invented earlier price. The draft-fee pattern returns nine Inphi sequences. All three patterns searched all eight deals with no unavailable result.

## Access boundary

The current code allows anonymous GET reads in `VERCEL_ENV=preview` for the index, Explore and exact registered reading selections. Reading pages, detail requests and Search require the exact registration key, transaction ID and reading revision. Changed, missing, null or repeated selection fields do not gain access.

Notes, saved answers and hosted question actions still require reviewer authentication. Anonymous pages do not offer those protected actions. Non-GET methods do not inherit the public-read exception. Registered readers and actions remain closed in production, even for authenticated reviewers. The existing published production library is not changed by this boundary.

Responses remain private and non-cacheable. Package hashes are still checked. Application-level anonymous reads do not remove any separate Vercel deployment protection.

Main files: `lib/server/public-combined-preview-read-access.js`, `registered-combined-reading-page.js`, `registered-combined-reading-api.js`, `registered-combined-reading-search-api.js`, `completed-deal-search.js` and `lib/server/current-private-readings.js`.

## Installed versions

A receipt is the saved list of package files and their expected SHA-256 hashes. A reading revision identifies one exact saved reading. Do not edit installed files or replace hashes to bypass a check.

The generic installed-package index is `server-data/completed-reading-packages.json`. Adding a verified package through `scripts/install-completed-reading.cjs` makes it available to the catalogue and reader without another hard-coded resolver. Version 2 packages store compressed, shared copies of identical source files. The loader still verifies the original uncompressed hashes, review bindings, compiled reading, search data and display adjustments. Version 1 remains readable.

| Deal | Registration key | Reading revision | Receipt SHA-256 |
| --- | --- | --- | --- |
| Metsera / Pfizer | `metsera-board-detail-consolidated-local-20261027` | `353ca0d494d08745017e90cc0413f6300fa73262e328b9d2008bca7248ce5ddf` | `75d6847f9bcafc18ce872841c2dde2623b4d09dc91c1f19281f571ccc1c0b078` |
| Intra-Cellular / Johnson & Johnson | `intra-cellular-reviewed-connected-20261101` | `64484edcef00073c5b00f30890aca20c0de5c58cc58abd602016e37831876b31` | `bfcc9d2b157102a05449e62a7f0d1bb210114324010660a1c03d329bffdfbe59` |
| Omrix / Johnson & Johnson | `omrix-reviewed-connected-20261101` | `8f238a47d5228e225b8e1e71ae75365124a00856ee8998764d7f4524bc827ff0` | `4a905a5a2558d67726ed93cf66778ea6a54ff8d7d9ed1a23bd32bd7a2a65e250` |
| Momenta / Johnson & Johnson | `momenta` | `ec1bffce79ee34d176bd813f3c8677094555e32ba7282648eab8a53e8343712b` | `582ca3faa2ac40bf20838d0a8c83328f52d7966ebf87cc1b184edebd95a22c20` |
| Ambrx / Johnson & Johnson | `ambrx-reviewed-connected-20261101` | `8845635b841abefe0da6ef027e1d681957c7c0cf49ee8267dc08c3bd352ef931` | `fa5b8bfeae452d111af1cd6dca5aedafe1cc9a45f5036af8d6996ea2fa853d3e` |
| Cougar / Johnson & Johnson | `cougar-reviewed-connected-20261101` | `e2810026044f855ac88bf8399b35daad852aa3b90fce090a9b5d41b7080a49d7` | `3455f8b6ab9a76de7b1fa5574e122c995ec98aecbb9a7980fe869d939f30800e` |
| Inphi / Marvell | `inphi-reviewed-connected-20261027` | `f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b` | Compiled-reader receipt: `bfb49d95c9323fb5c03c3c2d711df13ac6b283959754ef09c829ae19de54d4d4` |
| SecureWorks / Sophos | `secureworks-prior-bid-reading-20261018` | `d40ef1111a5079ae5645931a9227f594a5a9f265bcb1cb44165c82c1baffcd22` | Existing compiled-reader SHA-256: `f8b65b394c3cf0acdfa93b05ffd05487e3fa0820b50f90b08872887764510988` |

Inphi uses `server-data/inphi-compiled-reader-20261031` and its original private source package. Its receipt pin is in `server-data/inphi-compiled-reader-pin.json`. SecureWorks uses `server-data/secureworks-hosted`; its compiled reader, four pinned inputs and three search files are byte-identical to the historical files. It has no new review receipt and makes no new review claim. The six generic packages use the exact `directory` entries in the package index. Some directories include a search-receipt suffix before `-p2`. The installed Metsera entry takes priority over the older Metsera registration retained in `CURRENT_PRIVATE_READINGS`. Momenta, Omrix and Intra-Cellular use corrected search packages that exclude held records. Do not restore their superseded receipts.

Human review remains `NOT_REVIEWED`. `fact_acceptance` remains `false`. Agent source checks and structural validation do not constitute human review or legal acceptance.

## Performance and checks

All eight initial timeline pages are below the app's 128,000-byte warning threshold. Measured complete Next page data: Metsera 126,900 bytes; Momenta 62,174; Omrix 50,678; Intra-Cellular 55,248; Ambrx 87,791; Cougar 107,231; Inphi 91,848; SecureWorks 95,458.

The reduction removes unused server account and binding metadata, null presentation entries and repeated empty detail objects. Empty detail is transmitted as null, then restored to the exact five empty arrays before the reader receives it. Large pages also store repeated strings and field names once in a temporary transmission table. The reader receives the exact restored object. Non-empty, partial and extended detail is unchanged. Every event, view selection, display adjustment and request binding across all eight readings passes exact round-trip tests. Full detail and sources still load through the existing checked detail API.

The browser audit passed event/source opening, proposal controls, bidder movement, document fee qualifications and mobile width. No console errors were recorded. Warm local development requests were about 12 to 25 ms for the sampled reader views. These are not production speed claims. Temporary audit servers were stopped and the viewport reset.

Final QA record: `.extract-runs/final-eight-deal-qa-20261101.json`. Staging audit: `.extract-runs/release-audit-20261101.json`. The 615 historical safeguards passed. The corrected newer search-command assertion then passed in its focused run. The final production build, typecheck, whitespace check, 42 reader/catalogue checks and clean-host SecureWorks page-and-search check passed. All eight anonymous timeline pages returned 200. Notes and POST requests returned 401. The ordered exclusivity search returned the supported Metsera five-day and Inphi ten-day sequences. The final route trace, including all hosted data and a 25 MB runtime allowance, has at least 101 MB below the 250 MB limit. Mobile navigation and ordered-pattern results fit 390px. Re-run these commands before deployment:

```sh
pnpm exec tsc --noEmit
git diff --check
node --test tests/public-combined-preview-read-access.test.js tests/registered-reading-page-payload.test.js tests/registered-combined-reading-route.test.js tests/deal-page-loading.test.js tests/lawyer-reading-demand-client.test.js tests/hosted-combined-question-api.test.js tests/deals-page-routing.test.js tests/current-private-readings.test.js tests/completed-deal-catalogue.test.js tests/registered-combined-meaning-answer.test.js
node --test tests/ordered-pattern-query.test.js tests/process-bid-movement.test.js tests/lawyer-documents-view.test.js tests/combined-reading-search.test.js
node --test tests/completed-reading-packages.test.js tests/install-completed-reading.test.js tests/post-ready-reading-controller.test.js
node scripts/verify-completed-reading-package.cjs metsera --clean-copy --query=Pfizer
node scripts/verify-completed-reading-package.cjs intra-cellular --clean-copy --query=Johnson
node scripts/verify-completed-reading-package.cjs omrix --clean-copy --query=Parent
node scripts/verify-completed-reading-package.cjs momenta --clean-copy --query=Parent
node scripts/verify-completed-reading-package.cjs ambrx --clean-copy --query=Johnson
node scripts/verify-completed-reading-package.cjs cougar --clean-copy --query=Johnson
```

Repeat the clean-copy command for each new installed key. After deployment build files exist locally, `node scripts/check-completed-reading-bundle-size.cjs` checks the traced server files against the package-size limit with a reserved runtime allowance. Its additional-package calculation is an estimate, not proof of a future package's size. Do not treat stale build files as fresh deployment evidence.

## Model policy and final pipeline state

Every new extraction, grouping and reading-generation provider call must pin model `gpt-5.6-sol` and reasoning effort `high`. For grouping and reading, use the `SOL_HIGH` profile and verify the saved settings and invocation arguments. Do not use a historical default or relabel a previous call as Sol/high. Keep superseded attempts for audit. Astra agents may inspect and source-review results; that does not authorise Astra provider calls for these stages.

The requested pipelines are complete and installed. All six packages pass their current hash and runtime checks, including Process, Documents, Advisers and literal Search:

| Deal | Final reading events | Source passages |
| --- | --- | --- |
| Metsera | 119 | 95 |
| Momenta | 64 | 61 |
| Omrix | 56 | 51 |
| Intra-Cellular | 61 | 43 |
| Ambrx | 122 | 91 |
| Cougar | 143 | 130 |

Active roots are `.extract-runs/jnj-<deal>-grouping-sol-20261101`, with `plan.json`, `basis.json` and per-request `reviewed-preparation.json` files. The latter are the cumulative reviewed inputs for subsequent packets. Do not resume from superseded or unreviewed outputs. Momenta's complete extraction is in `jnj-momenta-extraction-sol-8-20261101`, not the earlier failed larger-window run. Ambrx and Cougar use their `jnj-<deal>-extraction-sol-20261101` roots.

No extraction, grouping or reading-generation task remains for this requested set. Deployment verification remains separate. Keep final source reviews pinned to the exact preview reading, basis and source-unit files. Keep unresolved facts held. Never fill an undisclosed price, date, party or fee merely to complete a display. These checks do not change `NOT_REVIEWED` or `fact_acceptance: false`.

Cougar's corrected successor restores the source-disclosed $28 cash proposal and Bidder A's $43–50 stock range. Their individual dates remain unstated. Bidder B's Process sequence is $28, $37, $38, $38, $39, then an unstated amount. It shows three quantified increases of $9, $1 and $1, and one separate source-stated increase with no amount. The $11 increase, 39.3%, ends at the last stated $39, not the final proposal. Bidder A's stock range is not treated as a single price. The replacement passed package verification, anonymous page/detail/source/search and connected-view checks, protected-write checks, mobile Process/source inspection and 33 focused tests. Do not restore the superseded 141-event Cougar package.

## Deployment ritual

No new deployment is claimed by this handoff. The old 28 October Basic Auth expectation is superseded by the current preview read-only policy. Do not assume an older preview URL contains these changes.

When Ben authorises shipping, finish verification, inspect the complete changed-file list and exclude secrets. Confirm `git config user.email` is `bengoodchild@gmail.com` or a verified alias. Commit, push and preview-deploy as one workflow. Do not stop after a commit or push. Do not use `--prod`, force-push or bypass hooks without express authority. Do not use a local full build as a substitute for the required typecheck.

Verify the new live preview URL with HTTP requests and a browser before reporting done. Expect anonymous GET 200 for the deal index, Explore, each exact reading page, valid detail request and valid Search request. Confirm notes and hosted actions remain protected, production readers remain closed, and all installed deals open their sources. Recheck mobile Proposals, Process and Documents, plus the ordered exclusivity sequence. Record the deployed commit, deployment URL, final package receipts and final pipeline state here after that verification.

## Final design verification

The reader, catalogue and search now use the supplied Paul Weiss palette: navy `#03203D`, blue `#0B3D71`, steel `#5D7DA3`, mist `#B9C8DA` and wash `#F1F4F8`. Removed the purple, green and tan card variants. Panels remain square. Inter Tight is loaded locally for headings, navigation and controls. Source Serif 4 is loaded locally for reading prose and quotations. Both font files and their SIL licence are included. No logo was recreated. Event titles remain 17px on desktop and 15px on mobile. Focus indicators and reduced-motion support are preserved.

Verified on a fresh local preview at desktop 1440px and mobile 390px. Timeline detail and source panels open. Proposals switches correctly between Price, Non-price and Both. Documents remain chronological, with wide tables scrolling inside the panel. The adviser matrix retains adviser types as rows and parties as columns. Process retains the three Inphi increases and the final-proposal comparison limit. Background loads all 76 source passages. Literal search for exclusivity returns six Inphi fact results. Explore displays the supported Metsera five-day and Inphi ten-day sequences, with explicit no-match results for the other available deals. These views have no horizontal page overflow at 390px.

Verification: 39 tests passed across `pw-reader-design`, `inphi-reading-redesign`, `lawyer-documents-view`, `combined-reading-search` and `process-bid-movement`. `pnpm exec tsc --noEmit` and the scoped whitespace check passed. Warm local catalogue and Explore requests returned 200 in 123ms and 59ms. Font requests returned 200 in 4ms and 2ms. These are local development observations, not a deployed performance claim. This design pass changed no source facts, package registrations or review status.

## 1 November comparison and search refinement

The Proposals view now presents Date, From, Party, Upfront, CVR and Total as equal table columns. CVR conditions sit below the CVR value. Selecting a price row expands its price context and non-price terms in place. Party filters split clear joint labels into individual choices, and the same event can appear for each individual party. Pfizer and the other Metsera bidders remain in one chronological comparison.

The Process view now has section navigation, party tabs and a cross-bidder table. It displays opening and latest upfront, CVR and total values. Where opening and latest disclosed headline totals use the same currency and per-share basis but different stated qualifiers, the interface labels the arithmetic as a headline-total change. It does not alter the saved facts or claim equal economic value. The Metsera display shows Pfizer moving from a $30 headline total to an up-to-$70 headline total, a displayed difference of $40 per share.

Documents now use instrument tabs and retain chronological version rows and exact evidence controls. Advisers no longer has the duplicate blue rule. The repeated `BACKGROUND OF THE MERGER` tagline has been removed. Inphi generic cards suppress a restated subtitle systemically while preserving changed parties, amounts, qualifications and status.

Explore opens blank and does not run a query until Search is selected. Its left deal navigation remains visible. It supports the three evidence-defined ordered event pairs listed above. Search results omit deals without matches. Existing exact pattern links remain valid.

The focused comparison, document, search and duplicate-copy checks pass. The typecheck, whitespace check and server-bundle trace pass. The full historical suite has six failures that reproduce unchanged at baseline commit `5e3a43d`: four stale rendered-word totals, one stale presentation-word delta and one test that attempts to mutate a frozen review object. They are not caused by this refinement and were not rewritten to conceal the baseline state.

## 1 November party identity, offers and lawyer research search

Generic extraction roles are now resolved only in the display layer. `Parent` and `Affiliate of Parent` display as the named buyer. `Company`, `Company Board` and equivalent generic target roles display as the named target. The saved facts and source quotations are unchanged. Momenta therefore shows Johnson & Johnson in offer cards and Process tabs. Its adviser matrix has only Momenta and Johnson & Johnson columns. Latham & Watkins appears under Momenta. Cravath appears under Johnson & Johnson.

Timeline offers now use explicit rows for From, Total consideration and Conditions. Conditions embedded in a consideration sentence are separated into their own source-bound row. CVR offers use a Consideration row with Total, Cash, CVR and Milestones subrows when those values are stated. NDA party headings also collapse a generic parent affiliate into the named buyer.

The product navigation calls the cross-deal tool General search. The reader calls its scoped tool Search this deal.

General search has four modes: Language, Event types, Fact patterns and Event sequences. It starts blank. The navy sidebar includes a deal-name filter. Event-type and sequence controls expose 27 supported saved fact types, covering all event types currently present in the installed packages. Generic sequences require separate events, different exact dates and the same explicitly recorded bidder. Existing exclusivity, bid-change and fee-change pattern URLs remain valid.

Results display source wording without another click, include copy controls and link to each source event. Submission hides stale results and shows an in-progress indicator. Empty and no-match states are explicit. A verified Momenta proposal-to-proposal sequence returns the successive proposal language. The focused search, offer, adviser, Process, navigation and installed-reading checks pass 50/50. Typecheck, whitespace check, production build and completed-reading bundle trace pass.
