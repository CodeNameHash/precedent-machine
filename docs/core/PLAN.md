# Deal Storylines internal-launch implementation plan

Date: 2026-09-13

Status: Rebuilt around the lawyer-facing product on 2026-09-12. The source-to-review path is delivered, but the final reading experience, detailed views, grounded narrative and search are not complete. Existing-data product work and search proceed in parallel. New runs and the 50-deal expansion remain held.

## Current product work order

This is the current execution order approved by Ben on 12 September 2026.
It supersedes earlier layout deferrals and manager-order notes where they
conflict. The detailed phase checklist remains the completion record. Prior
implementation notes below are evidence of past work, not additional tasks.

1. Correct the current reading product while retaining the saved evidence.
   Use the original Metsera Merger Brief for concise chronology, with the
   selected Design A visual style. Address the saved comments: Background
   boundaries, meeting grouping, repeated proposal labels, adviser definitions
   misread as events, contact direction, and readable source context. Do not
   silently repair or accept saved facts through a display change.
   Ben clarified that Background is the boundary for every current product
   view and search, not only the chronology. Keep wider extracted records
   privately for possible future use. Do not show outside or unconfirmed
   section records in the current product, including through direct links,
   related-item panels or a full-filing fallback.
2. Build the detailed deal views alongside the chronology. A lawyer can move
   from the short event to its topics, actions, negotiated terms and evidence,
   then back without losing position or comments. Finish Documents first
   while meeting grouping is being repaired, then Board meetings, Proposals
   and Advisers. Use one common navigation and source/comment pattern.
3. Advance search in parallel using the existing saved deals. Start with
   explicit topic and event filters. Ben's preferred first example is reasons
   for rejecting a bid. Show the relevant proposal, the stated reason, the
   Board's action and exact source. Distinguish outright rejection, a conditional
   refusal and discussion of a concern without a rejection. Show review
   status and source. Then complete typed natural-language search, separately
   labelled similar-wording retrieval and comparison as specified in Phase 4.
   Do not present keyword matches as legal classifications or reviewed facts.
4. Finish the already-started grounded narrative path: read, edit, retain
   previous versions and record explicit human review. Connect controlled
   generation through the ordinary product path. Generated text remains a
   draft until its meaning has been checked or reviewed. No new model call is
   authorised by this plan rewrite.
5. Verify the complete experience on existing results, including long deals,
   mobile use, direct links, source expansion, comment retention, search and
   return navigation. Deploy verified private Preview changes incrementally.
   Keep code-only, locally verified, live-verified and awaiting Ben's product
   review distinct. Do not mark the product complete from narrow tests.
6. Close remaining evaluation and automation items in their existing order
   once the exact required authority and evidence are available. Preserve
   failed attempts. Do not retry KCS, QTS or Inphi, process Taleo or Tiffany,
   expand the corpus, or perform the deferred 50-deal run under this rewrite.

Design rule: concise by default, complete on request. Use natural sentences,
dates, parties, values and conditions. Show key outcomes in the timeline.
Keep the structured detail for useful legal questions, not as repeated labels
in the reading page. A compact summary must not omit a condition that changes
its meaning. Similar topics across meetings may be browseable together, but
claims of continuation, resolution or changed position require saved support.

Current allocation: root integrates and verifies the combined product changes.
The visible Background task has completed Documents and Board browser acceptance
and verified the disabled live state of browser-requested narrative drafts.
Comment 21's short hover history and pinned sidebar are now live and verified.
That task has completed browser acceptance of comments 20, 29 and 34 without
accepting a fact. Their source labels and warning explanation are live.
Its proposal-response Search controls pass synthetic browser checks. The
other visible task has completed the opt-in extraction and review profile.
Root has integrated and independently verified the exact response filters
and source bindings. The clean full offline suite and type check pass on
1c59a82. Private 547bacc passes HTTP and browser acceptance for the shared
26-event vocabulary and unknown-query refusal. Private b4caed1 passes HTTP
and browser verification of matching-record wording, sources and event links.
The visible tasks now prepare the separately labelled semantic retrieval
path while actual model calls remain held. The other
visible task is checking the smallest authority needed for actual 2.4 results;
no model or data work is enabled by that preflight. The corrected preflight
uses the existing exact 95-passage Background-only bundle, not the older
229-passage selection across six sections. Its initial estimate is 182 new
calls, including source checks and reference resolution. This is a bounded
attempt, not a completion guarantee. One DEVELOPMENT selection can point to
that saved directory without recapture or a dynamic source-policy change.
The stopped worker's four old static selections contain outdated provider
bindings, so appending the new selection and restarting is not safe. An
isolated configuration is being checked. It must retain the existing total
reservation accounting and worker lock; a fresh state directory must not reset
the budget or allow concurrent work. No old selection may be silently rebound.
The proposed absolute ceiling is 575 against 393 calls already reserved.
Ben's explicit approval is pending. No configuration, job or service was changed.
Queue
code and its database migration remain preparation only: no
migration apply, configuration enablement, job submission or model call is
authorised. The visible search task has completed navigation, bounded loading
and the Inspection count correction. Its bounded plain-English Search is now
live and browser-verified. Its fixed reviewed-set comparison code and query
return navigation pass independent and synthetic browser checks; real data
activation remains held. The new proposal-response profile remains code-only:
no existing deal is reclassified and no default profile is activated.
Reassign each task to the next
independent item above when its current work is verified. No extra research or
new platform work is required before these behaviours reach the page.

Execution view:

- Online checklist: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/launch-plan
- Metsera chronological Deal account: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/storylines/deals/1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a?job_id=ordinary-analysis-job%3Aa47edae33312d1bec3acd8967fb149d01b70c26af65d403dcc66b37e0ff79ada
- Combined Metsera source-checked draft: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/storylines/deals/1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a?job_id=ordinary-analysis-job%3A4e3f663df54fb8aac898bd4df69080c86e40fad2b972189fdb2797b3de5305bc
- Saved Metsera development draft: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3A6975f12f51da54f74b38a06b93b6f9bed05715eb0178ffd704ac0243d066a82f
- Completed Metsera source-check draft: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3A4525a0fdb4d938ea1bdbc4a59f70191103a722906e7037212275495bb649c083
- Saved SecureWorks calibration draft: https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3A11c2f5c678917284e2fa9f6655c178e7169fbf23af68ce5dd0f2246f37b95fc4
- Current phase: Phase 4, lawyer-facing reading, detail views and search in parallel
- Saved evaluation results, no reruns: [KCS, stopped after 81/183 sections](https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3Adb2102f292ac8d710881d67cec39d87c6dca35ad17287b87a724a11b4be1d6e3); [QTS proxy, stopped after 68/74 sections](https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3Afdc749d1aff9a5a517edb89d8eabf6bd9ea08d1019a9d56ce9b9d7c298c22bdf); [Inphi, source reading complete but source checking stopped](https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3A509224edcea6bf3b02b6b537c0a772a72a2d05bc080f6b9de0f7e1bc0fef06c1); [QTS supplement, two flagged draft items](https://deal-storylines-phase-0-codenamehashs-projects.vercel.app/admin/storyline-analysis?job_id=ordinary-analysis-job%3A9483b68f29a480e01f765eec667ec9c463136231d3d06fe5cd186869908bef81). These are partial or flagged results, not completed deal evaluations.
- Current delivery target: usable private product through the agreed pilot.
  The 50-deal expansion is deferred and is not a current execution target.
- Ben's preview limit, 2026-09-08: show the working product before processing
  more than five distinct deals. Metsera and SecureWorks count towards five.
  Pause expansion before the sixth deal until Ben has seen the five-deal version.
  Work on the first five and their shared product continues in the existing order.
- Latest verified product result: Design A provides the compact dated timeline. Each
  saved deal has Proposal history, Documents and Advisers views, with links
  to the exact event. Shared navigation preserves the saved job and reviewed
  version. Review issue and Inspection now show the saved extraction reason,
  source-check explanation, field-linked quotations, correction warnings and
  related-event findings. A later supported source check does not clear an
  earlier flag or accept a fact. Comments retain their original event IDs.
  Detail is fetched on demand, not for every event at page load. Existing
  sources, saved results and comments are unchanged. No deal was rerun.
  Full active tests and independent issue/API checks pass. Desktop views and
  the exact August 11 Pfizer and June 3 Board explanations were checked live.
  Final browser checks cover the mobile grid correction and shared link.
  Ben approved the June meeting database update and one Metsera display
  publication with "Just do it". The database update is applied in private
  Preview. All six original attachments are retained unchanged. The new
  Metsera display was published once as generation 2. Live reading verifies
  220 groups and 359 Background records, including the corrected June meeting
  and August 11 calculation. All six original attachments, the saved job,
  source receipt and 36 comments are unchanged. These
  page changes do not close the narrative, evaluation or qualification work.
- Previous verification: As of 2026-09-12, the compact Metsera page was
  live in private Preview at 0b09cd3. NDA and bid summaries use pills. Board
  meetings have attendees, subject, discussion and actions. All 455 groups
  and 532 original occurrences load automatically from 12 initial groups and
  five later requests. No load-next button is needed. The 533 saved records,
  existing comments and exact sources remain bound to their original IDs.
  Desktop and 390-pixel mobile checks pass without horizontal overflow.
  A single Review issue action now opens the exact saved reasons and comment
  editor. Inspection shows 52 editors for its first 52 proposals without
  fetching every comment history. Unsaved text survives a Source round trip.
  The proposal sidebar has a 25-pixel right margin at 1280 pixels. Four saved
  evaluation links are visible in the checklist. June meeting grouping still
  awaits explicit database approval; no new evaluation call was made.
  KCS stopped after 81 of 183 sections at 82 total model calls. Its last
  response used context-only evidence to support two proposal dates. The
  response is preserved, and no retry has been made. Inphi completed all 76
  selected sections and eight relationship checks. Its first source-check
  batch timed out without a response. The overall job requires recovery:
  zero of 15 source-check batches are complete, with 85 reserved calls.
  QTS stopped after 68 of 74 sections; its failed
  first-pass response is preserved and has not been retried. No narrative,
  evaluation or automation qualification item is closed by these page changes.
- Current page revision: Ben requested date-column Details/Source/Comments,
  compact non-binding proposal wording, a true proposal sidebar with a value
  graph and event links, party filters, simpler meeting summaries, explicit
  conditions, and shorter IPO, data-room and presentation entries. These
  changes and saved-result search are verified in private Preview at 750b131.
  All 455 groups and 532 original occurrences remain accessible. The graph,
  exact event links, date-column controls, retained unsaved comment text,
  labelled details and 390-pixel layout were checked in Chrome. Search returns
  the current Metsera draft separately from reviewed SecureWorks facts. No
  source, review or comment was written by these checks. The independent
  focused test set passes 95 checks. Two later compact-copy changes remove
  the repeated simple cash-price sentence and capitalise Management
  Presentation; their recorded examples pass too.
  The June 3 grouping is prepared separately, not yet published. Its applied migration
  appends numbered display attachments and retains the original attachment.
  Ben authorised the database migration and one Metsera display publication.
  The original four occurrences, source evidence,
  account identity and comments remain unchanged. Do not deploy the new
  publisher before the migration or retry any failed evaluation job.
- Earlier Phase 3 delivery evidence: the chronological Deal account is live in
  private Preview at commit 123aad5. The original Metsera Background result
  retains all 533 records across 532 saved occurrences. Its first 20 events
  opened in 3.4 seconds with 34,591 bytes of account data. The separate
  supplement result retains 203 records and opened in 3.5 seconds with 23,614
  bytes of account data. More events, labelled details, exact source text,
  collapse, Inspection navigation and reload pass in Chrome. SecureWorks keeps
  its sole accepted negative finding and the limits of its 121-passage
  Background examination in Overview. That result's first open took 19.4
  seconds, so its performance remains a known limitation. The 87 affected
  checks, 23 source/intake/review integration checks, type check and private
  Preview build pass. Existing source data, reviews and all 65 original user
  files remain unchanged. The processing-status warning is now live at private
  Preview commit 8834258. Chrome verifies the offline warning and its 30-second
  refresh without submitting a request. The normal Mac background service has
  restarted and reports AVAILABLE. Its old stop record is archived unchanged.
  The actual saved model-call count is 393; the corrected absolute limit is 394.
  The earlier startup took about eight minutes and repeated validation of the
  same large source bundles was measured. The bounded repair is live at
  commit 38c1178 after independent review and 50 affected checks. Repeated
  source validation measured 3,683 milliseconds cold and 37 milliseconds warm
  for two real bundles. This is not a whole-service timing claim. Byte hashing
  and source validation remain intact. The first browser attempt stopped before submission:
  Preview offered only two older sources, not the completed Metsera Background
  binding. That exact saved choice has been added to Preview configuration,
  preserving both existing choices. Preview now offers all three. The single
  normal browser submission created job
  ordinary-analysis-job:a47edae33312d1bec3acd8967fb149d01b70c26af65d403dcc66b37e0ff79ada.
  That same job reached READY through the normal background service and was
  reopened in Chrome on 2026-09-10. Its 229 of 229 examined source units,
  first 52 of 533 proposals, exact source quotation and first 20 distinct
  account events passed; reload preserved those events. There were no browser
  errors. The final check used GET requests only, not another submission.
  All 10,927 saved Metsera files and every prior row in the five checked
  database tables are unchanged. Only the new job and its result attachment
  were added. The total remains 393 model calls, with no new calls.
  The complete observed check took 24 minutes 24 seconds, including service
  setup repair and restart, not just processing time. A prior SESSION_FAILED
  cause remains unknown; the source-validation repair is not claimed to have
  fixed that failure. The normal service subsequently completed the same
  durable request without manual job changes. This closes Phase 3.
  Ben was shown the resulting Metsera account image and direct product link
  before any further deal-source work. Evaluation-deal selection is recorded
  below. On 2026-09-12 the exact saved Metsera account reopened in Chrome.
  The in-app browser had rejected its saved credentials; authenticated server
  reads and the separate Chrome tab both work. Ben then authorised advancing
  the final deal page in parallel, using existing results. No new deal was
  processed. The existing
  five-deal count includes Forest City, Envestnet and Constellation alongside
  Metsera and SecureWorks. After seeing the improved reading page, Ben
  expressly approved crossing that limit for Kansas City Southern, QTS and
  Inphi on 2026-09-12. This permits their source capture and first-pass
  extraction. Taleo and Tiffany remain unseen. The 50-deal run remains deferred.
- Earlier development history, not current status: the private Preview preserves the saved
  Metsera and SecureWorks drafts and Ben's accepted SecureWorks importance
  correction. The correction does not publish a Storyline. The separate
  SecureWorks Background examination is now saved and readable in Preview:
  all 121 source units were checked in 12 batches. It proposes only that no
  exclusivity arrangement is disclosed in that examined section. Ben confirmed
  this finding on 2026-09-10. Its publication is saved. The published-version
  read repair is live at the stable Preview: authenticated reads return the
  exact accepted finding and pass the product Overview checks. No second
  publication was made. A fresh authenticated Chrome check now verifies
  visual reopening, expanded source limits and reload at the stable Preview.
  The earlier in-app browser login error is not treated as a successful check.
  Whole-filing coverage is not claimed. The normal worker is offline. A separate
  bounded Metsera development test has finished in six saved model calls.
  All five passages completed, but no deal-jump finding was proposed. The
  omission is traced to missing usable execution evidence in the carried
  context. The original proxy contains that passage. A versioned source-only
  context and saved-file reopening repair passes its recorded replay and
  saved-source checks. Commit db4eac3 and its database update are installed
  on Preview. Existing saved results and private access checks pass.
  A new bounded run of the 47 saved supplement passages stopped after three
  calls. The model proposed the expected deal jump using the original execution
  passage, but attaching that prior-filing evidence failed with
  ORDERED_RANGE_EVIDENCE_SCOPE_INVALID. Two passages are saved as complete.
  The exact response is preserved for a no-new-call repair and replay. No
  accepted deal-jump result is yet claimed. The saved response replay now
  succeeds with zero new calls and unchanged raw responses. Further bounded
  batches completed through passage 25. Passage 26 then reached the local
  two-minute call limit. One explicitly linked ten-minute retry saved that
  passage; all 26 earlier call records remain unchanged. The next ten calls
  completed through passage 36 and paused cleanly. All 47 selected passages
  are now processed, with 203 saved proposals and four proposed later Novo
  approaches. All 15 relationship checks are complete. All 11 source-audit
  batches are saved. The third reached its ten-minute call limit with no final
  answer, then one explicit linked retry succeeded. All 66 earlier call files
  are unchanged. The fourth batch also reached that limit without a final
  answer; its one explicit linked retry succeeded. All 68 earlier call files
  remain unchanged. The fifth batch also reached the ten-minute cutoff. Its
  one explicit retry succeeded with a fifteen-minute allowance. All 70 earlier
  call files remain unchanged. Batches six and seven then succeeded. Batch
  eight reached the fifteen-minute limit without a final answer. Its failed
  call is saved, and its one controlled linked retry succeeded. All 74 earlier
  call files remain byte-identical. The final three batches completed normally.
  The audit is READY at
  `candidate-source-audit:ef6d821d21549f76a124d0d93849596beea5fca57216ed5c578e9ddb973b1819`,
  bound to the unchanged final extraction. Its writer has exited cleanly.
  Source, model and audit profile remain
  unchanged. The proposals remain unreviewed.
  The integrated linked-proposal display passes the full active test suite,
  type check and focused lint. A read of the actual November 4 proposal also
  verifies that its linked negotiation record displays the November 6,
  10:00 a.m. Eastern deadline and exact source. This is a local extraction
  check, not final audited ordinary delivery or completion of Phase 2.
  Two earlier local development checks
  now record the missing exclusivity-extension and projection-count examples,
  using four new calls in total. Their tests pass. They are not new complete
  deal ingests or legally accepted facts. The remaining Phase 2 positive
  example now follows Ben's 2026-09-10 deal-jump definition: a post-signing
  approach to the target by a party other than the signed-up buyer. The
  original saved filings do not contain a positive example under this rule.
  The same Metsera deal's November 10 proxy supplement is now preserved from
  shared SEC ingest. It discloses an October 25 Novo Nordisk approach after
  the September 21 Pfizer signing. Its Background update and separate signing
  context now have a verified, separately identified structural selection.
  Analysis start with the 2.3 profile passes with zero model calls. The bounded
  initial-approach model check is complete but did not supply the missing
  positive example; it is not a complete ingest.
  The five-deal limit and
  deferred 50-deal expansion are unchanged.
- Earlier delivery history, not current worker status: Live Preview retains one-action publication;
  Metsera's
  three accepted bid items and deferred Board item are preserved with partial
  coverage; the separate full-Background draft is installed in Preview with
  345 source-linked proposals and a complete original-value source check;
  unresolved links remain visible. Local checks now cover filing intake,
  saved-package recovery, dynamic result delivery and unqualified draft
  diagnostics. Optional selected review and publication are connected locally,
  with notes, exact-request retry, reload preservation and old-version evidence
  checked in the browser. The minimum intake path is deployed at a separate
  private Preview URL. The first submission exposed a storage-order defect
  before any model call. Its repair passes independent review. A separate
  explicit submission has saved four of 229 source passages through the
  ordinary worker and shows its clean pause in the live page. The same worker
  has since saved twenty-two passages locally. The lossless storage repair is
  verified and installed locally. The next received response is preserved
  after a reference-provenance check failed. The repair now replays that exact
  response in an isolated copy with no new model call, reaching twenty-three
  passages. The deployed retry button has now created one linked recovery job.
  The ordinary worker replayed the saved answer and paused at twenty-three
  passages with zero new model calls. The original failed job remains intact.
  Fifteen further thirteen-call continuations and the final eleven source
  calls completed, reaching all 229 passages without a retry. There are 533
  original proposals and 336 original reference questions. There are now
  42 of 42 saved relationship-check results, with 53 references resolved through 55 proposed
  revisions and fourteen unapplied issues. Extraction is complete, but the
  source audit stopped during planning because one review-queue proposal has
  ambiguous primary evidence. That failed job remains intact. A separately
  linked successor preserves the completed extraction at 229 of 229. Its first
  source-audit call reached the five-minute timeout without a final answer.
  A separately authorised ten-minute retry also timed out without a final
  answer. Both attempts are retained. The reviewed failure-resolution operation
  has now marked that attempt failed without changing its source or responses.
  A separately identified six-candidate audit reuses the complete extraction.
  It has completed all 95 batches. The tenth call timed out, then its
  bounded retry returned and saved an accepted answer. A missing pause flag
  left the job marked recovery-required despite that saved result. The flag
  repair passes its causal test. An exact correction from the saved evidence
  restored a clean pause, with no further model call. The next eight calls
  saved batches 11 through 18, and another eight saved batches 19 through 26.
  All saved results passed independent integrity checks. The following
  continuation saved batches 27 through 31. Batch 32 reached the five-minute
  limit without a final answer. Its failed attempt and all completed results
  remain saved. The single-retry failure path now accepts an earlier completed
  retry while checking the full saved history and refusing reused model-attempt
  identities. Its focused tests pass 45 of 45. The single ten-minute retry
  saved batch 32 and stopped cleanly. Its final worker record was archived
  unchanged after checking the saved result. The next group saved batches 33
  and 34, then batch 35 reached the same five-minute timeout. Its failed attempt
  remains intact. One exact ten-minute retry saved batch 35 and stopped cleanly. A separate
  compatibility change passed 60 worker tests and a read-only check of all 315
  saved worker records. The normal time limit is now ten minutes. The extra
  minute allowed to save a result is unchanged.
  The next eight checks completed without a timeout and stopped cleanly at 43.
  Five further checks saved results through 48. The next database claim did not
  commit, and no model call started. After its time limit expired, a fresh
  database check confirmed no claim or earlier transaction could still commit.
  The exact unused worker record was retained with a checked recovery receipt.
  All 324 call records and 328 completed worker records remain unchanged.
  A separately bounded three-call continuation then saved checks 49 through
  51 and stopped cleanly. All earlier model, response and worker records,
  including the retained unused intent and its receipt, remain unchanged.
  The next eight checks saved batches 52 through 59 and stopped at the exact
  eight-call limit. The saved audit remains partial, with 36 batches left.
  Independent verification confirmed all 327 earlier call records, 331 earlier
  completed worker records and 54 earlier model records were preserved exactly.
  A further eight checks saved batches 60 through 67 and stopped at the exact
  eight-call limit. There are 28 batches left. Independent verification found
  all 335 earlier call records, 339 earlier completed worker records and
  62 earlier model records unchanged. The worker has no active claim.
  The next eight checks saved batches 68 through 75 and stopped at the exact
  iteration limit, with 351 accumulated calls. Twenty batches remain. Root's
  separate read-only check confirmed all 343 earlier call records, 347 earlier
  worker records, 70 earlier model records and ten retained state files stayed
  unchanged. No active worker record or lock remained at that checkpoint.
  The following eight checks stopped cleanly at 83, with 359 accumulated calls
  and twelve batches left. Independent preservation checks confirmed all 351
  earlier call records, 355 worker records, 78 model records and twelve retained
  state files unchanged. Root observed the successful terminal process result
  and independently checked the next starting state before continuing.
  The next eight checks completed through 91 and stopped at the exact iteration
  limit, with 367 accumulated calls and four batches left. Root observed the
  successful terminal process result. Final preservation checks passed. Root
  reviewed the separate four-call continuation, checked its exact current
  starting state and started it once. All four responses are saved. The audit
  is ready at version 289 and the database job is READY at version 295 with
  no claim. There are 371 accumulated calls. The process then failed while
  building fast-reader data, before acknowledging its final worker record.
  That exact READY record remains saved; no model retry is needed or started.
  The authenticated online loader already opens the delivered draft with
  52 first-page proposals and zero accepted facts. Root reproduced the later
  fast-reader failure locally: one unreviewed revision has a valid missing
  primary evidence ID, which the builder incorrectly rejects. A focused
  regression first failed, then passed with the narrow repair. The complete
  saved package now builds and reopens all 473 display objects in memory,
  preserving 533 proposals, 459 evidence IDs, the missing link and zero
  accepted facts. Independent review caught an overly broad nullable-evidence
  exception in the first repair. The revised exception requires the exact
  base revision shape, matching candidate, unreviewed review-queue state and
  an inadequate-proof reason. Negative tests reject accepted or resolved
  revisions and malformed or foreign references. The real saved package still
  passes. Final independent review and 30 focused serving checks pass.
  The separately preflighted delivery-only recovery completed successfully.
  It used zero new model calls, kept the job READY at version 295 and the
  audit ready at version 289, and installed the checked fast-reader data.
  The exact final worker record is now archived, taking the archive count
  from 374 to 375. The accumulated call count remains 371. All pinned source,
  model, earlier worker and recovery records passed the recovery's final
  preservation checks. The authenticated online loader then passed: exact
  READY version 295, the expected saved snapshot, 52 first-page proposals,
  zero accepted facts and no pending-result state.
  A following local delivery-speed change limits each publication to three
  storage operations at once. All writes must finish before the saved index
  is opened; every page, trust record and evidence object must then pass its
  readback check before attachment. A failed operation stops new assignments
  and drains started work before package cleanup. Root's 13 publisher checks
  and complete 473-object Metsera replay pass with the identical attachment.
  Independent review confirms the limit is per publication, not global.
  Normal service publication remains inside exclusive worker ownership;
  concurrent operator CLI processes or distinct hosts can still multiply
  remote load. Commit d1a6696 is deployed at the stable private Preview.
  Authenticated checks confirm the exact committed checklist, readable
  SecureWorks and Metsera drafts, and truthful OFFLINE worker status. No
  worker was started by deployment.
  The model and source
  rules are unchanged. No completed task or phase is claimed from this progress.
  Source review has identified classification inconsistencies for recorded
  development tests.
  All prior responses and saved results remain unchanged.
  The separate completed 120-passage development run now opens online with
  447 unreviewed proposals, source-check warnings and exact evidence. Its
  browser reload passes. This is not the completed 229-passage ordinary ingest.
  The expanded SecureWorks result now opens online with all 510 unreviewed
  proposals. The browser initially loads 48 rows, can load all remaining rows,
  and opens checked source text separately. The largest result page is 223,676
  bytes. The excluded model row and partial coverage remain visible. Routine
  automation is not yet qualified
- Last verified: 2026-09-12

This file is the single executable checklist for the build. Update it in
place. Do not create another plan, status ledger, work-order tree, authority,
receipt, registration or programme gate. The online progress page must be a
read-only rendering of this file, not another source of programme state.

This plan supersedes conflicting programme sequencing, workstream,
approval-record and gate requirements in older roadmap and operating
documents. It does not remove substantive source, evidence, legal, security,
migration, backup or rollback rules. The twelve features in section 1 are the
complete Deal Storylines scope for this launch.

Each phase depends on the prior phase's exit unless the phase says otherwise.
The Phase 2 and minimum Phase 3 overlap below is an explicit exception for
implementation, not permission to claim either phase complete early.

## 1. Product outcome

Deliver the usable private Deal Storylines product and agreed pilot. Show Ben
the existing-deal product before expanding beyond five distinct deals. The
50-deal expansion is deferred and is not part of the active goal.

A lawyer must be able to use the ordinary product interface to:

- load real SEC source material;
- observe processing and honest partial or failed states;
- read a textually grounded account of what happened;
- review, correct and accept proposed facts;
- trace each material statement to useful source context;
- publish a reviewed storyline;
- reopen and revise it without losing the prior release;
- search for the same concept across differently worded disclosures;
- compare processes across deals; and
- ask AI to restate eligible facts without adding unsupported facts, with
  human-review or machine-check provenance visible.

No developer, manual fixture or one-off script may be part of the ordinary
user flow.

Ben's confirmed product direction, 12 September 2026: use the original
Metsera Merger Brief as the quick-reading reference. Better extraction must
improve accuracy and available detail, not turn the timeline into a longer
copy of the Background section. Keep one concise entry for each actual event.
Preserve the granular facts, source context and comments underneath it.

- Board meetings: show a short meeting summary and key outcome. Expand to
  discussion topics, advice and each determination or follow-up action.
  Make those topics and actions searchable. For example, finding boards that
  discussed IPO pricing must not require five lines about IPO pricing in every
  summary. Detailed meeting views and expanded entries must link supported
  earlier and later discussions of the same matter. A shared date or a similar
  phrase alone does not establish that link.
- Documents: retain key points negotiated in the merger agreement and other
  documents, the parties' positions and supported changes over time. Do not
  discard this detail to shorten the timeline.
- Bids: keep consideration components, premiums and disclosed calculations
  with the relevant proposal rather than separate calculation events.
- Source scope: use only the verified Background section in every current
  product view and search. Later Reasons, financial-adviser and other sections
  remain private originals for possible future expansion, not current detail
  content. Preserve saved extraction records and comments without exposing
  outside-section records through direct links or fallback readers.

These are acceptance requirements for the existing chronology, meeting,
document, narrative and search items, not a change in task order or authority
for new deal runs. The requirements remain unverified until the ordinary
product demonstrates them. Ben's saved comments are feedback, not acceptance
of proposed facts or automatic publication.

Normal ingestion is automated. Fact-by-fact lawyer review is a calibration and
exception-handling tool, not the required workflow for every fact or filing.
The system must ingest, extract, check evidence and assemble a source-backed
storyline without making Ben process an ordinary queue of every finding.
Human review focuses on unresolved ambiguity, conflicts, insufficient support,
material unusual findings and categories that have not earned automation.

Every Deal Storylines internal-release feature below remains in scope for the
private product and pilot:

1. Background chronology and ordered transaction-process timeline.
2. Bids, offer changes, prices, consideration and bidder identities.
3. Contacts, negotiations, exclusivity periods and deal jumps.
4. Board and committee meetings, disclosed attendees and disclosed advice.
5. Signing and other material process events.
6. Adviser identities, disclosed fees and whether an opinion was given.
7. Disclosed conflicts and other important process-related interests.
8. Important and unusual process facts against a named comparison universe.
9. Exact source evidence and useful surrounding context.
10. Corrections, legal review and revision history.
11. Concept search, differently worded precedent and deal comparison.
12. A grounded restatement with visible machine-check or lawyer-review status.

Full Financial Adviser Opinions analysis, projection-table comparison,
employee-equity analysis, chronology-to-proxy drafting, closing-status
monitoring, automated filing discovery and the 2010-present public corpus are
later work. This release must let them reuse the same source, evidence,
identity, correction and review foundations.

Deal Terms is produced by Precedent Machine. Deal Storylines never reads its
database, internal files, internal fields or credentials. The shell consumes
only a released package that passes its supplied verifier. Storylines work
continues while no real package exists.

## 2. Delivery rule

Build one route from source to reviewed product. Prefer the narrowest working
vertical slice over broad infrastructure.

### Current work order, revised 2026-09-06

Phase 2 proves that the required fact groups work on Metsera and SecureWorks.
The minimum Phase 3 path makes those results usable in the actual product.
These tasks may proceed together. Phase numbers do not mean all Phase 3 work
must wait, or that Phase 2 is complete because supporting code passes tests.

The manager's current order is:

1. Finish the real Phase 2 extraction and source checks. The saved Metsera
   request-size failure and SecureWorks relationship-check failure have been
   reproduced and repaired. Metsera's omitted-context check is complete, with
   the limitation recorded below. Its 120-unit reading and 27 relationship
   checks and smaller source audit are complete. Continue the separately
   identified six-candidate audit of the completed 229-unit ordinary ingest.
   The original SecureWorks source audit is complete. Its separate
   expanded six-range run has read all 312 units and completed all 47
   relationship checks and its concept-fit source audit; verify the resulting
   fact groups against the saved source and delivered draft. Check the recorded
   relationship defects without rewriting history.
   Preserve failed responses and completed requests. Use separately
   identified inputs when a profile changes; never weaken the evidence check
   to make a result pass. Verify each Phase 2 fact group against the saved
   source and the resulting product output.
2. In parallel, finish only the minimum Phase 3 path needed to exercise those
   results: source submission, processing status, automatic draft and exact
   evidence, optional review with comments, one-action publication of the
   selected reviewed facts, and reopening the saved result. Keep unqualified
   automation clearly labelled. Existing bounded changes may finish review;
   do not start another supporting subsystem before this path works.
3. Defer broader Phase 3 layout work, Overview expansion and additional review
   features until the Phase 2 fact checks and this minimum path work together.
   Later qualification, narrative, search, comparison and 50-deal work retain
   their stated phase requirements.

Allocate available independent agent work to the two deal runs before further
Phase 3 expansion. Check progress by newly processed source, checked fact
groups and usable product behaviour, not test counts or infrastructure alone.
Keep both phase statuses visible. Tick an item only when its complete wording
is supported by evidence. The historical implementation notes below are not
a claim that every described feature is live.

Ben's delivery correction: supporting work has displaced completion of this
checklist. Every active implementation task must now name the unchecked item
it closes and the user-visible behaviour that proves it. Finish the already
reviewed source-context work and its bounded real-source test, but do not start
another extraction experiment or supporting subsystem before the minimum
Phase 3 path above works. The immediate product checks are submission and
status, automatic draft and exact evidence, optional comments and review,
selected publication, and reopening. Resolve their actual missing connections.
Keep Phase 2 fact verification moving alongside them. Do not change the agreed
task order, expand beyond five deals before Ben's review, or tick incomplete
items merely to improve the displayed count.

Delivery check: the selected-batch review implementation is complete below.
The intake result now links directly to its saved analysis job. Focused checks
passed: seven intake-page tests, 33 saved-analysis page tests, 25 selected-review
browser/runtime tests, and the type check. The link is in the private preview
verified below. It does not complete the full publication or
reopening checklist items, which include reviewed Storylines and successors.

Private preview verification for commit `0eda950`: deployment
`dpl_FPLLFW3qHzsErxEVJDqEuZs9J8Fw` is ready and the existing private preview
address points to it. Authenticated checks confirm the checklist matches the
committed file at 49 of 116 tasks, four of nine phases, the saved-analysis page
returns 200, and the intake script contains the new saved-job link. The worker
remains offline. Production and its three aliases are unchanged. Read-only
discovery found zero selected-review groups for each current Metsera and
SecureWorks job. Therefore no live saved note or reviewed-version reopening
was claimed for those jobs. Synthetic integration tests cover that behaviour.
The exact commit also passed CI run `34306623443`, including both the main
checks and native macOS worker tests.

The bounded source-context work is also complete locally: 16 normalisation
tests pass, including exact recorded September 8 proposal lead-in and CVR
continuation passages. These are controlled test outputs, not a new extraction
run, repaired saved facts, legal acceptance or measured accuracy. The new
normaliser remains disconnected from the running extraction service.

The reason for this overlap is to test extraction in the product Ben will use.
A source-backed fact must be readable, correctable and recoverable after a
reload. Screen work alone does not prove that the extracted meaning is right.
The current Phase 3 work is limited to that end-to-end check, not a separate
priority above factual reliability.

Use AI for meaning, judgement, narrative synthesis, unusual drafting
recognition and relationships across passages.

Use deterministic code for source identity, preserved text, locations, data
shape, arithmetic, stable identity, state, storage and rendering.

Do not use deterministic word rules to discover legal or narrative meaning
that they cannot locate reliably. Do not treat an AI citation as proof. Code
verifies that quoted words exist in the preserved source. A lawyer or measured
evaluation verifies that the words support the proposed meaning.

Preserve the AI proposal, its exact evidence and every later edit. Positive
facts and source coverage are separate. `NOT_RUN` must never appear as
`ABSENT`, `NOT_PRESENT` or complete coverage.

### Calibration, routine automation and exceptions

Ben clarified on 2026-09-05 that automation is the product outcome. Manual
review of the Metsera examples is acceptable while calibrating the system; it
must not become a blanket requirement across all 50 ingests. This correction
supersedes earlier blanket human-review wording in this plan. It does not
relax source proof, preservation, absence or cutover protections.

Calibration means comparing proposed results with independently checked
examples. Preserve source-linked lawyer corrections as evaluation examples
and regression cases. Record whether an example was used for development or
kept unseen for evaluation. A comment does not train a model automatically.
Changes to prompts, models or profiles must demonstrate an improvement on the
relevant cases and must not silently spend an untouched evaluation set.

An AutomationPolicy is a versioned rule for the exact concepts, source forms,
models, prompts and extraction profiles permitted to produce machine-checked
output without individual human acceptance. The policy records its evaluation
inputs, sample sizes, denominators, failure cases, eligibility restrictions and
runtime checks. Policy qualification requires an independent lawyer inventory
on frozen unseen inputs, not model confidence, agent assertions or quotation
matching alone. Set numeric sample and uncertainty requirements before running
the qualification evaluation. Zero observed errors in a small sample is not
proof of zero risk. Keep the zero-unsupported-assertion and zero-false-absence
release thresholds; report uncertainty rather than hide it.

Normal runs produce an automatic draft and visible processing status. A
qualified policy may additionally mark eligible positive facts AUTO_CHECKED.
Unsupported quotations, unclear actors or ordering, conflicting sources,
material unusual facts, incomplete required context and out-of-policy inputs
go to exceptions, never to automatic acceptance. Separate, evaluated semantic
support checking is required in addition to exact-byte proof. A new profile,
model or relevant source form cannot inherit an old policy's qualification
without the required evaluation. Drift or a material failure disables the
affected policy and routes affected work to review while preserving history.

Machine-checked output is not labelled lawyer-reviewed. Existing ACCEPTED
decisions retain their human origin. Routine eligible runs may assemble and
make an AUTOMATED version current under the qualified policy. A user may
instead inspect a batch and publish a REVIEWED version with one explicit
action after seeing its scope, accepted facts and exclusions. Batch review
records one attributable decision per selected finding; it does not claim
that unseen or unchecked material was reviewed. Saving, preserving the old
version and making the new version current are internal operations, not
separate mandatory user buttons.

No current category is yet qualified for automatic factual publication. The
existing reviewed lane remains intact during implementation. Until a policy
for the exact negative claim and source scope is qualified, absence and
legal-completeness assertions require specific lawyer confirmation. This is a
calibration safeguard, not a permanent per-result confirmation requirement.
An ordinary run may publish positive machine-checked findings with honest
partial coverage and visible exceptions; it cannot call a missing finding
absent. Narrative qualification is separate from fact qualification. Until it
passes its own semantic-support evaluation, generated narrative is labelled
draft unless a lawyer confirms it. Final production cutover still needs Ben.

Ben clarified on 2026-09-09 that a fully examined Background section may
support: "No exclusivity arrangement is disclosed in the examined Background
section." This is a statement about the identified section in the exact saved
filing version. It does not assert that no arrangement existed, or that later
filings contain no disclosure. Initial publication requires his confirmation.
The final workflow must permit this bounded statement without individual
confirmation under a separately qualified negative-statement policy. That
policy must examine every governed unit for the specific claim, retain the
negative inventory and refuse missing, failed, unresolved or contradictory
evidence. Generic extraction silence and a successful processing status are
not a negative examination. This decision does not approve unrelated absence
claims or declare any current model, prompt or policy qualified.

On 2026-09-10 Ben confirmed the SecureWorks finding for publication and
defined a deal jump as a post-signing approach to the target by a party other
than the signed-up buyer. An actual change of buyer, termination or completed
competing transaction is not required by that definition. A pre-signing exit
from exclusivity is not a deal jump. New extraction and source checks must
apply this definition without rewriting old saved model results.

Before Phase 6 can exit, demonstrate routine source-to-output automation for
the qualified fact families, measure the proportion requiring human review,
and exercise exception handling and correction feedback on new ingests. A
manually accepted 50-deal set alone does not satisfy this outcome.

## 3. Proposed deep interfaces

Phase 0 tests these proposals against the repository. It adopts them or records
one concise correction in this file.

### Shared platform core

The overarching product owns one transaction and document registry. Deal
Storylines and Deal Terms must not maintain competing answers to which deal or
SEC document an item belongs to.

SEC ingest is one shared versioned component used by both products. It owns
fetching, source admission, exact response bytes, canonical text, source maps,
SEC document identity and amendment or supplement relationships. Precedent
Machine's proven ingest behaviour is the starting point. Deal Storylines
consumes the shared contract and adds only Storylines-specific analysis after
admission. It must not copy, fork or rebuild a second SEC ingest stack. If a
Storylines need does not fit the shared output, adapt Storylines downstream or
extend the shared contract without creating a competing implementation.

Name this component `Shared Source Core` until its package or service name is
fixed in Phase 0. It is the sole writer to the shared transaction, document and
admission registry. Precedent Machine and Deal Storylines consume the same
released component version and code digest. Neither product remints those
identities in a module database.

```text
registerTransaction({
  target_identity,
  transaction_anchor,
  announced_transaction_ordinal
}) -> transaction_id

admitDealSources({
  transaction_id,
  sources: [{ sec_url, source_role }]
}) -> admission_set_id
```

`registerTransaction` is idempotent for the same target identity, transaction
anchor and announced-transaction ordinal. A competing identity for that anchor
returns a typed conflict and writes nothing. `admitDealSources` reuses an exact
existing admission. In released version 1.0.3, the capture receipt includes its
retrieval time and contributes to document identity. A later retrieval can
therefore create a new version even when the response bytes are unchanged.
The intake retry must reuse its saved capture and retrieval time. It must not
refetch and describe the result as the same capture. New versions link to the
earlier accepted version. A role, accession or transaction mismatch returns a
typed conflict and writes nothing.

Phase 0 interface correction: released Shared Source Core version 1.0.3 makes
its immutable `document_id` the exact admitted document-version identity.
Storylines projects that value as its `admitted_source_id` reference and does
not mint another source identity. The released package does not expose a
source-unit writer. Storylines therefore creates UTF-8 source units downstream
against the admitted canonical bytes and retains the shared document identity,
hashes, source map, component version and profile on its snapshot.

The Shared Source Core owns transaction identity, filer and party aliases,
SEC accession and document identity, document roles, exact response bytes,
canonical text, amendment and supersession relationships, expected source
scope and typed source gaps.

Its fetcher permits HTTPS requests only to approved SEC hosts, validates every
redirect, rejects private or reserved network destinations, bounds response
size, checks permitted content types and records or rejects non-success HTTP
responses explicitly.

The first release can use manually selected sources. Automated discovery comes
later. Manual selection does not permit a module-specific copy of the source
or deal registry.

Precedent Machine remains the fixed Deal Terms producer for this build. The
Deal Storylines consumer maps its released package into the shared registry.
If the package and shared registry disagree, Deal Storylines refuses the import
and changes its adapter. It does not require a change to Precedent Machine's
Deal Terms product or release-package contract. A narrow Precedent Machine
packaging change is permitted if needed to expose its existing SEC ingest as
the shared versioned component.

### Deal Storylines

```text
startStorylineAnalysis({
  transaction_id,
  admission_set_id,
  extraction_profile_id,
  idempotency_key
}) -> analysis_run_id

getStorylineAnalysis(analysis_run_id)
  -> queued | running | partial | failed | ready { analysis_snapshot_id }

sealReviewedStoryline({
  analysis_snapshot_id,
  expected_overlay_head_id,
  coverage_confirmation_ids,
  trust_envelope_id,
  narrative_revision_id
}) -> reviewed_snapshot_id

publishReviewedStoryline({
  reviewed_snapshot_id,
  parent_release_id,
  expected_active_release_id
}) -> storyline_release_id
```

The public interface starts an asynchronous, resumable analysis. It does not
publish factual output before human review or a qualified AutomationAssessment.
`expected_overlay_head_id` prevents a stale reviewer
from sealing newer work. `narrative_revision_id` is optional until Phase 4 and
required for the final internal release. Both `parent_release_id` and
`expected_active_release_id` are null for the first publication.

The model provider stays behind the module boundary. The module hides
prompting, candidate parsing, exact-byte validation, coordinate conversion,
mechanical normalisation, cross-passage link proposals, triage, correction
replay and release assembly.

All reads use one explicit scope:

```text
ReadScope = { analysis_run_id } | { storyline_release_id }
CorpusReadScope = { corpus_scope_id }
```

A screen, evidence panel, trust calculation, narrative or index cannot combine
a release label with mutable live facts. Cross-deal search and comparison use
one `CorpusReadScope` and cannot mix releases outside that immutable corpus.

Reuse the existing shell integration seam if it fits. Otherwise add the
smallest module-release reference:

```text
ModuleReleaseRef {
  transaction_id,
  module_kind,
  external_release_id,
  contract_version
}
```

Do not make Storylines own other modules.

## 4. Records and trust states

Keep these records separate:

- `Transaction`: shared identity for one announced transaction across modules.
- `Document`: shared SEC filing and document identity, role and relationship to
  amendments, supplements and superseded documents.
- `AdmittedSource`: Storylines reference to one released Shared Source Core
  `Document`. The shared document owns the exact requested and validated final
  URL, retrieval time, response headers, immutable response bytes, raw digest,
  derived canonical UTF-8 bytes, source map, hashes, shared-component version,
  component code digest and canonicalisation-profile version. Storylines owns
  only downstream source units over those admitted canonical bytes.
- `AdmissionSet`: immutable set of admitted document versions, document roles,
  governed expected scope and typed source gaps for one transaction.
- `AnalysisRun`: one resumable processing generation with honest queued,
  running, partial, failed or ready status. A ready run points to one immutable
  `AnalysisSnapshot`.
- `AnalysisSnapshot`: immutable candidate, evidence, routing and execution-
  coverage output from one completed or honest partial analysis generation.
- `ModelRun`: immutable request and response record with model, provider,
  parameters, prompt-template digest, extraction-profile version, source-unit
  digest, request digest, response digest, timing and cost.
- `Candidate`: immutable AI proposal with proposed meaning and verbatim
  evidence. It is not a fact.
- `Occurrence`: stable address for what a finding is about. It excludes the
  answer and model identity and does not use proposal order.
- `Revision`: one answer, evidence set, producer, routing disposition and review
  state for an occurrence.
- `Coverage`: governed source scope and how much was examined.
- `ReviewOverlay`: append-only user decision linked to the candidate,
  occurrence, prior revision, evidence, reviewer, time and reason.
- `AutomationPolicy`: immutable evaluated configuration and eligibility rules
  governing a bounded class of machine-checked findings. It is not a reviewer.
- `AutomationAssessment`: an attributable machine decision that pins the
  policy, candidate, evidence, execution checks and evaluation version. It
  never borrows a lawyer's identity or overwrites a review overlay.
- `NarrativeRevision`: immutable generated or edited narrative linked to its
  predecessor, atomic assertions, eligible occurrences and evidence.
- `ReviewedSnapshot`: immutable binding of one analysis snapshot, exact review
  head, accepted concept-level coverage confirmations, trust envelope and
  optional narrative revision.
- `StorylineRelease`: immutable, internally consistent snapshot with `WORKING`,
  `AUTOMATED` or `REVIEWED` state. A reviewed version binds the lawyer-reviewed
  snapshot; an automated version binds its eligible findings, assessment and
  policy versions. WORKING cannot be current factual output. AUTOMATED must
  pass the qualified policy; REVIEWED must pass the human-review rules.
  Prior activated versions remain addressable, with their original provenance.
- `ReleasePointer`: atomic active and inactive release references for cutover
  and rollback.
- `CorpusScope`: immutable set of active Storyline release IDs, comparison-
  universe version and search-index version used for every cross-deal read.
- `TrustEnvelope`: source gaps, execution coverage, concept-level negative
  findings, failed units and all current items excluded from factual output.

Each current finding has exactly one disposition:

- `resolved`: the concept is known and evidence is sufficient;
- `review_queue`: the concept is known but cannot yet be certified; or
- `open_world`: supported source material exists but the vocabulary has no
  approved concept for it.

Only the current revision appears in a current bucket. Historical revisions
retain their former result. A rejected proposal remains in proposal history
but is not a current finding and does not remain in the review queue.

Routing disposition is not lawyer acceptance. Human review states remain
`PROPOSED`, `ACCEPTED`, `REJECTED`, `DEFERRED` or `SUPERSEDED`. A separate
automation assessment may make an eligible current revision `AUTO_CHECKED`;
it does not fabricate an ACCEPT overlay. An eligible factual revision is
either human ACCEPTED or AUTO_CHECKED under the applicable qualified policy.
Only eligible revisions may enter factual output, narrative inputs, search or
comparison, with their provenance visible. Any current human decision,
including ACCEPT, EDIT, rejection or deferral, takes precedence over automation
for that occurrence and must not be automatically reversed. Reassessment of a
later revision follows an explicit correction or reopen rule that preserves
the human decision history. A manually
added fact passes the same byte-proof checks. Excluded findings remain visible
in the release trust envelope without being presented as facts.

Coverage uses `NOT_RUN`, `PARTIAL`, `COMPLETE` or `FAILED`. Fact states use
`PRESENT`, `ABSENT`, `NOT_APPLICABLE`, `NOT_EXAMINED` or `FAILED`.

A positive `PRESENT` fact can resolve while coverage is partial. `ABSENT`
requires complete processing of all governed units and a complete examination
inventory for the specific negative claim. Initially a named lawyer confirms
the concept, admission set, source roles, SEC cut-off and negative inventory.
The approved bounded disclosure-negative claim may later use a qualified
negative-statement policy instead of per-result human confirmation. Preserve
the distinct human or machine origin and exact policy evidence. A failed unit,
missing role or source gap blocks absence. A missing expected filing is a
source gap, not an absence.

Factual output contains eligible revisions only. Every published version shows
its trust envelope and human-versus-machine status. Every current proposal has
an explicit persisted outcome: human accepted, rejected or deferred; qualified
machine-checked; or unresolved and excluded. The human-reviewed lane requires
the explicit review decisions for its selected scope. The automated lane may
retain exceptions without forcing Ben to defer every item manually, but must
display them and refuse unsupported completeness claims. Material unresolved
conflicts cannot be hidden by publishing only the convenient side.

## 5. Source-to-product flow

| Step | Owner | Required result |
|---|---|---|
| Register transaction | Deterministic | Mint or reuse the shared transaction identity used by every module. |
| Fetch and admit | Deterministic | Preserve requested and final SEC URL, headers, retrieval time, exact response bytes, canonical bytes and hashes in the shared source service. |
| Create source units | Deterministic | Named units with half-open UTF-8 byte ranges. |
| Route clear structure | Deterministic | High-precision hints with route provenance. They do not prove meaning or coverage. |
| Extract each bounded unit | AI | Atomic candidate events, facts, actors, relationships and verbatim evidence. |
| Verify evidence | Deterministic | Re-slice preserved bytes. A failed quotation cannot resolve. |
| Link across units | AI | Propose aliases, offer rounds, date inheritance and cross-passage relationships from verified candidates and passages. |
| Validate links | Deterministic | Referenced candidates, source units and evidence must exist. Ambiguity goes to review. |
| Classify meaning | AI or lawyer | Propose the legal or narrative concept. |
| Validate vocabulary | Deterministic | Accept a known concept or route supported unknown material to open world. |
| Normalise | Deterministic | Dates, money, arithmetic, known aliases, ordering and stable identities where mechanical. |
| Triage | Deterministic | One current routing disposition with a reason. Routing is not lawyer acceptance. |
| Propose coverage | AI | Propose which concepts and source units form the governed scope. |
| Record execution coverage | Deterministic | Record processed units, failed units, source roles and typed source gaps. |
| Confirm legal coverage | Lawyer during calibration; qualified policy for its approved scope | Confirm the exact governed scope and specific negative examination before a COMPLETE or ABSENT claim. Qualified negative-statement policies do not require per-result human confirmation. Partial execution scope is machine-recorded and may accompany an AUTOMATED version without lawyer confirmation. |
| Assess routine findings | Qualified policy | Record machine provenance and exact policy; route unsupported or out-of-policy findings to exceptions. |
| Review calibration and exceptions | Lawyer | Confirm, edit, reject, add or reclassify individually or in an explicitly reviewed batch. |
| Draft storyline | AI | Use only eligible occurrences and their cited passages. |
| Check draft links | Deterministic | Each atomic assertion links to eligible occurrences and valid evidence. This does not prove semantic support. |
| Check narrative meaning | Lawyer or separately qualified narrative policy | Preserve draft, machine-checked and lawyer-reviewed status distinctly. |
| Render and index | Deterministic | Overview, timeline, reader, search and comparison derive from the release. |

A source-unit extraction call stays bounded. A separate bounded linkage pass is
required because aliases, meetings, bids and offer rounds often cross
paragraphs. It sees verified candidates and their cited passages, not an
unbounded filing.

### Read the Background section in order

Ben confirmed on 2026-09-05 that the normal reading method is paragraph-first,
not a series of searches for selected fact types. Read the complete Background
section in document order. A bounded call may contain one paragraph or a small
consecutive group, but every paragraph must have a recorded processing outcome.
One paragraph may contain several fact types, or material that does not fit
the current vocabulary. Do not force one category onto the whole paragraph.

Carry forward bounded working context: parties, aliases, proposed events,
offers, dates and unresolved references found in earlier passages. Every entry
must link to exact source evidence and keep its proposed, human-reviewed or
machine-checked status. A model-written summary is not new source evidence.
The first reading pass must not silently use facts from unread later passages.
Document order is not necessarily event order; a later paragraph can describe
an earlier event.

Later passages may clarify earlier references. Revisit those questions through
an evidence-linked reconciliation pass, preserving both the earlier uncertainty
and the later supporting text. Do not turn an unresolved reference into an
assumption merely to continue reading. After the ordered pass, check the whole
section for missing material, contradictions and unresolved links. Targeted
searches may support this check, but cannot replace the ordered reading pass.

Persist each reading position and the exact context supplied to each model
call. Include that context in the request identity. Resume must reproduce the
same context, and a changed earlier context must not reuse an incompatible
later response. Apply input limits per call and per reconciliation batch, not
as a silent cap on the amount of the Background section examined. When relevant
context cannot fit, retrieve its exact supporting passages within a bounded
call or record a visible unresolved item; do not silently discard it.

Selected Metsera passages remain useful development examples. They are not
proof of complete ingestion, context retention or final accuracy. Add full-
section runs and tests for earlier references, later clarification, paragraphs
with several fact types, source-order versus event-order differences, context
limits and interrupted/resumed reading. Evaluation must distinguish narrow
development fixtures from untouched full-section inputs.

Natural-language search compiles to a typed query tree or typed refusal.
Deterministic validation rejects unknown fields, concepts and operators.
Semantic retrieval may find differently worded candidate passages, but it is
labelled and returns exact source evidence. It does not manufacture the final
factual answer.

An `unusual` result requires a named and versioned comparison universe. Before
that exists, the result is `NOT_COMPARABLE`.

## 6. Reuse, change and retire

### Reuse after a direct fit check

- Current EDGAR lookup helpers, HTML normalisation, Background location and
  storage access. The current fetch and character-offset records are not yet
  proof of exact admitted bytes.
- L2 deal, action, participant, phase and fact records where their semantics
  fit the release.
- The source-context and trust-report routes and visual shells only. Replace
  their readers and calculations so each uses one `ReadScope`, immutable
  evidence-span identity and exact canonical-byte ranges.
- Existing append-only correction or review storage where it is genuinely
  append-only.
- The agreed black-and-white overview shell.
- Useful older timeline graphics inside Sale Process only.

### Build or change

- Extract or expose the Precedent Machine-compatible transaction, document and
  admission implementation as one versioned shared component used by every
  module. Do not reimplement it in Deal Storylines.
- Through that shared component, provide exact response-byte admission with
  requested URL, validated final URL, headers, retrieval time, raw digest and
  canonical-byte derivation.
- UTF-8 byte positions on the active path, with exactly one local-to-document
  coordinate converter.
- A compatibility reader for current character-position records. Do not
  rewrite the whole database before the vertical slice works.
- Injected model provider and durable model-run replay.
- Candidate, occurrence, revision, coverage and exclusive-disposition records.
- Cross-unit linkage.
- Append-only review with optimistic locking.
- Correction replay only on a unique match of immutable evidence-span
  identity, admission lineage and a stable occurrence key containing concept,
  relevant actors, event anchor and document context. Duplicate, moved,
  changed or ambiguous evidence returns to review.
- Immutable releases and narrative revisions.
- One source-consistent L2 Sale Process reader.
- Evidence context showing the exact phrase, complete sentence or paragraph,
  governing context, linked references and wider source on demand.
- Module-owned structured search, semantic retrieval and comparison indexes.
- Default-deny private access before any shared deployment.
- A Deal Terms adapter against package schema `1.2.0` and the package's offline
  verifier, but only after one immutable contract bundle identifies the schema,
  verifier, example package and producer commit by content digest. It refuses
  the same version with different bytes. Until that exact bundle is released,
  Deal Terms is unavailable. It validates schema, digest, shared identity
  mapping and permitted display state. It stores a separate module release and
  never feeds Deal Terms output into Storyline analysis.

### Remove from the active path

- Legacy Background routes that mix L2, old WP6 and static exports.
- Direct Precedent Machine database access.
- Open static-export APIs on the private product path.
- Programme-wide validation, duplicate dashboards, phase allowlists, work
  orders, authorities, registrations, seals and tests that certify only those
  documents.
- Reverification of unchanged historical evidence.

Keep source-admission evidence, hashes, runtime idempotency, correction
history, external-package verification, authentication, migration safety,
release identity, backup and rollback controls. Historical programme material
remains in Git and is not an active dependency.

The ban on receipts, registrations and authorities applies only to programme
management. It does not prohibit runtime source-admission evidence, model-run
records, source and corpus manifests, corrections, migrations, backups,
rollback results or external-package verification.

## 7. Delivery checklist

Estimates are engineering time. Record lawyer-review time separately. Phase 5
measures real throughput before the manager publishes the 50-deal completion
forecast.

Only Ben or a named lawyer may supply human acceptance, human narrative review,
legal coverage confirmation or publication labelled REVIEWED. Qualified
automation follows section 2 and records machine provenance, never a human
identity. Calibration and exception review are product work, not programme
approvals. Queue them in the interface and continue independent work. Do not
turn each technical stage into a separate user click or treat per-fact review
as the default end state. A requirement for actual human review still needs
the corresponding observed interface action, not an agent claim.

### Phase 0. Clear the road and establish the seam

- [x] Adopt this file as the only checklist.
- [x] Identify the exact admission, source-read, extraction, resolution,
      correction, persistence transaction, release writer, rendering and
      legacy-reader seams.
- [x] For each blocking check on this path, name the concrete failure it
      prevents. Demote checks that protect only programme ceremony.
- [x] Confirm or correct the proposed shared-core and Storylines interfaces.
- [x] Establish the versioned shared SEC-ingest contract with Precedent
      Machine through the existing Git handoff. Identify the single code owner
      and consumption seam. Do not copy its implementation into Storylines.
      Use only `CodeNameHash/precedent-machine`, branch `coord/deal-terms`,
      directory `docs/codex-program/handoffs/deal-terms/`, after reading its
      `PROTOCOL.md` and `PINS.md`. Obey its file-ownership and rebase rules.
- [x] Implement the smallest analysis-snapshot contract and orchestration
      shell. Do not publish a release in this phase.
- [x] Implement the shared transaction, document and exact-source-admission
      boundary for one manually selected SEC filing by consuming that shared
      component.
- [x] Store the shared-component version, code digest and canonicalisation
      profile on the admission. Run one shared conformance fixture in both
      products and require identical transaction and document IDs, raw hash,
      canonical hash and source map.
- [x] Prove the shared fetcher rejects a non-SEC URL, a redirect away from an
      approved SEC host, a private or reserved destination, an oversized
      response, a disallowed content type and a non-success HTTP response.
- [x] Add UTF-8 helpers and one coordinate-conversion owner.
- [x] Keep current character-position data behind a compatibility adapter.
- [x] Record Metsera as the development deal. Do not spend this phase choosing
      the remaining corpus.
- [x] Implement the Deal Terms module-reference and offline-verifier adapter
      against the content-addressed contract bundle for package schema `1.2.0`.
      The bundle pins the schema, verifier, example package and producer
      commit. With no released bundle or real package, its product state is
      unavailable and Storylines continues.
- [x] Publish a read-only online checklist page generated from this file. It
      shows phase, task, current state, dependencies, forecast and recent
      observed product result. It writes no separate programme state.
- [x] Reuse from the Precedent Machine status prototype only its compact
      progress card, current-phase card, expandable phase rows, counts,
      estimates, phase exits, product-outcome rail and restrained styling.
      Do not copy its generated snapshot or hard-coded programme facts.
- [x] Put the page at a stable authenticated preview URL Ben can open and
      record that URL at the top of this file. Localhost does not satisfy the
      exit. The page has no write API, localStorage, approval flow or status
      database. It reads this file directly at build or request time.
- [x] Make the manager the sole writer of this file. After each accepted phase,
      refresh the preview and verify that rendered state matches this file.

Exit:

- One real admitted Metsera Background unit enters the interface through the
  shared transaction and source-admission boundary.
- The admission was produced by the same versioned SEC-ingest implementation
  that Precedent Machine consumes. No duplicate
  Storylines fetch, canonicalisation or SEC document registry exists.
- The shared conformance fixture produces identical identities, hashes and
  source maps in both products. Hostile fetch cases fail without an admission.
- It produces an immutable completed analysis snapshot with verified source
  identity and exact source-unit bytes.
- Coverage is `NOT_RUN`. No fact is asserted. `NOT_EXAMINED` is a fact state,
  not a coverage state.
- No model call occurs.
- A focused behavioural test proves the path.
- Ben can open the generated checklist page and see the same checklist state
  as this file.

### Phase 1A. Prove one bid through the extraction spine

- [x] Add the injected model provider and durable model-run record.
- [x] Add recorded-response replay with zero model calls.
- [x] Add bounded source-unit extraction.
- [x] Add the first bid concept to the Storylines vocabulary and extraction
      profile.
- [x] Store atomic candidates, route provenance and exact evidence.
- [x] Define occurrence and revision identity without proposal-order inputs.
- [x] Verify every quotation against preserved UTF-8 bytes.
- [x] Add exclusive `resolved`, `review_queue` and `open_world` triage.
- [x] Add separate coverage records.
- [x] Add the bounded cross-unit linkage pass and deterministic link checks.
- [x] Add resumable work so one provider failure creates an honest partial
      result rather than discarding completed work.
- [x] Record elapsed engineering time, model cost, evidence failure rate,
      linkage error rate and processing throughput before expanding scope.

Measured Phase 1A result:

- Approximate engineering elapsed time: 20 minutes, measured from the Phase 0
  commit to the last focused-test edit before the metric-label repair.
- Analysis processing elapsed time after source admission: 1.340 seconds.
- Injected-provider calls: 3. Model cost: $0.
- Evidence failure rate: 0. Linkage error rate: 0.
- Processing throughput: 1.49 source units per second.
- These measurements do not yet support a numeric Phase 1B or Phase 1C
  estimate. Measure their respective review and publication work first.

Exit:

- One real Metsera bid travels through admission, bounded model extraction,
  exact-byte proof, cross-passage linkage, proposed coverage and an immutable
  analysis snapshot.
- The result remains `PROPOSED`. An agent does not accept legal meaning.
- A false quotation cannot resolve.
- An unknown supported concept enters open world.
- A known concept with inadequate proof enters review.
- Recorded replay reproduces the analysis snapshot without a model call.
- Later estimates are revised from this measured work rather than kept because
  they were written first.

### Phase 1B. Prove review, correction and republication for one bid

- [x] Add the minimum authenticated evidence view and one-item review queue.
- [x] Show the bid proposal, exact paragraph, governing context and wider
      filing.
- [x] Add accept, edit and reject actions through an append-only review overlay
      with stale-head refusal.
- [x] Assemble one immutable reviewed snapshot with its admission set,
      analysis snapshot, review head, coverage confirmations and trust
      envelope.
- [x] Publish it as an inactive release, activate it atomically and preserve
      the former release pointer.
- [x] Prove through an isolated database-backed authenticated route test that
      an active release can be reopened, revised in fixture data and published
      as a current successor with one explicit publication action. Preserve
      the predecessor, former pointer, provenance and safe retry; refuse stale
      state without mutation.
- [x] Replace four mandatory publication clicks with one explicit publish
      action over the displayed scope, with atomic persistence and safe retry.
- [x] Prove correction replay uses unique evidence identity, admission lineage
      and stable occurrence context. Ambiguous replay returns to review.

The successor task tests product capability. Live Metsera history remains one
current release until Ben or changed source evidence supplies a genuine
correction. Do not invent a correction or require a live successor solely to
close Phase 1B.

Implementation verification: 21 focused tests, 297 active tests, 18
authentication tests and the production build passed. The local browser shows
real admitted Metsera evidence. Independent review found four defects, now
repaired: stale activation, reconsideration after rejection, simultaneous
workspace creation and a correction-copy race. Disposable PostgreSQL tests
execute the migration, source/target version check, preservation and rollback.
The development-only file store refuses correction replay because it does not
provide locking across processes.

The review preview uses the separate Supabase branch
`storylines-review-preview` (`ioszocoyphyxbgsugumg`), created without production
data after Ben approved $0.01344 per hour. The tested review migration is
installed. Browser database roles cannot read, write or execute the correction
function; the server role can. The security advisor reports only informational
no-policy notices, consistent with this server-only access model.

Automatic copying of older migrations stopped because `filing_versions` is
absent. That legacy table is not a dependency of the new review store. The
branch remains labelled `MIGRATIONS_FAILED` for that copy operation; its database
is healthy and the review migration was applied directly and verified. Do not
merge this branch into production or claim that the legacy schema was copied.

Reviewer credentials are set for Vercel Preview only. Ben's login is `ben`;
its password is stored in macOS Keychain as `Deal Storylines preview review`.
The online review page returned 200 with correct credentials and the API
returned 401 without them. Browser inspection showed real SEC evidence and no
page errors. Repeated reads retained one workspace at version zero with no
lawyer decisions, coverage confirmations or published versions. Production
data is unchanged. Publication and successor publication remain unchecked
until Ben performs them in the interface.

Ben requested free-text comments alongside review decisions. The review page
now has a separate notes box and append-only comment history. Saving a note
does not accept a fact, confirm coverage or change a published version.
Existing workspaces load without a migration. All 26 focused review/server
tests pass, including comment preservation, concurrent-write refusal and
server-bound identity. Local browser checks prove save, reload and retry after
a concurrent change while retaining the unsaved bid and comment text.

Ben's first online review is observed at workspace version 2: one saved
comment, followed by ACCEPT at 2026-09-05T16:35:44.074Z. There are no coverage
confirmations or published versions. Preserve this acceptance and comment.
Ben confirms that the later Board discussion refers to the same September 21
Pfizer proposal. Its existing CONTEXT_FOR link must be visible beside the bid;
unreviewed Board-meeting facts are distinct from related source context. Do
not describe related evidence as unrelated or silently accept those facts.
Repair the source excerpt cut at a page-break newline without changing the
saved analysis, source-unit or evidence identities.

The saved comment requires bid conditions and same-day ordering. Capture the
September 22 announcement basis and the qualified statement that Pfizer may
not be prepared to transact afterwards as separately evidenced proposals,
not an unconditional expiry. Do not silently add these to the accepted price
record. Within-day order must follow disclosed times or evidenced relative
sequence, not paragraph order, model output order or invented timestamps.
An independent mechanical check found that two distinct same-bidder,
same-date proposals within one source unit currently receive the same
occurrence ID. Repair this before using the extended bid extraction; preserve
all existing IDs and review history, and leave genuinely uncertain order
unresolved. New runs now use occurrence identity version 2.0.0, anchored to
verified evidence; saved runs with no version retain the prior identity rule.
This separates distinct source-anchored bids but does not infer chronological
order. Extended bid conditions are implemented and in preview verification.
These are concrete refinements of the existing bid/offer scope,
not permission to bypass review or the Phase 1B publication exit.

The context repair keeps the accepted bid and exact saved passage visible,
with the Board discussion shown as related context and separately unreviewed
facts. A read-only wider-context request uses the released Shared Source Core.
The shared document ID includes retrieval time, so a byte-identical new
capture has a different ID. The reader preserves the saved document ID and
reports the checking capture ID/time separately. It compares raw/canonical
hashes, component and profile fields, complete source-map fields, source-unit
bytes and evidence IDs/coordinates before display. It refuses changed source
and never reseeds the workspace. Local browser verification preserved an
accepted bid and note across reload, displayed the continuation across the
filing's page-number/contents text, and left publication unchanged. The 49
focused checks passed. Independent Sol review found two missing identity/map
checks; both were repaired and covered by mismatch tests. Preview commit
`2e7ab87` is deployed at
`https://deal-storylines-j7dnck74f-codenamehashs-projects.vercel.app`.
Authenticated API and browser checks confirm
the accepted bid, Ben's saved comment and verified Board continuation are
visible. Unauthenticated access returns a login redirect. Before and after
verification, the review store remains version 2 with state checksum
`ce4f198739b67be5a989f2d6a513a43f`, one comment, one decision and no releases.

The refinement implementation prepares a separately addressable child analysis over the same
original admission. The existing bid source unit already contains the
conditions. A read-only recovery adapter may expose its saved identity only
after byte-equivalent verification through the released source core. New
condition proposals stay separate from the accepted price. A unique current
acceptance may replay atomically; stale or ambiguous matches return to review.
Keep the parent workspace and notes addressable. Do not describe the child as
a successor release because release history is currently workspace-local.
Building this child does not require prior publication of the parent.

The expanded extraction profile is pinned on each new run. Old runs resume
with their original profile and candidate order. A genuine partial run created
with the old `f5f1fd2` engine resumed with the new engine to an identical
completed snapshot. Conditions retain `ON_OR_AROUND`, `MAY_NOT` and `THEREAFTER`;
neither is a hard expiry. Each condition is fixed to its original bid evidence.
An edit cannot move it to another bid. Order proposals require two unique
verified bid anchors and literal sequence evidence. These checks prove source
references, not semantic direction. Only a lawyer may accept the proposed
meaning. The supplied Metsera units do not prove a bid-to-bid order.

The original accepted bid and notes remain addressable and unchanged. The
child shows its inherited bid, accepted conditions, pending conditions and
related Board context separately. Existing child rows must match the exact
parent, transaction, admission, extraction profile and refinement marker.
Cross-workspace writes are refused. The development file store still refuses
atomic correction replay; the preview uses the tested database transaction.
Independent review findings were repaired. All 64 initial focused checks and
the additional JSON key-order regression passed. The final active product
suite passed 327 checks. Type check and the review-page lint check passed.

The real child is installed as `metsera-phase1b-bid-refinement`, snapshot
`analysis-snapshot:a2aa67e075946bd863844d8f3756cd6bc1c6c87dc820ec99f0616e25955f60e6`.
One database transaction checked the original version and complete state
checksum, inserted the child and applied the existing atomic replay operation.
The original remains version 2 with unchanged checksum
`ce4f198739b67be5a989f2d6a513a43f`. The child is version 1 with checksum
`8106251645283d89729df300e11964c3`, one carried-forward acceptance, no new
comments and no published versions. Original notes remain read-only references.
No new factual meaning, coverage or publication was confirmed on Ben's behalf.

The real-state check exposed JSONB object-key reordering in the old replay
comparison. Canonical content comparison now preserves all identity fields
without depending on their key order. A replay issue cannot be reported as a
successful carried-forward acceptance. Source-map compression also differs
between the local Node 25 runtime and preview Node 24. The operation used Node
24 and verified the exact original compressed-map text hash. No source or
map equality check was relaxed.

The built preview at
`https://deal-storylines-du4tknqdz-codenamehashs-projects.vercel.app` passed
authenticated API and read-only browser checks: original and child navigation,
accepted price, original comment, two pending conditions, complete related
Board continuation and no framework errors. The final preview refresh also
includes plain-English fixed source wording and the replay repair. Phase 1B
publication and successor publication still require the lawyer's ordinary
interface actions. Phase 1C meeting/attendance preparation is read-only until
those exit conditions are met. The later automation correction in section 2
changes the normal operating model, not the provenance of these saved actions.

Ben's next review is observed at child workspace version 3, checksum
`2d66dd7f1cdcdb6e3e5fa59adec21b97`. He accepted the announcement basis at
2026-09-05T18:35:35.910Z and saved a further comment at
2026-09-05T18:36:39.933Z. The original workspace remains unchanged. The
willingness proposal is still unaccepted; coverage and publication remain
unconfirmed. Ben subsequently confirmed in this chat that "thereafter" means
after September 22, while "Later in the evening" introduces the conversation's
timing. The expressly stated announcement wording remains "on or around
September 22, 2025" and Pfizer's later willingness remains qualified by "may
not". This is not an unconditional expiry. The clarification does not replace
the remaining review and publication actions in the ordinary interface.

A live browser check reproduced a display omission: the pending willingness
card shows isolated wording fields, while the complete date-bearing saved
passage is collapsed elsewhere. The permitted repair is display-only: use a
neutral heading and show the full exact saved source context directly in both
pending and accepted willingness cards. Do not parse a new relationship from
keywords, remint evidence, change the extraction profile or write review state.
The implementation passes the rendered-page regression for both pending and
accepted states, including exact text, visible context and input preservation.
The focused four-test run, page lint and type check pass. Independent review
found no blocker in the display-only diff.

The display repair is live at preview commit `6022445`, deployment
`https://deal-storylines-qcw0tkje0-codenamehashs-projects.vercel.app`, behind
the stable authenticated preview alias. The live browser verified the complete
1,160-character saved paragraph directly in the pending card, with no page
errors. The stable review route and updated online checklist passed their
authenticated read checks. Unauthenticated access still redirects to login.
All 65 pre-existing user-owned file contents were unchanged.

Ben accepted the remaining willingness proposal in the interface at
2026-09-05T18:51:58.350Z. The child is now version 4, checksum
`b1e432a4154f2ada19a938c9962ee6c0`. The live API and browser show three accepted
bid items, zero pending bid items, the complete willingness source context and
the separate unreviewed Board proposal. Coverage confirmations and releases
are still empty. The Board proposal needs an explicit decision before the
interface enables coverage confirmation. Neither the manager nor implementer
may supply that decision or publication on Ben's behalf. The original
workspace remains version 2 with its original checksum and history.

Ben has since completed publication in the ordinary interface. The child is
version 9, checksum `0e2d0324256a83e9f6b4152377678b5d`, with four decisions, one
partial-coverage confirmation and one REVIEWED release. Release
`storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa`
was published at 2026-09-05T18:58:42.536Z and made current at
2026-09-05T18:58:49.406Z. It binds three accepted bid revisions and the explicit
Board-item deferral. Ben objected to four publication clicks and mandatory
per-fact review. One-action publication is immediate Phase 1B repair work;
measured routine automation and exception review are now required by section 2.
Do not ask Ben to repeat a valid decision merely to demonstrate a technical
stage. Do not create a fictional factual correction to obtain a successor.
The authenticated live browser independently verified the current release,
its three accepted bid items, the deferred Board item and PARTIAL coverage.
The original workspace remains version 2 with its original checksum; the child
remains version 9 with the checksum recorded above. Successor capability has
disposable test coverage, but no real successor has been created.

One-action publication is implemented in commit `3dbcbb0`. It binds the
displayed decisions, included passages and SEC cut-off to the server's current
state. One database update saves the coverage, reviewed snapshot, publication
and active pointer together. Retries return the same completed result only
for the same authenticated reviewer and original request. Stale state fails
without replacing a newer version. The previous four operations remain
internal compatibility functions, not mandatory screen buttons.

Verification: 36 focused tests, the active suite, ESLint and TypeScript passed.
The successor route test executes the real migration in disposable PostgreSQL
and proves authenticated reopen, edit, publication, retry, stale refusal and
predecessor preservation. A local browser exercised Accept, Defer and one
Publish action in `/tmp/deal-storylines-review.AvUA8E`; this local file-store
check does not claim database concurrency proof. Independent review found no
remaining code blocker after the database-test and scope-display repairs.

The authenticated preview build passed in 51 seconds and is READY at
`https://deal-storylines-5ie1ht5ka-codenamehashs-projects.vercel.app`, deployment
`dpl_EdtUJ6dxT2jkrPhtzCFcovHhizkq`. The stable alias points there. Live API and
browser checks show the original version 9 release as current, the same three
accepted bid items, one deferred item, two included passages and PARTIAL
coverage. The old four buttons are absent and no repeat publication is offered.
No page errors were reported. Live workspace checksums remain unchanged. No
production deployment or data write occurred. Phase 1B capability is complete;
actual live history still contains one release, not a fictional successor.

Exit:

Ben can inspect the real Metsera bid in useful source context, accept or
correct it and publish it. After a genuine correction he can reopen a current
release and publish a current successor through one explicit action. The
predecessor remains addressable. An isolated database-backed test may prove
successor capability; live history is reported separately and never implied
by the fixture. Reviewed factual output contains only accepted revisions and
the trust envelope keeps every excluded or incomplete item visible.

### Phase 1C. Extend the proven spine to meetings and exclusivity

Start after the Phase 1B capability tests and first-publication measurements
pass. No artificial live successor is required.

- [x] Extend the same analysis interface with an ordered paragraph reading
      pass and bounded evidence-linked working context. Preserve earlier
      uncertainty and reconcile later clarification without invented facts.
- [x] Prove complete Background-section accounting, multiple fact types per
      paragraph, context-aware resume and separately bounded reconciliation.
- [x] Add offer changes, bidders and bid terms through the same interface.
- [x] Add meetings and disclosed attendance through the same interface.
- [x] Add exclusivity grants, extensions, expiry and linked offer rounds.
- [x] Prove that an implied but unstated attendee does not become a fact.
- [x] Prove that aliases and offer rounds crossing passages remain linked to
      all supporting evidence.

Verified first slice on 2026-09-05: the ordered reader passed independent
review and all 13 focused context tests. Later clarification is append-only
and retains both source passages. Cold resume is proved after a handled
interruption, not a process crash. These synthetic tests do not establish
full-Background extraction accuracy. Reconciliation currently proposes
clarifications only.

The source-structure slice also passed independent review and 15 focused
tests. It uses the released ingest component's exact bytes and source map.
The Metsera Background spans bytes 139265 to 196515, with 95 reading units
and 12 verified page-furniture pairs. Every byte is accounted for. Paragraph
fragments and internal headings retain their source structure, which is
bound into the ordered manifest. This is source preparation, not a completed
full-Background model run or evidence of accuracy across other deals.

Ben selected the Codex CLI as the local model provider. The adapter passed
independent review, 40 focused CLI tests and the 405-test active suite, with
lint and type checking. The original global CLI 0.145.0 cannot run the
selected gpt-6-astra model. A separate 0.153.4 runtime is installed under the
ignored .extract-runs/codex-cli directory; the global installation and saved
ChatGPT sign-in are unchanged. No API key is used.

A real 1,164-byte Metsera paragraph produced one proposed Pfizer bid with an
exact, unique quotation. The captured response was validated through the
normal analysis interface using recorded replay, with no additional model
call. Snapshot: analysis-snapshot:9b434a10c5652f1659535e6d1ed6759be2b49e3b71d09f6f57a0b9b78ae64d0e.
Reported usage was 13,779 input and 300 output tokens; dollar cost is unknown.
One exact pre-turn notice that code mode remains disabled is retained as a
diagnostic. Other error and tool events remain refused. This connection
check is not a full-Background run or an accuracy qualification.

Local processing requires the Mac to remain awake. It does not require
Vercel AI Gateway billing. Durable local source storage and the full-section
runner passed independent review and 15 focused tests. The full Metsera
source is saved locally under .extract-runs/metsera-phase1c-process, with
bundle ID local-source-bundle:a04607e3db4b646199544b109a804790326ef71a9b06e5d2549f0329c4c148a2.
Source saving is atomic and cannot overwrite an existing bundle. Reopen
uses the saved released-component bytes without another fetch. Normal
analysis resume skips completed calls; a process crash or uncertain aborted
call is refused pending explicit recovery, not silently retried. Ctrl-C in
the local command requests a pause after the current call is saved.

PM's working CLI handoff uses gpt-5.4-mini on 0.145.0,
so it does not contradict the newer-model requirement. Strict tool
permissions and received-response persistence have now passed independent
review and 61 focused tests. Model tools cannot read the sign-in directory
or use the network. Each call uses a fresh private directory. The native
final answer must match the CLI event stream. Responses are saved before
parsing; timeouts and aborts retain available bounded output without calling
it a successful response. Uncertain or failed attempts cannot silently retry.
The ordinary local command always supplies the private response journal.

A real hardened connection check made one model call and then reused the
same saved response. Usage was 14,017 input and 300 output tokens; dollar
cost is not reported. Offline replay through the normal analysis interface
produced snapshot analysis-snapshot:91d055dccf034c313b7455bdd4e318272ac8cc437efd2c4de066e8d3f992cdb5:
one proposed Pfizer bid with an exact unique quotation, partial legal
coverage and no factual output. This is still a selected-paragraph connection
check, not the full 95-unit run. Existing sign-in, global CLI installation,
review history and production data are unchanged.
The complete active offline suite passed after the timeout repair and
context fixes. All 65 original user-owned file contents remain unchanged.

The opt-in context selector version 2 now prioritises open references,
earlier fragments of the current paragraph, exact label matches and recent
evidence. Bounded context delivery is reported separately from whether all
source units were processed and whether references remain unresolved.
Omissions do not create repeated synthetic reconciliation tasks. Required
context that does not fit is explicitly marked degraded. Two candidates
that cite the same quotation remain distinct during reconciliation.
Focused regressions reproduced and repaired both shared-quotation loss and
current-paragraph displacement. A file-store cold reopen reproduces the
exact next request, candidates and final snapshot. The nine new focused
tests pass offline; these are engineering checks, not full-section accuracy
or legal completeness. Legacy selector version 1 remains unchanged.

The next process profile extends, rather than replaces, the existing bid
fields. Meeting occurrence and each explicitly disclosed attendee are
separate proposals. A later contact is not meeting attendance. Exclusivity
requests, conditional authority, entry into an agreement, proposed changes,
extensions and termination are separate concepts. A scheduled end is not
proof of actual termination, and a proposed shortening is not an extension.
Aliases and collective offer labels retain exact supporting passages and do
not reveal anonymous bidders. Unknown information remains unknown.

Use typed values and checked source-linked references, not JSON encoded
inside string fields. Resolve references within one paragraph without
depending on proposal order, and carry only verified earlier references
forward. Distinct attendees or offers may share a quotation and must remain
distinct findings. Version any new occurrence-identity rule so saved bid
identities and review history are unchanged. These are provisional extraction
rules for proposed output, not permission to automate legal acceptance.
Eighteen bounded Metsera source-unit excerpts are preserved as public SEC
development fixtures. Each was compared with the verified saved source
bundle, including exact text, document ID, byte ranges and hashes. They are
not untouched evaluation inputs.

The local command also provides `--status` without a profile or model call.
It reads saved progress and explicitly reports whether a writer lock exists;
saved run state is not a claim that a process is currently alive. The read-only
store cannot create or update analysis records. Prepared-source inspection
creates no analysis directory. Five focused tests cover preparation, a paused
run, command-line parity, mutation refusal and corrupt or symlink records.
Independent review found a scope-binding gap. The status reader now checks
the exact saved bundle, reconstructs the ordered source record and recomputes
run identity. Changed bundle, section and run identities are refused.
The real saved Metsera bundle currently reports 95 units and no full-section
run. The selected-paragraph CLI checks are stored separately.

The typed process profile and CLI output contract passed independent repair
review. Nineteen focused process tests cover checked references, distinct
linked occurrences, incomplete membership and later clarification. The manager
also checked 159 schema/validator cases across all 12 concepts. The active
offline suite and type check passed. These checks do not establish semantic
accuracy. The saved section contains 95 paragraphs, 56,878 reading bytes and
a largest unit of 2,494 bytes. The run profile is saved beside that source.
No full-section model call had occurred at this checkpoint. All 65 original
user-owned file contents remain unchanged.

The real ordered run has now processed its first three paragraphs and paused
cleanly at the configured call limit. It saved 11 proposals with exact unique
quotations, including a Party 1 bid and ten out-of-vocabulary findings. No
proposal was accepted or published. The partial snapshot is
analysis-snapshot:590c88b424bffa5b30ce9599a6e414a4abf26eea834c5b11e32f0ae28c29585a.
Run analysis-run:396ed379ac3462848b4dce02bf57c6dc399e1b967718cf92a8ed44621f49a6fc
is continuing from paragraph four with the same saved profile and source.
The first three calls are not repeated. Dollar cost remains unreported.

The full-section result will open as a separate unreviewed draft. Install it
with one database transaction that checks the parent workspace version, exact
state and current published version before inserting the child. An exact retry
returns the same child; a changed parent or conflicting child writes nothing.
The child starts with no decisions, comments, coverage confirmations, reviewed
snapshots or publications. Keep an immutable reference to the parent's exact
published version, not a live link to its changing decisions. Do not copy
acceptance through correction replay. The old workspace and comments remain
addressable. Cross-workspace publication stays disabled until its coverage and
version-history rules are implemented and verified. The first storage slice
is local code and disposable-database verification only, with no live data
write or deployment. The child may use a distinct verified admission for the
same shared transaction. It need not reuse the parent's paragraph or document
IDs. Validate its own source and evidence records, and keep parent evidence
under the parent's separate immutable read scope. Do not claim source ancestry
or byte equivalence merely because both admissions concern the same deal.

The process view will show an automatic draft in source order, with optional
calibration review and notes. It will not require a decision for each finding
to read the draft. Render missing values as "Not stated", lists as lists and
checked references as read-only source links. A text edit cannot change a
reference. Show the parent's exact published facts separately from new
proposals. A unique later clarification supplies the pending proposed value
while retaining the original uncertainty and all supporting passages. Competing
clarifications remain visible and cannot silently select a winner. Legacy bid
review and publication behaviour must remain unchanged.

Manager integration checks found and are repairing three gaps before any
preview install: process bids must not inherit the old September 21 Pfizer
heading; absent governed review scope must remain explicit null so the normal
engine result can render; and an incomplete reading must show its processed
source count. An actual local browser fixture reproduced the scope error.
Fixture decisions use a test-only reviewer and do not affect Ben's workspace.
The process screen uses retained exact evidence and must not trigger an unused
SEC re-fetch for wider context. Its wider-context endpoint remains unavailable
until an immutable saved-source loader exists. A future private source bundle
must pass the existing bundle verifier before use, not create another ingest.

Independent storage review added direct SQL verification of each source unit's
UTF-8 text fingerprint and verification of the child's own Shared Source Core
admission identity from its transaction, documents and component identity.
This does not require ancestry from the parent. Exact snapshot content identity
is checked by the server before its service-only database call. The database
also checks scope, evidence structure and empty child review state atomically;
it is not a separate implementation of arbitrary JavaScript JSON identity.
This first child installer accepts one source document only. Multi-document
installation must first carry and verify the shared component's canonical
document order. Reordered arrays must not manufacture a different admission.

The manager verified the frozen draft/store slice with all 499 active offline
tests, type checking and lint. A real local Next page rendered the saved partial
engine snapshot, preserved a test-only comment across reload and left its
parent unchanged. Direct browser requests confirmed child activation and
unavailable wider source return 422 without changing the workspace version.
The local verifier used an isolated build directory after detecting an older
development server sharing generated files. All 65 user-owned files are intact.

The real run then stopped after 67 of 95 source units. Its next saved response
used "September 14 Pfizer Proposal" as an unresolved-reference quotation,
which occurs three times in that source unit. Exact unique anchoring refused
it. The response is retained; no paid retry has occurred. The saved partial
snapshot is analysis-snapshot:e2ef1c2c779b78ee516d875bc9b9c9243a78ce06601e0f717f0423766b80a201.
Recovery must preserve the original response and must not pick an arbitrary
matching occurrence or turn an unresolved reference into a resolved fact.
The approved recovery is confined to process unresolved references whose
non-empty quotation has multiple exact byte matches. Retain the original
quotation, its fingerprint, exact match count and a versioned normalisation
marker in the reference identity. Use the entire current source unit only as
a checked context anchor and keep the reference unresolved. Missing quotations
still fail. Candidate and legacy quotation rules do not change. A later
clarification needs separate exact supporting evidence; context alone cannot
supply a new factual value. Verify recovery offline from the saved response
with no new provider call and unchanged earlier unit results and checkpoints.
Partial snapshots must retain the same accumulated unresolved records whose
IDs appear in their reference-resolution summary. The first failed partial
snapshot omitted those records from its display, although all 31 remain in
the saved run results. Do not alter that historical snapshot in place.

The manager accepted this recovery after independent review and 511 passing
active offline tests, type checking and focused lint. An isolated replay of
the saved response completed unit 68 with zero provider calls and retained
33 unresolved references. Earlier results, checkpoints and model records were
unchanged. The reconciliation guard also rejects unchanged values, deleted
fields and a candidate's own primary quotation relabelled as prior context.
The review page identifies repeated-reference context without selecting an
occurrence. The actual run remains at 67 completed units pending resume from
that saved response. Its earlier saved files and all 65 user-owned files are
unchanged. A fresh read confirmed the preview parent still has version 9 and
its existing active publication; no preview migration or data write occurred.

Resume reused the saved unit-68 response; the first new provider request was
unit 69. Earlier unit results, checkpoints, model records and source files
remain unchanged. An independent source check found two substantive draft
errors outside the architecture experiment's scored window. Unit 79's stated
negotiating willingness became a bid proposal, although unit 80 expressly
says Party 1 had made no concrete proposal since 11 September. Unit 81's
Metsera-directed term sheet also became a Party 1 bid proposal. The manager
verified both against the saved source. Preserve their original proposals and
supporting ordinary events. These require source-linked exception handling
and proposal-origin/contradiction checks, not human acceptance or a silent
rewrite. Exact quotation matching alone does not prove the proposed meaning.

All 95 first-pass source units completed with the original 120-second call
limit. The manager requested a graceful pause, which saved the last response
and stopped before the first reconciliation call. Snapshot:
analysis-snapshot:39e95e4a65952b6827fb6fdcaa51496b5fd17ed1cd9e8a098c2725a204dcd9ba.
This is still partial until reconciliation finishes. The isolated native
repair control took 150.749 seconds, so the remaining main-run repair calls
now have a 600-second transport wait limit. The model, reasoning setting,
profile, prompt and source remain unchanged. No paid call is repeated.

The first main reconciliation response completed in 118.267 seconds but was
rejected with RECONCILIATION_RESOLUTION_INCOMPLETE: five declared resolved
references produced six clarifications, with one reference used for two
candidates. All field-evidence objects also used kind and a singular span ID,
instead of origin and a span-ID array. The reconciliation output contract
does not spell out that structure as the first-pass contract does. Two
independent experimental native-repair calls reproduced the mismatch. The
saved partial snapshot is
analysis-snapshot:f92c7076790052900fa65d561da04c61d30013f8c064525ea8bb7d2bee51bbf2.
No repair was applied. All 95 first-pass results and previous saved prefixes
are intact. Diagnose a versioned, lossless recovery from the saved response
before further calls; never hide incompatible evidence or invent resolution.

Approved recovery groups clarifications by unresolved reference. Every row in
a group must validate; one invalid row keeps that entire reference unresolved
with a content-addressed issue. Several distinct candidates may share one
reference. Conflicting duplicates never select a winner. A versioned adapter
may convert the saved explicit kind/single-span shape only when the declared
span exactly supports that declared origin; its original declaration remains
in revision provenance. CURRENT pointing to another candidate's span is not
relabelled or erased. Invalid envelopes and out-of-batch identities still
fail closed. Existing typed-value and context-only checks remain. The future
1.1 output contract states the full required field-evidence structure.
Verify recovery on a clone with zero provider calls before resuming the main
run. Source execution coverage and unresolved-reference coverage remain
separate measures. Completing 95 source units does not resolve every reference.

The review-status and installation checks passed independent review, 15
focused store tests, 12 focused review/render tests and lint. Status counts
only unresolved references and distinguishes repair pauses or failures from
completed source reading. Repair issues are shown as unapplied attempts.
Installation now requires a saved clarification for every resolved reference
and one matching queue row per clarification. A local rendering check of the
real 95-unit partial snapshot displayed 130 typed and 215 unverified items
without creating a review decision. This was not an online installation.
All 65 user-owned file fingerprints remain unchanged.

Recovery now passes independent Sol review and the manager's ordinary-runner
replay on a copy of the 95-unit store. It reused the saved response with zero
provider calls: four references resolved through five clarification revisions,
and one incompatible CURRENT evidence declaration remained an issue. Every
original unit result, context checkpoint, model record and historical snapshot
was unchanged. The copy added one expected local-pause record before the next
batch, not a new model response. A pause now retains earlier successful repairs
in its partial snapshot. Invalid reference kinds, extra fields and incompatible
evidence declarations cannot be silently discarded by normalisation. Contract
1.1 preserves existing bound references and spells out new reference shapes.

All 522 active offline tests passed after this repair. The real copied result
also passed local page rendering and browser checks: 130 typed proposals,
215 unverified proposals, 84 unresolved references and the unapplied repair
issue. There were no browser errors or review decisions. The browser received
3.21 MB of page data, which is a measured page-size concern for the full-deal
interface, not a failed render. No online installation or data write occurred.

The resumed run saved three more valid repair batches before a fourth
response used a candidate-bound exclusivity question to clarify an unrelated
collective offer label. Its supplied IDs exist, but the declared target does
not match that question. The reference stays unresolved and neither row in
that group may apply. Known process contract 1.1 now uses the same per-reference
failure isolation as 1.0, without legacy normalisation or relaxed validation.
An unknown or unsupplied candidate ID remains fatal to the batch. The manager's
copied replay used zero provider calls, preserved all 102 original model records
and five historical snapshots, and retained ten resolved references, twelve
clarifications and two visible issues. An independent source review checked
all seven clarifications from the three new valid batches and found no concrete
unsupported change. The saved failed response is not rewritten or called again.
The group-isolation repair passed independent review, nine focused recovery
tests, 526 active offline tests, type checking and focused lint.

The real run has now completed all 95 source units and all 11 reconciliation
batches. Its immutable completed snapshot is
analysis-snapshot:0916786bb257205894f76aba8e822a361753a8eff8a4f44f311d683daea2e7de.
It retains 345 original candidates, 26 clarification revisions, 24 resolved
references, 64 unresolved references and two unapplied repair issues. The
ordinary child installer passed against this actual snapshot in isolated
PostgreSQL: exact retry, unchanged parent and no inherited review decisions,
comments or publications. It renders 130 typed and 215 unverified draft items.
No online child installation has occurred.

Independent source checking examined the 14 latest clarification revisions.
One adds a revised-bid reference to Party 1's negotiating willingness, carrying
the existing proposal-origin error into a bid-change link. Another bid-change
description says Pfizer "increased" where its cited source says "would
increase"; that wording was already in the original candidate, not introduced
by reconciliation. Preserve these proposed values and expose their source
issues. Raw-candidate audit scope does not cover later clarification values.
The review integration must separately warn when a current proposed reference
depends on a disputed candidate, including references added by clarification.

The source-audit repair will be separate from reference clarification. Its
first implementation is a pure, content-addressed machine-audit module and
focused tests. It preserves the original snapshot and groups candidates by
consecutive source windows, not one extra call per fact. Findings cover
proposal origin, negotiating position, attributed later conflicting text,
base-plus-adjusted consideration and exact field support. A limited source
window cannot prove that no conflict exists elsewhere. Coverage must state
the checked source scope. Missing support affects the candidate and its
dependent links, not read access to the whole draft. The audit is not legal
qualification and creates no lawyer decision. Provider, storage and review
integration follow independent verification of this small interface.

The audit producer, durable local store and separate CLI contract now check
all original candidates in bounded source-order groups. Required supporting
passages remain in each candidate's packet even when they precede its local
window. The completed Metsera snapshot plans 30 packets for 345 candidates;
the largest is 86,351 bytes and no supporting source unit is omitted. This is
planned coverage, not a completed audit or an accuracy qualification. Audit
calls share the local command's existing call limit. Status remains read-only
and distinguishes source-reading completion from audit completion, pauses and
failures. An atomic claim precedes each audit call; an uncertain claim cannot
silently trigger another paid request.

The process source-context reader now uses the immutable saved bundle through
the existing verifier. It checks the exact snapshot, document, admission,
source units, source gaps and ordered section before returning context. It
never calls the old live source loader. The configured bundle path stays on
the server. The actual completed snapshot reopens all 95 passages locally.
Online packaging and deployment remain to be verified.

Final integration verification passed 554 active offline tests, type checking
and focused lint. Independent review cleared the audit producer, paid-call
ownership, persisted status and saved-source reader. The manager verified that
all 95 first-pass results, 96 context checkpoints, 98 earlier model records,
four earlier snapshots and 98 earlier saved files are unchanged. All 65
pre-existing user-owned files also remain unchanged. These checks authorise
the first bounded local audit batch, not publication or legal qualification.

The first audit packet completed in 400.886 seconds and saved all 19 candidate
findings. The run then paused at its one-call limit, with one of 30 packets
complete. Reported usage was 33,174 input and 13,185 output tokens; dollar cost
is unknown. Six findings failed field-support validation because the model
listed the scalar fields inside seven reference objects, while the validator
requires each reference object as one field. The 28 original child rows and
all their citations remain saved. This is a reproduced output-format mismatch,
not evidence that those six source claims are unsupported.

The bounded repair keeps the original output, request, batch and run identities.
A versioned derivation may combine only complete, independently valid legacy
reference groups. It retains every original row and its citation mapping in
the derivation record. Future CLI output guidance will state the exact atomic
reference pointers. Modern malformed output remains invalid. Verify the saved
first packet with zero new calls before resuming at packet two. The audit does
not change original proposals or create human acceptance.

The review integration now distinguishes original-candidate audit findings
from later clarification values, and can warn when a current reference points
to a disputed original candidate. Independent review cleared this projection.
The saved-audit reader reconstructs the expected result from retained batch
outputs and returns the exact validated object, without a second storage read.
It accepts equivalent object-key order but refuses changed content even when
an identifier is recalculated.

The manager's actual local browser check loaded the completed process draft
without a context request or framework error. One explicit surrounding-source
action made one successful authenticated request and displayed the verified
saved passage. No SEC fetch occurred. The disposable workspace stayed at
version zero with no decisions, comments or publications. The page supplied
3.29 MB of data, so full-deal page size remains a measured performance concern.
Private packaging verifies the saved source and ready audit, excludes model
records and CLI logs, and refuses an existing destination. Actual online
packaging and child installation remain pending audit completion.

The format repair passed independent review and ordinary-runner replay on a
copy of the real audit store. It made zero provider calls, kept the same run
and all 30 batch IDs, and preserved the first raw output and model record.
The derived first packet retains seven reference groups and all 28 child rows;
all 19 findings now pass format validation. This is not an independent legal
assessment of those findings. The actual saved store is still unchanged and
paused after the first packet. CLI audit output 1.1 has pinned digest
30add73707c298322210b283c7c9ae094272e556c588215e4a2822adc78ae65c.

Preview preparation now traces only the two exact private server files for
both review routes. The runtime resolves its configured source directory to
an absolute path. A regression reproduced and fixed the prior relative-path
failure. Independent review cleared both changes. The generated private files
will be copied into a clean staging checkout after audit completion, not
committed or copied from the dirty checkout wholesale. The 3.29 MB page-data
measurement contains no raw model or audit records; repeated review items and
evidence text account for most of it. Optimisation must retain the same saved
source, decisions and history.

The combined slice passed all 574 active offline tests after three offline
providers were updated to declare the required audit output contract. A later
focused rendering regression also passes: competing repairs must not be
described as a selected repair. The process page now displays audit warnings
for untyped proposals as well as typed proposals, and shows completed audit
groups separately from completed source reading. Neither display adds an
acceptance control or an accuracy claim. Type checks and focused lint pass.

The next real audit group completed in 299.893 seconds under output contract
1.1. All 21 findings passed format checks, including six atomic references.
Usage was 35,308 input and 9,837 output tokens; dollar cost is unknown. The run
paused cleanly with two of 30 groups complete. The first group was not called
again. The exact final pre-resume code commit passed 575 active offline tests.

Independent source checks covered the first 40 candidates. They found no
concrete wrong actor, value, date or reference endpoint, but exposed an audit
classification problem: ordinary Board rejection and refusal to revise were
treated as challenges to whether the original proposal existed. Both saved
groups contain such findings under the existing `OTHER` value. That value
does not establish a contradiction. The next versioned issue projection will
flag only the explicit `SOURCE_REPORTS_NO_CONCRETE_PROPOSAL` value this way.
Retain other later findings as unclassified source context, with attribution,
timing and verified quotations visible. Do not declare that they are harmless
or that no other contradiction exists. This change is not legal qualification
or an AutomationPolicy approval.

The manager's zero-call replay of those 40 candidates removes two automatic
issue flags and nine resulting dependency warnings while preserving all four
later-context findings and the entire saved sidecar. Source profile, model
requests, candidate identities and raw responses stay fixed. Pin the new
issue-projection version in the derived result and preserve exact legacy ready
reconstruction. The check also identified typed-value limitations: non-binding
status, non-exhaustive wording and within-day timing are present in exact
quotations but not fully represented in the current value fields. Preserve
those as development findings for the next profile; do not silently rewrite
the frozen extraction or describe a source-backed paraphrase as a false quote.

Issue projection 1.1 and the neutral later-context display passed independent
review, 579 active offline tests, type checking and focused lint. Active runs
pin the projection version before another model call. Store updates cannot
change or remove it. Unknown versions fail before transport, including empty
candidate runs. Versionless completed legacy runs retain their exact old IDs.
A disposable copy of the real two-group run resumed with zero model calls,
retained all 40 findings and all original model records, and reopened at two
of 30 groups. The real saved files and all 65 original user-owned file contents
remained unchanged during this verification.

The third saved audit group covers eight more original candidates. All eight
field-support findings pass; a proposed Pfizer price repair is invalid because
it returns an object where the process profile requires a string. It remains
saved and unapplied. The audit prompt did not supply that field schema. Add
deterministic known-concept schema guidance in output contract 1.2, preserving
exact 1.0 and 1.1 replay and all original results. The Party 2 heading candidate
retains null consideration. Its detailed terms exist as a separate later
candidate outside this packet, not as an applied repair to the heading item.
This is bounded source coverage, not a malformed packet or a claim that the
terms are absent from the filing.

The new local private-package command requires explicit absolute source and
new destination paths and an exact snapshot ID. It delegates to the existing
ready-audit package verifier and prints only safe file metadata. Independent
review, five focused package tests and lint pass. A browser fixture check of
the current page component also confirms that later context opens by click,
shows attribution, timing and quotation, and keeps a separate field-support
issue distinct. This is not a ready-audit online route check.

Five audit groups are now saved, covering 89 original candidates: 87 field
assessments are supported and two are partial because citation-origin labels
failed validation. Three value repairs remain machine proposals: one passes
validation and two do not. None is applied. Independent source review of the
fourth group confirmed its proposed collective label correctly links the
August 11 Pfizer and Party 2 proposals. Its exclusivity repair has a citation
label error, not a demonstrated error in the stated date or terms.

Output contract 1.2 supplies the exact current field schemas, completeness
rules and citation-origin definitions. Its pinned digest is
b0b55070f68c7373034e4ab8fe7e3ebde15071e4e55dc1d98a8abd22824fa41c.
Historical 1.0 and 1.1 results retain their exact replay and receipt identities.
Independent review and 587 active offline tests pass, with type checking and
lint. A fake-transport measurement of all 30 exact requests made zero model
calls: the largest complete prompt is 103,615 bytes against a 131,072-byte
limit. Existing request identities, saved extraction and user files are intact.

The real-snapshot display check also found and fixed an ordering mismatch.
The audit lists candidates in source order; the snapshot has another order.
Review now compares the same unique candidate set and each full candidate
record, not array position. Missing, duplicate or changed records still fail
even with a recalculated audit ID. Independent review and actual in-memory
builder-to-review projection pass without reordering or changing either input.
The partial four-group page-data estimate is 3,547,575 bytes. Measure the real
ready result again before deployment; this is not a final size forecast.

The continued audit has saved 12 of 30 groups, covering 126 original
candidates: 122 supported field assessments and four partial assessments.
Four proposed value repairs remain unapplied, two valid and two invalid.
Independent source checks through group 11 found no concrete new meaning
error. Two further partial findings concern an uncited unknown document
origin and an extra pointer for a null field. The valid new repair links the
August 15 and August 16 Party 2 proposals without changing their terms.
The first five raw outputs and model records remain unchanged. All 65
original user-owned files and the complete extraction store remain unchanged.

A clean detached preview checkout is prepared at commit 1c145d5. It has no
full analysis store or model journals. Frozen dependencies installed from the
local package cache without application secrets. The authenticated Supabase
CLI can supply the exact preview branch key privately to a subprocess;
Vercel's sensitive settings are not returned by its local environment command.
A read-only REST check retrieved the complete 10,540,617-byte parent record at
version nine and confirmed that the process child is still absent. No online
installation or deployment has occurred. Respect the no-local-build standing
instruction: verify the exact tracing configuration, uploaded file inventory
and actual runtime source reads after a normal remote preview build. The
deployment file-list endpoint describes uploaded source, not built function
contents, and must not be represented as proof of the latter.

The explicit preview-child installer passed independent review, all 595 active
offline tests, type checking and focused lint. Its default mode validates only
the original analysis snapshot and the prepared package's ready audit and
exact source bytes. The separate apply switch uses the existing atomic
installer against only the named preview project. It checks identical retry,
unchanged full parent state, version-zero child state and empty decisions,
comments, coverage confirmations, replay history, trust and publications.
Unexpected failures print a fixed error code, not credentials or source data.

Thirteen audit groups are saved, covering 138 original candidates. The last
two groups add 19 supported field assessments. Source review identified a
general limit, not a proved new classification error: this audit independently
checks stored values but does not check non-bid event types. Party 2's stated
condition that Metsera enter exclusivity can fall within the current request
definition, which does not require the literal word "request". The incomplete
request record remains a draft; no case-specific error was manufactured.
The interface now says "Source support for original recorded values" and
expressly excludes non-bid event types and later reference repairs. Seven
focused rendering checks, type checking and lint pass. Automation qualification
must test event meaning as well as values before such output can be current
without review.

All thirty audit groups are saved, covering all 345 original candidates: 332
supported field assessments and thirteen partial assessments. Thirteen value repairs
remain machine proposals, eight valid and five invalid, none applied. Source
review distinguishes unsupported reference links
from citation-format failures. It does not convert those results into human
acceptance or automatic factual publication.

The apparent missing September 14 revised-offer link is already filled by a
unique proposed clarification. The original null and later repair remain
separate; the audit does not claim to check that later value. The manager also
verified the saved preview login with an authenticated read. The existing
workspaces retain their exact version-two and version-nine checksums. All 65
original user-owned files, the complete extraction store and the first five
raw audit outputs and model records remain unchanged.

The September 10 Pfizer prior-offer check exposed a packet limitation: exact
supporting text is supplied, but a non-target linked candidate's record is
not. The checker therefore cannot independently verify the candidate, concept
and evidence identity together. A new opt-in packet format will include those
verified reference records separately from audit targets and count their bytes
and source units against the same limits. This frozen run keeps its original
packets and results. Such a flag is not proof that the source link is false.

The full draft's current server-rendered response is at least 3,793,763 bytes,
before completed-audit diagnostics and the framework shell. The same 130
known proposals occupy 782,383 bytes in each of two lists. The permitted repair
compacts only the server-to-browser representation and reconstructs the exact
complete workspace before rendering. No finding, trust field or history is
removed. Measure the real ready response and actual preview response before
accepting deployment.

The lossless transfer change and opt-in reference planner passed independent
review, 609 active offline tests, type checking and focused lint. The transfer
restores every record and field, including queue order, separate parent facts,
trust, history and audit warnings. Its measured partial-audit payload is
2,526,796 bytes, down from 3,290,052 bytes. The next planner preserves all 30
current packet IDs exactly. Its separate opt-in profile fits 345 targets into
16 packets, with at most 97,502 bytes, 12 source units and 32 combined target
and reference records per packet. It is not yet connected to the runner and
has made no model call. The current run stays on its frozen profile.

The manager's local browser verified the encoded initial page, an ordinary
test-comment save, the decoded refresh and reload with all 130 known proposals
still present. The isolated local workspace reached version one with one test
comment, no decisions and no publications. There were no browser errors.
The local server and browser are closed. This is not an online child install;
the actual online response is still to be measured.

The complete ready audit is
`candidate-source-audit:31be17c1d5b2708fa4ce774e40ac8972eb42561a0c8fcb51912860d2b4249a50`.
Independent full-source review now covers all thirty groups. The complete
lossless browser payload is 2,711,573 bytes and the rendered page plus embedded
data is 3,280,738 bytes before the framework shell. This includes the separately
verified parent publication, original proposal warnings and later-reference
warnings. Child decisions, comments and publications remain empty in this
local proof. The private source package contains only the verified source
bundle and ready audit store, with no model records. Its installer dry run
passed without a remote write. The guarded installation function is now
applied only to the separate Preview database. Its empty search path and
server-role-only execute permission were verified. Row-level protection
remains enabled; ordinary browser roles have no table or function access.

The real installation first hit PostgreSQL's eight-second statement timeout.
The small forward repair binds the large source arrays once, retaining every
validation, lock and result. A rolled-back Preview measurement took 3,906 ms
where the original scalar-result call timed out. Exact migration anchors and
a definition-drift refusal test prevent an incomplete rewrite. The actual
installer then completed in 21,271 ms including two identical calls and fresh
verification reads. Both existing workspace checksums are unchanged. The new
`metsera-phase1c-process` workspace is version zero, with no comments, decisions
or active publication; its state checksum is
`0327f8e0781d04ee4daad3f558ec6a9e`. All 613 active tests, type checking and
focused lint pass. No production state or hostname changed.

Preview deployment `dpl_7h4Lxmxx8nntJPMLWz9MB6KbLQGJ`, from commit `8f3c84e`,
serves the installed draft successfully. Authenticated HTTP verifies the exact
same 130 typed and 215 unverified proposals through both the page and API,
all 95 saved source-context passages, separate parent facts and empty child
trust. The complete uncompressed page is 3,332,671 bytes; its API payload is
2,711,573 bytes. Unauthenticated API access returns 401. The uploaded source
inventory contains only the two intended private source files and excludes
the full extraction store, model journals and secret environment files.
The later Preview deployment `dpl_EiagAMCNjYg2Yv5XwcxLc14mfGPy`, from commit
`2f6d885`, served the stable authenticated Preview alias. Its page, API
and all 95 saved context passages pass the same checks. The original and
refinement screens link to the separate Process draft. Alias readback confirms
the exact deployment and project. The production deployment and all three
production hostnames remain unchanged.

Preview deployment `dpl_FDnivJ13WcAgAiEsorByaYd91dRX`, from commit `071b238`,
now serves that same authenticated Preview alias. Its page and API again
agree on the exact saved draft, all 95 source passages load, and unauthenticated
API access returns 401. The online checklist reports Phase 2 and all seven
Phase 1C capability checks complete. Alias readback confirms this deployment;
the production deployment and hostnames remain unchanged. The private source
package and frozen extraction and audit stores are unchanged.

The first three remaining Phase 1C capability checks are now complete. The
real ordered run, saved resume records, bounded reconciliation and live draft
provide the observed result. This does not qualify accuracy or imply that all
reference questions are resolved. The unstated-attendee test now injects Pfizer
into a real paragraph that discloses a Board meeting and a separate later
Pfizer contact. An explicitly unsupported source assessment leaves that
proposal warned and unpublished. This proves containment after an assessment,
not that the model reliably detects implied attendance. The earlier injected
provider that simply omitted Pfizer was not such a negative test.

Reference follow-up now passes independent tests for a stale saved repair,
competing current repairs, unrelated endpoint evidence and missing supporting
context. The unchanged Metsera snapshot has nine unique current saved repairs,
one competing repair and one remaining scalar bid/exclusivity reference in
this bounded scope. The provider, durable failure recording and successor
evidence checks passed independent review and 114 focused tests at `53ad5f5`.
One new bounded live call completed in 17.247 seconds. It linked the August 11
Party 2 exclusivity request to the expressly named August 11 Party 2 proposal,
using exact source bytes 147080-147242 and endpoint bytes 146572-147079.
The saved follow-up bundle is
`process-reference-followup:4fcedea8d42986c122d45e6b241ae2dba5c42e8487c71c213c596ebb245ab2df`.
Its proposed successor is
`revision:1c826cd2e47a65204d275382810f03e60d0715e72492e4e5b4949d9b580c2b1e`.
The competing current repair remains unresolved, so the bundle is partial.
A separate cold replay reproduced the same bundle and successor with zero
transport or model calls. Both frozen extraction and audit stores retain their
exact prior hashes. No successor has been applied to the live workspace and no
review decision has been made. Original audit warnings remain separate.

SecureWorks is selected as the distinct calibration deal, not an untouched
evaluation input. Its released-core admission preserves the definitive merger
information statement, accession `0001104659-24-121884`, with 926,082 canonical
bytes. Its unanchored bold block headings now use structural locator version
1.1. The saved bundle is
`local-source-bundle:b61c5fe8c48f0068422a61c594e720b683283a00768b8824272194e60f31f695`:
121 reading units over bytes 104847 to 161346, ending at the Board recommendation
heading. Exact save and reopen made no fetch or model call. The legacy locator
version and all Metsera units and section metadata remain unchanged. Focused
source, bundle and excerpt checks pass, including duplicate-heading and missing
end-heading refusals. Independent review found no blocker.

The reference-complete audit profile is now explicitly selectable through the
existing provider and runner. Its tests cover target/reference separation,
version mismatch refusal, fresh execution and zero-call reopening. The
original ready audit reopens byte-identically; no new live audit was run.

The fee-term example from Party 1's August 17 communication exposed a missing
display warning. Its source reference uses an exact quotation, not a candidate
ID, so the existing dependency warnings did not reach it. The new review-only
warning verifies source bytes and primary evidence before checking whether a
source reference overlaps exactly one flagged original item. It counts all
matches before considering flags, refuses ambiguous or self matches, and says
overlap does not establish event identity. Explicit evidence references may
cross source units within the same document; quotation-only references remain
scoped to the owner unit. No audit state, issue-projection version, raw value or
request identity changes. Independent review, 601 active offline tests, type
checking and lint pass. A zero-call check on the real sixteen-group result
produces five such warnings where both items have been assessed, including
the fee example, and preserves all saved outputs and model records.

Ben requested an adversarial Astra architecture comparison while the current
run continues. One paragraph per model call is a testable design choice, not
the product requirement. Compare it with consecutive-paragraph batches and a
different whole-section or overlapping-window approach. Preserve complete
source accounting and exact evidence in every approach. Use matched inputs,
the same model settings and an independent development inventory. Measure
time, calls, tokens, omissions, unsupported meanings, reference errors and
resume behaviour. Isolate experiments from the live run and retain their raw
results. Do not change the active method merely because an alternative uses
fewer calls or produces more candidates. This is not legal qualification.

Ben clarified in the architecture chat on 2026-09-10 that the comparison must
include relationship extraction as a separate second pass. Prefer the strongest
and most accurate design unless it is several times slower or more expensive.
Small runtime or cost differences are secondary. This direction does not
restart experiments or change the current Phase 2 execution order.

The bounded experiment is complete on 36 unchanged source units and 81
pre-recorded development assertions. Native single-unit reading used 36 calls,
1,271.365 seconds and 1,277,457 input tokens. Four-unit groups used 10 calls,
1,262.806 seconds and 350,413 input tokens. Input fell 72.57 per cent, but
serial first-pass time fell only 0.67 per cent. Facts-first groups took
985.693 seconds, but their whole-window process relationship call timed out
after 600.057 seconds. That approach has no complete end-to-end result.
Dollar cost was not reported. Parallel speed was not measured.

Strict supported/partial/omitted counts were 59/19/3 for native saved output
and 64/3/14 for grouped output. Facts-first output had 29 supported, 30 partial,
14 omitted and eight unresolved assertions before its incomplete second pass.
The arms used different reference wrappers and some different wording. A
single wording control recovered all 15 inventoried assertions in its four
units, versus one in the original grouped call, while taking 101.309 seconds
instead of 20.976. Do not attribute the omissions to grouping alone. The
native selector also omitted a relevant earlier exclusivity agreement because
its searchable fields favour string labels over parties arrays. These are
engineering findings, not a measured accuracy winner or legal qualification.
Preserve the frozen experiment and failed calls. Favour small source-order
groups with complete first-pass capture and targeted later checks as the next
technical direction. Compare accuracy before treating lower token use as a
reason to change the active run.

Exit:

A live Metsera run produces proposed, source-backed bids, prices, offer
changes, bidders, meetings, disclosed attendance and exclusivity. Each result
has exact evidence, one routing disposition, a review state and separate
coverage.

Phase 1C capability exit is verified. The real live draft supplies the named
fact groups with exact source, proposal state and separate coverage. A
synthetic analysis-to-review test separately exercises entry, agreed extension
and express actual expiry, retaining all linked passages without treating
document order as event order. Its earlier call cannot see the later extension
or invent the prior scheduled end. This does not claim Metsera discloses every
possible exclusivity stage. The negative-attendance assessment test preserves
the warned proposal and refuses publication. Cross-passage reference tests
retain both source anchors, while unresolved or competing links remain visible.
These checks prove engineering capability, not reliable autonomous semantic
judgement, completed review or automatic-publication qualification. Durable
reference follow-up remains a bounded improvement alongside Phase 2.

### Phase 2. Add the remaining internal-release fact groups

Work status: Complete

Current priority: finish and check the Metsera and SecureWorks runs, then
close the fact-group items against real source and product output. The minimum
Phase 3 work specified in section 2 proceeds in parallel. The phase exit and
all eleven checklist requirements remain unchanged.

Latest source check, 2026-09-07: the Metsera source audit has completed all
81 batches with exit zero. Its final eight calls used no replay and preserved
all earlier results. Root read the remaining adviser, forecast and interest
passages and their proposed values. The three Goldman historical compensation
totals remain distinct
from transaction fees. The separate Goldman and Guggenheim transaction fees
remain distinct from each other. Their disclosed payment conditions and
timing are not interchangeable. Both advisers' engagement dates remain
unknown where the source gives only the date of another transaction.

The Goldman historical-compensation and Board/signing/announcement fixtures
preserve eight complete original candidates, their source context and raw
audit findings. Seven guarded tests pass, including source identities,
primary and supporting evidence, relative signing time and the expressly
dated announcement. These are recorded development examples, not lawyer
acceptance or unseen qualification data. The saved audit still inconsistently
treats dollar-symbol currency evidence and accepts different raw shapes for
the same open-world reimbursement and indemnification concepts. Its proposed
currency repairs remain unapplied and fail the current value/support checks.

The completed audit contains 447 assessments and 1,599 evidence spans. Its
118 candidate issue rows and four dependency issue rows remain unresolved.
Of 39 raw repair proposals, 16 pass the current structural checks and 23 fail;
none is applied. Completed processing is not complete substantive coverage,
lawyer acceptance or qualification for automatic publication.

Actual assembly of the full Metsera product package now passes locally.
The reader accepts identical repeated occurrence rows in the old immutable
snapshot and still refuses divergent rows. All 447 distinct candidate
assertions remain. The package also retains six exact model records needed
to verify its three audit recoveries; unrelated model logs are not copied.
Cold reopening verifies the original snapshot, audit and source identities.
Original source files are unchanged. The new draft is not yet deployed.
The three pairs sharing occurrence identifiers still require a versioned
identity improvement for future extraction. A regression exercises actual
selected review, publication and cold reading: both distinct assertions remain
included under their own candidate identifiers. This is a synthetic software
test, not a new human decision on the saved Metsera proposals.

The expanded SecureWorks run saved all eight further relationship responses,
reaching 32 of 47 checks. Its verification helper then stopped because the
278,119,645-byte legacy store exceeded the read-only reader's 256 MiB limit.
Root reproduced that exact refusal. This was a post-write verification
failure, not a failed model response. Do not repeat those calls. Root completed
a bounded offline conversion to the existing smaller-record store after an
exact-copy test passed. Every run, model record and snapshot was compared
before and after conversion. The original 278,119,645-byte file remains an
exact backup; 345 other files retain their bytes and file metadata. The normal
reader now reopens all 32 results, 312 source units and 373 model records.
The conversion made no model call. The next eight calls completed with exit
zero, reaching 40 of 47 relationship checks with no replay. Every prior
relationship result, model, snapshot, journal and stored object was preserved,
as were the source, global model order and exact legacy backup. The final
seven relationship calls then completed with exit zero and no replay. All 47
checks are saved at snapshot
`analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0`.
All earlier results, models, snapshots, stored objects, source bytes and the
legacy backup remain exact. The resulting zero-call 2.0 audit plan remains
intact. A separate 2.1 concept-fit audit now covers all 510 original candidates
in 94 planned batches, with six targets per batch and a 98,304-byte profile
limit. The largest actual rendered prompt is 55,117 bytes. Its first bounded
continuation permits eight calls, not an unbounded audit. It does not change
the completed extraction or audit the excluded opinion-scope row.

Those eight calls completed with exit zero and no replay. The audit is paused
at eight of 94 batches. The completed extraction, old 2.0 audit plan, original
journals, stored objects and legacy backup remain unchanged. The next separate
continuation permits eight further calls under the same identities.
Those next eight responses are now saved, reaching sixteen of 94 batches.
The verification helper then failed because it required the complete derived
audit-history map to remain unchanged, although new entries must be added.
Before that failure, the earlier model records, outputs, native responses,
stored objects, source and legacy backup all passed preservation checks.
Root then recomputed all sixteen derived records from the saved responses
without a model call or file change. All sixteen model records are complete,
375 native response records remain, and no batch claim is outstanding. The
failed helper's final live/replay counters were not captured and are not
inferred. The corrected next continuation permits eight calls, from sixteen
to at most twenty-four, preserving each earlier derived record separately.

That continuation completed with exit zero at twenty-four of 94 batches,
with eight live calls and no replay. All prior responses, derived records,
stored objects, source bytes and the legacy backup passed preservation checks.
The next separately bounded continuation permits eight calls, to at most
thirty-two, under the same profile and run identities.

That continuation completed with exit zero at thirty-two of 94 batches,
with eight live calls and no replay. All earlier records and source files
passed preservation checks. The next separate continuation permits eight
calls, to at most forty, under the same saved identities and frozen runtime.

That continuation completed with exit zero at forty of 94 batches, using
eight live calls and zero replay. Earlier records and source files passed
the helper's preservation checks. The next separately bounded continuation
may make eight calls, to at most forty-eight, with the same frozen runtime.

That continuation completed with exit zero at forty-eight of 94 batches,
using eight live calls and zero replay. The helper verified preservation of
the earlier model records, responses, derived results, source and legacy backup.
The next separate continuation may make eight calls, to at most fifty-six,
with the same saved identities and frozen runtime. Source meaning remains
under review; this processing count does not qualify automatic publication.

The next continuation completed with exit zero at fifty-six of 94 batches,
using eight live calls and zero replay. Its preservation checks passed.
Root separately verified all 164 citations in indexes 53-55 against the exact
supplied source units. The next separately bounded continuation permits eight
calls, to at most sixty-four, under the same saved identities and runtime.

The 56-to-64 continuation completed with exit zero: sixty-four of 94 batches,
eight live calls and zero replay. All saved-prefix preservation checks passed.
Root read the complete supplied source and findings for indexes 56-58 and
verified all 87 citations. The repeated October 20 resolutions are not a new
meeting. The reported premium is not an independently verified calculation.
Board reasons and forecast risks do not establish separate completed events.
Later batches still require source review; this count does not qualify them.

Root then read indexes 59-63 in full and verified all 111 citations. Aggregate
outreach, presentations, confidentiality agreements and bid counts do not
establish one distinct contact or offer change. The Company's hypothetical
willingness to engage after a leak is not completed engagement. The Board's
belief about the best obtainable terms is not the bidder's stated position.
Dell's holdings retain their August 2 date and approximate percentages.
The repeated adviser opinions preserve their exclusions and qualifications;
their written delivery date and recipient remain unresolved in these passages.
The single raw timing repair remains unapplied.

The recorded index-54 regression now retains three exact candidates, four
source units, three audit findings and two raw repairs. Root compared them to
the authoritative saved batch before import. Its three checks pass and are
registered in the active suite. It preserves reported-only advice separately
from the proposed opinion-text replacement, with no human adjudication.

Root read all supplied passages, 46 proposed values, concept assessments and
15 raw repairs in indexes 40-47. All 357 source-labelled citations match
exactly once. Meeting dates remain distinct from the dates of earlier offers
or discussions. The adviser-reported price increase does not establish its
date. The meeting-link and split Board-decision repairs remain unapplied.
The October 17 preferred-equity terms remain proposed, not executed.

The audit proposes removing both an unsupported statement that strategies
were not disclosed and commentary about a source-unit boundary. These raw
repairs are present even where a derived accepted-repair list is empty.
The Party A bid-change description also retains source-unit commentary.
Paul, Weiss's expressly attributed superior-proposal advice must remain
distinct from the source's separate description of the consent mechanism;
the saved advice value combines them. The later $8.50 offer retains assumed
access and the proposed signing timetable, not completed access or signing.
These are development observations, not human acceptance or qualification.

Root read the complete supplied source, 28 proposed values, concept findings
and six raw repairs for SecureWorks indexes 48-52. All 178 source-labelled
citations match exactly once. The October 19 meeting includes the financial
advisers; its later executive session expressly excludes them. Engagement-letter
execution on October 20 remains distinct from the unknown start of their
underlying engagements. The reported financing commitments are not funds drawn.
Reported-only financial and legal advice retain null disclosed substance.
The October 20 risk comparison is not an execution or closing event.
The six meeting-link repairs remain unapplied. Two use an incompatible raw
source-anchor shape; source support does not make that shape valid. The
eight UNSUPPORTED field rows in index 50 point only to null or empty values,
not eight unsupported positive claims. These are development checks.

Root read the supplied source, values and raw repairs through index 55.
Index 54 proposes copying Piper Sandler's separately recorded fairness opinion
into its financial-analyses advice record. That is not evidence of the analyses'
undisclosed substance. Preserve both original records and the unapplied repair.
The four Board-resolution repairs restore split-sentence wording, the Board
and its October 20 meeting date, but remain proposals. Signing retains the
stated pre-market timing without an invented exact date; consent follows both
agreements, and the November 6 ratification is a separate decision. The later
Board-reasons paragraph repeats the October 20 resolutions, not a new meeting.

Source checks of batches 24-26 cover sixteen proposals and 114 citation
objects. The statement that a draft was uploaded does not establish the
additional negative claim that its uploader was not identified. That saved
SUPPORTED assessment remains an unresolved development issue. The named
law firm prepared the draft; this does not identify who uploaded it.

Root checked the complete supplied source, values and audit output for indexes
32-35: 24 targets and two proposed repairs. Index 33's repair would duplicate
Morgan Stanley's separately recorded financing assessment inside the joint
adviser update. Keep it unapplied, with the original joint update and separate
assessment intact. The Board-as-attendee classification remains a development
question. Series of financing contacts are not proved as one contact; the
audit's differing UNSUPPORTED and UNCERTAIN labels remain visible. The three
expressly dated October meetings remain separate, and ambiguous attendance
links remain unresolved. These checks do not qualify automatic publication.

Root also read the supplied source, candidate values and concept assessments
for indexes 36-37. The preferred-equity term sheets remain proposals, the
seller note could affect value rather than having a realised effect, and
Dell's transitional arrangements remain initial terms rather than signed
obligations. The October 1 attendance repair remains unapplied. Independent
mechanical checks, reproduced by root, verify all 222 output citations in
indexes 32-37 as unique exact quotations against the saved source units.

Root read the source, values and proposed repair for indexes 38-39. The
October 14 uniform $8.25 offer increases the price for Dell-owned shares from
$7.50 and decreases the other-share price from $9.00. The proposed MIXED
classification preserves both movements and remains unapplied. Draft sharing,
adviser roles and requests for a higher price do not establish agreement.

Root read the supplied source and proposed values for batches 16-23. The
third-party financing was sought, not secured. Party D's first offer covered
Dell's shares only; the later instruction to change it does not rewrite that
offer. The August 23 Board decision permits further Party D discussions only
if the offer is revised to treat all stockholders equally. Discussions beginning
August 26 are a series, not proof of one meeting with all four counterparties.
The audit treats this series differently from the earlier active financing
discussions. That classification inconsistency remains unresolved. The August
28 attendance repairs identify the disclosed meeting but remain unapplied.
The advice assessment is checked against its bound 2.1 definition, not the
later 2.2 briefing rule.

The independent reader confirmed all 36 targets in batches 16-23 and all 294
finding and repair citations. The index 19 active-financing-discussions
candidate has a concept-fit defect: the source gives a status and an unspecified
series, not the one contact required by 2.1. Its saved SUPPORTED verdict remains
unchanged as development evidence. The dated facilitation event and repeated
negotiating position are different concepts and remain source-supported.

Root and the independent source reader checked the 48 target proposals in
zero-based batches 8-15. Root verified all 269 output citations as exact unique
matches within their supplied source units. The Board-only discussion verdict
is inconsistent with supported internal-discussion examples under the same
profile; the candidate does not claim that counterparty outreach occurred.
The received verdict stays unchanged. The proposed Initial IOIs correction
names only Party B despite the source's four counterparties and does not fix
the stated concept mismatch. It remains unapplied diagnostic evidence, not a
complete corrected group. The different share-count price ranges remain
source-reported values, not independently verified calculations.

Root checked the next thirty proposals in zero-based audit batches 3-7 against
their complete supplied source and verified all 149 quoted citations exactly.
The two business-transformation events retain their connection to the Board's
earlier suspension decision. Meeting attendance, Dell's stated equal-treatment
position and Morgan Stanley's prior IPO role remain distinct.
The earlier batch 2 still contains an audit defect: a Board discussion does
not establish adviser and recipient roles, and its explanation falsely says
the bound advice schema requires disclosed substance. Reported-only advice
permits null substance. Preserve the received assessment and its false
explanation as development evidence; do not silently correct the audit.

The isolated correction experiment now represents the three recorded failures
through one proposed successor with an exact list of parent revisions. A
single-parent correction repairs the Board date or bid support. A two-parent
correction combines the consent links without deleting either earlier
proposal. Root inspected the complete experiment and reran its three recorded
cases and sixteen refusal/behaviour cases with network access blocked. The
original snapshot and store remain unchanged. This proves the representation,
not durable integration or automatic correction accuracy.

Implement this as explicit reference-follow-up version 1.1 behind the existing
interface. Keep version 1.0 identities and behaviour unchanged. Bind the exact
current parent set, editable fields, extraction profile, endpoint candidates
and source evidence into each bounded request. Save complete proposed values
and checked field evidence, or retain an unresolved result. A shared internal
reader must handle both parent formats without selecting competing leaves.
Refuse omitted, duplicate, stale, foreign or cyclic parents and changes outside
the permitted fields. Installation must preserve every original record and
refuse automatic replacement of a current human decision. Use the existing
durable runner, response journal and child installer, not a second correction
store. Verify saved replay, source evidence and product readers before any
original data changes or new model calls.

The isolated implementation is under independent review. Review reproduced
an endpoint-evidence error: a linked offer could use evidence listed only for
a different field. The correction writer now requires the endpoint evidence
on the field containing that link. Root then reproduced a separate saved-reader
gap: its positive 1.1 test accepts a full proposed value with empty field
evidence. The saved reader and child installer must enforce the same complete
value and evidence rules as the writer. Do not integrate or use this version
on original records until those checks and independent review pass.

The repaired 1.1 implementation is now integrated locally after independent
review and root inspection of every production diff. Root reproduced its three
recorded cases, fifteen refusals and one unresolved result without a native
model call or original-store change. Seventy-eight focused checks pass,
including the actual CLI provider, response journal and durable runner through
an injected test response, followed by cold reopening with zero transport calls.
The shared revision reader handles exact one-parent and multiple-parent history.
Saved reads and child installation require complete field-local evidence and
retain human decision precedence. An extra base-record property is refused
before any model call. The full integrated active suite and TypeScript check
pass. All eighteen imported files match the independently reviewed copy;
the 65 pre-existing user files remain unchanged.
Prepare three separately stored real correction requests next. Do not replace
an original snapshot or apply a human decision.

The exact three-request preflight passed with complete rendered prompts of
45,301, 41,057 and 46,265 bytes. The first execution stopped before any model
call because the temporary helper omitted its required store directory.
The helper now creates that private directory explicitly. The empty first
output remains intact; a new output directory uses the same request identities
and three-call ceiling. No original snapshot or review record is changed.

The three real correction calls completed and saved three successor revisions
with no unresolved result. The exact ready bundle is
`process-reference-followup:b1d377573b55e8c1634fc6c652f9bf60311e1c47ed1e822cdbf4df08864ca67b`.
Root reopened it through the durable runner with zero new calls and unchanged
saved files. Source review confirms the October 15 Board date, the Company
target supported by the prior offer, and consent following both signed
agreements. A separate in-memory installation displays all three proposed
values and both consent links while preserving predecessors and zero human
decisions. That proof manually assembled the child snapshot. The ordinary
bundle-to-child assembly step is still missing and is being implemented in
an isolated copy; do not claim end-to-end correction installation yet.

The ordinary bundle-to-child builder is now integrated locally. Root's
network-blocked check uses the actual three saved correction responses and
the main checkout's builder, installer and review reader. It produces child
`analysis-snapshot:da2b5f51d23ba0b08888ce6c7bca886d6eeea49377eba4e98ce33eb3d2eb519a`,
preserves both consent predecessors, and displays all three proposed corrections
with zero decisions or accepted facts. The parent used for this installation
check is synthetic and in memory, not a live lawyer publication.

The display now keeps unresolved corrections beside their checked evidence in
both ordinary and legacy views. Historical result shape is unchanged when no
correction is present. The route refuses foreign candidate, source, evidence
and revision identities. Thirty-six focused checks pass in the main checkout,
with type checking and lint. The actual isolated browser opens the legacy
evidence anchor and the ordinary checked-evidence control without a review
write. The full integrated suite passed. Independent boundary review then
found three gaps: the browser decoder omits the optional correction result;
public successor IDs need binding to saved revisions; and a valid all-unresolved
result must permit zero successors. These repairs remain isolated and must
pass before this correction display is deployed. No correction has been
installed online and no saved human decision has been replaced.

Source review of the final relationship responses confirms two remaining
defects. The $8.35 offer has a correct linked offer but cites a Party A financing
discussion as support for its target. The consent event has two competing
proposed revisions, one linked only to the Support Agreement and one only to
the Merger Agreement. The source expressly places consent after both. Neither
revision represents the complete relationship. The earlier October 15 Board
decision also loses its exact date across page-formatting text. These saved
development failures require evidence-linked correction, not human acceptance
or a silent replacement. The fee-client wording retains the word "certain";
its appositive definition is ambiguous, not a proven removal of that subset.

Root's source review of relationship batches 16-23 found useful links but
also incomplete ones. The October 18 offer increase points to a later Board
analysis of the same offer without resolving the direct offer and its prior
$8.35 proposal. The fee-paying subset of Thoma Bravo Related Entities must
not be equated with the whole defined group. Multiple meetings sharing one
quotation remain unresolved; choosing October 4 from the October 1, 4 and 9
meetings was correctly refused. Several exact matching candidates were not
supplied in the bounded requests. Preserve those missing-link exceptions
before repairing context selection under a new request identity.

- [x] Record one distinct calibration deal. Do not yet choose the full 50.
- [x] Capture source-linked corrections as development examples and tests;
      distinguish learned-about inputs from untouched evaluation inputs.
- [x] Add contacts, negotiations, deal jumps, board or committee decisions,
      signing and material process events.
      All six fact types have active definitions, validation, positive contract
      tests and labelled output. Recorded positive outputs exist for five.
      Real positive deal-jump coverage remains under the separate fixture item:
      the admitted passages checked so far do not establish an executed change
      of transaction path. Discussion or direction alone remains insufficient.
- [x] Add advice events with adviser, recipient, date, disclosed substance,
      linked meeting and exact evidence.
- [x] Add adviser identity, disclosed fee and opinion-given facts.
      Separate engagement, fee and opinion concepts are implemented, validated
      and displayed. Recorded Metsera and SecureWorks fixtures retain exact
      source-linked examples, including fee conditions and oral opinions
      confirmed in writing. Independent verification passed 62 focused checks.
      This is implementation completion, not legal acceptance or automation
      qualification. Recorded client, currency and opinion-split defects remain
      visible and unaccepted; their saved values were not silently repaired.
- [x] Add disclosed conflict and important process-interest facts.
- [x] Record projection-version count when expressly disclosed. Do not build
      the later full Projections module here.
      The active definition, count validation, positive contract test and
      labelled output are implemented. Draft mentions and projection years
      cannot establish a count. A real positive recorded example remains a
      fixture-coverage gap; no count has been invented for the current deals.
- [x] Add price, consideration and premia calculations with visible inputs.
      Source-reported PRICE, CONSIDERATION and PREMIUM records use typed inputs,
      units, basis, payment timing and formula fields. Recorded Metsera outputs
      cover all three kinds; their labelled details show the disclosed inputs.
      Missing values remain Not stated and cannot become verified arithmetic.
      Independent focused verification passed 27 checks. This does not qualify
      incomplete calculations or accept their extracted legal meaning.
- [x] Add residual important-event proposals with a recorded importance reason
      and lawyer confirmation. Do not label them unusual until a comparison
      universe exists.
      Definition, validation and display are implemented. On 2026-09-09 Ben
      confirmed that SecureWorks' discovery of Party A's seller note should be
      highlighted because it could significantly affect the proposed preferred
      equity's value. This confirms potential importance, not an actual loss,
      an unusual-event label or publication. The existing material-event result
      is now reclassified through the authenticated lawyer-authored workflow.
      Saved fact `bd886008` retains its original candidate, revision, value and
      both evidence links. The protected read returns the accepted fact, and
      rendering that actual saved record shows the labelled importance reason
      and potential-effect wording. There is one accepted lawyer-authored
      event; the entire original snapshot is unchanged. Workspace version 2
      has no published version or active publication pointer. This closes the
      confirmed-event behaviour, not model extraction or automatic qualification.
      Preparing its one-item review group exposed a database field-order bug
      in excluded-candidate validation. The group was saved, but its response
      failed before any importance confirmation was recorded. Comparing object
      content instead of insertion order reopens the exact unchanged stored
      workspace. All 24 affected tests, type checking, lint and independent
      review pass; changed evidence and profile bindings remain refused.
      Commit `035fc91` is live on the stable private Preview. The same group
      reopens with HTTP 200 and was not duplicated. No database rewrite, model
      call or publication was required for this repair.
      The normal product test command passes after the repair. A separate
      regression fixture preserves the exact original candidate and selected
      source/revision records, plus the real confirmation's identity. Its
      synthetic test workspace is explicitly separate from the actual saved
      confirmation. The test verifies reclassification, unchanged original
      value, an unchanged retry, no publication and the labelled display. It
      passes and is included in the normal test command. This is human-confirmed
      development evidence, not a model-generated important-event proposal.
- [x] Add real recorded fixtures for each fact group.
      Completed on 2026-09-10. The final check covers all 26 active fact types:
      25 real recorded model positives and the permitted human-confirmed
      SecureWorks important event. The original and final linked Metsera
      examples pass 12 focused tests; the complete active suite, type check,
      lint and independent review pass. Actual private-browser source opening
      and reload pass. The historical notes below retain the earlier gaps and
      repairs; those gaps are superseded by this completion record. These
      development examples do not establish legal acceptance or automation
      qualification. The first Phase 3 Deal-account item is now next.
      The three missing positive exclusivity examples are now recorded from
      the current Metsera snapshot: conditional authority, proposed shortening
      and entered agreement. Root and independent review matched every included
      candidate, passage, assessment and model record to the saved originals.
      Five focused tests pass. No extension was observed in the two named
      snapshots; this is not a legal absence finding. The final coverage check
      verified complete recorded candidates for 22 of 26 active fact types,
      with 36 tests passing across 13 recorded-fixture test files. Deal jump,
      projection-version count and exclusivity extension have tested recorded
      omissions or bounded observations, not positive examples. Residual
      important event now has a real lawyer-confirmed record, not a machine
      extraction example. A
      bounded check of all three distinct saved result packages found no missed
      model-recorded positive for those types. The same current sources state
      no express projection-version count or exclusivity extension. Do not
      manufacture either. Under Ben's 2026-09-10 definition, the Metsera
      pre-signing change of counterparties is not a deal jump. Do not repeat
      completed extraction experiments to re-open that question. This fixture
      item remains open.
      A separately identified Forest City development check now records an
      exclusivity extension. The current 2.1 profile read one complete source
      paragraph in two saved model calls, taking 58.8 seconds. Snapshot
      `analysis-snapshot:fec71a36fbf9017a38243bc6ec2114044cc1f50f6a8883042268cf5def6c1b20`
      proposes the March 1, 2018 extension to March 9. The prior end date and
      original agreement link remain unknown. The source's company label
      `us` is preserved, not presented as a resolved company identity. Root
      checked the exact source, complete saved model record and candidate.
      The recorded regression passes, including the labelled product display,
      and is included in the normal test command. This check is not complete
      Background coverage, a source audit, legal acceptance or qualification.
      Constellation now also has a positive recorded projection count. The
      current 2.1 profile read its complete May 26 paragraph in two saved model
      calls, taking 55.3 seconds. Snapshot
      `analysis-snapshot:13a713eb7552404f33e4d10fd158d9c0e74db19f280424476edc932aea6d2874`
      preserves the two sets used by Centerview and their launch-timing
      difference, not two total historical revisions. Its recorded regression
      passes, including exact primary and supporting text and the labelled
      product display, and is included in the normal test command. This is not
      whole-Background coverage, legal acceptance or qualification. Full source
      preparation required a narrow structural fix for its combined Offer and
      Merger heading and differently spaced ending heading. The new locator
      is version 1.2; existing simple-heading results retain their identities.
      Root review, all 53 neighbouring source tests without skips, the focused
      display checks, type checking and lint pass. Both exact source bundles
      reopen unchanged. Matching page-container styles are retained because
      the filing crosses separate HTML page containers. The complete captured
      source and both model responses are preserved. Deal jump remains the
      missing positive type. Ben resolved its definition on 2026-09-10; the
      original saved filings contain no actual post-signing third-party approach.
      The separately identified 2.3 extraction profile now implements that
      definition and is connected to extraction, source checking and review.
      It requires distinct known target, approaching party and signed-up buyer,
      plus source-backed post-signing timing and a signing reference. Missing
      identity or timing stays incomplete. Older profiles, occurrence identities
      and transaction-path-change labels retain their original meaning.
      Independent review is clear and root's 40 affected checks pass. This is
      implemented code, not yet a positive recorded model example. The same
      Metsera deal's admitted November 10 supplement contains the needed Novo
      approach. Its source preparation is complete: exact signing context
      `[997,2914)` and Background update `[59704,88855)` remain separate, with
      the intervening source marked as not selected. Bundle
      `local-source-bundle:eab26337e119264f27462ed33683a1619de8f37ee232df32df718ec9ee5435f8`
      reopens with 47 units, the same Metsera transaction and supplement role.
      The new source-selection profile is `metsera-post-signing-supplement-ranges/1.0.0`.
      Root verified analysis start under extraction profile 2.3 with no model
      call, 33 neighbouring Background/ordered-analysis tests and 17 existing
      source-profile checks. The three new saved-source checks are unavailable
      in the root test directory but ran against the exact source in the
      isolated worktree; independent review confirms all four new checks pass.
      This supplement is refused for full-Background negative examination.
      Earlier source profiles remain unchanged. The bounded initial-approach
      model check completed against five exact passages: the signing
      context, update introduction, approach, Board response and Pfizer notice.
      Independent review cleared its fixed source selection and ten-request
      limit. It refuses a second launch over existing results and preserves raw
      responses before parsing. Snapshot
      `analysis-snapshot:af40127fe8e75f6d3d5b7838f0c05a0a5553699405a6f16417f96a3d59693cac`
      completed all five units in 275.7 seconds with six model calls, no failed
      units and 25 proposed facts. None is a deal jump. Its signing proposal
      concerns the October 25 waiver, not the original Pfizer merger agreement.
      The original responses remain unchanged. The missing positive remains open.
      The completed diagnosis confirms that the 2.3 definition was supplied
      and no model-proposed deal jump was discarded by validation. The earlier
      introduction stated the agreement date, not its execution. The exact
      execution passage is in the original proxy at `[196092,196340)`, unit
      `source-unit:b466704aa1d2cfcf0c36757bd12ada01d873df65947d20b61d8e258cd0ef3a09`.
      Existing context could use an earlier extracted candidate, but not this
      independently verified source passage. A versioned prior-source input
      is being implemented, with a genuine combined source admission produced
      by the existing shared source core from both preserved filings. The
      supplement remains the ordered section; prior source is supporting
      evidence only. The source-context implementation is now imported locally.
      Its focused checks preserve the old no-prior snapshot and verify exact
      source anchors, structural-range audit requests and context limits.
      New queued jobs bind the combined source identifier under request version
      1.3; existing one-document job identifiers remain unchanged. The first
      70 worker/runtime checks pass, including zero provider calls for missing
      support or a changed descriptor after claim or during runner preparation.
      Integrated saved-file reopening, full source-audit completion, database
      compatibility and independent review remain in progress. The original
      one-document bundles and failed
      six-call example are preserved. This is not yet a positive recorded
      example, legal acceptance or a deployed product change.
      The combined runner and saved-source repair is now imported locally.
      A genuine combined worker test completes one call, saves a pause and
      reopens it without another call. Changing a valid supporting passage
      while retaining the same primary bundle is refused before provider use.
      The actual follow-up run is saved separately at
      `/private/tmp/ds-metsera-combined-analysis.WDAntc`, using combined bundle
      `combined-local-source-bundle:c29baaf1ad5d1d72eadd3402f291eb57bd3388851778956462ac4a171c2f4b78`.
      It processes all 47 registered supplement passages in order, not the
      earlier custom five-unit selection. The original execution passage is
      supporting evidence only; it does not expand selected-section coverage.
      The initial batch was limited to ten calls and stopped after three in
      147.1 seconds. Two units completed; the Novo approach response proposed
      `process.deal_jump` with the exact prior execution anchor, then failed
      at `ORDERED_RANGE_EVIDENCE_SCOPE_INVALID`. Run
      `analysis-run:b155a322edfbe6bc20b9b4058bc6d211196b60025dfdd5c439e39ab9e0aacd47`
      and snapshot
      `analysis-snapshot:80488d43ac9f3895ca782ec2c8fcc7056c3f0b9bf1c51ae2ad6e602dc19cf995`
      preserve this partial outcome. The response is saved. The remaining
      repair must replay it without another extraction call, then continue
      the same ordinary run. That replay now passes with zero provider requests
      and all three response files unchanged. Snapshot
      `analysis-snapshot:c124a8f846a2b6e8f5c9a6d03abbe76c97601f75492f939e0e1c22a824191826`
      completes three of 47 units and saves the deal-jump proposal with the
      exact original-proxy execution span. It remains in the review queue,
      with unresolved-reference warnings. The next ten-call batch completed
      through passage 13 and paused cleanly, with no failed or repeated call.
      Snapshot
      `analysis-snapshot:cda53e6261180ef6af02625130939593291c4f35592a814b5a16f2b9b710bd1d`
      preserves this progress. Another ten-call batch started from passage 14
      after terminal process and saved-state checks. No accepted result or
      complete source audit is claimed.
      The following batch reached 23 passages. The next batch saved two more
      passages before the third call reached CODEX_CLI_TIMEOUT at passage 26.
      Failed attempt
      `codex-cli-attempt:bb19a99ac0a5ae59e9fb17fe5995810645ccb02ef552b7b8e04a651eb2cc96d7`
      has no final answer and remains unchanged. The local CLI now accepts an
      explicit per-call limit up to ten minutes, without changing its default,
      saved request identity or explicit-retry rule. One linked ten-minute
      retry succeeded, producing snapshot
      `analysis-snapshot:acf995d84a1e0e63af579cf53a5dabe8632a95aa533a895604869453405aca27`
      at 26 of 47 passages. All 26 prior call files are byte-identical. The
      ordinary run continues from passage 27 with the ten-minute allowance.
      Eighteen CLI/status tests and type checking pass. Independent review is
      clear. The service catalogue also now resolves the exact saved deal-jump
      2.3 and standard concept-fit 2.1 pair, without substituting the separately
      named six-candidate audit. Eleven profile/runtime tests pass. These two
      narrow delivery changes are live on Preview commit `89beb96`, deployment
      `dpl_FYNmyjPYAB5BEbuobXVJbaiSGxov`. The stable checklist matches this
      committed plan. The next ten source calls saved snapshot
      `analysis-snapshot:cc3d6fc664026976b35bc9bf56d3ea3ecf43d0aef5a5264e7fefa687cfb17597`
      at 36 of 47 passages and paused cleanly. The final eleven source passages
      completed with the same profiles, source identities and ten-minute
      allowance. Snapshot
      `analysis-snapshot:d99d74626064c51450dff89b1e5513c6aed22d62e75f3d009fa3f4cd2f8e5bed`
      contains all 47 processed units and 203 proposals, including four
      proposed Novo approaches. It paused before the first of 15 relationship
      checks. Ten relationship checks then completed and paused cleanly at
      snapshot
      `analysis-snapshot:ee8f6d15d86b89bda6039d281c76f2ca42f5a9eb496edecdb785782aa44b0253`.
      The same run has resumed the remaining checks, then the bound concept-fit
      source audit. Independent inspection of that saved snapshot confirms a
      proposed link between the November 4 approach and its bid. The expiry is
      still in a separate linked negotiation record; its display completeness
      remains to be checked. No final checked or accepted result is claimed.
      The recorded original October 25 proposal now preserves its immutable
      candidate, initial revision, complete model request and response, and all
      three exact source passages across both filings. Both default regression
      tests pass without a model call or skipped test. This is development
      evidence, not legal acceptance or automation qualification. The final
      audited-result and product-display checks remain open.
      All 15 relationship checks have now completed. The saved extraction is
      ready at snapshot
      `analysis-snapshot:6ef3900638152e253c288701dcba47dd8e1c1b6aedcfb526c7d329c1f1f0e552`.
      Its source audit has started with 11 planned batches. This does not make
      the audit complete or any proposal accepted.
      The first completed audit batch supports the original October 25
      deal-jump proposal under profile 2.3, with no source findings. Independent
      inspection verified all 13 field citations against the three exact
      source passages. This batch checks the original value, not the later
      proposed revision that adds the bid link. The remaining audit batches
      and final displayed-result verification are still required.
      The third audit batch reached the ten-minute call limit after two
      successful batches. Failed attempt
      `codex-cli-attempt:5bac7526fc0a41aa1ea9d28372b7d538baf0cfd0d86375621f3689fb3aeadacd`
      has no final answer. One explicit linked retry uses the same batch,
      source and profiles with a one-call ceiling. The 66 prior call files
      were fingerprinted before that retry. The full active test suite passes;
      the 65 original user files remain unchanged. The linked-record display
      repair is being implemented separately and is not yet deployed.
      That one-call retry succeeded and paused cleanly at three of 11 batches.
      All 66 prior call files remain byte-identical, with one new linked retry
      record. The same run has resumed the remaining eight audit batches
      without a retry flag or a change to source, model or profile.
      The fourth audit batch then reached the same ten-minute limit without
      a final answer. Its separate failed attempt
      `codex-cli-attempt:02a93336de06a1bc521f22328c2c1deacacc17bcc4d5a68d3157c29bb7cddafb`
      remains saved. One explicit linked retry is running with a one-call
      ceiling; all 68 earlier call files were fingerprinted first. Three
      completed audit batches remain saved. No source or audit profile changed.
      The fourth-batch retry succeeded and paused cleanly at four of 11.
      All 68 earlier call files are byte-identical, with one new linked retry
      record. Normal continuation has resumed the remaining seven batches
      with the same profiles and no retry flag.
      The fifth audit batch reached the ten-minute cutoff without a final
      answer. Failed attempt
      `codex-cli-attempt:ba80c9de37056edf07a7071fa4afec4fc8be469f2e17e755366785ddf003808b`
      is preserved, along with all 70 earlier call files. The explicit local
      allowance is now capped at fifteen minutes; its default remains two
      minutes. Tests verify the upper bound, refusal on non-run commands,
      delivery to the local process and unchanged request identity. One
      linked retry of this batch succeeded with that allowance and a one-call
      ceiling. All 70 earlier call files remain byte-identical. The remaining
      six batches are running normally, without a retry flag. No source, model,
      audit profile or ordinary-worker setting changed.
      The linked-proposal display repair is imported after independent code
      and requirement reviews. It opens a bounded group of exact linked records
      on demand, preserves separate values and matched proposed revisions,
      and exposes their exact source. Both the admin preview and Sale Process
      page are connected. The saved-source chooser also supports the two
      Metsera options without replacing an unresolved browser request. Root
      reproduced and fixed a missed pending-request recovery case before
      import. The full active suite, type check and focused lint pass. Commit
      `04fcff6` is live on private Preview deployment
      `dpl_BVFhLrxZmmMT41hvSaFWgBY4VkuH`. Both its unique URL and stable alias
      pass a real Chrome check against the existing completed Metsera job:
      the January 23 Party 1 bid opens with four separate related records,
      exact source quotation and successful reload, with no script errors or
      data writes. The checklist matches the deployed plan; unauthenticated
      job access is refused. A local read of the completed extraction also
      verifies the November 4 approach's exact linked acceptance deadline and
      source. The final recorded November 4 audit/delivery check remains open.
      The separate admin-page browser check returns the same correct linked
      records, exact source and successful reload, but one measured request
      takes 53,967 ms. This is not acceptable interactive performance. The
      linked route currently reopens the full saved analysis, unlike the
      paged draft and source routes. Diagnosis reproduced 54,511 ms cold and
      1,875 ms warm browser reads. The full package is about 40 MB; selecting
      the five linked rows itself takes 3 ms. The existing saved-display first
      page reads in 1,302 ms. The narrow repair reuses those existing page
      files, reads at most four concurrently, and preserves the complete page
      set's identity check before selecting linked records. It introduces no
      data format or migration. The repair is imported after separate code
      standards and plan reviews found no remaining issue. It refuses missing
      audit diagnostics for current-format results while keeping older-format
      compatibility. A runtime regression proves that a changed but correctly
      re-addressed page still fails the complete page-set identity check. Root's
      59 focused checks, type check and lint pass. Commit `37a14df` is deployed
      to private Preview `dpl_CrGWTmjbrkrHyN29CU9NBJf8ao3b`. The actual admin
      browser check now opens the same five records in 5,442 ms; the stable
      Sale Process page opens them in 3,390 ms. Both preserve the exact source
      quotation and reload without script errors or data writes. The stable
      checklist matches the deployed plan and unauthenticated job access is
      refused. The broader active suite then completed successfully. Production
      and saved findings are unchanged.
      A separate combined-result delivery test then reproduced a missing
      prior-filing folder during download. Upload and saved-package reopening
      already worked, but the normal download path created only the analysis
      folder. The narrow repair creates private parent folders from the
      validated file list and rechecks each parent before writing. Root's 22
      package, delivery and combined-source checks pass, including deeper
      valid prior paths, byte identity, unsafe-path refusal and owned-folder
      cleanup. Type checking and focused lint pass. Independent review is
      clear. All eleven audit batches have now completed at
      `candidate-source-audit:ef6d821d21549f76a124d0d93849596beea5fca57216ed5c578e9ddb973b1819`.
      The final snapshot remains `6ef390...e552`, with 47 of 47 source units
      and 15 of 15 relationship checks. The writer has exited with no lock.
      The reviewed download repair and completed source selection are being
      deployed together to private Preview. The real combined job is not yet
      queued, and final source-to-screen verification remains open.
      Commit `8c500d7` is now live on unique private Preview deployment
      `dpl_vq53DJLi1ZKhwRcfEM7sdasA2nnG`. Its checklist and both source
      selections pass authenticated checks; unauthenticated access is refused.
      Exactly one combined job was queued:
      `ordinary-analysis-job:4e3f663df54fb8aac898bd4df69080c86e40fad2b972189fdb2797b3de5305bc`.
      The isolated worker completed that job as READY version 3 with zero
      reserved model calls. All 2,155 saved input files remain byte-identical.
      The service then failed during delivery. The exact result receipt exists,
      but its saved-display attachment is absent. Diagnosis is limited to that
      delivery step; no new job, extraction or source audit is authorised by
      this failure. Phase 2 remains open.
      A local zero-network replay isolates the failure before display-file
      creation: ordinary draft diagnostics accepts only the exact 2.1
      extraction profile and rejects the exact 2.3 profile already accepted
      by the ordinary job, package and audit. A narrow test-first compatibility
      repair is in progress. It must retain the original-value warnings and
      unqualified automation state; it must not suppress diagnostics or change
      any saved model response.
      The uploaded combined package reopens correctly with both filing
      identities. A separate persistent package matches the uploaded receipt.
      Its strict offline reopen passes with three exact quotations across both
      filings, zero network calls and zero subprocesses; all five package files
      and 78 call journals are unchanged. The diagnostic repair now accepts
      only the exact frozen 2.1 or 2.3 profile. Root's 41 focused tests, type
      check and lint pass. The real 203-proposal result also passes a complete
      local display-file replay: 137 evidence objects, 143 total objects and
      four draft pages. The new public publisher regression also passes,
      including last-step attachment installation, complete object readback,
      unchanged original values, unqualified/excluded automation and cache
      cleanup. Root and independent review both pass all 15 publisher tests.
      Commit 374b252 is deployed to private Preview. The same delivery-only
      continuation completed successfully, installed the exact saved-display
      attachment and left the worker with no active phase or reserved calls.
      All 2,155 saved inputs and 78 call journals remain unchanged. The actual
      linked page returns five proposals tied to the exact saved snapshot.
      The deadline evidence request returns HTTP 200 and renders its exact
      quotation. An initial browser-check failure was a duplicate text locator,
      not a product source failure. Linked-page timings varied from 1.87 seconds
      to 42.41 seconds; consistent fast loading is not claimed from these runs.
      The final browser check passes: five linked proposals, the exact opened
      deadline quotation, original-filing signing evidence, and reload, with
      zero script errors or data writes. The recorded companion is independently
      reviewed and included in the normal test command. Its external package
      and live-response references are labelled as external evidence, not
      embedded replay inputs. Original, revised and audit-proposed values stay
      separate. The final coverage check finds all 26 active fact types:
      25 real recorded machine positives and the explicitly permitted
      lawyer-confirmed SecureWorks important event. Forest City and Constellation
      remain single-paragraph development examples. No record is promoted to
      legally accepted, whole-filing complete or automation-qualified by this
      fixture check. The complete active test run finished successfully.
      The private one-job delivery configuration is prepared and
      independently reviewed, with zero model calls allowed. It refuses to
      start while extraction or audit is incomplete. Its Preview selection is
      not yet enabled and no delivery job has been queued.
      The corrected recorded regression preserves all three exact evidence
      records and refuses changed prior evidence. Independent review is clear.
      The production reader reopened the partial draft and all three source
      passages without a model call. No reader blocker was found; extraction
      and source audit must still finish before the ordinary result is ready.
      The combined-source storage migration is installed on the private Preview
      database `ioszocoyphyxbgsugumg`, not the main database. The seven existing
      job rows and three saved-result attachments have unchanged fingerprints.
      The new request validator accepts a complete combined-source request and
      rejects a missing combined binding or schema. Browser-role execution
      remains refused and row-level security remains enabled. The database
      security check reports only the same 23 informational private-table
      notices, with no new finding. Application commit `db4eac3` is now live on
      Preview deployment `dpl_6ewxXMoWkNvLs91hVabVLbr4ALHq`. The stable alias
      serves the exact saved checklist and retains the existing Metsera and
      accepted SecureWorks results. Requests without authentication return 401.
      Constellation is the fifth distinct deal
      examined, including the unprocessed Envestnet lead; no sixth deal or
      50-deal expansion is authorised by this fixture work.
- [x] Replace the live L2, source-context and trust readers with one explicit
      `ReadScope`. Evidence clicks resolve immutable evidence-span identity and
      exact canonical-byte ranges.

Private reader replacement is implemented, independently reviewed and deployed.
The private Sale Process route now requires an authenticated saved job scope,
checks its exact transaction identity and uses the existing saved-result and
evidence readers. Draft rows load in bounded pages. Reviewed versions use only
their own saved facts and trust data. An unscoped private request no longer
loads the old deal data. The ordinary draft links to this page and the return
link preserves its job. Production behaviour remains unchanged pending cutover.
This completes the reader item for the private product, not production cutover.
The old production-only branch and legacy source endpoint are not used by the
private Sale Process page.

Live proof at commit `dd66b94`, private deployment
`dpl_HeD5YLd5Jy6r886SuQucJkGophuy`: Metsera returns 52 of 533 proposals on the
first page and 44 on the next; SecureWorks returns 48 of 510 and then 46.
Both exact source reads pass through the ordinary evidence client. Page data
contains no legacy deal object. A mismatched transaction returns 404, and an
unscoped private request asks for a saved analysis instead of reading old data.
No review decisions, accepted facts, source inputs or production pointers changed.

Implementation basis:

The advice and disclosed-interest implementation items are complete, not legally
accepted facts or automation qualification. The recorded September 30 SecureWorks
Morgan Stanley advice includes adviser, Board recipient, date, stated financing
assessment, meeting link and exact source. Its test recomputes the saved request
identity and pins the complete raw finding, including mutation refusals. The
existing SecureWorks directors-and-officers interest example preserves the source
characterisation and Board consideration without inventing a legal conflict.
Root checked its exact source and candidate against the saved 2.1 snapshot and
confirmed its clean recorded audit. Both fact groups use the common interfaces.
The phase remains open for the other listed work and source checks.

The new 2.0 fact definitions have passed independent review and 13 focused
tests. They add the remaining process, adviser, interest, projection-count and
source-reported calculation records without changing the frozen 1.0 profile.
Missing input remains incomplete. A premium needs both consideration and a
comparison price; mixed or unresolved units cannot produce a qualified result.
Express non-delivery cannot contain invented opinion-delivery fields. The exact
Metsera BofA and Goldman passages are development fixtures, not evaluation
evidence. Engine, review, provider and audit integration now pass independent
review. The explicit process output contract is 2.0 and audit output contract
is 1.3. The old profiles, output contracts and request identities are unchanged.
Saved local-runner tests prove source-order extraction, the exact new audit
profile, separate extraction and audit output metadata, and zero-call restart.
Empty candidate sets cannot bypass profile validation. Root reran 131 focused
checks successfully; the active offline suite passed 722 tests and type checking.
Fresh private Metsera and SecureWorks run folders retain their exact saved
source bundles and the explicit canonical 2.0 profile. Preparation made no
source fetch or model call. The first real Phase 2 Metsera call then completed,
producing two typed proposals from reading unit one under analysis run
`analysis-run:2e5d44a64fc16a9b5f30122d9278b91d8c60ca8f26ed91afd9719cab10f68f01`.
It paused cleanly at its one-call budget and reopened from saved state without
a model call. Neither proposal has been audited or accepted. All 95 source
requests passed the full-rendered extraction-size preflight. A separate stress
case exposed audit prompt overhead outside the old batch-size check. The repaired
planner and provider now share one exact prompt renderer. Independent review
confirmed deterministic splitting, single-target refusal and zero-call replay,
with unchanged legacy prompt identities. The saved 345-candidate preflight fits
in 16 batches, with a largest rendered prompt of 122,566 bytes under 131,072.
The new Metsera run has saved 22 source units and 83 proposals in 22 completed
live calls. The next call reached the 120-second limit without a final response.
Its failed record is preserved. Completed calls used 1,024,504 milliseconds,
846,627 reported input tokens, 149,504 cached input tokens and 30,503 output
tokens. SecureWorks saved its first 18 units and 66 proposals, then paused at
its explicit budget; its next bounded chunk is running. Dollar cost is not
reported by the CLI. These are development measurements, not accuracy scores.
Independent review of the first completed unit also found two recurring
patterns typed as singular events. The contact subject depends on antecedent
words outside its selected quotation. Literal field support alone cannot
express the recurring-pattern classification error; it must not be simulated
by falsely marking the expressly stated relative-time words unsupported.
The antecedent-support case is a containment regression. The approved next
audit version adds concept fit separately from literal field support, using
supported, unsupported or uncertain states with exact citations and a reason.
Old audits retain their identities and display concept fit as not checked.
No concept-fit result accepts a fact or changes the frozen extraction profile.
The local runner now accepts an explicit separate audit profile. Tests prove
that selecting another compatible audit leaves extraction and earlier audit
records unchanged. Status refuses incompatible selections even on partial
runs. A separately versioned journal retry path passed independent review: it names one
failed attempt, retains that record and creates a new linked attempt. Default
reopening still refuses hidden retries. Ten offline checks prove one-call
explicit retry, unchanged invocation and zero-call saved-response reopening.
The explicit ReadScope reader also passed independent review. A root check against
the real saved Metsera parent returns its three reviewed facts and three exact
evidence spans, without mixing in draft proposals. Earlier identity and
cross-candidate-evidence attacks are refused. The release lookup migration is
applied only to Preview project `ioszocoyphyxbgsugumg`. Local PostgreSQL tests
execute its install, restart, browser-role refusal, rollback and reinstall.
The live function uses caller privileges and an empty search path. Only the
server role can execute it. It returns the exact parent workspace; all three
existing workspace versions and state checksums are unchanged. The security
check reports only informational missing-policy notices on private tables,
including the intentionally server-only review table. The authenticated page
now has separate draft-run and reviewed-release views in the local verified
implementation. Drafts contain proposals only; the saved parent contains
three reviewed facts and shows partial coverage. Evidence requests retain
their exact selected scope, and changing views discards old loaded evidence.
Unknown or mixed query fields, scoped writes and a mismatched run snapshot are
refused. No scoped view serialises the calibration workspace. Local browser,
focused tests, the full active suite and type checks pass. The private Preview
package contains exactly three files totalling 35,256,178 bytes, with the exact
full snapshot but no raw CLI history. Preview deployment
`dpl_UsgsQYso2w5B6EpmY42qAQYnQGUf`, commit `2a2c01b`, now serves these views
at the stable authenticated Preview alias. The first deployment omitted the
non-secret source-directory setting and correctly refused source reads. The
replacement sets `STORYLINES_PROCESS_SOURCE_BUNDLE_DIR` to
`server-data/metsera-phase1c-process` for that deployment only. Root verified
matching page and API results, 345 draft proposals with no facts, three parent
facts with no proposals, exact scoped evidence and visible partial coverage.
Unauthenticated requests returned 401; mixed, duplicate and unknown scope or
evidence IDs were refused. All three Preview workspace versions and state
checksums stayed unchanged. Production remains on its prior deployment and
hostnames. Local browser navigation passed; a fresh live-browser check is
pending the optional task-local Vercel CLI upgrade. Live evidence reads are
correct but slow, about 14 seconds including CLI overhead. A read-only local
measurement attributes most processing time to full bundle verification;
safe reuse of verified bytes is being investigated without weakening changed
source refusal.
Concept-fit audit 2.1 is implemented separately from audit 2.0. Its output
contract is 1.4 and its saved issue version is 1.2. Unsupported or uncertain
classification stays distinct from literal field support. Malformed or
unproved classifications produce visible warnings. Exact prompt-size parity,
unknown-concept refusal, legacy not-checked display, saved-record preservation
and zero-call reopening pass. Root ran 758 active offline tests, followed by
the final narrow reader and CLI checks. The two private development runs now
explicitly select audit 2.1 for their eventual full audit. A separate one-batch
live probe against the preserved partial Metsera snapshot timed out after
300 seconds with no final response: 24 targets, eight source units and 130,003
prompt bytes. The failed journal remains unchanged. A separate six-target
development probe is running with four source units and 38,716 prompt bytes.
Its explicit smaller profile leaves the original profile and probe intact.
The six-target probe completed in one live call: 23,908 reported input tokens,
9,088 cached input tokens and 6,918 output tokens. Dollar cost and exact call
duration were not recorded by this probe. It returned four unsupported concept
classifications, one uncertain unknown concept and one supported signing
classification. Both first-unit recurring-event errors were caught. The
contact subject and expanded actor cite the preceding sentence as same-unit
context, separate from concept fit. All six findings passed format and exact
quotation checks. Root cold replay made zero live calls and preserved the
saved output and journal bytes. The exact recorded response and source batch
are now a development regression fixture, not qualification evidence.
Future private chunks explicitly select the separate six-candidate audit
configuration and a recorded 300-second call limit; the earlier profile files
and completed or failed calls remain intact. Neither probe claims a completed
audit or changes a review state. The explicit
Metsera extraction retry succeeded in 137,071 milliseconds and saved unit 23.
Its original and retry journal entries have the same request and invocation.
Root reopened the successful response with zero live calls, identical output
and both journal files unchanged. The next extraction chunks are running.
SecureWorks subsequently stopped at 57 completed units because the next saved
response cited a context evidence ID that the current engine refused. The
preceding source unit ended mid-sentence and supplied its exact evidence as an
unresolved reference. The validator admitted candidate evidence but omitted
that supplied reference path. The narrow repair admits only exact verified
unresolved-reference evidence actually delivered in the request. Five tests
cover the continuation and refusal of future, unknown, omitted, unverified or
altered evidence. Root independently replayed a copy from 57 to 58 completed
units with zero provider requests. All five earlier snapshots, 62 model
records, source bytes, profile files and journal bytes were preserved. The
original store remained unchanged during this check. Working-run recovery
continues from the retained response, not a new model call.

Metsera has saved 85 of 95 source units. The next retained response failed a
prior-context field-support check correctly: it used a CONTEXT_ONLY unresolved
reference as factual evidence. The delivered context held 49 unresolved
references and zero candidates, omitting all nine immediately preceding
candidates. The source continues a prior sentence, but the selected packet
withheld the exact factual support. The next explicit context version must
prioritise immediately preceding-unit items before the older unresolved
backlog and state that CONTEXT_ONLY evidence cannot support a value field.
The old selector, profile, request and invalid response remain unchanged.
SecureWorks has saved all 121 source units and 325 proposals. Its second
relationship-check response was retained but rejected with
RECONCILIATION_SUPPORT_INVALID. The resulting partial snapshot is
`analysis-snapshot:a3c1c8fe6b681c0fd4c26957dbfc289497487a595d7eefd90b86e55aa677991d`.
No new call is authorised merely to replace that response. Neither partial run
is treated as complete, and no failed response is silently corrected or retried.
The smaller concept-fit configuration also passes a no-call batch preflight
on both prior saved drafts: 152 Metsera candidates fit in 32 batches, largest
rendered prompt 61,395 bytes; 151 SecureWorks candidates fit in 28 batches,
largest 50,509 bytes. These are partial-snapshot planning checks, not completed
audits or semantic qualification.

Astra's read-only architecture review found that repeated context accounts
for about 63 percent of request JSON in the measured prefixes. The Phase 2
profile adds about 28 KB of fixed instructions per call. Completed-call time
tracks output tokens much more closely than input size in these observations.
This is not a causal speed claim. The next controlled comparison uses one
common adapter for one or four consecutive paragraphs, identical preceding
source context, references, validators and later checks. Offline preparation
is authorised first, then a bounded engineering smoke test before the full
paired development comparison. Old pilot results remain inconclusive and are
not relabelled as the new control.
The first compatible-CLI engineering smoke made four serial and two grouped
calls. Serial processing accepted three units, then refused an extra top-level
output field on unit four. Grouped processing accepted eight units. For the
first four units, grouped wall time was 206,018 milliseconds against 195,317
for the four serial responses, with 21,346 versus 89,927 input tokens. This is
not a valid accuracy winner or a complete eight-unit speed comparison. All six
responses cold-replayed with zero transport calls and unchanged saved bytes.
A new explicit output-contract revision separates instruction metadata from
the allowed output shape. It keeps the strict validator and all substantive
rules unchanged, then repeats the bounded smoke under fresh identities.
The revised smoke completed both eight-unit arms without failure: eight
serial calls and two grouped calls. Serial took 473,047 milliseconds with
200,753 input and 14,459 output tokens. Grouped took 445,308 milliseconds with
47,773 input and 14,547 output tokens. Grouping reduced elapsed time by about
5.9 percent and input tokens by about 76.2 percent in this one development
sample. Dollar cost is unknown. All ten responses cold-replayed without a
transport call; prior records remained unchanged. Both arms omitted a
non-binding qualifier from structured values while retaining the quotation.
Grouped also filled an undisclosed advice-substance field with a generic
unknown statement, making its completeness flag misleading. These are shared
audit cases, not a demonstrated accuracy winner. The separately requested
relationship-second-pass comparison is now in offline preparation; its
comparison must include both passes' time and token usage.
Full extraction and product verification remain in progress.
None of the Phase 2 fact-group completion boxes is yet claimed.

The 2026-09-06 restart check reproduced Metsera's same saved field-support
failure through the current analysis interface with zero provider calls. Its
85 completed units, original store bytes and partial snapshot stayed unchanged.
There is no existing validated tail-import path. The manager therefore started
a separate 2.1 development run on the already verified 120-unit, five-range
source bundle, with four model calls permitted initially. It uses a private
code copy of commit `8bab3a9`, Astra at medium reasoning and a 180-second limit
per call. The old 2.0 source, requests and responses are not reused as if they
belonged to the changed profile and source scope. The first four units completed
in four calls and paused at the limit. A subsequent sixteen-call allowance
completed two more units, then stopped before the seventh call because the
complete request was 98,684 bytes against a 98,304-byte limit. Root reproduced
that exact failure with zero provider calls and unchanged original bytes. The
request-size planner must account for the profile, source, context checkpoint
and other fields together. Six received responses and all executed request
identities must be preserved. No source fetch or review write occurred.

The complete-request planner now fits the same request that the provider
receives, including the prompt and request identity. It retains the existing
context selection order and shows any required omitted context explicitly.
Only a provably oversized, unused next checkpoint can be replaced. Any bound
model record prevents replacement, and the original and replacement identities
are retained in an immutable recovery record. Completed requests do not change.
Independent review passed 25 relevant checks; the implementer passed 54 focused
checks, type checking and lint. Root's copied real-run proof made zero model
calls and fitted the seventh request to 98,063 bytes under 98,304. The original
store, six completed requests and their checkpoints remained unchanged.

Root then applied the same recovery to the original Metsera run with provider
calls forbidden. All earlier responses, snapshots and completed checkpoints
remained unchanged. The next sixteen real calls completed sixteen more units,
reaching 22 of 120 with a clean pause and no failed response. Its saved snapshot
is `analysis-snapshot:1f7afb890dd5e9c0ab91946bd65b12f83f9f43b9cf250f3074d79b50fe58834c`.
This proves the repaired request can progress, not that its facts are correct.

The same saved Metsera run has now reached 70 of 120 units and paused cleanly.
Its latest snapshot is
`analysis-snapshot:84de262ae3224d01e532b7de88e87c49b19b1448390177c7f1531c5690aee16b`.
Request size now fits, but this is not proof of complete context delivery.
The saved context first omitted a required item at checkpoint 23; checkpoint
54 omitted 44 and checkpoint 66 omitted 69. The selector treats unresolved
references from the entire processed prefix as required, alongside the current
paragraph and immediately preceding unit. The manager is checking which omitted
items matter to the next passage. Existing requests, responses and checkpoints
remain unchanged.

That inspection confirms all immediately preceding items are present at
checkpoints 23, 54, 66 and 69. These units have no earlier fragment in the same
paragraph. The omitted items are older unresolved references, all retained in
the saved results. A zero-call experiment retained all 106 references for the
later relationship check. Redefining only local continuation items as required
changed the delivery label but selected exactly the same context. The manager
did not adopt that label-only change or alter an executed request. The original
development run continues under a further sixteen-call allowance, retaining its
context limitation. This does not prove that omitted distant context is irrelevant
to meaning or qualify the extraction.

The SecureWorks restart check also reproduced its saved failure with zero
provider calls and unchanged original bytes. The narrow repair now extends
existing invalid-group isolation to process output versions 2.0 and 2.1.
Independent review confirmed unchanged candidate, value and evidence checks.
The focused regression passed 10 checks after first failing; 45 neighbouring
checks passed. A wider test run stopped at 303 of 305 checks: the real-child
termination and package-creation timing checks failed under load. Their two
test files passed all 19 checks when run separately. This is not a clean full
suite claim.

Root then backed up the original SecureWorks store and recovered its saved
response through the ordinary local runner, with provider calls forbidden.
The run now has two of sixteen relationship batches processed. Three valid
clarifications were retained; eight invalid suggestions remain unresolved.
All 325 original candidates, earlier snapshots and model records remained
unchanged. The new partial snapshot is
`analysis-snapshot:b4c657306f7383cd0cb8933c01abd07283b2914b9a3d2d24b81a189717dbe8f6`.
The next batch is a clean pause, not a failed response awaiting a silent retry.

The next four real requests completed and advanced SecureWorks to six of
sixteen relationship batches. The saved snapshot is
`analysis-snapshot:f6c02da7108ca247ce5935c4beec5a4f0d510d13924c811f3d711a7708367454`.
It retains all 325 original candidates, adds fifteen clarification revisions
and four unapplied issues, and records twenty resolved and 105 unresolved
references. Planned or supplied batches are not counted as completed work.
The run paused cleanly. The manager then permitted the ten remaining
relationship calls on the same saved profile and frozen code, with no retry
of earlier calls. Source meaning and the full source audit remain unchecked.

All ten remaining relationship calls completed. SecureWorks now has all 121
source units and all sixteen relationship batches processed, with the same
325 original candidates. It records 48 resolved and 77 unresolved references,
378 revisions and 32 unapplied relationship issues. Its ready analysis snapshot
is `analysis-snapshot:caad9262a3488c8de3f25e207451f40ee67769a30c844d602cb7b03a536c76a6`.
Ready here means extraction has finished, not reviewed or publishable facts.
The saved seventeen-batch audit of original candidate proposals has started
under a six-call allowance. It does not prove complete disclosure coverage.

Its first request timed out after 300 seconds, with no final response and no
completed audit batch. The failure journal is preserved. That request contained
26 candidates and 88,324 request bytes. The manager selected the separately
saved six-candidate audit profile, preserving the same audit rules and source
windows, with a distinct audit identity. Its 59-batch plan covers the original
325 proposals; the first smaller batch completed. Neither audit replaces the
ready extraction snapshot, and no received response was silently retried.

The smaller audit has now completed 12 of 59 batches and paused cleanly.
Source inspection of the first six confirms that some original proposals
incorrectly turn recurring contact into a single event or combine separate
events. These are factual issues to resolve, not successful qualification.
Inspection of batches seven through twelve found that the audit correctly
refused several combined events, but inconsistently supported two Board-only
discussions as contacts while marking a similar discussion uncertain. The
saved concept definition does not expressly resolve internal deliberations.
This is a semantic rule gap, not a malformed-response failure. The
original findings and audit verdicts remain unchanged. The inconsistency needs
a source-backed development check before any automation claim. The next six
audit calls use the same saved smaller profile, without retrying prior responses.

Source inspection found a gap in the five-range selection: SecureWorks'
disclosed 28 percent premium is in the Board's reasons after the Background.
The manager has authorised an explicit 1.2 source-selection profile that adds
the Board recommendation and reasons for both deals. The 1.1 defaults, saved
bundles and running inputs must remain unchanged. The new profile must pass
source-boundary and cold-reopen checks before a new full-scope run starts.

The explicit 1.2 selection is now verified locally. It includes 229 Metsera
units and 312 SecureWorks units across six ranges each. The implementation's
thirty focused checks pass; a separate five-check run verifies the new version
selection and persisted bundle binding. Root independently confirmed exact
1.1 profile equality with the committed definitions, read both added ranges'
boundaries, checked the reduced exclusions' byte hashes, and prepared and cold
reopened both new bundles with zero model or network calls. The verified bundle
identities are `local-source-bundle:7da3075b8d12a45863e5e2d59393ce2d0998fbf347202afe434b63f7de659d6f`
for Metsera and `local-source-bundle:af69050bd28f8a24b98709793c58579e53aa22266837245e8130fe4335910fb5`
for SecureWorks. This expands disclosed source scope, not factual acceptance or
automation qualification. Existing running inputs and ordinary default source
selection remain unchanged.

The expanded SecureWorks development run has now processed 20 of 312 units
and paused cleanly. Its snapshot is
`analysis-snapshot:95cb7db09c05524738a96b1f6617eaa4710fd580208a011f6f3b90ed8312d619`.
Inspection of its first four units found remaining recurring-contact and
disclosed-advice errors. More processed text is not counted as a completed fact
group until the meaning and evidence checks pass. This run remains separate from
the earlier 121-unit extraction and its 59-batch source audit.

The next saved Metsera pause reached 86 of 120 units, snapshot
`analysis-snapshot:db1006693132a1d388f1fb91707fab19eaddde62fdc4819836f411f02c6ccbb8`.
The expanded SecureWorks run reached 36 of 312, snapshot
`analysis-snapshot:d18b5e1cd980f2fe9197e488652522b723f7ad1322395056e3a99ef3277bd486`.
The original SecureWorks audit reached eighteen of 59 batches. All three
paused cleanly and now continue from those exact saved states under separate
sixteen-call allowances. These counts are processing progress, not accepted facts.

The following clean pauses reached 118 of 120 Metsera units, snapshot
`analysis-snapshot:50c8d34d18fdc2bb38927410582006e88dc7ea8f010de02ef2bd83fb34914cc8`,
and 84 of 312 expanded SecureWorks units, snapshot
`analysis-snapshot:4609103955147f7075526c562f122b6a180f7a247c1172f79913352056be716f`.
Both continue from those exact saved states with sixteen more calls each.
The original SecureWorks source audit has completed 28 of 59 batches and its
next request is running. No completed request was repeated.

Metsera has now completed all 120 selected source units and fourteen of its
27 relationship-check batches. It paused cleanly at snapshot
`analysis-snapshot:994c791fadc5c511d7b304dfb246035f93175b97b9a37c26c7049ebb00d1e6f1`.
The original SecureWorks source audit reached 34 of 59 batches and paused
cleanly. Both continue from their saved work under separate sixteen-call
allowances. Source reading is complete for this Metsera input, but relationship
checks and source review are not. The expanded SecureWorks run also continues.

Metsera has since completed all 27 relationship checks. Its ready extraction
snapshot is
`analysis-snapshot:91ac1ca117e72130667d55544a2698bd36c221064c950fd9de5cf3e7dd3f0d4b`.
The first larger source-audit request timed out with no final response and zero
of 21 batches completed. Its exact request and failed journal remain saved.
A separately identified six-candidate configuration has completed its first
five of 81 batches and continues. It does not retry the failed request or
change the completed extraction. The expanded SecureWorks run reached 164
of 312 source units, snapshot
`analysis-snapshot:d7e9100ee3a7cca59f9363a4ffc29b258b740bca842decb9d3f545e266b3d6dd`,
then resumed with sixteen more calls permitted. These are development results,
not accepted facts or completed fact-group checks.

Root checked SecureWorks original-audit batches 29 through 44 against saved
source. Draft financing documents remain distinct from executed agreements.
Three disclosed financing meetings must not become one arbitrary attendance
event: a saved repair selects October 9 from an October 1, 4 and 9 passage.
That repair remains unapplied, despite passing structural validation. The
October 14 offer has a different effect for each shareholder group: Dell's
price rises from $7.50 to $8.25, while other holders' price falls from $9.00
to $8.25. The saved audit proposes that mixed-change description. It is not
applied. The later adviser discussion reports an increase from $7.50, which
must retain its attribution rather than erase the earlier differing prices.
Missing meeting links, uncertain multi-contact records and invalid citation
identities remain visible issues, not accepted corrections.

The expanded SecureWorks run has since reached 212 of 312 source units at
snapshot
`analysis-snapshot:25826fc343304cccad2d6f73355b55f820105396873b86794febfc6aee1acac2`.
Its next sixteen-call chunk continues from that clean pause. The original
SecureWorks audit completed 50 of 59 batches and now continues with its nine
remaining calls. Neither continuation repeats a completed request.

The expanded SecureWorks run subsequently stopped at 257 of 312 completed
units, snapshot
`analysis-snapshot:d7e32567e1160bb0a8ce9e586c99493054063621f8874c528323f481562a85b3`.
The next received response failed the existing adviser-opinion value validator.
Its exact output remains saved for zero-call diagnosis. No retry or change to
the saved proposal is authorised by this observation. The original smaller
SecureWorks audit is separately running its final, ninth continuation call.

That smaller SecureWorks audit has now completed all 59 batches, covering
325 original proposals once each. Its ready audit is
`candidate-source-audit:4391aa3084a5f9d9fa7fe36b9719223783f59ebc07c79eeb33ce4b0a72b6ad58`.
Root read the final 26 proposed values, five repairs and sixteen complete
request-source passages. The two fairness-opinion records retain their
different shareholder exclusions, qualifications and later written
confirmation without an invented written date. Introductions remain uncertain
as one contact. Three attendance repairs and the page-break decision repair
retain field-support errors; the management attendance repair is valid but
unapplied. The page-break decision and its continuation also describe the
same determination in two proposals. The source audit checks individual
proposals, not cross-proposal duplication. Neither completion nor exact
quotation matching qualifies these findings for automatic publication.

The original SecureWorks result now passes the existing private package
builder and saved product reader locally. The three-file package retains the
exact ready snapshot and selected audit, with 325 proposals, zero facts and
256 evidence records. An evidence read preserves the selected draft scope and
exact quotation. No model call, source fetch, online installation or review
write occurred. This proves the saved result can enter the product reader,
not that the expanded fact groups or browser flow are complete.

The expanded run's opinion refusal is reproduced from the retained response.
Independent source review identifies an opinion-scope limitation, not an
absence of the delivered fairness opinion. Removing the relative-time field
would pass the old shape check without fixing that meaning. The authorised
recovery therefore preserves the invalid row as an explicit exclusion, not a
corrected candidate. Only a well-formed known-concept row with the exact
profile-value error and an exact unique quotation can use this containment.
Envelope, provenance, quotation and same-unit dependency ambiguity remain
fatal. The other independently valid rows retain their exact identities.
The excluded row, original index, error, source, model and profile are saved
in the existing unit result and snapshot. No candidate or occurrence is minted
for it. Source processing may complete, but semantic coverage stays partial
and the ordinary draft shows the exclusion, raw value and evidence without
review controls. Its source-audit coverage must state that the excluded row
was not audited. No profile, model request, raw response or older snapshot is
rewritten. Prove copied zero-call recovery and visible scoped evidence before
resuming the original expanded run.

The first complete test run exposed a malformed reference being contained as
an excluded value. The actual copied response exposed a second defect: the
partition was incorrectly limited to profiles with the optional same-unit
anchor setting. Both repairs are independently cleared. Structural field and
reference failures remain fatal; only valid field shapes with the specified
cross-field error are contained. The unmodified saved 2.1 profile now works.
The actual copy advances from 257 to 258 units without a provider call,
preserving the five survivor identities and retaining the index-three row as
an exclusion with partial semantic coverage. Earlier results, snapshots and
model records are unchanged. The required product read then reveals an older
defect: the original snapshot already contains 400 occurrence rows but only
398 distinct occurrence IDs. The new copy has 405 rows and 403 distinct IDs.
The reader correctly refuses this invalid structure. Diagnose those exact
duplicate rows before any repair; do not relax identity uniqueness or change
historical snapshots. The original expanded run remains paused.
The duplicates are byte-identical occurrence rows with distinct candidate
revisions under the existing identity rule. Snapshot assembly now retains one
row per identical occurrence ID while preserving every candidate and revision
in order. A divergent row with the same ID remains fatal. The realistic
two-pattern regression first failed at four occurrence rows instead of two;
it now passes, including reversed proposal order. Historical snapshots are
not rewritten. Independent review clears the repair. The copied saved-data
reader and browser proof remain required before the original run resumes.
The actual copied result now passes both. It contains 258 completed units,
405 proposals, one exclusion, unique occurrence rows and all candidate
revisions. Root loaded the production component against the copied read-only
store in a temporary local browser page. The exact exclusion quotation opens
through its evidence API; the screen states partial semantic coverage and no
later audit of the excluded row. There are no review controls for that row.
No page error or framework error screen remains. The temporary page needed
export and module-loading corrections, which did not change product code or
saved data. The original expanded run may now continue within its next
sixteen-call bound using the independently cleared runtime.

That continuation reached 264 of 312 units, with 426 candidates and one
exclusion. Seven of the sixteen authorised calls were used before the next
received response was refused. The native process exited successfully and
ended with one matching final message and an explicit completed turn, after
four intermediate reconnect notices. An isolated zero-call validation of that
response advances to 265 units. The original run and failed record are intact.
The parser currently treats any reconnect notice as a terminal failure. Its
narrow repair must recognise only the exact ordered recovered-timeout sequence,
retain every existing final-message, tool, usage and failure check, and append
a new parser-version validation without rewriting the prior refusal or raw
response. Prove both real streams on copies before original recovery.

The parser repair now passes independent code review and 94 guarded provider
and journal tests. Root also parsed both original saved streams without
changing either file. Recovered reconnect notices still require one matching
saved final response, even through the legacy parser option. The old refused
validation remains intact. Public-provider replay on isolated copies and
explicit audit recovery remain to be verified before either original resumes.
The subsequent copied public-provider check advances SecureWorks from 264 to
265 units and 426 to 428 candidates with zero transport calls. Root verified
all 264 prior unit results, all 282 prior model records and all 264 other native
journal files unchanged. The selected journal retains its exact response and
old refusal, with one new parser acceptance. The copy adds the recovered model
record and the next-call pause record. A cold provider repeat changes no saved
bytes. The original remains at 264 units; the helper's synthetic replay timing
must not be carried into an original recovery record.
Root then applied the same recovery to the original SecureWorks run using the
independently verified parser-only runtime and a transport function that cannot
make a model call. It reached 265 of 312 units and 428 candidates. The recovered
model records the actual 23-millisecond replay interval, not the synthetic copy
timing. All prior 282 model records, prior 264 unit results and 265 other files
remain exact. The old refused parser validation and raw native response remain
intact. Two records were appended: the recovered response and the deliberate
pause before the next request. Private backups are retained at
`/tmp/ds-secureworks-original-recovery.QWQWyA`. No new model call was used.
The remaining nine calls in the earlier sixteen-call bound then completed
successfully, reaching 274 of 312 units, 452 candidates and one exclusion.
There was no replay or unexpected failure. All prior unit results, model
records, snapshots and native responses remained unchanged. The run paused
before the next call with snapshot
`analysis-snapshot:c4e714b7d28019ee74fd2ce564bda341e44e43907a496ce0b147aa00880004cc`.

Root checked the next 24 proposals from units 265-273 against their complete
saved passages. Piper Sandler's assumptions remain assumptions, not findings
that the merger conditions were satisfied or approvals obtained. The reported
advice retains no invented substance. The two statements that no opinion was
expressed remain limited to forecasts and liquidation value respectively;
they do not mean that no merger fairness opinion was delivered. Their concept
classification still needs the later source audit. Both structural-only units
produce no proposals. Mechanical checks recomputed all candidate and evidence
identities and exact quotation bytes for these nine units without a mismatch.
These remain development proposals, not lawyer acceptance or qualification.
The next original continuation is limited to sixteen calls, starting at 274,
using the same frozen parser-only runtime and source/profile identities.
That continuation completed all sixteen calls with no replay, reaching 290 of
312 units, 486 proposals and one exclusion. Its clean-pause snapshot is
`analysis-snapshot:4eb88ce352418945b16242cafbf4c651d954af4a81648df4c3ba4f77b8c8d230`.
All prior unit results, model records, snapshots, native responses and the
source bundle remained exact. The next continuation keeps those identities
and is limited to sixteen further calls, from 290 to at most 306 units.
Those sixteen calls completed without replay, reaching 306 of 312 units,
504 proposals and one exclusion. Snapshot:
`analysis-snapshot:92f0a9f1e7b7179eb70210d5341953b45326efee0941f589ddc00b987289f008`.
The same prior-record and source-byte checks pass. A separate six-call bound
now covers the remaining source units only. Reading completion does not
complete relationship checking, source audit or human review.
That six-call continuation finished successfully with no replay: all 312
source units are read, with 510 proposals and one exclusion. Snapshot:
`analysis-snapshot:5293ff8e6a059ef9e45216698c90c0da7f357c8d024687f5f39d87f2dc380fc4`.
All prior unit results, model records, snapshots, native responses and source
bytes remain exact. The run paused before its first relationship-check call;
47 relationship batches remain. The next continuation is limited to eight
such calls under the same frozen runtime, source and profile identities.
Root read the six final proposals against their complete source paragraphs.
The cash formula retains unvested director awards and tax withholdings;
severance remains conditional on a qualifying termination. The named officers
retain the fiscal-year qualification. The statement that Michael Dell and
Kyle Paster receive no director compensation still needs concept-fit checking:
an absence of compensation is not itself a positive interest. All proposals
remain development output, not lawyer acceptance or qualification.
The first expanded-run relationship result proposes linking the collective
"Initial IOIs" to only the Initial Party A IOI. Root checked the complete
heading: it expressly identifies four counterparties. One supported member
does not establish the complete four-member group. This proposed revision
remains in the review queue; the resolver's completed-reference count is not
proof of complete semantic resolution. The following checked links preserve
Party A's stated readiness to sign separately from actual signing, and link
Party D's data-room access to its Second Revised IOI without inventing a date.
Root independently traced the four initial bid paragraphs in source order:
Party B, Party A, Party C and Thoma Bravo/Sophos. The first relationship
request's evidence index and work items contain the Initial Party A candidate
and evidence, but omit the other three initial candidates and their evidence.
This is a demonstrated context-delivery limitation for the architecture
comparison. The completed reading run and saved relationship response stay
unchanged; an incomplete member list is not presented as a complete group.
The first eight relationship calls completed and paused cleanly, preserving
all earlier records and all 510 original proposals. Snapshot:
`analysis-snapshot:6ebd5a9fce81c317f7d850492413d7cc4dc251971b752f3f5c7a0a3b1adb3b14`.
The next continuation permits eight further relationship calls, from eight
to at most sixteen of 47. It also checks that all previously completed
relationship results and the 47-batch plan remain exact.
That continuation finished ten of 47 relationship batches, then preserved
another received response refused by parser 1.1. The native command exited
successfully with a final response after two DNS reconnect notices. These
notices are outside the parser's timeout-only allowance. Its exact attempt is
`codex-cli-attempt:a394f9d07380d54d92c1848b73598f4fa715ac443cb8fc75bb990ec8d2f714aa`.
The saved partial snapshot is
`analysis-snapshot:9de94b7e06275e355bcf7d3c4f9bf33f7e42320a4a77ad53d1801f00176072b4`.
All earlier preservation assertions pass. Do not repeat the model request;
prepare an isolated zero-call parser check while the accepted ordinary
recovery package remains frozen.
The isolated parser 1.2 check accepts the exact saved DNS reconnect sequence
and matching final answer with no model call, while default 1.1 still refuses
it. The default version and ordinary recovery transition remain unchanged.
Root found that the new built-in parser lookup also accepted inherited object
property names as version labels. Repair that lookup and prove refusal before
transport before using 1.2 on the original SecureWorks run. The prototype and
its copied journal do not change the original failed response or analysis.

The original SecureWorks received response is now recovered once through the
explicit parser-1.2 path, with no new model call. It advances relationship
checking from ten to eleven of 47. The old native response and parser refusal,
347 earlier model records, 26 earlier snapshots and original file inventory
are preserved. The recovered model records the actual 29-millisecond replay.
The execution wrapper's final assertion expected one runner request, but the
runner correctly counted zero because it consumed the model already replayed
by the wrapper. A separate read-only preservation check passed; recovery was
not repeated. The remaining five calls in the earlier eight-call allowance
then completed, reaching sixteen of 47 relationship batches. Exactly five new
native journals were added, all prior records remained exact, and the run
paused before a sixth call. These are development results, not factual
acceptance or completed relationship checking.

Root compared all 21 original proposals from zero-based SecureWorks units
258-263 with their complete saved passages. The fee proposal preserves the
approximately $7.5 million total, approximately $1 million earned following
opinion delivery and the contingent remainder. Separate prior-service fee
ranges retain their clients and two-year period. Lending, possible investment
positions and possible future services retain their stated conditions rather
than becoming completed engagements. The absence-of-prior-services proposal
`candidate:34473d47464b391a2cb89ecfc1a40cc401be576812bd80997ed926184d532ceb`
still needs concept-fit checking: its words match the source, but an absence
of services is not itself a positive interest. The Morgan Stanley internal
committee decision remains attributed to that committee, not the Company
Board. These are development checks, not lawyer acceptance or qualification.
The same range contains a standalone page number and table-of-contents marker.
Their two completed requests produced no proposals but reported 89,798 input
tokens, including 2,688 cached input tokens, and 28,523 milliseconds combined.
Keep this measured overhead for the architecture comparison. Do not change
the source units or profile identity of the running experiment to remove it.
Two later structural-only units, 269 and 270, also produced no proposals.
Their saved records report 90,184 input tokens, including 18,176 cached input
tokens, 58 output tokens and 12,565 milliseconds combined. Root verified these
figures directly. Neither marker is a substantive passage.
Across the first 306 completed units, root independently counted 129 with
only empty text after removing zero-width markers, a bullet, digits, or the
exact table-of-contents label: 41 empty, 42 bullets, 23 page markers and 23
table-of-contents labels. These produced zero proposals. Their completed model
records report 5,755,811 input tokens, including 1,110,272 cached input tokens,
3,741 output tokens and 865,535 milliseconds combined. Monetary cost remains
unavailable, not zero. This is a measured input-processing inefficiency for
the architecture comparison, not authority to change the current frozen run.
After all 312 units completed, root independently verified the final count:
132 format-only units, comprising 43 empty units, 43 bullets, 23 page markers
and 23 table-of-contents labels. They produced no proposals. Their completed
producer records report 5,891,203 input tokens, including 1,131,136 cached
input tokens, 3,828 output tokens and 886,734 milliseconds. Cost remains
unavailable. The source preparation of this completed reading run is unchanged.

The globally network-blocked full suite then exposed a compatibility defect:
the structural check incorrectly required an optional proposal label. Root
reproduced it through the public analysis interface and restored only the
schema's explicit optional-field rule. Omitted, null and string labels retain
their exact raw values; missing required fields and unknown keys still fail.
The ten previously failing reconciliation tests pass. Root corrected two
delegated test weaknesses: retaining the omitted-label case, and matching
field provenance so invalid values reach the actual structural validator.
Independent review clears the production repair. A further full-suite failure
showed that the structural check also rejected the existing wrong-concept
reference behaviour. That reference must remain unresolved, not become a
link. Root restored that compatibility and verified all three saved profile
versions, while malformed reference shapes remain fatal. The complete active
suite now passes with the network guard enabled for every group: 1,632 tests,
zero failures and zero skips. These checks do not qualify any fact group.
The clean deployment copy also passes: 1,611 checks passed, 21 existing
source-fixture checks skipped and none failed. Those same checks ran in the
working-tree suite above. The clean copy excludes every original user-owned
change and all local worker records; its type check passes.

Metsera's smaller audit subsequently stopped after ten of 81 batches. The
retained native record proves a 300,044-millisecond timeout, SIGTERM and no
final response. Its 58,661-byte rendered request contained six targets and
seven source units. There is no received answer to recover offline.
The failed attempt remains
`codex-cli-attempt:4acbe72ca66c03bc14db28cdce327e3acc4cba3050d5fa338774897e380b66c6`.
The existing journal supports explicit linked retries, but the audit runner
stops at its earlier FAILED record. A bounded recovery extension is authorised:
bind the exact failed run, version, batch, request, model record and native
attempt; retain those records and completed batches; record an immutable
recovery entry before permitting one explicitly linked retry. Pending or
uncertain transport, conflicting claims, changed source/profile/request and
unknown lineage must remain refused. Resume must select only the authorised
retry lineage, never the first failed row or an arbitrary later response.
First prove this on a copied store with zero real model calls. A live recovery
still requires the manager's exact one-call dispatch after independent review.

Independent review of that recovery extension found four defects: a second
failed batch could invalidate earlier recovery history; a zero call allowance
or pause could be ignored; the existing extraction retry could be misrouted;
and an exact completed retry could fail or accept an unrelated attempt. The
manager repaired these through the existing runner and append-only store.
A further regression reproduced cancellation during the asynchronous pause
check and now prevents reservation or transport. Twenty focused recovery,
journal and local-runner checks pass, with lint. A fresh copy of the actual
Metsera run advances from ten to eleven of 81 audit batches using one synthetic
offline response. Repeating the exact recovery writes nothing and makes no
further call. All 163 original files, the ten earlier audit outputs and all
earlier model records remain unchanged. The frozen repair awaits independent
review. No live retry has been dispatched.

The next independent review reproduced two simultaneous cold recovery callers
creating two completed model records for one received response. The manager's
repair saves the model record and completed recovery update in one atomic
store operation. A competing caller validates the exact saved completion and
does not write another record. Two-worker regressions cover a final batch and
a batch with more work remaining. Collision and stale-version failures leave
both the run and model history unchanged. The copied actual Metsera check
again advances ten to eleven of 81 with one synthetic response, no real model
call and all 163 original files unchanged. Exact reopening writes nothing.
Independent review cleared the frozen repair after 27 recovery, store and
runner checks, eight CLI-profile checks, lint and type checking. The manager
dispatched exactly one linked live retry from a frozen runtime. It keeps the
same failed request, profile, native model and sign-in identity, with a
600-second timeout and one-call ceiling. The original failed attempt and ten
completed batches remain protected. The retry completed successfully in one
live call, advancing the audit to eleven of 81 batches. Its separate native
attempt is
`codex-cli-attempt:51ec64168cccb74c87aaef264b68acfc8d27bff81241680432669a1b89834e7e`.
The extraction file, source bundle, earlier response files, ten prior outputs
and earlier model records are unchanged. Root and the independent reader
checked the six target values against all seven supplied passages. Both
calculation proposals use UPFRONT timing, but the cited passages state base
consideration without expressly stating payment timing. The received audit
cites those passages as support and does not flag either timing field. This
is a retained development support question, not qualified automation or a
lawyer decision. Maximum value, contingent milestones, unspecified payment
mix, tentative exclusivity and source-attributed positions must stay distinct.
The two complete timing proposals, received audit findings and seven source
units are now retained in a development-only recorded test. Root verifies
exact equality with the saved request and findings. Two guarded tests preserve
the request and candidate identities, source bytes and model observations.
They do not assert that the timing classification is legally correct. The
next ordinary audit continuation is limited to eight calls from eleven of 81,
with the same source, profile and native model identity, and no retry argument.
That continuation completed successfully: eight actual calls, no replay,
eleven to nineteen of 81 audit batches, no failure and no outstanding claim.
All eleven earlier outputs, model records, native response bytes, extraction
file, source bundle and audit profile remain unchanged.
The next eight calls also completed, reaching twenty-seven of 81 batches with
all nineteen earlier batch outputs and prior model and source bytes unchanged.
The following bounded continuation stopped on its first call and did not
advance the count. Its retained native response has the same recovered
reconnect pattern as SecureWorks, a successful exit and a matching final
message followed by a completed turn. Pure offline derivation accepts all six
saved findings. The original failed audit record remains intact. Recovery must
append a linked revalidation of that exact received response with zero new
transport calls, not use the existing timeout-retry path to buy another answer.

The copied public-runner proof now advances the same Metsera audit from 27 to
28 of 81 batches with zero transport calls. Root independently compared the
copy with the original: all 30 model records across the store and all prior
batch outputs remain exact. The copy adds one completed record, six findings
and no proposals. The native response and old parser refusal remain exact,
with one new parser acceptance. The replay records its actual 12-millisecond
interval. The original audit and selected attempt still have hashes
`db49c2cc87d9fa060b9d87f071070a82d05efef7291f9d3695e3c182cf4ffade`
and `677fc1b58282e7f197ff340697a03754a2094e0a30223870237b4728cfd68ec5`.
The targeted provider, journal, audit-recovery and local-runner set passes
135 guarded checks. Separate competing-writer and changed-response checks
remain under review before original recovery. No original audit was changed.
Root then passed two isolated checks for independent competing stores and a
changed response after reservation. The implementer's expanded recovery file
also checks a re-signed response mutation and a real stale-version conflict.
Root applied the original recovery from a separate frozen runtime. It reached
28 of 81 batches with six findings, no proposals and zero new model calls.
All 30 prior model records and 179 other files remain exact. The new model is
`candidate-source-audit-model-run:635a9ee382b198688e91c9f867cb75d26fb3b889d019af7dbc708686577e9b4b`.
Its actual replay interval was 38 milliseconds. The exact cold repeat changes
nothing. Private pre-recovery backups remain at
`/tmp/ds-audit-revalidation-root.3Hm69N/backup`. The original response and old
parser refusal remain intact, with the new parser acceptance appended.
The next ordinary audit continuation starts at 28 and is limited to eight
calls. It keeps the source, audit profile, native invocation identity and all
completed recovery history. No retry or revalidation argument is supplied.
That continuation completed all eight calls with no replay, reaching 36 of
81 audit batches and pausing without failure. All earlier audit outputs,
model records, recovery history, native responses, the extraction store,
source bundle and audit profile remain exact. The next continuation is
limited to eight further calls, from 36 to at most 44, with the same runtime
and identities.
That continuation completed four further batches, reaching 40 of 81, before
a transport failure on the fifth call. All prior-record preservation checks
pass. Attempt
`codex-cli-attempt:d0d580bdec8c72c72f4b2bad294eac7fd20dbe9790005512c3aaf6c6518f1ba2`
is marked transport-failed, with no received response in its journal. This is
not the SecureWorks received-response case. Inspect its exact failure and
available task artefacts before choosing any recovery action.
The exact timeout record has no saved final answer and no existing linked
retry. Its model process is terminal. The manager's read-only preflight
verified the frozen runtime, request and native invocation. The existing
explicit retry path is now limited to one new call for that exact failed
attempt, with a 600-second wait. It preserves the failed record, all forty
completed outputs and earlier recovery history. This is a new linked request,
not offline recovery or a claim that the remote model did no work.
That one linked retry completed successfully, reaching 41 of 81 batches.
It used one new model call and no replay. The failed native attempt, all
forty earlier outputs, prior model records, recovery history, source and
profile bytes remain exact. Its new native attempt is
`codex-cli-attempt:183ed540264be796992cfa65c647dad6bdf39b63a0f2a1a46d6f4af3fe8a7765`.
The audit is partial without a failure or outstanding call. The next ordinary
continuation is limited to eight calls, from 41 to at most 49, with no retry
or revalidation argument and no change to the frozen runtime.
That continuation completed all eight calls, reaching 49 of 81 batches with
no replay or failure. Earlier outputs, model records, recovery history, native
responses, extraction and source bytes remain exact. The next continuation
keeps the same runtime and identities and permits eight calls, from 49 to at
most 57 batches.
That continuation completed all eight calls, reaching 57 of 81 with no replay,
failure or outstanding claim. Earlier outputs, model records, native responses,
source, profile and recovery history remain exact. The following continuation
permits eight calls, from 57 to at most 65, under those same fixed identities.
Those eight calls completed without replay or failure, reaching 65 of 81.
The same preservation checks pass. The next separate continuation permits
eight further calls, from 65 to at most 73, without changing source or profile.
Root checked the next 35 original proposals and nine proposed repairs in batch
indexes 43-48 against every supplied source passage. All 308 source-labelled
quotations match exactly once. Four additional source-anchor quotations occur
inside proposed meeting links and retain their separate supporting citations.
The two consideration repairs remove unstated payment timing without changing
the cash amounts or contingent maximum. Joint Board, management and counsel
statements retain their joint attribution. Pfizer's initial agreement positions
remain draft negotiating terms, not executed obligations. Repeated contacts
over several dates remain distinct from one contact. Party 4's access follows
its meeting; Party 1's lower-value willingness is not a completed transaction.
Meeting-link repairs remain unapplied. These are development checks, not
human acceptance or automatic-publication qualification.
Root checked seventeen further proposals and the one meeting-link repair in
batch indexes 49-51 against all eight distinct supplied passages. Their 119
source-labelled quotations match exactly once. Party 3's inability to meet
the September timing is not an unconditional withdrawal. The September 20
Party 1 willingness remains a negotiating position. The saved checker flags
both the proposal classification and its bid-change classification because
the following Board report expressly says no concrete proposal had been made
since September 11. The separately extracted negotiating positions and stated
amounts remain supported proposals. This catches the previously observed error
on development data; it does not qualify the checker for routine automation.
The batch-51 recorded development fixture now preserves all six complete
candidates, four supplied source units and the exact received findings. Root
compared each record with the authoritative saved model request and response.
Both network-blocked tests pass. The negotiating positions remain separate
from the two disputed bid classifications; no human adjudication or automation
qualification is claimed.

Root checked seventeen proposals and one proposed repair in audit indexes
57-59 against all supplied source passages. All 125 source-labelled quotations
match exactly once. BofA's fee retains its closing condition and unknown client;
the four risk-adjusted values remain attributed source-reported amounts with
unknown numerical inputs and formulae. Currency-support questions remain
separate from extra invalid audit rows for null fields. A proposed repair joins
the interrupted negotiation update to its following sentence, but overlaps the
separately saved continuation proposal and remains unapplied. The Board's risk
discussion retains its conditional language, and its decision to reconvene is
not proof that another meeting had occurred. These are development checks.

Root checked all six recovered proposals, both proposed meeting-link repairs
and 43 exact quotations against the complete supplied source. The September 13
alternative structure remains counsel's proposed structure, not an executed
stock issuance or dividend. The Board's statement retains "could" provide
greater value. The earlier counsel conversation has no invented exact date.
These are source-checked development proposals, not human acceptance.
Root checked the next ten proposals and two proposed repairs in audit batch
indexes 41-42 against all seven complete supplied passages. Their 107 quoted
citations match exactly once. The Board's desired announcement date remains
a direction to communicate, not an agreed deadline or an announcement event.
Its direction to proceed with management meetings does not prove they occurred.
The split sentence describes the same Pfizer negotiating position in two
proposals, not a second negotiation. The two pooled contact proposals remain
flagged because several conversations over two dates are not one contact.
The meeting-link and completed-name repairs remain unapplied proposals.
Root independently checked all 312 quotations in completed batch indexes
28-34 against the fixed source units. Each appears exactly once. Four
proposal-support rows in indexes 29-31 point to null attendee-role fields
outside the exported non-null pointer list; these are extra null rows, not
unsupported non-null values. The saved output remains unchanged. The audit
also distinguishes recurring conversations from a single contact and retains
the contingent components of the September 8 offers. Quotation checks and
model support judgements do not qualify automation or imply lawyer acceptance.
Root checked the next 24 proposals and both proposed repairs in batch indexes
36-39 against their complete supplied source. All 189 quotation-bearing
objects with source-unit identities match exactly once. The September 10
Pfizer calculation retains $45 cash plus a maximum $15 contingent payment;
its proposed repair removes an unstated payment time, not the fixed component.
Party 1's fourteen-day exclusivity request is not an end date or an agreement.
The proposed repair remains unapplied. The source separately reports Party 3
data-room access on September 11 and September 12. The two source reports do
not prove two distinct grants; that relationship remains an exception to
resolve, not a reason to erase either saved proposal.
The final batch in that continuation adds 36 further exact, unique quotations
and one more extra null attendee-role support row. Root verified both directly.
Its original source preserves the completed confidential Form S-1 submission
separately from the conditional fundraising intention. The September 9
counterproposal retains the CVR's risk-adjusted net present value range; it
does not turn that range into a promised cash payout.

Root inspected the exact field-support pointers in the new eight-batch group.
Four model rows address null fields that the declared pointer list omits.
Those extra rows are invalid audit output, not unsupported non-null claims.
Three other unsupported rows concern non-null USD currency fields and remain
separate evidence issues. The delegated report initially conflated those two
cases; root corrected it against the actual exported pointer function and
saved values. No audit output or coverage state was changed to make it pass.

Root checked all 35 original proposals and saved audit findings in SecureWorks
batches thirteen through eighteen against eleven complete source passages.
The two indemnity-agreement dates retain their correct respective advisers.
Several due-diligence sessions must not become one event. Bid prices and the
different implied per-share values retain their different share-count bases.
Three calculation records still lack a formula or denominator. Currency-support
flags concern the bounded evidence packet, not a proved wrong currency. A
proposed collective-label repair supplies only two of the four disclosed
members and remains unapplied. Advice topics are not proof of disclosed advice
substance. These source checks do not accept the proposals or qualify automation.

The next source review covers all 47 proposals in SecureWorks batches nineteen
through twenty-eight. It preserves the distinction between an adviser relaying
a position and the company whose future choice is described. The consultation
with the Company is retained in an introduction record's wording but not its
actor list; that is an actor-scope limitation, not proof that the Company joined
every introduction. A professional Board briefing is not disqualified solely
because no recommendation is stated. The saved audit's contrary uncertainty
remains visible rather than being overwritten under the newer definition.

The later passages retain the Board's conditional direction concerning Party D,
the separate August 28 meeting, Party D's proposed tender structure and its
unspecified dividend, and Morgan Stanley's attributed criticism. Criticism does
not mean the bid was never submitted. Two refusals to comment remain uncertain
as one contact. A draft agreement is not an executed agreement. The September
10 access sentence keeps both source fragments and limits the additional
financing sources to Party A. The Board-direction timing repair remains an
unapplied proposal and does not invent an exact decision date. The original
bid-change record still has no revised-bid link; source support for the price
increase does not resolve that missing relationship.

Root also read the seven original Metsera exclusivity proposals in the saved
70-unit snapshot against their full source passages. Requests, conditional
Board authority, a proposed shorter period, an executed agreement and its later
termination remain distinct. The conditional authority retains both conditions,
and actual termination remains September 3 after the call, not the scheduled
September 8 end. A fourteen-day request is still stored under `scheduled_end_at`
and rendered as "scheduled end at: 14 days". That field does not distinguish a
duration from an end date. The agreement link on the termination is still null,
with the reference retained for the later relationship check. These remaining
representation and linking issues prevent a complete-product claim; the manager
has not changed or accepted the original proposals.

The manager has now read the thirteen recorded Metsera advice proposals and
the six disputed calculation passages from the same 70-unit snapshot. Correct
substance-disclosure labels do not prove that a record is an individual advice
event: the post-IPO financial-adviser passage describes recurring activity.
Mixed management, Board and adviser statements must not become adviser-only
advice. A professional briefing to the Board may remain reported-only advice
without inventing a recommendation. Four recorded meeting links remain missing.
The disputed calculations have correct sums. Their `UPFRONT` values expose an
ambiguous field definition, not six proved arithmetic errors. A fixed component
must be separate from any expressly stated payment time. The September 14 CVR's
$20 aggregate maximum is a valid input, but its disclosed $5, $7 and $8 triggers
and deadlines must remain available without being counted twice.

An explicit, opt-in 2.2 profile clarification is authorised through the existing
profile, validation, extraction and audit interfaces. It distinguishes recurring
advice from individual occurrences, adviser-only from joint attribution, fixed
from contingent components separately from payment-time wording, and exclusivity
durations from end dates. Unknown classification remains null, not forced into
a category. FIXED means the disclosed base/non-milestone component, not an
unconditional payment. Existing 2.0 and 2.1 definitions, prompts, identities and
saved runs must remain unchanged. The extraction output protocol stays 2.1;
the concept-fit audit output protocol stays 1.4.
The existing 2.1 audit may check 2.2 only with the exact target profile bound into
the request identity. This is current Phase 2 corrective work, not a new subsystem,
default upgrade or authority for additional model calls on changed inputs.

The opt-in 2.2 implementation now passes separate standards and plan reviews.
Review found and repaired a direct-provider mismatch: every supplied target and
reference must carry the exact 2.2 extraction identity before a 2.2 source-check
request can reach the model. Both nonempty and empty ordinary runs reopen
without another call and preserve their saved stores. Older audit selection is
refused. The manager reran 32 affected checks after the final repair. Independent
captured-prompt comparisons retain exact 2.0 and 2.1 extraction bytes, request
identities and occurrence IDs, plus concept-fit 2.1 audit/output 1.4 bytes.
This is an implemented development profile, not measured automatic accuracy.
The existing running inputs and ordinary worker still use their saved 2.1 profile.

The development correction examples now include the exact 1,164-byte Metsera
passage for the September 21 Pfizer conversation and the following Board
discussion fragment. Guidance comes from Ben's project conversation, not an
invented saved review decision. These examples are marked DEVELOPMENT and
ineligible for qualification; the five later evaluation deals remain unselected.
Root matched all nineteen excerpts against the verified local source bundle
and canonical byte slices. Five focused checks pass, including visible exact
context, qualified timing and willingness, and related Board text without
accepting its separate facts. Existing typed-value tests separately refuse an
exact deadline or hard expiry. This completes the correction-example item,
not any fact-family or automation-qualification item.

The recorded development fixture now preserves eight Phase 2-only fact
families from two exact saved snapshots, plus their direct reference endpoint,
15 source units and a separate list of ten recurring or collapsed records.
Six other families are explicitly not yet observed in those selected
snapshots, not absent. Root matched every included record back to the saved
snapshots and ran the focused test. Recorded field-origin and split-event
cautions remain visible; none of these examples is legally adjudicated or
automation qualification evidence.

A separate recorded fixture now adds the later Metsera BofA fee and express
opinion non-delivery proposals from the unchanged 85-unit snapshot. Both full
candidate records, the source unit and all evidence identities and byte slices
match the saved source. Unknown fields remain null. Independent review and
the focused test pass. The earlier eight-family fixture remains unchanged.
These two further observed families do not establish complete coverage or
legal acceptance.

The saved SecureWorks interest example now has a complete recorded fixture.
Root matched the entire candidate and source unit to the expanded snapshot,
then verified content-derived candidate and evidence identities and exact
UTF-8 bounds. It preserves "some" directors and officers, non-exhaustive
employment and compensation wording, and an unknown disclosure date. It does
not invent named people or classify the disclosed interests as legal conflicts.
The focused development test passes; it is not qualification evidence.

Six further Metsera calculation examples now preserve the two advisers' four
reported risk-adjusted values and two reported premiums. Root matched all six
complete proposals and both source records to the saved extraction. Tests
verify exact identities, source-byte ranges and unique quotations, while
retaining null formulae and unknown comparison prices. These are attributed
source-reported figures, not independently reproduced calculations. Both
network-blocked tests and lint pass. The examples are development-only and
do not complete the calculation or automation-qualification requirements.

Root also checked all 34 fee, opinion and interest proposals in the ready
120-unit Metsera extraction against thirteen complete source passages. The
historical approximately $6 million and $14 million compensation disclosures,
and the less-than-$15-million amount, remain distinct from transaction fees.
Goldman's transaction fee retains its approximately $30 million estimate and
closing condition; Guggenheim's $30 million and BofA's $10 million fees retain
their own conditions. Express BofA non-delivery stays separate from Goldman
and Guggenheim's delivered opinions. Potential future holdings and services
do not become actual holdings or legal conflicts. The five selected forecast
introduction units state no explicit version count. That bounded observation
does not establish absence elsewhere or complete the projection-count item.

The next source path uses five ordered structural ranges from each existing
admitted filing. It adds adviser general disclosures, projection introduction
prose and the disclosed-interest introduction to Background. Substantive gaps
are explicit exclusions, never page furniture. At one call per source unit,
the combined inputs would require 120 Metsera and 182 SecureWorks extraction
calls rather than 1,566 contiguous calls through out-of-scope analyses and
tables. These are planning counts, not completed calls. New combined manifests
require new request identities and cannot reuse old Background responses as
if they were replay. Offline implementation proceeds while the architecture
comparison tests execution choices. The continuing original development runs
use a private code copy of commit `2a2c01b`, so in-progress parser changes
cannot alter their next requests.

Independent review confirmed exact original Background units and complete
selected/excluded byte accounting, but found three defects before first live
use: adjacent evidence can be displaced by old unresolved work; supporting
spans need their own cross-gap context labels; and selection profiles must pin
the exact raw structural start and end descriptors, including the expressly
selected prose-block boundary. All three repairs passed independent review
and 50 focused offline checks. The new selector prioritises adjacent items,
gives each supporting span its own range and exclusion context, and verifies
pinned raw boundary descriptors before preparing selected text. The legacy
selector and saved runs remain unchanged. Draft display now preserves selected source
scope separately from legal admission scope and warns that full-filing
coverage is not confirmed. Independent review confirmed the authority and
state separation; its wording correction now labels continuous selected and
omitted ranges rather than claiming each is a complete filing section. The
display change does not supply a cutoff, confirm coverage or enable
publication. Sixteen focused tests pass after the correction. It is not yet
deployed.

Verified source-bundle reuse also passed independent review. Every read still
checks the file and hashes its complete current bytes. Only an exact match
can reuse the fully verified immutable object. Changed content is refused,
including same-size changes with restored modification time. On the real
package, the first local load took 1,989 milliseconds; four later loads took
191 to 201 milliseconds. These are local measurements, not live timings.

The ordinary-analysis queue core passed independent review and 14 focused
tests after a final-state defect was repaired. An owner cannot return a job
to QUEUED or leave it RUNNING without ownership. Source, profile, provider and
runner identities are fixed when the job is created. Updates require the
current version, owner token and an unexpired lease. Uncertain execution is
reported as RECOVERY_REQUIRED, never silently retried. The database adapter
is now offline implementation work; no ordinary-run route or worker is live.
The integrated checkpoint passed all 804 active offline tests with no skips,
type checking and the diff check. All 65 original user-owned files retain
their exact saved contents.

Preview deployment `dpl_GNBiDmS3JEUjxXE3ttoGmuyGPwz8`, commit `49a9a45`,
passed its remote build and authenticated HTTP scope checks. It now serves
the stable Preview alias. Draft and reviewed reads retain exactly 345 proposals
and three facts respectively, never mixed. Exact scoped source, denied
unauthenticated reads and refusal of mixed or unknown scopes all pass. All
three saved workspace versions and state checksums remain unchanged.
Production remains on `dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with unchanged
hostnames. The separate queue is not connected to a route or worker yet.
The stable checklist matches its committed plan exactly. Three subsequent
draft-evidence requests returned identical bytes in 2,800, 2,659 and 2,775
milliseconds including command overhead. The first cold draft-evidence check
took 13,563 milliseconds; warm measurements are not a cold-load guarantee.

Database-integration preparation reproduced a JSON object-key ordering defect
in the queue coordinator. Validated records now compare complete content
without depending on object-key order. Arrays, types and values remain exact;
changed worker claims are refused. The regression failed before the repair,
then all 16 focused tests passed. Independent review cleared the two-file fix.

The first offline database review found numeric-string coercion, unsafe
runtime configuration, malformed-response handling and expired-claim recovery
defects. The four-file slice is being repaired before any remote application.
Disposable single-instance database tests are not a multi-session lock proof.
The next check must revalidate expiry after acquiring the row lock.

The repaired queue database slice passed 32 focused core, store and SQL checks.
It rejects wrong JSON scalar types, invalid response envelopes and unsafe
integer versions. It rechecks expiry after taking the row lock, constrains
client claim time to 30 seconds from database time, and canonicalises database
timestamps on direct reads. Lost claim responses read back only the same
token. A separate host-scoped service operation can mark an expired job as
requiring recovery even when both the claim response and immediate readback
were lost. It never requeues the job. Production runtime and browser use are
refused. Existing state checksums in the Preview database remain unchanged.
The service adapter enforces content-derived job IDs; SQL enforces shape and
stored request equality, not JavaScript's canonical hash calculation.
True multi-session lock contention still requires separate verification.

The optional same-unit reference rule preserves an explicit short quotation
and its derivation from one uniquely containing candidate quotation. Root's
mixed-span counterexample found that a short quotation equal to one target
but contained in another could still resolve through the legacy matcher.
The new path remains unaccepted until ambiguity suppresses that resolution.
Old profiles and saved responses remain unchanged.

The repair now suppresses only the failed reference, counts the owner's own
quotation as a competing match, and retains exact owner, field, array index
and original-anchor provenance. Original values pass their existing validator
before normalisation. A malformed Phase 2 reference cannot disappear into a
valid empty array. The raw response remains unchanged; model-supplied metadata
cannot claim internally derived provenance. Focused checks and cold replay
pass. The flag remains opt-in, not applied to either stopped development run.

The separate relationship-pass experiment passed 54 offline checks and all
four exact prompt comparisons. Its crash review then found that changing the
model authentication context could create another native attempt after a lost
wrapper response. No live calls are authorised for that revision. A new
revision must persist the native invocation identity before transport and
enforce the two-plus-two call limit across restarts. Prior experiment records
remain unchanged.

The replacement experiment revision `relationship-recovery-06kyo187` passed
all 65 offline checks and root verified its 179 frozen files and four exact
prompt comparisons. Its freeze checksum is
`609fbc0945a279845583df8725d15db396cf627f9bc07fcf2a0017b83668a312`.
The manager authorised only its fixed `smoke-deferred-v100-1` live run, capped
at two extraction calls and two relationship calls. No retries, changed run
names, baseline reruns, source-audit calls or contamination tests are included.
The stored provider identity and four reserved call slots must survive a
restart. Missing or uncertain state is refused, not silently retried.

The authorised second-pass experiment completed exactly four model calls:
two fact-extraction calls and two linking calls. Total model time was 564,491
milliseconds, with 128,298 input tokens and 18,019 output tokens. This was 1.27
times the grouped run's time and 2.69 times its input tokens on the same eight
source units. Dollar cost was not reported. Four cold response replays made
zero transport calls, and reconstruction from the raw responses matched the
saved facts and final state. The 34 original candidates stayed unchanged.

The extra pass proposed 39 directed links, but link counts are not accuracy
scores. Source review found seven new signing-to-discussion associations
supported by the text, but also loss of the explicit sequence from the Board
receiving a proposal copy to its later updates. Links to a pooled access event
do not encode which party's own signing precedes its access. The separate
non-binding omission and false advice-substance completeness remain scalar
extraction defects. No overall accuracy winner is established. The next
offline fixture holds facts and source constant and tests explicit relation
type and party scope, not merely first-pass versus second-pass wording.
Context-supported references must be distinguished from genuine ambiguity;
repeating an earlier proposal's full name is not required when its antecedent
is unique. No further live calls are authorised by this fixture preparation.

A separate opt-in 2.1.0 extraction definition adds the source's express binding
characterisation of a proposal, including scope and exceptions, or null when
unstated. It also distinguishes disclosed advice substance from advice merely
reported. Reported-only advice retains null substance and remains incomplete.
Runtime integration now binds validation, identity and source-review guidance
to the saved profile while preserving 2.0.0 records. Independent review passed,
including the boolean profile-support check and the precise refusal from the
definition lookup. Focused offline tests preserve the fixed 2.0.0 prompt hashes
and occurrence ID, and reopen a separate nonempty 2.1.0 run without new calls.
No existing live extraction was resumed or rewritten. A mechanically complete
value still needs source review; the new state cannot by itself detect a model
that falsely labels a generic advice statement as disclosed substance.

Use SecureWorks as the calibration deal and Metsera as development data. Keep
all five later evaluation deals unselected. Extend the existing extraction
interface under a new explicit profile and occurrence version. Frozen 1.0
process runs retain their exact schemas, identities, requests and responses.
Read each complete Background in order. Do not classify the 215 existing
untyped Metsera proposals by word substitutions or treat them as a complete
inventory of what the source says.

Keep contacts, negotiation positions, Board decisions and executed agreements
distinct. A direction to negotiate is not agreement execution, and a party's
willingness is not automatically an offer. Preserve actors, exact or relative
timing, conditions, subject and linked earlier events as evidenced fields.
The observed source-order versus event-order and negotiating-position errors
are regression cases for this profile, not amendments to the saved run.

An adviser engagement records whom the adviser serves and its disclosed role.
A fee records its amount or formula and payment conditions separately. An
advice event records adviser, recipient, subject, disclosed substance and any
meeting link. An opinion record preserves whether delivery or non-delivery
is expressly disclosed, its date, recipient, subject and qualifications.
BofA's disclosed engagement and fee must not imply that it gave a fairness
opinion. A source statement that no opinion was given is different from
inferring non-delivery because no opinion was found. Missing disclosure remains
unknown and cannot become an absence claim.

Preserve disclosed conflicts and interests without inventing a legal conflict
classification. Count projection versions only where the source expressly
states a count. Do not count references to drafts as distinct versions. Price,
consideration and premium calculations must show their exact inputs, currency,
per-share or aggregate basis, formula and contingent versus upfront amounts.
An unresolved unit or missing input prevents a calculated answer. Residual
important events retain a proposed reason and review status, never an unusual
label without the named comparison universe.

Exit:

- The development and calibration deals contain every internal-release fact
  group through the same interfaces.
- Missing or partial disclosure is shown honestly.
- No deal-specific keyword patch is needed to make either deal work.

### Phase 3. Make the complete deal usable by a lawyer

Work status: Complete

Ben confirmed the intended output on 2026-09-08. The original Deal Storylines
experience remains the reference: a readable chronological deal account in
the new interface, not a page of extraction rows. Lead with who did what and
when. Keep structured fields, review controls and exact source available to
expand. The saved-analysis preview remains the inspection layer. The primary
chronological Deal account is now live. Grounded narrative, search and
comparison remain Phase 4 work. This clarification does not change task order.

- [x] Assemble the primary Deal account from saved event occurrences, with
      who did what and when, and expandable labelled details and exact source.
      Implementation started after the Phase 2 exit on 2026-09-10. The server
      must establish order across the complete verified saved result and then
      return a bounded first group. Further event groups and exact source load
      on demand. A mandatory browser download of all saved pages before any
      account is not the agreed result. Group only the same saved occurrence;
      distinct events on the same date stay separate. Recognise complete dates
      in the actual recorded format, including November 4, 2025, without
      guessing missing years or turning relative phrases into invented dates.
      The original inspection view stays available. Existing results, reviews
      and source files remain unchanged. No new model call or deal is required.
      Local verification now retains all 533 records and 459 evidence identities
      in the original Metsera Background result, grouped into 532 occurrences.
      The separate supplement result retains all 203 records and 137 evidence
      identities. Neither check merges the two saved results or accepts a draft.
      The same primary account must also work for positive reviewed results.
      The existing SecureWorks result contains only an accepted negative finding.
      It must open on that finding and its source limits in Overview, without
      inventing an event or presenting an empty account as the result.
      The reviewed implementation is integrated. All 87 affected checks pass,
      with no skipped check. Type checking and targeted lint are clean, and the
      original 65 user files remain unchanged. Private Preview commit 123aad5
      passes the actual Metsera Background and supplement browser checks:
      exact first-20 order, later pages, labelled details, exact source,
      collapse, return from Inspection and reload, without errors or writes.
      The reviewed negative-only SecureWorks result also reopens unchanged in
      Overview and Inspection. The primary Deal account item is complete.
      Earlier finding, resolved by the implementation above: a 2026-09-10 check
      found that the then-current Sale Process
      page still maps individual proposals or reviewed facts to inspection
      cards. Its short sentences and source controls are implemented, but it
      does not group occurrences or establish account-level order. This is an
      unmet part of the already agreed Phase 3 output, not a new feature or a
      change of task order. Keep the saved-analysis inspection view available.
      Use supported event timing where available; do not present source order
      as proved chronology or invent order for uncertain dates. Verify this
      behaviour with recorded real data, not only synthetic examples.

Historical implementation sequence, not current status: only the minimum
source-to-screen and selected-review path in
section 2 proceeds before Phase 2 exits. Broader Phase 3 work waits. This
exception changes implementation order, not factual acceptance, automation
qualification, source-coverage requirements or the Phase 3 exit.

Ben's 2026-09-07 inspection of the 447-proposal page found it difficult to read:
field headings are unclear and the full result is slow to open. The minimum
readability pass will show a short draft account of each event, preserve its
conditions, attribution and uncertainty, and put all labelled fields and
warnings in an expandable review section. Exact source and surrounding context
will expand separately. Load a bounded first group, then further groups and
source on demand, retaining access to every proposal. Measure the actual
saved-result load before and after; hiding already-downloaded rows is not a
network-performance fix. A short account is not a newly accepted fact or a
qualified narrative. Finish the current correction boundary checks first.
This refinement does not change the task order or start the broader layout work.

The correction boundary passed independent review at validator SHA-256
`1f2178cfab9f5430918dda605ff0ce76d1788d840822fb2677b044460b32d836`.
Root imported the nine-file correction patch, preserving the saved-profile
diagnostics repair. Tracked checks cover distinct partial outcomes, wrong
owners, self and unknown references, missing evidence and malformed unresolved
rows. Required request context need not be used by the correction, but must
remain available in the public evidence inventory. Integrated verification is
in progress. The separate readability patch is not yet imported or deployed.

Integrated correction verification completed: 61 focused checks, type checking,
targeted lint and the full active suite passed. The actual three saved
SecureWorks corrections rebuild and install in an isolated in-memory workspace
with all three successor values, both consent predecessors and zero accepted
items. No real review workspace was written. The new recorded regression also
passes independently. Root rejected the first readability summary because its
first-four-field rule hid material conditions; concept-aware accounts are being
implemented separately.

The ordinary continuation preflight passed at 101 of 229 passages, with 103
archived worker records, 202 model records and 101 native journals. The local
call ceiling is now 114, permitting thirteen new calls. The continuation must
preserve all current tracked files while it runs. The separately frozen
SecureWorks audit may advance from 64 to 72 under its eight-call allowance.

The ordinary 101-to-114 continuation completed with exit zero. It used thirteen
new native calls and journals, created thirteen snapshots and retained thirteen
completed model records plus thirteen explicit pause records. It made no new
source capture and no hidden retry. Prior archives, model and snapshot identities,
journals, source and tracked files all passed preservation checks. The original
failed parent and intake remain unchanged. This attempt is still incomplete.

Root read all thirteen new source units and outputs at indexes 101-113. All
fifteen candidate quotations and seventeen unresolved-reference quotations occur
in their exact current source units. The CVR maximum remains conditional on
milestones within their specified periods. The reported 43% and 110% premiums
retain approximation, nominal consideration and no independently derived formula.
The two adjacent source fragments supply the CVR increase together, without
inventing a final offer date. The Board's highest-price belief is not a new
transaction or bidder statement. Its extraction as a governance decision needs
the later concept check. Six units contain only a bullet and returned no facts;
the current fixed run still used a model call for each. Preserve this performance
observation for the architecture comparison, without changing this run's profile.

An isolated package-reuse experiment reduces the actual saved-447 repeat read
from 10,215 ms to 2,712 ms and evidence read from 10,098 ms to 3,273 ms. Its first
read remains 10,276 ms and its response remains 1,417,493 bytes, so the first-load
target is not met. The experiment retains at most two verified private packages
for five minutes, rechecks the current job and result record, and rehashes local
files before reuse. Default publication and selected-review paths are unchanged.
Independent security and concurrency review is in progress; do not deploy yet.

The package-reuse patch subsequently passed independent security and concurrency
review and is imported locally. The integrated full active suite and type check
passed. The readability patch is also imported: all 447 saved proposals have
a short account and separate, initially collapsed full-details and source panels.
Read-only browser checks of the first, middle and last records found labelled
fields and no horizontal overflow. These changes are not deployed. No review
decisions or source records were changed.

The first-load repair now uses a separate paged draft response. Preserve the
existing complete result contract and review controller. Each page must stay
within 250,000 serialised bytes, retain source order and exact evidence, and show
the loaded and total counts. Partial pages cannot enable selected review. A full
page sequence must reconstruct and validate the exact existing complete result
before enabling that controller. This reduces the first network response, not
the initial server-side source-verification cost. Implementation and adversarial
checks are in progress in the isolated working copy.

The next ordinary continuation is bounded to thirteen new calls, from 114 to
127 of 229 passages. Its local ceiling is 127. Main tracked files remain frozen
during execution; pagination work stays isolated. The separate SecureWorks audit
has started its next eight-call continuation from 72 towards 80 of 94 batches.
No completion is claimed until each process returns its preservation result.

The ordinary 114-to-127 continuation returned exit zero with thirteen new
native calls, thirteen journals, thirteen snapshots, and twenty-six model records
(thirteen completed calls and thirteen explicit pause records). No source capture
or hidden retry occurred. All prior archives, source, journals, analysis identities
and tracked files passed preservation checks. The original failed job is unchanged.
The ordinary run remains incomplete at 127 of 229 passages.

Root read source units and outputs 114-126. Six candidate quotations and five
reference quotations are exact unique matches. Board beliefs about alternatives
and future financing retain their attribution and uncertainty. The aggregate
contact and negotiation records still need the later concept check: an account
of a sale process does not establish one discrete contact or its participants.
Clinical-trial risks are not actual failures. Seven bullet-only units returned
no candidates; this fixed run's profile remains unchanged.

The next ordinary allowance is thirteen calls, from 127 towards 140 passages.
Root rejected an incomplete continuation helper before execution, then checked
its corrected count and identity changes. The local ceiling is 140. Main tracked
files will remain frozen during the continuation; display work remains isolated.

The first read-only preflight refused incorrect helper expectations for the raw
configuration hash and object count. Root corrected these from actual file bytes
and the current 5,463-object inventory. The preflight now passes at 127 passages,
129 archives, 128 snapshots, 254 model records and 127 journals. No model call
occurred during the failed checks.

Index 73's malformed citation is handled correctly. Root replayed validation of
the exact saved audit response: the affected subject field is omitted, evidence
remains PARTIAL, and SOURCE_AUDIT_CITATION_OUTSIDE_BATCH is recorded. Correctly
cited fields remain separate. The raw response is retained and no repair or retry
is required to protect source integrity.

The ordinary 127-to-140 continuation returned exit zero. Thirteen native calls
produced thirteen saved journals and snapshots, with thirteen completed model
records and thirteen explicit pause records. No source capture or hidden retry
occurred. All prior archives, model identities, journals, source and tracked files
passed preservation checks. The run remains incomplete at 140 of 229 passages.

SecureWorks completed 80 of 94 audit batches with eight new calls and zero replay.
The next eight-call continuation, towards 88, passed its read-only preflight and
has started on the separately frozen runtime. Root read source and outputs for
indexes 72-79: 47 candidates, 256 raw citation instances, 254 exact unique matches.
The two mistyped source IDs, in indexes 73 and 79, are excluded by the existing
validator and retain PARTIAL evidence. Four raw repairs in indexes 76-78 remain
invalid and unapplied. Adviser fee conditions, aggregate historical relationships,
possible future services, opinion limits and unknown dates remain distinct.

The isolated paging experiment returns six pages for the actual saved447 result.
Its first response was 224,068 bytes and complete assembly matched the legacy
result. Browser checks reached all447 rows through Load more without duplicates.
These are intermediate measurements, not deployment acceptance. Root and the
independent reviewer required stronger partial validation, retained correction
status, final content verification and recoverable failure handling. Those repairs
are in progress. Cold server response time still needs measurement on the final
patch; a small response alone does not establish fast loading.

Root read ordinary source units and outputs127-139: seven candidate quotations
and four unresolved-reference quotations are exact unique matches. The regulatory
risk continuation retains its earlier subject through a saved evidence reference.
Risks remain prospective, and the material-adverse-effect description retains
the source's word generally rather than becoming a legal rule. The closing-
likelihood assessment needs explicit Board/source attribution in the later check;
it is not an objective prediction. Six bullet-only units returned no candidates.

Root prepared the next thirteen-call ordinary continuation, from 140 towards 153,
using the actual raw configuration bytes and current 142 archives, 141 snapshots,
280 model records, 5,878 stored objects and 140 journals. The local ceiling is 153.
Main tracked files remain frozen during execution. The paging patch stays isolated
until its independent checks pass and this continuation has stopped.

The ordinary 140-to-153 continuation returned exit zero. Thirteen native calls
produced thirteen journals and snapshots, thirteen completed model records and
thirteen explicit pause records. There was no source capture or hidden retry.
All prior archives, model and snapshot identities, journals, source and tracked
runtime files passed preservation checks. The run remains incomplete at 153 of
229 passages. Main tracked files are no longer frozen by this continuation.

Root ran the isolated paging suites: 50 tests passed, including a valid full-page
assembly and changed-content rejection. This is not acceptance. Root then found
that the new linked-page branch bypassed the existing selected job's saved run,
snapshot and audit identity checks. The implementer must restore those checks
before any partial display and add focused tests. No paging changes are deployed.

Root read SecureWorks source, values and meaning findings for indexes 81-86.
Adviser assumptions remain attributed assumptions, not verified transaction
facts. The two compensation-opinion records expose inconsistent classification:
index 84 calls the incomplete sentence a supported non-delivery; index 85 uses
its continuation and calls it an unsupported separate opinion event. Retain both
raw results for reconciliation, not human acceptance. Historical aggregate fees
and potential securities holdings remain distinct from a single current fee and
actual holdings. Index 86's one raw repair remains unapplied pending validation.

The recorded index 69/70 regression examples are in the main workspace, not the
isolated paging copy. Root read their test and ran all three cases successfully.
They preserve exact identities, source bytes and citations, and remain development
examples without human adjudication or qualification eligibility. Their test is
now included in the active suite.

SecureWorks reached 88 of 94 audit batches with exit zero, eight new calls and
zero replay. Root read the source and values through index 87. The continuation
of the projections paragraph identifies confidentiality-agreement recipients;
it does not establish one joint signing by all four anonymous parties. The final
six-call allowance, towards 94, passed its read-only preflight against the exact
88-batch store and 447 saved journals. It runs on the frozen audit runtime and
does not require main display files to be frozen. No raw repair is applied.

Root reduced repeated display text: a short account no longer repeats each of
its fields immediately below the sentence. Conditions, qualifications and
unstated exact dates stay visible. All stored fields remain in the labelled
expandable section. A rendered regression failed before the change and passed
after it; the three focused readability suites passed 31 tests. Reported-only
advice retains its date or relative timing in the lead sentence.

Root and the independent reviewer read ordinary units 140-152. Nine candidates
and eleven unresolved references were returned by seven substantive passages;
six bullet-only units returned no rows. Unit 140 records Pfizer's commitment to
pursue approvals but omits the Board factor about the likelihood of obtaining
them. Keep this omission for later source reconciliation. The support agreements
retain their unresolved signing date rather than borrowing the September 21
ownership measurement date. Both advisers' opinions retain their oral-to-written
sequence, opinion dates, limitations and Pfizer-affiliate exclusions. These checks
do not establish complete coverage or accept any proposal.

Root independently verified all 256 citation instances in SecureWorks indexes
80-87 against their exact supplied source bytes. There are 48 candidates and
three raw repair proposals. Replaying the validator shows all three repairs are
invalid: index 86 has FIELD_SUPPORT_INVALID and SOURCE_AUDIT_PROPOSAL_VALUE_INVALID;
both index 87 repairs have FIELD_SUPPORT_INVALID. None is applied. Exact quotation
matching does not resolve the opinion-event classification discrepancy above.

The final SecureWorks allowance completed with exit zero: six new calls, zero
replay, and 94 of 94 audit batches. The saved audit is
`candidate-source-audit:516b0ef195334516f17f54f2cbdc8c9fd45038e592b69f0844ed10b4ad6b5e13`.
All prior source, analysis objects, audit history and journals passed the helper's
preservation checks. This finishes this machine audit, not human adjudication or
Phase 2 qualification. Final source review and repair inventory remain underway.

The combined main readability, verified-package reuse, paging and correction
changes passed the full active suite and type check. Root independently inspected
the paging implementation and required selected-job outcome checks and the
development effect-replay repair before integration. The corrected regression
tests exercise those checks. Independent review found no remaining concrete
regression. All 65 pre-existing user files and all three complete saved review
rows remain unchanged. Private preview deployment is being prepared; production
still points to `dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj`.

Root's authenticated read-only proof through the actual Preview-backed runtime
returned nine bounded pages, not the earlier six-page offline projection. The
first contains 61 rows and 224,066 bytes; the largest is 224,589 bytes. Cold first
read was 9,911 ms and repeat first read 2,655 ms. Complete reconstruction exactly
matches the 1,417,493-byte legacy result, with 447 proposals, diagnostics and
automation assessments, no facts, and exact evidence. Only three package objects
were downloaded. First-load server verification remains costly. A single optional
Load all remaining rows action is now implemented so viewing all rows does not
require eight separate clicks. It retains verified progress and the exact retry
cursor after an intermediate or final-page failure. Cancellation suppresses state
changes after an in-flight response and prevents another request. Root's focused
page, paging and rendered-view suite passes all 67 tests, including both stale
request regressions. Commit `d8cb596` is pushed and deployed privately as
`dpl_ELgpQR3crjxNXTY7YvUDoWUTgjVX`. The stable private preview now points to it.
Live browser verification passed: first 61 rows, all 447 unique rows after loading,
nine responses at most 224,589 bytes, forced continuation failure and retry, closed
details/source panels, first/middle/last labels, and exact checked evidence.
There were no browser errors or writes. Root inspected screenshots, verified the
stable result URL returns 200, and rechecked all three saved review rows and the
unchanged production deployment. First-load cost remains a separate optimisation.

The next loading improvement retains at most two verified draft results and
8 MiB of serialised result bytes in one server instance. Every request still
checks current authentication, job, receipt, profile identity and local package
hashes before reuse. Evidence and reviewed releases bypass this retained result.
Root required tests for pending-entry bounds, stale rejection and completion,
byte eviction, recency, oversize values, retry and defensive return copies.
Independent review is clear. Root's 28 focused runtime/cache/delivery checks pass.
The actual saved 447-row proof remains exact: nine pages, three downloaded objects
and 123 bytes of checked evidence. Repeat first-page time fell from 2,655 ms to
460 ms locally; cold first-page time was 11,273 ms and is not improved. The four
reviewed files are integrated byte-for-byte. Commit `177edbe` is live privately as
`dpl_6gkHiUbiZnVEWb259Wx5MRx8AEw9`. The live browser check passed all 447 rows,
nine response bounds, forced failure/retry, closed panels and exact evidence.
Initial display took 41,118 ms including browser setup and navigation. After the
forced failure, loading the remaining rows took 8,883 ms. Evidence completed at
66,988 ms overall. Cold initial display and uncached evidence remain slow.
Production remains unchanged. The existing single paging action group has now
been moved above the proposal list so users need not scroll through 61 cards to
find it; a rendered-order regression verifies that placement without duplicates.
Commit `d30051e` is live on the stable private preview as
`dpl_GUtZAnTLsVYuC62fYaEhzsh6iqBX`. Browser verification confirms both loading
buttons are visible in the first viewport and above the rows. The stable result
returns 200. The deployed checklist matches this file at that commit. Production
remains on `dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj`.

A fresh local timing check returns the same exact 447 proposals and nine pages.
The cold first page takes 10,111 ms; its repeat takes 414 ms. Opening and checking
the saved package takes 7,190 ms on the cold request. Its result record takes
349 ms and the three parallel object reads take at most 2,064 ms. Those objects
total 39,305,928 bytes. The remaining time includes file checks, parsing and
building the displayed result. Read-only inspection identifies a duplicate
parse and draft build after the package has already passed those checks. A narrow
isolated repair will reuse those checked values without removing any file,
receipt, profile or identity check. These timings are local measurements, not a
promise about the live first load.

Independent final SecureWorks reconciliation confirms 510 candidate assessments,
48 machine repair proposals, 19 valid and 29 invalid. There are 191 candidate issue
rows and two dependency issue rows. All 186 final-batch citation instances match
their supplied source exactly; all 41 supplied source-unit hashes match. No repair
is accepted or applied. Source review finds the batch 31 and 39 bid-change repairs
suitable as machine proposals only: the former avoids inferring an unchanged price
from 'did not increase'; the latter preserves the different price directions for
Dell-owned shares and other shares.

The next ordinary continuation completed 153 to 166 of 229 with exit zero:
13 new native calls, 13 new journals, 13 snapshots and 26 model records, including
13 intentional pause records. No source recapture, replay or hidden retry occurred.
Prior archives, model/snapshot identities, journals, source and tracked runtime
files remain exact. Root read all 13 source units, including seven bullet-only
units, and the eight proposed values from the six substantive paragraphs.
The new values retain conditional superior-proposal rights, termination fees,
Board-attributed fee reasoning, the March 21 outside date and conditional June 21
extension, and the different parties to the efforts and approval obligations.
The Board's sufficiency assessment remains undated. These are unreviewed proposals,
not accepted facts or complete coverage.

The next ordinary continuation completed 166 to 179 of 229 with exit zero:
13 new native calls, 13 journals, 13 snapshots and 26 model records, including
13 intentional pause records. All prior archives, responses, saved identities,
source and tracked runtime files remain unchanged. No source capture, hidden
retry or replay occurred. Independent source-meaning review is clear.
Root has checked all ten candidate quotations and 17 unresolved-reference
quotations against their exact source bytes and hashes. All are unique matches.
The split future-growth paragraph retains the prior section's condition and
negation as linked supporting evidence. CVR non-payment, business disruption and
litigation remain stated risks, not reported outcomes. Appraisal compliance and
the absence of a dissent-right closing condition remain separate proposals.

The next bounded continuation is prepared for 179 to 192. Its read-only preflight
confirms 181 worker archives, 180 snapshots, 358 model records, 7,195 saved objects
and 179 response journals. It permits only 13 new calls. The next source slice
includes one split regulatory-risk paragraph; source context must preserve its
conditional language. Runtime files remain frozen while the continuation runs.

That continuation has now completed 192 of 229 with exit zero: exactly 13 new
calls, 13 journals, 13 snapshots and 26 model records. All prior archives,
responses, saved identities, source and runtime files remain exact. There was
no source capture, hidden retry or replay. Root has read all new proposed values.
The $190 million termination fee remains conditional, Pfizer's consent remains
written consent, and the split regulatory paragraph retains the condition that
approval terms would cause harm only if accepted. Future price and litigation
remain possible risks. Independent review identifies one incomplete attribution:
the fee-assessment value omits the Board as assessor, although its source wording
is accurate. Keep that open-world proposal unaccepted. Root checked 29 quotation
instances, representing 27 distinct evidence spans, against exact source bytes.

The isolated duplicate-processing repair is not accepted yet. Root and independent
review found that its shallow-frozen checked result still shared mutable nested
values between requests. A test reproduced a changed value surviving a new warm
read despite unchanged files. Require deep immutability or defensive copies and
a regression for nested changes before integration. The live preview is unchanged.

The corrected seven-file repair is now integrated locally. Root checked the exact
file hashes, 43 focused tests and the saved 447-proposal result. All nine pages,
result identities and checked evidence remain exact. Nested changes to the saved
snapshot, audit and displayed result are refused across repeated reads, and the
public route rejects the internal result object even inside nested arrays. The
local cold first page took 8,943 ms and the repeat took 443 ms. Independent final
review is clear, including 27 package, delivery and route tests. Deployment remains
pending.

Adviser evidence review found a clean machine audit is not sufficient. The saved
Guggenheim $30 million fee infers USD from a dollar sign without an admitted
currency definition in its request. Preserve both the original candidate and the
machine audit, but record that unsupported currency as a source-review caution.
The two Metsera delivered opinions and Goldman engagement are source-supported;
the opinions retain dates, holder exclusions and qualifications. No fact is
accepted or qualified by these development checks.

Both new recorded adviser fixtures are integrated and registered in the active
test runner. Root checked their exact source, candidate and saved-assessment
contents. The focused 12-test set passes. The SecureWorks fixture records a full
saved request and selected raw finding; the Metsera fixture records processed audit
assessments, not raw model responses or a reconstructed full request. Its separate
source-review cautions preserve the currency issue and the less precise audit
origin for the Guggenheim oral-opinion date. Original records are unchanged.

The ordinary 192-to-205 continuation completed with exit zero: 13 native calls,
13 journals, 13 snapshots and 26 model records, including 13 deliberate pauses.
All earlier archives, responses, saved identities, source and runtime files remain
exact. No source capture, replay or hidden retry occurred. Root and the independent
source reader checked all nine new candidates and their complete source paragraphs.
Director interests preserve both modal qualifications. Transaction expenses remain
future and conditional; retention and tax wording retain their stated scope.
Repeated Board approvals and recommendations are not new decisions. The aggregate
reasoning proposal omits the non-exhaustive warning and possible different director
weights, so it must not be presented as a complete factor account. The unfinished
opinion-methodology sentence produces no candidate and retains its unresolved
continuation. All these proposals remain unaccepted.

Commit `65ed264` is live on the stable private preview as
`dpl_5zH9uwVyBLcrWd21DDr4McuK7axL`. The browser check passed all 447 rows,
nine bounded responses, retained progress after a failed load, retry and exact
evidence, with no browser errors or writes. Initial display took 33,649 ms including
browser setup and navigation; all rows loaded by 41,952 ms and evidence by 57,619 ms.
Cold loading remains slow. The deployed checklist matches 48 of 116 tasks and four
of nine phases. All three saved review rows and the production deployment remain
unchanged.

The initial admitted Metsera and SecureWorks candidate inventories contained no
machine-proposed residual important event. This was not an absence claim about
either filing. On 2026-09-09 Ben confirmed the potential importance of the
seller-note discovery. Its existing material-event result has since been
reclassified through the lawyer-authored workflow, with its immutable original
preserved and no duplicate accepted event or publication. The earlier absence
of a machine proposal does not prevent this human-confirmed classification.

A separate one-call development experiment completed for Metsera's September 4
Board discussion after Party 2's September 3 withdrawal and exclusivity termination.
It adds only a general instruction to compare current actions with supplied prior
source-backed state. Source, context and extraction profile remain fixed, with a
new prompt and request identity. It must not imply sole causation from Party 2's
withdrawal, replace saved output or claim an architecture accuracy winner. The
experiment's parser is 1.1; the saved baseline used 1.0. The process exited zero
after exactly one native call and no replay. It returned eight proposals and no
deal-jump proposal. The general context instruction did not improve the target
result in this test. Input use was 44,868 tokens and output use was 2,216 tokens;
cost was not reported. All original source, analysis and audit files remain exact.
This is a retained negative development result, not an accuracy comparison winner.

The ordinary 205-to-218 continuation completed with exit zero: 13 native calls,
13 journals, 13 snapshots and 26 model records. All earlier worker archives,
source, results and tracked runtime files remain exact. There was no source
capture, replay or hidden retry. The saved snapshot is
`analysis-snapshot:15c14b713d738ac53f0bb9e1880e5ee03b12e25eb03f3e394a1f9030798614c4`.
Its thirteen new source units contain 62 proposals and 34 unresolved references.
Root's source check retains these corrections: historical offering dates are not
engagement dates; dollar symbols do not alone establish USD; the Goldman
transaction-fee value omits its estimated, approximate and announcement-date
qualifications. Repeated Board approvals are not new decisions. Possible future
holdings and services must remain possible, and limited investment negatives
must retain their definitions and exclusions. These are unaccepted proposals.
All 101 quotation instances, representing 88 distinct evidence spans, match
their exact source bytes and content identities. The 62 proposals comprise
39 routed to the known-concept path, 11 with incomplete proof and 12 unknown
concepts. These routing counts are not evidence of semantic completeness.
Two ambiguous reference strings retain widened full-unit context rather than
fabricated unique short quotations. All thirteen unit coverage records remain
PARTIAL.

The final eleven source calls completed with exit zero through their separately
checked guard. All 229 source units are read. The saved snapshot is
`analysis-snapshot:c8fc327951206187efa64be7446d2509d04098c85730af64e7e1b47e5c349a03`.
The run contains 533 proposals and 336 unresolved references. It has no failed
source unit and has paused before the first of 42 relationship-check batches.
The final failed model record is that intentional relationship-check pause,
not a failed source paragraph. No source-audit call has started.

The final eleven calls produced eleven snapshots, eleven native journals and
22 model records, with no source capture, replay or hidden retry. All prior
source, results, worker archives and tracked files remain exact. The final
eleven units contain 27 proposals and twelve unresolved references. Root checked
41 quotation instances representing 35 distinct evidence spans against exact
source bytes. The forecasts' preparation, August 13 presentation, adviser use
and express non-provision to Pfizer remain separate. No projection-version count
is inferred. Opinion dates and forms remain unknown in the later reliance
paragraph. Possible adviser holdings and future services retain their modal
wording. The dollar-symbol currency issue remains open, and repeated Board
approvals are not new decisions. No proposal is accepted by these checks.

The next allowance is thirteen relationship-check calls through the same ordinary
service, with the source reading fixed at 229. Its baseline is 231 worker archives,
230 snapshots, 458 model records, 9,185 shared objects and 229 native journals.
Keep every source result, source ordering and context checkpoint unchanged.
Relationship results append separately; the source audit must not start within
this allowance. Root has inspected the complete continuation guard. It keeps
all 229 source results and checkpoints fixed and checks the exact first thirteen
relationship-result identities. The local ceiling may rise from 229 to 242 only.
That continuation completed with exit zero: thirteen native calls, thirteen
journals, thirteen snapshots and 26 model records, with no source capture or
hidden retry. The child is PAUSED at version 660. All 229 source results,
context checkpoints, prior archives, models, snapshots and source files are
preserved. Snapshot
`analysis-snapshot:1c45e3bf46b5d4440567eb66b3dc3b3203cb5bf28dd9b73df24819b72b3d9b8a`
retains thirteen of 42 relationship results: fifteen resolved references,
sixteen proposed revisions and three unapplied validation issues. The next
batch is `section-reconciliation-batch:c5468a97492b6a439c54d539519399bac3f45043c522741df4194730e3216715`.
No source-audit call has started. The next guard is being prepared separately;
no additional allowance is inferred from completing this one.

The thirteen completed relationship model records report 432,606 ms of summed
call duration, 717,483 input tokens, 111,232 cached input tokens and 11,291 output
tokens. Pause records are excluded. Dollar cost is not reported by the CLI.
These sums are not elapsed end-to-end time or an architecture comparison.

The next separately inspected guard permits thirteen relationship calls, from
242 to at most 255 reserved calls. Read-only preflight passes against 244 worker
archives, 243 snapshots, 484 model records, 9,602 stored objects and 242 journals.
The child starts PAUSED at version 660 with no active worker or lock. All source
results and the first thirteen relationship results must remain exact; the next
stop is after at most 26 of 42 relationship batches, before any source audit.
The only configuration change raises that local ceiling. Runtime files remain
fixed while the continuation runs.

That continuation completed with exit zero. It made thirteen new native calls
and journals, thirteen snapshots and 26 model records, comprising thirteen
completed answers and thirteen intentional pause records. The durable call
count is 255. All 229 source results and all prior relationship results,
archives, model records, snapshots and journals remain unchanged. No source
capture or hidden retry occurred. Snapshot
`analysis-snapshot:2a4ee8cb75fc8b0a2c46cea735a49058a972850768d218b2455abf8932fa6716`
contains 26 of 42 relationship results, 34 resolved references, 36 proposed
revisions and eleven unapplied issues. The source audit has not started.
The new thirteen completed records report 572,169 ms of summed call duration,
710,902 input tokens, 100,224 cached input tokens, 16,411 output tokens and
1,405 reasoning output tokens. Their thirteen pause records are excluded.
Dollar cost is not reported. These are not end-to-end elapsed-time figures.

The next thirteen-call relationship continuation has passed read-only preflight
against 257 worker archives, 256 snapshots, 510 model records, 10,041 stored
objects and 255 native journals. Its separately inspected guard allows only
the next thirteen relationship batches, reaching at most 39 of 42 and a local
ceiling of 268 calls. It preserves all source results and the first 26
relationship results, and stops before the source audit. The local ceiling
has been raised to 268; no call starts until integration verification finishes.

That continuation has now completed with exit zero. It made thirteen native
calls and journals, thirteen snapshots and 26 model records: thirteen completed
answers and thirteen intentional pauses. The durable count is 268. All prior
archives, model and snapshot identities, native journals, source and runtime
files passed the preservation checks. There was no source capture or hidden
retry. There are now 39 of 42 relationship results. The final three remain
before the source audit. Mechanical evidence checks pass for indexes 26–38;
rejected reference changes remain unresolved and all revisions remain proposed.
The current saved snapshot is
`analysis-snapshot:f1fa88ad9dbbd618a7da92b8de3f6d6df6df88c9d29e61ac9d6a1c562bff63b7`,
with 50 resolved references, 52 proposed revisions and thirteen issues.
The added Party 1 September 20–21 proposal attribution preserves the distinction
between payment to Metsera after signing, the dividend, and the CVR issued at
closing. Guggenheim's possible holdings remain qualified by “may”, not reported
as actual holdings. The constraint-on-value statement links to the same
September 20–21 discussions. These checks do not supply human acceptance.
The child is PAUSED at version 738. There are 270 archives, 269 snapshots,
536 model records, 10,466 stored objects and 268 journals. The latest thirteen
completed calls report 717,101 input tokens, 102,016 cached input tokens,
11,156 output tokens, 1,103 reasoning output tokens and 414,538 ms of summed
call duration. Cost is unavailable; pause records are excluded.
The final three relationship calls, raising only the local ceiling from 268
to 271, may start after root inspects their guard and a read-only preflight
passes. They must preserve the first 39 results and stop before any native
source-audit call. After the last relationship result, extraction may be ready
while the overall job remains paused for its source audit. Do not confuse these
two states or invent a forty-third relationship batch.
Root inspected and corrected the final guard, SHA-256
`120d4f6571af0812dbe316dd9c0aece4128961852ac5bad1e9109aee540c0ec5`.
The existing runner creates an empty audit run after extraction finishes, then
pauses before its first model call. The guard therefore requires a checked
partial audit with zero model records, outputs, claims or completed batches,
bound to the completed extraction snapshot. It does not require that newly
initialised audit file to be absent. The three native calls must all correspond
to the last three relationship results. All earlier data and runtime files
remain fixed through the continuation.

The final three calls saved all 42 relationship results. Snapshot
`analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348`
is extraction-ready with 53 resolved references, 55 proposed revisions and
fourteen issues. The calls report 165,215 input tokens, 27,264 cached input
tokens, 2,308 output tokens, 166 reasoning output tokens and 89,901 ms of summed
call duration. Cost remains unavailable. The final attendance link was rejected
as unsupported provenance and remains unresolved.

The continuation did not pass its guard. Source-audit planning threw
`SOURCE_AUDIT_CANDIDATE_EVIDENCE_INVALID` before reaching its pause check. The
child job is FAILED at version 747, and its local worker record is FINALISED.
The audit is queued at version zero, with no planned batches, claims, outputs
or model records. Root's guard expected a partial audit and incorrectly grouped
that failed postcondition under all preservation flags. Do not interpret that
generic output as proof of data loss or claim that the complete guard passed.
The 65 original user-owned files still pass their exact preservation check;
historical content-record preservation is being checked separately. No restart
or source-audit call is authorised by this failure.

The exact blocking record is
`candidate:15af6d30de6dc05c63bc55526e16c20312426d1e84256a8a34b7fe3792bf13d9`.
It already has disposition `review_queue`, primary evidence state
`AMBIGUOUS_MATCH` and no exact evidence span ID. Its quotation refers to
September 19 as the last trading day before Board approval. The audit currently
requires exact unique primary evidence for every original candidate and cannot
represent this existing ambiguity. Design a versioned handling rule that keeps
the original proposal and ambiguity visible while checking the other proposals.
Do not select a match silently, remove the proposal from coverage, mutate the
saved snapshot or relabel the failed job as ready.
Mechanical inspection confirms exactly one of 533 candidates has this evidence
state; the other 532 pass candidate, primary and supporting evidence checks.
The ambiguous candidate's content identity is valid and its inadequate-proof
review-queue state is truthful, not a corrupted exact span. Current storage has
272 snapshots and 541 model records. The historical 269 snapshot and 536 model
entries remain present with hash-valid content objects. This is current
content-addressed evidence, not a recovered comparison against the guard's lost
in-memory file metadata. No saved result has been rewritten.

The selected repair is a backwards-compatible handling of legitimate inadequate
primary proof, not a new audit profile or a profile-changing retry. The existing
contract already permits a null candidate evidence ID and exact field citations
from same-unit context. In an isolated checkout, preserve every clean 2.1/2.2
batch, prompt, request and audit ID. Accept only the closed non-exact evidence
shapes actually emitted by Phase1A: AMBIGUOUS_MATCH, NO_MATCH and NO_QUOTATION.
Recompute each state from the verified source unit, require the matching
inadequate-proof review disposition, and reject malformed or falsely labelled
records. Supporting evidence must still satisfy the exact existing rules.

Keep such candidates in the audit inventory. Treat their claimed quotation as
unverified input, never as a primary evidence anchor. Newly verified field
citations may use source context but cannot claim to be inside a verified
primary quotation. A permanent primary-evidence warning and partial evidence
coverage must survive even if the model finds field support. Existing
UNVERIFIED_CANDIDATE and audit-issue diagnostics must prevent automation
qualification. Do not mint a replacement primary span, alter the snapshot,
drop a candidate or borrow human acceptance.

Prove all three legitimate states, false-state and malformed-input refusals,
exact-source field checks, complete candidate accounting, persistent warnings,
and unchanged clean identities. Verify the actual 533-candidate snapshot in a
copied zero-call run. After independent review, prepare the existing same-profile
linked retry path with exact completed-extraction reuse. No source recapture,
extraction model call, live audit call or live retry is authorised by this
implementation slice.

The existing saved-response retry requires a failed extraction unit. It cannot
recover this completed extraction. Implement a separate completed-extraction,
pre-audit checkpoint in an isolated checkout. Bind the exact failed parent and
same-profile successor, verified source and profile identities, complete
snapshot and the unchanged queued, zero-call audit. Keep saved-response replay
unchanged and give it precedence where applicable. Do not describe completed
extraction reuse as response replay.

Persist and reverify the checkpoint before a first, zero-call PAUSED transition.
Only a later invocation may resume normal audit processing. Test restarts,
lost finalisation responses, lease loss, altered bindings and nonempty audit
state. No provider construction, journal preparation, model-call reservation or
transport is permitted during that checkpoint transition. This authorises
isolated implementation and verification only, not a live retry, live audit,
expired-claim recovery or changes to stored extraction results.

The non-exact primary-evidence repair is integrated in the main checkout.
Independent review cleared the exact candidate checks, permanent warning,
partial evidence coverage and conditional source-context prompt guidance.
Clean prompt bytes remain unchanged. The retained public SEC example keeps
both quotation matches and its original proposal identity.

Testing the exact queued audit found an additional storage comparison defect:
alphabetic JSON object-key order was rejected despite identical profile and
prompt values. Canonical comparisons now preserve the same binding and run ID.
Root reopened the actual queued audit read-only through the integrated code:
the same run reports zero of 33 batches, with unchanged saved audit bytes and
zero model calls. A disposable exact copy also pauses at zero calls without
replacing the run. The broader active recorded group found four compatibility
failures in reduced format/provider fixtures. The exact-primary fixtures now
include the real verification marker, and metadata-only provider rendering
handles absent evidence without labelling it exact. Strict evidence validation
is unchanged. The previously failing pair passes 18 tests. The repaired active
extraction and audit group passes all 863 tests with no skips. The older saved
447-proposal result also cold-reopens with identical output, trust data and
serving manifest. The separate completed-extraction checkpoint has since passed
the integrated checks below. No live retry or audit has started.

The checkpoint repair is now integrated locally after independent review of
the exact eight implementation and test files. Root reran all 101 focused
checks in the main checkout, with no skips. Type checking, scoped lint and diff
checks pass. All 65 pre-existing user files remain byte-identical. The new test
is registered in the active suite. The integrated extraction and audit group
passes all 878 checks with no skips.

The earlier 100-test version was not accepted: it incorrectly required the
audit to remain empty after the first audit step. The final version separates
the initial zero-call transition from later verified audit progress. Its real
saved-store test completes two successive audit batches and rejects changed
progress. The repair also verifies exact audit identity, cross-bound pause
records, atomic upgrades of active older worker records and first checkpoint
discovery at the existing call ceiling. The isolated actual-extraction proof
used zero audit calls and left source/store bytes unchanged. Root repeated that
proof against the integrated code and an exact private copy of the actual
229-passage source. One read-only lookup confirmed parent 73eaa9ab at FAILED
version 747. A simulated successor existed only in memory. The proof verified
snapshot dc52063e and the unchanged queued audit f1b24a66, with zero provider
calls, reservations or stored retries. Its first attempt correctly refused a
non-canonical temporary path; resolving the temporary directory's real path
fixed the helper without changing the source safety check. No live retry,
live audit or extra paid-call authority is created by this integration.

Root also exercised the real worker against a copied source and complete local
state tree, with the parent and simulated successor in an in-memory job store.
The exact historical parser binding was retained. The ordinary compatibility
check accepted only the installed parser's defined transition. The worker
archived the copied failed record, claimed the simulated successor, renewed it
and finalised a clean pause with the checkpoint marker. All 271 historical
reservations remain; zero new reservations, provider calls or analysis calls
occurred. Live source, worker and configuration bytes remain unchanged. The
helper and its final adjustments passed independent review. This proves the
local transition, not a live retry or completed audit.

The next bounded non-production execution may create exactly one same-profile
retry of failed parent 73eaa9ab version 747 and run only its zero-call checkpoint
transition. The fixed successor is 55de984f. Root and independent review cleared
the helper at SHA-256 1706e1b6392e96fb4c6f6bf314b02212a1e7ff9aa04f3fd6f1ed8d3cb4a74328.
Its final INSPECT run passes with no writes, an empty eligible host queue, an
unused claim token, exact execution-code hashes and unchanged source, worker and
configuration bytes. Keep the absolute reservation ceiling at 271.

Permit only the existing Preview retry operation, one claim and two exact
version-checked updates to that successor: renewal then PAUSED at 229 of 229.
The ordinary worker owns archival changes and must save and reverify the exact
checkpoint before finalisation. Provider construction, analysis execution,
source intake, publication, recovery, extra retries and waiting are forbidden.
Stop at PRE_AUDIT_CHECKPOINT_APPLIED. Verify all previous archives, source files,
the empty audit and the unchanged reservation count. An uncertain write result
requires readback before any further action, not another retry nonce. This does
not authorise an audit call, a raised ceiling or a production change.

That execution completed with exit zero. Successor 55de984f is PAUSED at version
3, with checkpoint 86190f71 and all 229 passages complete. There was exactly one
retry write, one claim and two version-checked updates. Provider and analysis
calls remained zero, and the reservation total remains 271. Root's postcheck
confirms all 273 baseline archives unchanged, exactly one new clean-pause archive,
no current worker record or lock, and unchanged configuration and complete source
tree. Snapshot dc52063e and queued audit f1b24a66 remain exact, with zero audit
batches or model records. The new worker record hash is e0e205fb. No source
recapture, extraction replay, audit call or publication occurred.

Preparation may now use the same paused successor for one candidate-source audit
batch. Do not use the ordinary CLI service wrapper: it also runs source intake
and result reconciliation. Prepare a guarded direct worker/service invocation
with no intake driver, reconciler or publisher. Keep the saved configuration
unchanged during preparation. An eventual single-call limit of 272 must be
explicitly bounded and independently checked before execution. Pin the first
request, existing audit run, complete batch plan and all prior extraction and
reconciliation records. No audit call is authorised by this preparation step.

Root's read-only preflight now passes for guard
`53cdd5cca09e1dee42801d3ad4e1429472ef30800a43ebc59536aba2035f1476`.
It verifies the unchanged complete source baseline, all 33 ordered audit batches
and all 533 original candidates once each. The first batch has 23 targets and
a 128,242-byte rendered prompt. Root read its nine supplied source passages and
all 23 proposed values. Recurring discussions must not become one contact;
the proposal retains its non-binding wording and the later positions retain
their conditions. These are development checks, not acceptance.

Independent final review clears this exact guard. Root and reviewer each ran
the actual audit runner on a copied baseline with one fake response. The complete
postcheck passes at audit version 4 and rejects six deliberate corruptions,
including a changed derivation identity. It replays and compares the complete
output and derivation receipt, preserves invariant run fields, and allows no
extra run, audit, output or model record. No actual-source model call occurred
during these checks. Earlier helper versions are superseded and must not run.

After independent review of this exact guard clears, the manager may execute
it once. Permit one claim and two version-checked updates of successor 55de984f,
and only the first audit request c8114c5b, batch 82beb70d. The call ceiling is
272 in memory for this invocation; the saved configuration remains at 271.
Keep the worker's existing ownership and single-transport checks. Permit a
clean PAUSED result at 229 of 229, or the exact ordinary-run FAILED result if
the one call fails. Failure is not success and must not trigger another call.
Preserve every earlier source file, response, archive, parent job and execution
binding. No intake, extraction, relationship call, publication, recovery RPC,
new retry or production change is included. Inspect the received result and
preservation evidence before authorising any later batch.

The single execution stopped with RECOVERY_REQUIRED, not a completed batch.
It reserved call 272 and made one native attempt. Journal f473e850 retains
CODEX_CLI_TIMEOUT, SIGTERM and a missing final response after 300 seconds.
There is no audit output to validate. Audit run f1b24a66 is failed at version
3 with its first claim and one failed model record e071a660 retained. Worker
record 55de984f remains RUNNING version 5 with local recovery required; no
finalisation update or automatic retry occurred. The startup Code Mode warning
also appears in successful prior journals and does not establish the cause.

Root's independent complete source comparison passes: all 10,827 baseline
files and 260 directories remain, with only the audit file changed and one
new exact-request journal. No prior source, extraction or relationship result
changed. Saved configuration remains limited to 271; actual durable reservations
are 272. The old APPLY helper must not run again. The next action is read-only
recovery preparation and copied-state verification through the existing explicit
timeout-retry path. No additional call, changed provider settings or live
recovery write is authorised by this preparation step.

Read-only recovery design confirms a worker gap. Keep the same ordinary job;
do not force it into the unrelated FAILED-job successor path. A later explicit
host operation must first verify the exact durable timeout, missing final,
terminated native process, failed audit/model/request and retained claim. It
must reconcile the expired database claim, bind that readback to the prior local
record, and archive the old lifecycle through normal worker operations before
reserving a new linked attempt. No direct SQL or manual state-file rewrite is
permitted. The original 272 reservations remain counted.

The next isolated recovery slice may add only the service-role, caller-privilege
database operation and adapter needed to claim that exact RECOVERY_REQUIRED job
after expiry reconciliation. Compare its expected version, full request binding,
host, null claim and LEASE_EXPIRED outcome under a row lock. Bind a persisted
new claim intent and refuse a different token or changed job. Exact readback
after a lost reply must not claim twice. Use the existing public job schema and
claim shape, with the explicit recovery attempt's 600,000 ms provider limit and
660,000 ms lease. This does not change the worker's saved base settings or old
archives. Use a generated forward migration, extensionless rollback, job-store
adapter change and focused SQL/adapter tests only. No worker, CLI, service,
route, source, audit or live database changes are authorised in this slice.
Worker proof validation and crash-safe orchestration remain a subsequent slice.

The five-file claim slice is integrated locally after independent Sol review.
Root caught a clock check before the row lock; the new-write freshness check
now uses the database clock after acquiring that lock. Exact delayed readback
does not create another claim. Root also reproduced and checked a narrow
null-input repair; malformed primitive inputs now fail before database access.
The isolated new and existing adapter checks pass 35 tests, with the final
four adapter tests passing after that repair. Browser roles are refused and
the generic claim operation remains unchanged. PGlite checks serial database
behaviour, not a true two-session lock race. No remote SQL, expired-claim
reconciliation or provider retry has occurred.

The next isolated recovery implementation may change only the worker, its
server runtime and their two tests. Add a recovery-only worker record version
1.3 with closed, content-addressed reconciliation and audit-retry proofs.
Ordinary operations continue to create version 1.2 records. Keep the saved
base timeout and lease unchanged in every record; only the validated retry
proof permits the longer attempt timing. Use that timing consistently for
claim validation, ownership, renewal, provider execution and finalisation.

The dedicated locked operation must verify the exact failed audit, model,
request, invocation and terminated timeout journal with missing final output.
Reconcile only its exact expired database claim, bind the database readback
to the previous local record and archive through normal worker operations.
Persist a new claim intent before calling the new exact database operation.
Preserve every old archive and count the old reservation once. Reserve the
new call durably before transport, increasing the actual example's total from
272 to 273 once. Refuse a caller limit that does not permit that reservation.

Use the existing explicit failed-attempt journal and source-audit recovery
path, with at most one model call and one batch. An already received retry
response replays without transport. Pending or failed retry attempts stop;
they cannot trigger another attempt. Prove restart behaviour after each saved
state and database transition, including received output before audit save.
The normal worker must not silently start a retry from this recovery state.
No CLI, service, route, source, profile, journal-format, saved-run or live
database/provider change is authorised in this four-file implementation.

While checkpoint repair continues, the next independent minimum source-to-screen
slice may add `readAllEvidence(scope, options)` to the existing read-scope reader
in an isolated checkout. Resolve and verify the selected scope once, derive its
allowed evidence IDs internally, and load each canonical document once within
that call. Keep one private evidence projection implementation shared with the
existing single-evidence method. Retain every identity, source-byte, UTF-8,
quotation, membership and context-bound check. Keep the existing zero-byte
context default and 8,192-byte limit per side. Return detached results, never a
partial array after a failure. Do not export a verification token or accept a
caller-supplied allowed-ID list. This authorises only the reader and focused
tests, not serving-object storage, runtime routes, database changes or release
activation. Independent review and exact single/bulk output equality are required.

The bulk reader is integrated locally after independent review. It shares the
single-evidence source checks and keeps a private per-call copy of each loaded
document. Draft and reviewed-release evidence remain separate. Root's focused
reader, cache, server and rendering checks pass 39 tests with no skips. The new
test is registered once in the active suite. The active review and publication
group passes 470 tests with no skips. Root compared all 357 actual saved-result
evidence objects against the unchanged previous single reader: output and
order match exactly, and all three saved package files remain unchanged. This
local comparison took 2,446 ms for bulk loading and 89,036 ms for the individual
reads. The saved 447-proposal draft, trust data and serving manifest also remain
identical. Package, runtime and checklist checks pass another 27 tests. No
serving-object storage or live route uses the bulk method yet, so this is not a
claim of faster live page loading.

Commit b55fbf7 is pushed and deployed to authenticated Preview
dpl_D9EZVnA4rSRsdpcF7erBFmYipEMZ. The stable Preview alias points to it. Root
verified the exact commit, saved evidence output, trust API/page equality,
authentication refusals and checklist equality before and after aliasing.
Uploaded-file checks found only the twelve intended paths changed, with no
private journals or configuration added. The three prior server-data files and
all 65 user-owned files remain unchanged. Production remains on dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj.

The next isolated source-to-screen slice may add serving format 1.1 for the
verified default-context evidence objects. Keep format 1.0 byte-compatible.
The existing authority shape remains unchanged; exact derivation version and
digest select the format. Format 1.1 requires the full ordered evidence array
from the verified reader, matching the draft's own evidence IDs exactly.
Store one bounded, content-addressed object per evidence item. Bind its ID,
length and raw-byte hash in the manifest. Preserve the existing zero-context
semantics, private-field refusals and byte-size limits. Reject a missing,
duplicate, reordered, cross-scope or malformed item as a whole-build failure.
The opened 1.1 reader may expose readEvidence(id), with unknown IDs refused
before any child read. Recheck the selected object's bytes, identity, exact
scope and shape on read. Do not add source paths, caller allow-lists or bypass
tokens. Prove legacy byte equality, lazy reads, adversarial refusals and all
357 actual evidence outputs. This authorises only the pure serving format and
focused tests in an isolated checkout. Authoritative job-state binding,
storage, runtime routes, database changes and release activation remain outside
this slice.

Root ran the read-only actual-result comparison for the proposed 1.1 format.
All 357 evidence objects equal the verified bulk reader, all nine draft pages
reassemble the same 447 proposals, and the complete trust output matches.
Unknown and malformed evidence IDs cause zero child reads. The old 1.0
manifest remains 12100a03 with identical manifest and object bytes. The new
1.1 manifest is 51e51254. Configuration and the three saved package files
remain unchanged; only the helper's own temporary cache was removed.

Root's independent malformed-input check
found that inherited JavaScript object names, including constructor and
__proto__, can select an unsupported format when the digest is explicitly
undefined. The builder then accepts an undefined manifest schema. Require
an explicit supported own-key version and exact digest, with regression tests
at both builder and reader boundaries. The author repaired the isolated
two-file slice. Independent review cleared the exact repair and all 21 focused
checks pass. Root repeated the complete actual-result equality check against
the repaired code: both manifest identities and all values remain unchanged.
The exact two repaired files are integrated locally. No live route uses them.
The integrated serving, draft-page, runtime and checklist checks pass all 58
tests. Type checking and scoped lint pass. The serving test remains registered
exactly once. Authoritative storage and read-route integration are still pending.

Commit 4dde845 is pushed and deployed to authenticated Preview
dpl_DsG7qSaMvTKUnatoUyEuUxCRgm3k. The stable Preview alias points to it.
Root verified READY state and exact commit, then repeated the saved-result trust,
authentication, mixed-scope and checklist checks before and after aliasing.
All checks pass. The uploaded source inventory has exactly the same 1,430 paths,
with only the serving module, its test and this plan changed. The prior three
server-data files remain exact and no private runtime files were uploaded.
Production remains unchanged. This deploy does not enable the faster reader.

The next bounded slice is the pure contract for an immutable database attachment
to an exact READY job and version. Keep existing READY jobs and their five-field
outcomes unchanged. The future database row, not object storage, must supply the
expected manifest ID, raw-byte hash and byte length. A storage-only sidecar was
rejected because a replacement sidecar and replacement child objects could agree
without proving the original output.

The attachment must bind the complete existing serving authority, exact package
receipt identity and manifest descriptor. Validate against the actual READY job,
including its full request binding and outcome, not only matching IDs. Derive or
verify the package receipt identity from its exact existing contract and the
authority's ordered package file descriptors. Use closed plain-data shapes,
detached values and exact supported format/digest checks. Its content identity
does not itself prove database authority or source verification. Reuse existing
metadata validation where practical without exporting a bypass token.

Only the pure attachment module and focused tests, plus a narrow shared metadata
validation change if needed, are authorised in an isolated checkout. Test wrong
job/version, binding, outcome, package receipt, manifest bytes metadata, inherited
keys, hidden properties and accessors. Keep valid 1.0 and 1.1 serving bytes exact.
Do not add a migration, database call, publisher change, route, backfill or live
write in this slice. Later publication must verify and upload every object before
an atomic database operation binds the attachment to the current READY job.
An existing binding with missing or invalid objects must fail closed. Historical
jobs with no binding retain the current full verification path. Reviewed releases
and the lawyer review page's surrounding-source text keep their existing readers.

The pure attachment is integrated locally after independent review and root's
actual saved-result check. All 357 evidence values, 447 proposals, nine pages
and trust data remain exact. Both previous serving manifest identities and
format 1.0 bytes are unchanged. The attachment binds the actual READY job and
package receipt but has not been written to a database. Root's integrated
34-test run passes without skips; type checking and scoped lint pass. Mechanical
checks confirm the six reviewed files match exactly, the new test is registered
once and all 65 original user files remain unchanged. The final input repairs
reject executable values and array-to-string coercion while accepting shared,
non-cyclic plain data. This does not yet improve live loading.

The next isolated slice may implement the private database attachment table,
install/read functions and their database-backed tests. Keep one immutable
attachment per READY job. Installation locks the job and compares its exact
version, full request binding and complete outcome. Identical installation
returns the existing attachment; any different attachment conflicts. Direct
inserts must enforce the same shape and job checks; updates and deletes are
refused. Reads return null only for a historical job with no attachment, and
refuse an existing attachment whose current job binding has changed.

Use explicit server-only grants, row-level protection and caller-privilege
functions with an empty search path. Preserve existing job and receipt bytes.
PostgreSQL compares complete JSON values; it does not substitute its own text
serialisation for JavaScript content identities. The existing pure validator
must check those identities before install and after read. Test malformed
shapes, wrong jobs and versions, exact retries, conflicts, private access,
rollback and concurrent writers. No remote migration, storage upload, route
change, historical backfill or production write is authorised by this slice.
The same isolated slice may add the corresponding server-only database adapter
with read and install methods. It validates detached inputs before a call and
revalidates the returned attachment against the selected job. A lost install
reply permits an exact readback, not another write or a different attachment.

The adapter is integrated locally after independent review. Root's combined
attachment and adapter checks pass 11 tests without skips. It makes one install
write and permits one exact readback after an uncertain reply. No live route or
publisher uses it yet. Database installation and read-route integration remain
pending.

The database slice may also verify the existing content identities, because
caller-privilege installation requires a direct table INSERT grant. This is not
a new identity contract or a general PostgreSQL JSON serialisation rule. Exact
parity must hold for the closed installed attachment domain: ASCII contract keys
and strings, safe integer values and ordered package files. The insert path must
also compare complete nested binding and outcome values with the validated READY
job. The standalone structural/hash check does not establish those nested
semantics. JavaScript validation remains required before install and after read.
Keep rollback SQL outside the forward migration filename pattern. Exercise
successful operations under the actual service role as well as denied browser
roles. Genuine separate-session concurrency remains a later verification need.

The database slice is integrated locally after independent review of the final
three files. Root's integrated attachment, adapter and database run passes all
18 tests without skips. The hostile nested binding test recomputes both content
IDs and still fails at the exact READY-job comparison. The up migration and
extensionless rollback hashes are 1a7ab828 and f34d0b5a; the test hash is
4ad64a69. Mechanical checks confirm exact file equality, single test registration,
syntax, scoped lint and clean diff formatting. No remote SQL has run. The local
database test engine uses one connection, so this is not evidence of concurrent
session behaviour. Storage publication and the faster read route remain pending.

The registered active suite then passes all 1,920 tests with no failures or
skips under its no-network guard. This includes the integrated attachment,
database adapter and migration tests. No build, deployment or remote database
change was part of that run.

The next isolated source-to-screen slice may extract the existing READY draft
projection into one shared pure function. The saved package's raw projection
does not contain the runtime's diagnostics. Using it directly for serving would
change the established pages and manifest. Preserve the complete current
assessment and diagnostics calculation, including all exact snapshot/audit
checks, detached output and public error handling.

Own only a new ordinary-analysis-ready-draft module and test, plus the existing
result-runtime module and test. The function receives the selected job, source
audit profile and verified artifact and returns the exact current draft result
with diagnostics. It does not establish source verification by itself; callers
must obtain the artifact through the existing verified package path. Compare
old and extracted results on fixtures and the actual saved 447-proposal package,
including full draft, diagnostics, page bytes, trust bytes and serving manifest.
Do not change serving formats, assessment policy, routes, publication or live
data in this slice. A subsequent publisher can reuse this same function.

Root's saved 447-proposal comparison of the old runtime and isolated extracted
runtime passes. Full draft JSON, 357 evidence values, nine page objects, trust
data and all serving bytes are identical. Both established serving manifest
identities remain unchanged. Saved package files and configuration are unchanged.
Independent four-file review clears the exact extraction. It is integrated
locally with the new test registered once. Root's integrated 18-test run passes
without skips. The runtime cache, verified-package fallback, evidence/release
paths and error mapping are unchanged.

The next isolated publication slice may add a serving publisher and its test,
and connect it after the existing package delivery in the result publisher and
test. It accepts the exact job, receipt and profiles, never a caller-supplied
trusted draft, evidence array, manifest or authority. It opens the package through
the existing verified delivery path, uses the shared READY projector, and loads
all zero-context evidence through the existing bulk reader. Build only format
1.1 from the exact job, receipt and pinned derivation constants.

Upload and verify every immutable object through existing private result storage.
Then reopen all pages, trust and evidence through the serving reader before
installing the database attachment last. Always release the package. Any earlier
failure must leave no attachment; an uncertain final save permits only the
existing exact readback. Preserve the public DELIVERED result shape. No model,
review, queue, assessment-policy, runtime-route or live storage/database change
is included in this isolated implementation. Exact repeat, partial upload and
lost reply tests must exercise the same publication interface.

The publication slice is integrated locally after independent review and
root's complete saved-example check. It uses one bulk evidence read and rejects
hostile inputs before cloning. A receipt property-order difference initially
changed only manifest representation, not its semantic identity. The publisher
now constructs its three file descriptors in the established field order;
receipt bytes and shared serving formats are untouched.

Root's bounded actual 447-proposal publication check passes with all 368 objects
read and verified before one simulated attachment install. The nine pages and
357 evidence objects retain manifest 51e51254 and attachment 3c37382a. Manifest
length is 146,655 bytes and its raw SHA-256 is
c250557b7e460fd03f9dab69fc518c0f77425cbe0f2de5b3a6feb06821d260d3.
No remote writes occurred. The earlier combined proof was killed before it
completed; the bounded proof replaces that incomplete verification. The new
publication test is registered once. Remote migration, upload and read-route
activation are still pending, so no live loading improvement is claimed.

The following isolated read slice may add only the serving read-runtime module
and test. Its three methods read one draft page, one default-context evidence
item, or the draft trust report. Each request reads the current job once,
validates its supported profiles, reads the exact database attachment and then
only the bound manifest and requested child. It must not read the receipt,
full package, source bundle, audit store or complete draft.

Return a distinct internal historical-no-attachment result only when the
database returns null for the exact READY job. A present attachment with
missing, invalid or unsupported required objects must fail closed, never fall
back. Keep NOT_FOUND and unfinished-job results explicit. Return only the
existing public page/evidence/trust data with necessary status fields, not
private attachment or storage metadata. Validate malformed inputs before reads.
No routes, client, publisher, database, deployment or live reads/writes are
changed by this two-file implementation. Route integration remains subsequent.

The isolated read runtime's six tests pass. Root's saved 447-proposal check
also passes all 367 requested objects: nine row groups, 357 evidence excerpts
and one trust report. Every returned value equals the saved public object.
Each request uses one job read, one attachment read and two object reads,
without reopening a package. The established manifest and attachment IDs are
unchanged. All writes in this check are simulated; no live read route changed.
Independent Sol review clears the frozen two-file slice. It is integrated
locally with its test registered once. Route connection remains in progress;
no live loading improvement is claimed yet.
Root's six integrated tests pass without skips. The independent read-only
baseline check confirms all 65 original user files remain byte-identical.

The first combined test run after publication integration stopped at 916 of
917 tests in its current group. The service integration fixture still rejected
every database function call, including the newly required attachment save.
Its bounded test-only repair must permit the exact attachment operations while
continuing to reject queue mutations and proving save before acknowledgement.
The repaired fixture passes both integration tests. The full suite, type check
and scoped lint subsequently pass. Root inspected the test-only diff: a failed
object upload leaves no attachment, and successful attachment publication occurs
while the worker state still exists, before acknowledgement.

The next isolated route slice may change only the ordinary result route,
the scoped trust API/page loader module and their two existing tests. Use the
small-read runtime for draft pages, analysis-run evidence and draft trust.
Reuse the existing public page decoder without paging the page again. Keep
the existing evidence response validation. Validate the direct trust report
with closed fields, exact job/run/snapshot scope, draft provenance, coverage
and private-data refusal. Share that path between the API and page loader.

Only the exact historical-no-attachment result for the requested job permits
the previous full-package read. Missing, malformed or unsupported attached
data returns an error. Reviewed-release and unpaged full-draft reads retain
their existing behaviour. Authentication, environment, method and query checks
precede all runtime reads. Preserve private no-store responses. An explicitly
injected legacy test runtime may retain its existing tests; the default path
must use the new reader. Test the default construction path as well as injected
readers so that the compatibility seam cannot hide a disconnected feature.
No UI, client, migration, saved data or live route activation is included yet.

The four-file route slice is integrated locally after independent Sol review.
Root found and verified fixes for raw-null fallback, incomplete page-envelope
checks and matching malformed trust identities. Only an exact same-job
historical result permits the old path. Root's saved-example handler check
passes all nine pages, 357 evidence responses, the trust API and trust page
loader with exact public equality and zero legacy reads. No remote writes
occurred. The isolated 24 route tests pass. Combined verification now passes
1,961 tests across nine groups, type checking and scoped lint. All 65 original
user files remain byte-identical.

The manager may now apply only the reviewed serving-attachment forward SQL
20260907225213 to Preview project ioszocoyphyxbgsugumg through the single
apply-migration operation. Root preflight finds the table and all five helper
functions absent, so no existing definition is replaced. The five existing
job rows have aggregate SHA-256
6f256c2345b5d03158ac810452738ac2bbd43d77d204b451240ee84843dcac5d.
The existing result bucket is private with a 52,428,800-byte object limit.
Verify unchanged jobs and bucket, service-only privileges, empty new table
and exact functions afterwards. Do not apply the audit-retry migration yet.

This Preview schema step does not activate routes, publish an attachment or
run a model. The exact extensionless rollback is retained and tested. If a
later rollback follows attachment publication, retain/export its rows first
and revert the application read path before dropping this new schema. Storage
objects must not be deleted. Production remains outside this authority.

The exact serving SQL is now installed in Preview as remote migration
20260908002907, ordinary_analysis_serving_attachments. Root verifies all five
job rows retain the preflight aggregate hash, the bucket is unchanged and
the new attachment table is empty. Row security is enabled. Browser roles
have no table or function access. The service role has only table SELECT and
INSERT, with no UPDATE or DELETE; functions retain caller privileges and an
empty search path. Reading the saved READY example returns exact null as
expected before attachment publication. Audit-retry SQL is not installed.
The installed application client also returns that exact historical absence
under its service credentials. Security advisors report only informational
row-security-without-policy notices. This is intentional for the new private
table: browser roles have no grants and only the server service role can use
it. No browser policy is added merely to remove the notice. See the
[database notice explanation](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

The manager may now backfill only saved READY job 6975f12f, version 3, through
the reviewed temporary helper e62c98b6. Root's default INSPECT passes and
independent Sol review clears its ten MAIN module pins, exact config hash,
double derivation, 368-object byte allowlist, fresh job read and exact final
attachment operation. It may upload only those content-addressed display
objects and install attachment 3c37382a last. It may not rewrite the original
receipt, package, job, source, audit or worker records. Production and model
calls remain excluded. Verify the saved attachment, all read paths and unchanged
job rows after the operation; retain partial immutable objects on failure.

One authenticated baseline request to the old Preview returns its first draft
page in 27.488 seconds to first byte, 27.534 seconds total, with 224,066 bytes
and HTTP 200. This is an observation, not a controlled cold-start benchmark.
Use the same request once on the new deployment for a labelled comparison.

The guarded backfill completes successfully. Preview contains exactly the
expected attachment for job 6975f12f version 3, manifest 51e51254 and original
receipt 20baa1c8. All 368 objects were verified before installation. Root's
post-write check confirms the five job rows retain their aggregate hash and
the private bucket is unchanged. The real installed server client reads the
first 61 of 447 proposals, exact zero-context evidence and the 120-unit trust
report through the new path. No model or source work was rerun.

The manager may now commit and push only the 33 independently reviewed files,
then deploy them from the existing clean Preview staging checkout while
preserving its three untracked server-data files. Do not include any of the
65 original user files, private worker data or temporary helpers. The isolated
worker-recovery implementation is not part of this release. Verify the new
unique Preview URL before moving the existing private preview alias. Do not
promote to Production or change a production hostname.

The reviewed 33-file commit e80691e is pushed and deployed as Preview
dpl_HauoH5sGCjPcoQoy9w7XkQ9wp2Pi. The existing private Phase 0 alias now
resolves to that Ready Preview. Production remains on dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj.
The three private server-data files retained their exact hashes. Browser checks
load 61 of 447 proposals first, then all 447 across nine responses, each below
250,000 bytes. A failed next-page request preserves the loaded rows; retry
completes the list. The displayed evidence matches its exact quotation, with
no page errors or writes. Trust API and page data match, unauthorised reads
return 401, mixed and legacy trust scopes return 400, and the online checklist
matches the committed plan: 48 of 116 tasks and four of nine phases complete.
The existing bid-refinement workspace remains readable with three accepted
facts. Root also verifies its HTTP 200 response through the moved private alias.

The single new first-request timing was lost when the verifier asserted an
incorrect expected page-set identity before printing its captured timings.
It was not repeated as a first-request benchmark. Browser observations range
from 5.637 to 7.675 seconds for the initial display and 13.947 to 15.707 seconds
for all rows, but are not a controlled comparison with the old baseline.
The worker timeout repair remains isolated and has made no further model call.
Independent review requires the saved completed audit response to match the
exact retained retry reply, plus a real-runner offline restart check, before
that repair can be accepted. The separate two-file CLI entry passes root and
independent review with six stub-only tests. Its exact reviewed bytes are now
integrated locally and the same six tests pass there. It has not been used for
actual recovery or deployed. The worker repair must also preserve successful
retry reservations and bind restart state to its exact reconciliation archive.

The four-file worker repair is now integrated at the independently reviewed
hashes dfcae22f, b1df4f40, a93b49cb and c492f0f4. Root and the independent
reviewer each pass all 59 worker/runtime checks. The real local runner fixture
uses fake transport only, retains one completed batch out of multiple batches,
and resumes after the audit save without another transport call. It refuses a
different saved model response. Type checking and scoped lint pass. No actual
recovery or audit-retry database migration has been performed.

The first integrated full test run stopped with five existing migration-test
failures: PHASE1A_MIGRATION_OUTER_WRITER_ACTIVE. Root reproduced the same failure
by running two copies of the migration test file concurrently. The fixture
used a shared temporary parent for the outer writer lock. A new regression
failed on that shared path before the fixture was changed to a private parent
with its own analysis child. Both concurrent runs now pass all 23 checks.
Only the test fixture changed; application lock protections are unchanged.
The full integrated rerun passes with exit zero: 1,966 tests across nine
groups, no failures or skips. The groups contain 26, 318, 952, 470, 68, 16,
43, 25 and 48 tests. Independent review clears the fixture change and repeats
both concurrent 23-test passes. All 65 original user files remain byte-identical.
These checks do not qualify the machine draft or advance a phase checkbox.

Root's initial read-only inspection of the copied-recovery helper passes:
10,828 source files, 274 completed lifecycle archives and 272 durable reserved
calls. It pins the exact current worker state and failed journal. Subsequent
private-copy runs exposed two test-helper defects: a missing required database
method and transport hooks placed inside the recorded provider settings. Both
were repaired without changing product code. The third copy reached the real
runner, then returned recovery-required before reserving a call. Its audit
remained failed with zero completed batches. A fourth private-copy run records
SOURCE_AUDIT_RECOVERY_MODEL_RECORD_INVALID. The saved model identity recomputes
correctly, and its request digest, status and failure code match. Investigation
confirms identical request values and list order, with different object-key
order at source_audit_profile. The saved content store sorted that object's
keys; the recovery comparison incorrectly treated this as changed content.
The bounded repair must compare canonical request content while retaining
the exact request digest, model-record integrity and ordered lists. No actual model
call, original-data change or audit-retry migration has occurred.

The CLI entry also needed to retain the existing parent-job field in recovery
results. Its revised two-file change passes eight focused tests and type
checking. This change followed the 1,966-test full run; that full-run count is
not evidence for the later CLI revision. The separate live-recovery wrapper
passes nine root-run tests with simulated child processes and timers. These
check exact command arguments, result identity, output limits, timeouts and
error redaction. They do not execute recovery. The wrapper still refuses live
execution until the copied-data recovery and installed SQL proofs are present.

The request-order repair is integrated at audit-runner hash 4846362f and test
hash 5acb4816. Independent review clears only the three changed request
comparisons. The new case failed before the repair with the exact copied-run
error. Both recovery paths now prove that different object-key order retains
the same content identity. Changed values and ordered lists still fail before
transport. Root's combined recovery and worker/runtime run passes all 89 tests,
with no failures or skips. The original-data inspection after the failed copy
still matches all pinned source and worker-state checksums and 272 reserved
calls. The next copied-data replay passes the request-content check but stops
at CODEX_CLI_JOURNAL_INVOCATION_MISMATCH before reserving a call. This exposes
a separate exact-prompt identity requirement: canonical request equality does
not prove identical rendered prompt bytes. The retained journal's byte check
must remain unchanged. Recovery must be tested against the original saved
request representation, including a cold reopen, before the repair is complete.
The direct comparison confirms the original rendered hash starts 3c306dca,
while reconstruction starts 5a1d76. Provider invocation settings are identical.
The journal refusal is correct. The next bounded repair must validate the
retained failed request against the independently rebuilt semantic request,
then reuse the retained representation for exact prompt rendering and replay.
It must cover both active recovery and completed-recovery reopening without
changing the journal's exact-byte checks or rewriting failed records.
The retained-request repair is now present locally at runner hash 12a45876
and test hash 6148c7c1. Root and independent review verify that the original
request is used only after exact record integrity and canonical content checks.
Both active recovery modes and completed-recovery readers use it for prompt
identity. Post-provider reads revalidate the failed and completed records before
the atomic save. Both restart regressions open fresh file stores and journals.
Root's combined run passes all 89 recovery and worker/runtime tests. The next
copied-data run is still required before live recovery.
The sixth copied-data run passes at helper hash 6b3ce5d1. Independent
verification recomputes the full inventories: originals and immutable input
remain identical. The working copy changes only the audit record and adds one
retry journal. It saves one of 33 audit batches, preserves the failed model
record and parent journal, and reopens after a forced post-save interruption
without another transport call. Its final result is PAUSED version 9 at 229 of
229 units. The simulated database transitions are 5 to 6 to 7 to 8 to 9;
reservations rise from 272 to 273, with exactly one simulated transport.

The database preflight still finds five unchanged jobs, aggregate MD5
9baa976a62fe0f4d483effc62d31aba2, and no exact audit-retry function. The reviewed
forward SQL remains cbf25c3b. Its exact function-body SHA-256 is
339febe26cc841c46b715bcfd702a81049174f4279535c83bcae01a19815a900,
including the newline before the closing delimiter. Type checking passes.
After final integrated tests, the manager may install only this function in
Preview project ioszocoyphyxbgsugumg, then verify its exact body, caller
privileges, empty search path and unchanged jobs without invoking it. The
extensionless rollback remains available. This does not authorise a production
change, job claim, automatic acknowledgement or a service continuation.
The final integrated suite passes all 1,973 tests, with zero failures. Group
counts are 26, 318, 959, 470, 68, 16, 43, 25 and 48. The exact audit-retry SQL
is installed in Preview as migration 20260908030609. Root and independent
read-only checks match the reviewed function body, JSON return type, caller
privileges and empty search path. Browser roles and PUBLIC have no execution
grant; only the server service role and database owner do. All five jobs retain
aggregate MD5 9baa976a62fe0f4d483effc62d31aba2. No recovery function was invoked
by verification. Security advisors return only the existing informational
row-security-without-policy notices for the private tables.
The live-recovery wrapper now pins the verified copied result and installed
SQL proof. Its hash is a1f7bb72. The final synthetic containment suite passes
all nine checks, and default read-only inspection reports 272 reserved calls
and no pending proofs. After final proof review, the manager may execute this
wrapper once for job 55de984f and failed attempt f473e850, with total reserved
calls capped at 273 and a 600,000 ms provider timeout. It must capture the
terminal result, retain the old attempt, and stop before acknowledgement or
another batch. A failed or uncertain result requires inspection, not another
invocation. Production and automated factual publication remain excluded.
The single wrapper invocation stopped with ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT
before claiming the job. Its error capture is retained and must not be erased
or reused. Database readback still shows the original RUNNING version 5 and
claim. A no-write construction check identifies the cause: the standalone CLI
loads only static catalogues, while the normal service supplies the dynamic
source-intake registry. The configured intake job is therefore absent from both
standalone catalogues. The fix must reuse the existing registry validation
without starting source intake or the service loop. No automatic retry is
permitted; verify default CLI composition and unchanged state first.

The recovery-only CLI catalogue fix is now integrated. The shared loader uses
the existing source policy and registry checks and returns only the two read
catalogues. It does not construct intake, storage, capture or service work.
Ordinary iteration and acknowledgement remain unchanged. Partial source
configuration fails before worker construction. Independent focused checks
pass 19 of 19 tests, including catalogue collision checks. Root's default CLI
probe uses the actual saved configuration and the real composed worker runtime,
with database and recovery execution replaced by refusing or inert test
functions. It finds the exact intake selection and execution, matches the
saved binding, and makes zero database calls. Type checking, scoped lint and
diff checks pass. All 65 original user-owned files remain unchanged. Full
integrated tests are running again because the command composition changed.
The earlier failed result remains immutable. Any next attempt must use a new
one-use wrapper and capture path, pin the earlier failure, and recheck the same
unchanged data and 273-call ceiling. No next attempt has yet run.

The successor wrapper 3cfff267 and its ten synthetic containment checks pass
root and independent review. Its new result path is separate from the first
failure. It pins that failure's exact BINDING_DRIFT capture and the four loader
dependencies; all previous source, state, configuration, proof, timeout and
terminal restrictions remain unchanged. Read-only inspection passes at 272
reserved calls. Database preflight still finds all five original rows with
aggregate MD5 9baa976a62fe0f4d483effc62d31aba2 and the exact installed retry
function. After the integrated suite passes, the manager may invoke this
successor once, then verify the resulting database, audit and file changes
before any acknowledgement or further batch.

The integrated suite passes 1,975 of 1,975 tests, with zero failures: groups
26, 318, 961, 470, 68, 16, 43, 25 and 48. The two added recovery-catalogue
tests explain the increase. The manager is executing the reviewed successor
once with the unchanged 273-call ceiling. No acknowledgement or service
continuation is included in that invocation.

The successor invocation ended with RECOVERY_REQUIRED, not a completed audit
batch. Capture 55bc13f1 records version 9 and
ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN. The retry journal c9705789 retains
CODEX_CLI_TIMEOUT, SIGTERM and no native final response after the 600,000 ms
limit. Database readback confirms RECOVERY_REQUIRED version 9, null claim and
unchanged request MD5 37f5a03158bab835209e7392d68c5982. The local record is
FINALISED for that same result. Do not acknowledge, rerun either wrapper,
increase the call ceiling or begin service continuation. Preserve the failed
retry and inspect its exact source/state changes. The CLI catalogue repair
worked, but the model timeout remains a separate unresolved failure. Safe
diagnosis and the independent SecureWorks delivery check continue.

Root and independent full-tree checks confirm the failure changed only the
audit store and active worker record, adding the one failed retry journal and
one reconciliation archive. All 274 earlier archives, original failed response,
failed model record, source and extraction objects remain exact. Durable
reservations total 273. The audit is still failed with zero completed batches
and a RESERVED recovery event, not a completed audit. A separate synthetic CLI
diagnostic may test a trivial fixed response with the same binary, model,
reasoning and disabled-tool settings, a 60-second timeout and no retry. It must
use no audit journal, database, worker or source write, and must not be recorded
as an audit result or reset the real job's call ceiling.

The separate synthetic diagnostic used one call and returned the exact native
response in 4,535 ms, exit zero, with the same model and CLI settings. It made
no audit, worker or database write and left authentication metadata unchanged.
The Code Mode startup notice also appeared in this successful response, so it
does not alone explain the audit timeout. Saved-data measurements show the
failed batch requests 147 scalar field checks and a 128,242-byte prompt. The
successful six-candidate Metsera batches require at most 54 field checks and
58,661 prompt bytes; SecureWorks maxima are 50 and 55,117. Excess batch load
is now the leading explanation, not a proven cause. Any smaller-profile run
must have a separate identity and retain both failed attempts; do not reset or
silently unblock the current job.

The failure-resolution implementation is isolated and not installed. It must
atomically retain the exact two failed-attempt proofs and change only the
matching RECOVERY_REQUIRED job to FAILED with a distinct exhausted-recovery
code. The old retry rule must not retry that code. Only after exact database
readback may the existing local acknowledgement archive the unchanged worker
record. Independent review found an insufficient migration constraint check;
root also found that the store response was not compared with the submitted
proof. Root confirmed a third issue in the actual Preview database: default
table permissions grant the server role edit and delete access. All three
repairs are now integrated locally. The migration pins the complete old and
new constraint definitions and explicitly removes default table permissions.
The server role receives only read and insert access to retained proofs.
Fourteen focused tests pass, including a separately implemented negative-input
matrix, same-job foreign proofs, missing result halves, exact repeat calls,
rollback refusal and changed-constraint refusal. Type checking passes. The
operator that validates local evidence and archives the old state is still
isolated. No database change, model call or acknowledgement has occurred.

The integrated storage slice passes the full active suite: 1,990 of 1,990
checks, zero failures. Root reconstructed the proof from the actual version 9
worker record and both journal files without a write; its identity is
ordinary-analysis-audit-recovery-terminalisation-proof:c7ac9442e124e7840673788b8ba66e94333cfcddb1807ddcc7ce5a762eaa4814.
The operator must preserve the same job's legitimate version 3 and version 6
archives, selecting only the specified version 9 retry. This actual-history
case exposed an over-broad archive selector in the isolated operator and is
being repaired before use.

The storage-only change is committed as 40e37ae. Preview migration
20260908045054 is installed. Root verified the exact function body hash,
security-invoker execution, empty search path, server-only execution, and
read/insert-only proof-table privileges. Browser roles have no access. The
proof table is empty and all five existing job rows remain byte-equivalent
by aggregate MD5 1953c4bebf611d357ce9fea1616af20b. The installed constraint
hash matches the tested new definition. Security advice contains informational
no-policy notices only, consistent with server-only storage. The Metsera job
is still RECOVERY_REQUIRED version 9; installing the operation did not run it.

The operator review found two further refusal cases before live use. An archived
retry may replay only an already stored matching FAILED result; it must not
create the first failure proof after local acknowledgement. Later unrelated
work may increase the total call count without invalidating that exact replay.
The selected failed audit request, model record and recovery event must also
retain their content-derived identities, not merely their identifier fields.
Both repairs are being checked through the real runtime operation with a
simulated database, including interrupted acknowledgement and lost replies.
The earlier fourteen runtime and command tests did not exercise this new
operation directly and are not sufficient evidence for live use.

The repaired operator is now integrated locally. Its real-runtime test and
neighbouring command/runtime tests pass 15 of 15, including an independent
network-disabled run. Root's copied-actual run through the integrated command
returns the exact c7ac9442 proof and FAILED version 10, preserves all 275 earlier
archives, and leaves all actual source and worker files unchanged. Type checking
passes. The first live invocation refused at its code-hash check before any
database call because the job-store file changed concurrently. No live
terminalisation or acknowledgement is claimed. Root is resolving that overlap
and will recheck the fixed code before proceeding.

The overlapping adapter edit was removed from MAIN before the retry. The exact
frozen operator then completed once against Preview. The database now confirms
FAILED version 10, unchanged request MD5 37f5a03158bab835209e7392d68c5982,
and the expected c7ac9442 proof. Its terminalisation identity is
ordinary-analysis-audit-recovery-terminalisation:12e67a3a05c37a0a23b44d8a75c1efc51d3f1eb3ec8a9ffeaf977908d47fe162.
There is exactly one retained proof and still five jobs. The exact former
version 9 worker bytes are archived, all 275 earlier archives are unchanged,
and every source file is unchanged. No provider call occurred. The default
worker session was used in both root's copied-actual test and the live command.
The injected-session crash test does not by itself prove all real worker
restart behaviour; its isolated persistent-worker coverage is being extended.

Root and the independent source reviewer checked the added relationship
meanings against the supplied text. The Pfizer announcement-timing link keeps
both “on or around” September 22 and “may not be prepared” thereafter. It is
not a hard deadline. The Company Termination Fee's added adverse-recommendation
condition is supported, but its inherited USD field remains unsupported by
the cited dollar symbol alone. Repeated proposal and alias values are not new
events. Mechanically rejected links remain unresolved even where their source
meaning is sound. All stored revisions remain PROPOSED.

Root checked the proposed relationship changes against their supplied source.
The September 11 Party 1 consideration now has competing proposals: the earlier
one carries forward the earlier unspecified CVR milestones, while the later
one includes the amounts without that condition. The September 11 sentence
expressly carries forward the amounts, not all earlier terms. Do not label the
later wording defective merely for omitting that inherited condition. Neither
saved proposal may silently replace the other. The added currency for the
$190 million Company Termination Fee still has the dollar-symbol limitation.
A link to Party 1's stated
interest is not proved wrong merely because the source lacks the word proposal;
its existing bid classification remains a concept-fit question. All revisions
remain PROPOSED, with no human acceptance or automatic qualification.

The corrected trust screen passed the actual local Next page check at mobile
and desktop widths, including expanded data. The earlier clipped synthetic-shell
image is not used as proof. A read-only check against the actual saved
447-proposal Preview job returns identical API and server-page trust data:
120 source units and 22,450 bytes. Unauthenticated requests return 401 and mixed
scope returns 400. No remote write occurred. The checked trust files and source
loading change are now integrated locally, not deployed. Twenty-three focused
checks, type checking and lint pass. The full active suite completed with exit
zero after integration. The same actual saved-job trust check also passes from
the main checkout, with zero remote writes.

Private Preview `dpl_EjGXorokcdZrttrSSFeSBRfJBCe1`, commit `44fae19`, built
successfully. Live API and server-page trust data agree at 22,450 and 63,055
response bytes respectively. Authentication and mixed/legacy-scope refusals
pass. Its checklist matches this plan's committed version. Uploaded source
contains only the three intended private source files; the sole environment
template has empty values. Production remains unchanged. The stable Preview
alias has not moved: the actual expanded mobile trust record exposed one
preserved-indentation overflow that the shallow local fixture missed. A browser
test of `break-spaces` fixes that exact overrun at both 390 and 1,280 pixels
without removing text. That one-line style repair is now being deployed.

The style repair is deployed in commit `f09ac60`, private Preview
`dpl_9rpqKVjU4BfNt9pRV981xeSokUBt`, and now serves the stable Preview alias.
The actual expanded trust page passes at 390 and 1,280 pixels without clipped
text, browser errors or writes. The stable API and server page agree on the
120-unit saved draft; authentication and mixed/legacy-scope refusals pass.
The online checklist matches its committed plan. Production remains on
`dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with its three aliases unchanged.

The live saved-draft test loads all 447 unique rows, keeps labelled details and
source text collapsed, preserves the first rows after a forced next-page
failure, and retries successfully. All nine response groups stay below 250,000
bytes; checked evidence matches the rendered quotation. Loading is not yet
fast enough: that browser run took 33.2 seconds to show the first group and
66.5 seconds to show all rows. A separate direct first-page measurement took
26.2 seconds, followed by 1.27 and 1.18 seconds for the same response. A local
fresh-cache read took 6.90 seconds, of which package delivery took 6.23 seconds;
parallel object reads took at most 1.76 seconds. These are diagnostic readings,
not a speed guarantee. Cold package validation and storage remain under review.

A read-only timing probe on the saved 447-proposal package completed with exit
zero. Cold first-page time was 8,182 ms; repeat time was 403 ms. The complete
display remained byte-identical. The saved-source context check took 2,670 ms,
the saved-audit check 1,732 ms and evidence reading 2,915 ms. These measurements
overlap and must not be added. Cold source and audit validation remain material
costs; no validation is removed on the strength of this probe.

Two isolated implementation slices are in progress. The trust page and its API
will require an exact saved job, with an optional reviewed-release identity,
through the existing checked reader. They will refuse mixed or legacy deal-only
scope and show recorded exclusions and provenance without completeness claims.
The omission experiment extends the existing candidate-source audit under a new
2.2 profile and 1.5 output contract. It assigns every source unit an explicit
omission-check outcome, including units with no candidates, and keeps any new
proposals separate from the original snapshot. Existing 2.1 outputs and IDs must
remain unchanged. Offline tests come first; no further live call or ordinary
service default change is authorised by this implementation slice. Neither slice
changes the phase order or qualifies automation.

The omission cold-reopen test found a mismatch between the new profile's scope
and the stored audit's scope. Its one-line repair retains old profile values.
Independent review then found four further gaps: clarified snapshots were
refused, omission outcomes could lack target-passage evidence, the default issue
reader chose the old version, and producer records were not bound to the complete
expected request. These repairs remain isolated. Passing the initial eleven
tests did not establish that the feature was ready to integrate or run live.

The omission slice is now integrated after independent review and root repair
checks. The 1.5 prompt requires target-unit evidence for every outcome. The
inventory includes a candidate whose main or supporting evidence touches the
target, and the public CLI request checker accepts that supporting-only case.
An exactly represented proposal remains raw machine output but cannot count as
a valid recovered omission. Every proposal binds to its saved producing model
record and exact request and response. Old contract scope stays fixed even if
an extra profile property is supplied. None of this changes ordinary defaults.
Root's 129 focused checks, including seventeen omission regressions, type
checking and lint pass. The actual 447-proposal saved Preview job still reopens
through the integrated reader with identical trust data and no remote writes.
All 65 original user-owned files remain exact. The full active suite completed
with exit zero after integration.
The first real omission experiment remains unexecuted; its proposed sample is
a negative/duplicate control, not proof of missing-fact recovery or completeness.

The next bounded experiment is now authorised: at most two tool-free CLI calls
against the private derived sequence-82 sample, using audit profile 2.2 and
output contract 1.5. Keep all four original candidates. Do not alter the saved
447-proposal analysis, ordinary service defaults, or any review state. The
inspected runner has SHA-256
`e3e687cfd701dd774e18ad46114e6eb1610164e7c3a1a733d8c27c3c8ffd8969`.
Its read-only preflight verifies source, derived sample, request and code pins.
It refuses an existing execution directory and permits no replay or hidden
retry. Preserve received responses before validation. Assess whether the model
invents a duplicate or mistakes execution versions for signing; do not infer
positive omission recovery or coverage from this negative control.

The first execution stopped after one native invocation with
`CODEX_CLI_NONZERO_EXIT:CONFIGURATION_INVALID`. Its journal contains no model
answer, and token use and cost are unavailable. The audit run is failed, despite
the wrapper returning exit zero. Preserve that failed attempt. No second call
or retry has occurred. The runner selected the Homebrew CLI by default rather
than the explicitly configured binary used by the working ordinary service;
version 0.145.0 does not recognise disabled-feature flags required by the adapter.
The ordinary service explicitly uses version 0.153.4. A fresh pinned runner is
being prepared without changing the disabled-feature list or failed records.
This is not a model-quality result.

Root inspected the fresh corrected runner, SHA-256
`9da7d99f9bbff5e1a52853153fdf09d2fa1fa9f9031ca91229a58eca81a00fe7`.
It pins the working 0.153.4 binary and invocation settings and uses a separate
execution directory and audit key. At most two new live calls are authorised
for this negative control after its preflight passes. Preserve the initial
failed invocation; do not replay it or erase it from accounting. The corrected
wrapper must report audit failure as a nonzero exit after saving its result.

The corrected experiment completed with two live calls, zero replay and exit
zero. Audit
`candidate-source-audit:813fc86121211598212d94f59d2fefdd7ff4cc1344a111def6f177790421d408`
records all four original candidates and no additional material proposal. Its
reason correctly distinguishes shared execution versions from signing. It
does not turn the termination fee into adviser compensation. Root read the
full returned findings against the source and reopened the audit through the
current reader with no writes. The two calls report 54,433 input and 4,182
output tokens; cost is unavailable. The initial failed invocation remains a
separate preserved attempt. This is a passed single negative control, not
positive omission recovery, human acceptance or automation qualification.

The omission validator proves source bytes and structural fields, not every
semantic distinction. Exact duplicate detection does not necessarily catch a
paraphrased duplicate or a different concept for the same event. A new proposal
still needs concept-fit and source assessment before automation qualification.
Do not label an empty structural-error list as proof of legal meaning.
Independent source review also identified a concern in the original-candidate
pass: the paragraph dates document sharing, not necessarily the negotiations
that led to the spending and termination-fee terms. The two saved negotiation
date fields must not be treated as qualified merely because the model labelled
them supported. This does not change the passed no-duplicate outcome.

The candidate-free opening paragraph describes recurring strategic reviews.
Its empty inventory alone does not prove a missing material event. Do not force
that recurring practice into one dated event or use it as an unquestioned
positive-control target. A definite missing-fact sample is still required.

Commit `15dbf9c` is deployed as private Preview
`dpl_6BeTcuWDBjorQBHfQFcW7Kss2Af6` and serves the stable Preview alias.
Live trust API and server-page output agree. Authentication and mixed-scope
refusals pass. The browser loads 447 unique labelled rows, retains collapsed
details and source text, and recovers from a forced paging failure. Expanded
trust data fits 390- and 1,280-pixel widths. No remote write occurred. Production
remains unchanged. The first group still took 29 seconds in this browser run;
this is not a performance acceptance.

The isolated copy-removal experiment showed no reliable speed gain across
repeated actual-package measurements and will not be integrated. The next
read-only design examines precomputed display pages tied to an exact digest
in authoritative job state. A self-hashed storage receipt is insufficient.
Existing jobs must retain full verification. No implementation or migration is
authorised by this design investigation.

The bounded implementation now authorised is the pure serving-object format
and its hostile-input tests, in an isolated checkout. Reuse the existing draft
page planner and trust projection without changing displayed meaning. Bind an
exact ordered page set and content-addressed child bytes to source, run,
snapshot, audit, profiles and derivation version. The future reader must obtain
the expected manifest digest from authoritative job state, never from a receipt
or caller-supplied verification flag. New bound jobs must fail closed on missing
or altered objects; historical jobs retain the current full verification path.
This first slice must not change runtime routes, READY outcomes, database state
or publication. Integrate only after independent architecture review and exact
output-equality tests. The subsequent worker and database integration remains
necessary before any first-load improvement can be claimed. Reviewed output
requires its own immutable release binding and cannot borrow the draft binding.

The pure serving format is now in the main checkout but is not connected to
runtime routes or authoritative READY outcomes. Independent review found and
cleared seven input, byte-binding and evidence-scope defects. A further actual
447-proposal inventory identified nested event, meeting and bid references that
needed recursive evidence checks. Those checks now include revision field
evidence and exclusion values. All twelve focused tests pass, including refusal
of hidden properties without executing getters. The first saved-result equality
check reproduced all 447 proposals, nine pages and trust data exactly. Repeating
that check after recursive validation also passes, with the identical manifest
ID and all 357 allowed source references retained. The derivation
digest identifies the declared format contract, not the implementation file
bytes. Runtime integration must retain explicit version discipline.

The broader test run started before the final nested-reference repair and
loaded the intermediate failing test. It is not a passing full-suite result.
The repaired focused check passes; all remaining active test groups completed
separately with exit zero. Type checking and scoped ESLint also pass. All 65
original user-owned files retain their exact bytes. No loading-speed acceptance
or deployment of this serving code is claimed.

The source-loading change performs one full released-core document validation
per load, not two. It retains an immutable copy of the checked identity and
still refuses changed source. An actual saved-source test observes exactly one
validation. The saved 447-proposal result remains byte-identical across all nine
response groups and all evidence reads. One local cold read took 7,135 ms and
its repeat took 450 ms. These measurements do not establish a fixed speed gain;
remote storage and remaining validation still take seconds.

The recorded SecureWorks 84/85 split-opinion fixture is now active. Root compared
both full candidate identity inputs, four source units, both request windows and
both raw findings with the exact saved records. Four tests independently check
content identities, hashes and byte quotations. Opposite historical concept-fit
answers remain recorded without an agreement or automatic-collapse rule.

Do not change collective-label completeness under an existing process contract.
Read-only replay confirms that changing the one-member batch 15 repair from valid
to invalid would change the stored audit identity and break cold reads. Preserve
the current unsupported-concept warning. A future version may require two distinct
members for completeness while still allowing partial values to be represented.
The batch 33 joint-adviser proposal also retains a contribution-attribution issue;
an exact name-substring rule would not safely resolve pronouns, aliases or meaning.

Root checked all 182 citation instances across SecureWorks audit indexes 64-71
against their exact supplied source units: each is an exact unique quotation.
These batches contain 37 candidates and no repair proposals. Source meaning checks
retain conditional fees, reported risks, aggregate Board reasoning and adviser
qualifications. Index 69's termination-right value omits the source's counterfactual
wording; index 70's Board-factor account omits the non-exhaustive warning and is
already flagged for unsupported event classification. Neither value is repaired
or accepted. An additional check of index 73 found one malformed source reference
among 31 citation instances. The previously recorded replay confirms PARTIAL
evidence and SOURCE_AUDIT_CITATION_OUTSIDE_BATCH, with the raw response retained.
No retry is needed for that citation defect.

The current read-only SecureWorks inventory confirms extraction run 1b94a630:
312 completed units, 47 relationship batches and ready snapshot d84611f3 with
510 candidates, 547 proposed revisions and 373 unresolved references. Source
audit 4715924a is ready at 94 of 94 batches. Its 510 field assessments comprise
469 SUPPORTED and 41 PARTIAL results, with 48 repair proposals, 191 candidate
issue rows and two dependency issue rows. These machine results are not legal
acceptance or qualification. The exact current run remains local; the review
route still exposes the older SecureWorks draft. The next delivery check must
bind this saved run without repeating extraction or substituting older data.

The exact saved SecureWorks audit uses six candidates and a 98,304-byte batch
limit. The resolver previously recognised only 32/98,304 and 6/65,536, which
made this ready audit appear not run through that interface. The distinct
phase2-concept-fit/2.1-six-candidate-96k entry is now integrated after root and
independent review. Its digest is a0d5fb8470d446c104d00fd1a7bb54b0eab12c8c74a27de6d1e8e0ab53f31377.
Both earlier profiles retain their exact digests. Independent neighbouring
tests pass 141 of 141; root's six integrated resolver tests pass. Local package
preparation is in progress with database and model calls forbidden. No new
live SecureWorks job or result is claimed.

Root repeated preparation through integrated MAIN with networking blocked and
no database or provider supplied. The hypothetical READY job exports and
reopens the exact d84611f3 snapshot and 516b0ef1 audit, retaining 510 candidates.
Its three files total 24,840,347 bytes and match the independently prepared
file hashes. All 7,787 source files remain byte-identical. This proves local
preparation only. Live reconciliation correctly blocks on the Metsera host's
RECOVERY_REQUIRED row before reaching delivery or the call-limit check. Merely
acknowledging the local state or enqueueing a new profile does not unblock it.
Do not bypass this guard with a direct publisher or a relabelled host.

The ordinary worker now has an isolated zero-call reuse proof for this exact
SecureWorks result. Root inspected the retained FINALISED worker record:
READY version 3, 312 of 312 units, the exact d84611f3 snapshot and 516b0ef1
audit, with no call reservation. The source bundle, analysis store and audit
store match the authoritative files. The prepared distinct selection is
secureworks-ready-six-96k-v13, with job identity
ordinary-analysis-job:11c2f5c678917284e2fa9f6655c178e7169fbf23af68ce5dd0f2246f37b95fc4.
No live job exists from this proof. Actual delivery must first resolve the
existing host blocker and preserve the shared worker's accumulated call
history; do not reset it merely to obtain a zero remaining-call allowance.
The service-level check exposed a separate restriction: with no active state,
the exhausted call budget does not currently admit a new ordinary queued job,
even when that job's saved result is ready. A narrowly scoped worker preflight
repair is authorised to verify that exact saved extraction and audit before
allowing zero-call delivery. It must retain the final reservation guard and
all prior call accounting. Raising the limit to permit a fresh model call is
not the chosen delivery path.

The zero-call delivery repair is now integrated after independent review.
Root found and fixed an adapter mismatch: the existing host-job reader did not
accept QUEUED or PAUSED, although the new check needed those statuses. The same
bounded, validated read path now accepts both; the real SQL test covers each.
The check also refuses a source writer lock, a running saved extraction,
competing queued or paused jobs, and a different extraction profile. The final
call-reservation guard is unchanged. Root's combined store, worker, service and
recovery checks pass 105 of 105. A copied-actual SecureWorks worker/service test
retains 273 reservations at a 273 ceiling, with zero provider or source-intake
calls and one simulated publication and acknowledgement. That test does not
itself prove live storage delivery. The live host now has 276 archives, no active
worker file, and the same 273 accumulated reservations after failure resolution.

The stable integrated suite passes 1,994 of 1,994 checks, with its ten relevant
code/test hashes unchanged from start to finish. Type checking passes. A later
test-only addition uses the default real worker session for archival and fresh
runtime replay; that focused test also passes and was independently reviewed.
The 65 original user-owned files remain unchanged. The repaired delivery path
is verified locally; live SecureWorks delivery is the next action.

Commit a69e2e0 is pushed and serves the stable private Preview through deployment
dpl_7MB98cqJfv5NgHucCxFLW1mxKLZa. Root verified authenticated HTTP 200 for the
checklist and prior saved job on both the unique deployment and stable alias.
The checklist matches the committed plan exactly. The in-memory SecureWorks
service configuration passes its check with the original state directory,
276 archives and 273-call ceiling. Its one-iteration normal delivery is running;
no successful live SecureWorks attachment is claimed until its result is read.

The live SecureWorks job reached READY version 3 with the exact d84611f3
snapshot, 516b0ef1 audit and 312 of 312 units. Its worker call field is null.
Normal delivery then failed and retained that FINALISED READY state without
acknowledgement. Root reproduced the failure offline: the exact package prepares
and reopens, but the serving-artifact builder refuses DRAFT_INVALID. The next
action is to identify and correct that page-contract mismatch, then retry only
delivery. Do not re-enqueue the job, repeat extraction or raise the call ceiling.

The failure is now minimised to a captured 222,277-byte first page containing
48 proposals. The builder preserves candidate_exclusions and semantic_coverage,
but the client decoder's closed field list rejects both. The complete package
and receipt are already stored; no serving attachment or child object was
uploaded. The planned twelve pages fit the size limit. Repair both the paged
reader and the affected unpaged fallback using the same strict public field
rules. Preserve exclusion evidence and coverage qualifications; dropping them
or allowing arbitrary extra fields is not an acceptable repair.

The paired-field repair is integrated locally. It validates the existing public
exclusion shape, global source-evidence membership, exact partial-coverage and
trust agreement, and unique exclusion IDs. Repeated local output indexes remain
valid across different extraction outputs. Reviewed-release reads still refuse
these analysis-only fields. Root's original offline preparation and serving
reproduction now succeeds with 425 serving objects. Eighteen page/route tests
and type checking pass; the independent network-disabled page, route, artifact
and publisher set passes 47 of 47. Final independent review and Preview delivery
verification are still required before marking the serving failure resolved.

Independent review is clear. The stable full active suite passes 1,997 of 1,997
checks, with all five repair hashes unchanged during the run. A final one-line
plain-data check rejects executable or non-JSON values before validating the
paired metadata; that exact change was independently reviewed and its focused
serving checks pass in the isolated checkout. Root is verifying the final
integrated version before Preview deployment and delivery-only retry.

The final integrated hardening passes all 47 focused serving checks, type
checking and the unchanged captured first-page reproduction. Its exclusion and
PARTIAL coverage remain present. The repair is ready for private Preview.

Commit 4ac0b9f is pushed and serves the stable private Preview through deployment
dpl_AHauMLiZFBW2kMaKjprzNdPfZJCr. Authenticated checklist and saved-job page checks
return HTTP 200 on both the unique deployment and stable alias. Production is
unchanged. The normal delivery-only retry has now completed successfully for
SecureWorks job 11c2f5c6, without enqueueing or making a model call. The service
retains 273 accumulated reservations, preserves all 276 earlier archives and
archives the finished worker record. Database readback confirms READY version 3,
the exact saved run, snapshot and audit, and serving attachment
ordinary-analysis-serving-attachment:c297231bfa7d7ab79310ae5c1bb6d785bcb18d2b00ed87fae534d8e6a867b36d.
Its manifest is 169,263 bytes, SHA-256
8032abb2a7a8d81bc420e1295a5f5e2961674ffd935227e89a37709c37ad137e.
All twelve live pages now return HTTP 200 with private no-cache headers. They
contain 510 unique proposals; the largest page is 223,676 bytes. Cursor order,
page-set identity, the exact exclusion and its evidence, and PARTIAL coverage
all pass. The first browser group loads in 3,268 ms in one observed check.
However, the final browser transition still fails: acceptDraftPage calls
readyResult after verifying the complete page set, and that final reader still
rejects the paired exclusion fields. Removing this assertion from a verifier
does not resolve the product defect. Repair the remaining client reader with
the same strict public validator and verify the actual final transition before
claiming complete browser delivery. Delivery is not factual acceptance or
Phase 2 completion.

Root reproduced that exact final transition in a real browser: the first group
and Load more work, the checked-source request returns HTTP 200, and the final
Load all action displays the verification error after twelve page responses.
The client repair is now integrated following independent review. It reuses
the same strict public exclusion validator and does not remove qualifications.
Root's 49 focused client, page and route checks pass. A retained capture also
passes the actual exported page flow with the repaired client. The exact screen
transition still needs verification on the next Preview deployment.

The permanent regression now exercises acceptDraftPage and
loadRemainingDraftPages through the final result reader, rather than stopping
at page-set verification. It fails with the former client and passes with the
integrated repair, preserving the exclusion, source evidence and partial-trust
fields. Root verified the exact integrated test. Type checking passes and all
65 original user-owned files remain byte-identical.

Commit 6d74064 is pushed and serves the private alias through deployment
dpl_DmX3pn99mGuBFtVLnimh6qArLTCN. Authenticated unique and stable checks return
HTTP 200 and the online checklist matches that committed plan, at 48 of 116
tasks and four of nine phases. The live exported page flow now passes through
the final result reader. Root's real browser check also passes: the first 48
rows load in 2,600 ms, Load more reaches 94, checked source text opens, and Load
all reaches 510 displayed proposals. All twelve result requests and the source
request return HTTP 200, with no page error or write request. The single empty
framework screen-reader announcement is not a product error alert. The saved
exclusion and PARTIAL coverage remain visible. The final-assembly defect is
resolved on Preview; Production is unchanged.

All 1,998 active tests on commit 6d74064 have passed across bounded runs.
The first clean-stage run exposed missing local dependency and source-fixture
paths, not a reader assertion defect. After linking the existing dependencies,
the two affected process checks passed. The twenty fixture-gated checks then
passed using only read-only source fixtures; their output destinations were
temporary directories. The remaining active groups passed and all pinned code
and test hashes stayed unchanged. This is aggregate coverage, not a claim that
one final command printed 1,998 passes. The old and new live page captures are
identical except for the outer deployment-commit label: the client repair did
not change the 510 proposals, their diagnostics, sources or exclusion.

The new Metsera six-candidate audit starts through the normal service using
the saved 229-unit extraction, not a new source fetch or extraction. Its exact
new job is ordinary-analysis-job:4525a0fdb4d938ea1bdbc4a59f70191103a722906e7037212275495bb649c083.
The independently reviewed helper passed its read-only checks: no active host
or source job, 277 preserved archives, 273 accumulated reservations and the
SecureWorks READY result already stored. Its one-use execution permits only
one additional reservation, to 274, then one clean pause. The source-intake
settings are omitted only from this in-memory execution configuration. The
saved configuration and original failed Metsera job remain unchanged. This
first batch completed with exit zero and the exact first six findings saved.
Database readback confirms PAUSED version 3 with a clean pause. The audit is
partial at one of 95 batches and the worker retains 274 reservations. All 277
earlier archive files are byte-identical. The model record reports 168,367 ms,
23,961 input tokens, 6,784 cached input tokens and 5,453 output tokens; dollar
cost is not reported. Root read the two supporting source paragraphs and all
six findings. The recurring conversations are not treated as one contact,
four expressly dated agreement executions retain support, and the unregistered
standstill category remains uncertain rather than gaining automatic approval.
These findings are development checks, not lawyer acceptance or qualification
for automatic publication. The next independently reviewed continuation is
now running on the same job and audit, with no enqueue or source fetch. It
allows at most eight further calls, to a cumulative 282 reservations. It
preserves the existing 278 archives, first batch and model, failed prior audit,
source and extraction. Its final check requires matching new archive, model
and completed-batch counts, unchanged job identity and a clean pause.
That continuation completed with exit zero: eight new calls, nine of 95
completed batches, 282 accumulated reservations and 286 archives. The final
preservation checks passed and the same job is PAUSED. Root independently
read the saved audit and its nine completed model records. The next bounded
continuation has now started against this exact saved state, without a new
enqueue, source fetch or extraction. It permits at most eight new calls, to
290 reservations and at most seventeen completed batches. Independent review
required the baseline to match the exact planned nine-batch prefix, with all
nine model records complete, uniquely identified and in matching order. Root
verified that repair before starting the one-use helper.
That continuation stopped on its first new call at the 300-second provider
timeout. Root observed exit one and read the saved worker and response journal:
the audit remains at nine completed batches, the job requires recovery, and
the attempted response is missing. The journal records SIGTERM and no validated
output. The one-use helper must not be rerun. Diagnose the exact saved failure
and use the existing bounded recovery mechanism only after its evidence checks;
do not treat this attempt as a completed tenth batch.
Readback confirms RECOVERY_REQUIRED version 30, null database claim and the
exact provider-state-uncertain outcome. The local FINALISED record retains
the prior version 29 claim. Durable usage is 283, with 286 completed archives
and the failed call still active. Current source, analysis and configuration
hashes match the fixed baseline. The nine completed model records still match
the exact planned prefix. No persistent pre-call archive-hash list was saved,
so the archive count alone is not claimed as byte-for-byte preservation proof.

The existing retry operator refuses this exact state before a provider call:
it accepts local recovery paired with database lease expiry, not an already
finalised provider failure. Its database claim function also accepts only lease
expiry. A second issue selects one failed audit globally, although the preserved
directory now contains both the old failed audit and this new failed audit.
The bounded repair must select the named failed attempt exactly, preserve the
old recovery contract, distinguish the new reconciliation origin, and keep a
second failed attempt eligible for the existing exhausted-retry resolution.
No saved state is rewritten to imitate an expired lease. The real retry remains
unstarted while this isolated repair and its independent review are completed.

The isolated database repair now passes 23 checks for the separate
provider-uncertain claim function. The original function also retains all 15
passing checks. The new function accepts only the exact saved request, host,
version and failure outcome, with a ten-minute provider limit and eleven-minute
claim. Tests check lost-reply recovery, rejected malformed or stale claims,
service-only access, and unchanged original function and job data through
installation and rollback. No live database change or retry has run. Independent
review and the worker's two-failed-audit selection tests remain required.

The repair subsequently passed independent review and all 103 integrated
worker, store, database and failure-resolution checks. Type checking, lint and
the original 65 user-file preservation check pass. Its real-file selection
test preserves two failed audits, refuses the old profile and unrelated attempt
without writes or new calls, then retries only the exact current attempt.
The new worker record format is 1.4 with recovery proof 1.1; the existing 1.3
and proof 1.0 retain their exact pairing. Crossed versions are refused.
The separate database function is installed only in Preview project
ioszocoyphyxbgsugumg. Readback confirms service-only execution, no security
definer, an empty search path and the unchanged old function definition.
The reviewed one-use helper has now started one ten-minute retry, with durable
usage capped at 284 from 283. Before starting, it saved a private full baseline
including all 286 archive hashes and the exact original active worker bytes.
The retry returned an accepted answer and saved batch ten. The audit is partial
at version 32, with ten completed batches and eleven model records, including
the unchanged original failed model record. The worker nevertheless finalised
as recovery-required version 33. The one-use helper correctly refused to call
this a clean pause. No further model call is authorised by that helper. The
saved answer must be diagnosed and reused without a new provider call; the
already-finalised worker state must not be rewritten to imitate an earlier
processing stage.
Read-only preservation checks confirm all 286 prior archive files, four
immutable input files, ten prior model records and nine prior batch outputs
and derivations remain unchanged. Durable usage is exactly 284. The recovered
batch returned before another batch was requested. Its saved pause reason was
null, causing the local runner to report an incomplete audit without a clean
pause. The worker then mapped that result to recovery-required. Fixing the
pause flag alone does not resolve the already-finalised version 33 job; an
exact evidence-bound, zero-call state correction is being prepared.
The causal regression now covers both received-response recovery and an actual
failed-attempt retry with more than one audit batch. Reverting the new pause
reason in memory makes the failed-attempt test fail; the fixed version passes
and starts no next batch. The original active worker's exact 3,700 bytes are
retained inside the private baseline, with their recorded file hash confirmed.
The proposed state correction uses a separate saved proof and database receipt,
without a fresh claim or provider reservation. Its database and proof checks
pass 38 tests, including malformed inputs, lost replies, later-version reuse
and rollback of the job update if receipt insertion fails. The full operator
and its saved-evidence checks have now passed independent review and are installed
locally. The database change is installed only in private Preview.
The isolated actual-data rehearsal now passes. It reads the saved source and
responses, uses copied worker files and a fake database, and makes no model
call. The first correction produces PAUSED version 34 in memory; a fresh
runtime returns the exact same receipt. The reservation count remains 284.
All actual source, worker-history and configuration files remain unchanged,
and the copied original worker file is archived byte-for-byte. Tests for
interrupted writes, lost database replies, conflicting saved proofs, unrelated
active work and hostile evidence now pass. The integrated package passes
132 checks, type checking and lint. The exact reviewed correction has restored
the actual Preview job to PAUSED version 34 with no new model call. Its
receipt is `ordinary-analysis-completed-audit-retry-reconciliation:50ee30f456db75a8de236be00447c9cf951493e3162bcf26c87307e540e1616e`.
The reservation count remains 284. The original active record is archived
byte-for-byte, all 287 earlier archives remain unchanged, and the source,
audit and model records are preserved. No active worker record remains.
The next bounded eight-call continuation has saved batches 11 through 18.
The job reached a clean pause at version 58. At that checkpoint the audit had 18 of 95 batches,
19 model records (18 completed and the preserved failed attempt), and no
failure. Durable reservations are 292. All eight new response records have
valid saved hashes, pass the production response reader, and match exactly
one new model record each. Eight worker archives were added. All earlier
response files, archives, models, outputs and derivation records are preserved.
The continuation helper's final check incorrectly required a null pause
reason. The normal worker saved PAUSE_REQUESTED. Independent read-only checks
passed every other final condition, including the checks after that assertion.
Do not rerun this completed operation. The next eight-call helper must start
from this exact saved state and accept the normal pause reason. Both independent
reviews and the root preflight passed for that corrected helper. The next
eight-call continuation completed with durable reservations at 300.
It saved exactly batches 19 through 26 and ended at cleanly paused job version
82, audit version 80, with 27 model records and 304 worker archives. Independent
checks confirmed all eight new response-to-model matches and preserved every
prior response, archive, model, output and derivation. The next separately
identified eight-call continuation passed both independent reviews and root
preflight. It saved batches 27 through 31, then batch 32 timed out without a
final answer. The job stopped at recovery-required version 100 and audit
version 97. Its 31 completed results and both failed model records remain
intact. A retained claim for the failed batch is expected and is bound by the
recovery preflight. The reviewed single retry saved batch 32 within its
ten-minute limit, using exactly one additional call. It stopped at paused job
version 103 and partial audit version 99, with 32 completed batches, 34 model
records and 307 durable reservations. It did not start batch 33. The original
failed state is retained in the sealed baseline. The completed retry state was
then archived byte-for-byte through the normal acknowledgement operation.
There are 311 worker archives and no active worker state. The next eight-call
group must start from this exact checkpoint; the old 34-to-42 helper is stale.
That next group saved batches 33 and 34, then batch 35 timed out without a
final answer. The job stopped at recovery-required version 112 and audit
version 107, with 34 completed batches, 37 model records, 310 reservations
and 313 worker archives. All prior records passed independent preservation
checks. The fresh single-retry preflight binds the exact retained failed-batch
claim and caps total reservations at 311. Do not rerun either completed or
failed continuation command. The single retry then saved batch 35. The job is
PAUSED version 115 and the audit is partial version 109, with 35 completed
batches, 38 model records and 311 reservations. Independent checks confirmed
that all prior source files, journals, archives and model records were preserved.
Normal acknowledgement then archived the final worker record byte-for-byte.
There are now 315 worker archives and no active worker file. The job remains
PAUSED version 115. The next continuation must start from this checkpoint.
The worker now accepts older completed records with a shorter model timeout
and the same one-minute saving margin. Active records still require exact
settings. The 60 worker tests pass. A read-only rehearsal against all 315 real
archives preserved every file and counted exactly 311 calls. Only then were
the two local operational settings changed from 300000/360000 milliseconds
to 600000/660000 milliseconds. No model, prompt, profile or source rule changed.
The next eight-call continuation then completed batches 36-43 and stopped at
its exact limit. The job is PAUSED version 139 and the audit is partial version
133, with 43 completed batches, 46 model records and 319 reservations. No
completed answer was rerun. The completed helper must not be executed again.
Independent verification found 323 worker archives and no active state. All
311 prior journals, 315 prior archives and 38 prior model records were retained
exactly. Both saved execution records passed their integrity checks.
Source review found no new defect class in batches 36-43. Batch 42 correctly
proposed repairs for literal-currency and cash-timing assumptions. Batch 43
missed those known defects in two calculations and also treated an extraction
boundary note as substantive bid-change wording. These remain development
failures, not human-approved facts or automation qualification.
A recorded three-test development control now pairs batch 41's actual removal
of source-boundary commentary with batch 43's missed removal. It retains both
complete received model records and all supplied source text, with fixed
identity, response and byte checks. Root compared both records to the saved
run and confirmed exact equality. The expected batch 43 wording is kept
outside the received model output and is not human adjudication. These tests
record the defect; they do not claim the model has been repaired.
Batch 49's proposed normalisation adds a second Board action to an already
supported atomic decision. The added direction to maximise Party 1's upfront
value already exists as a separate candidate from batch 48. Root and independent
source review reject that proposed merge as duplication, not a missing fact.
The original decision remains supported as written. The other five batch 49
findings and the proposed attendance links match the supplied source. This is
an existing atomic-candidate rule, not a new concept or model-profile change.
Batch 51 also repeats a known classification error. Its source expressly says
“various conversations”, but the model marked the single-contact candidate
UNCERTAIN. Multiple conversations do not meet the defined single-contact
meaning, so the expected result is UNSUPPORTED. Root and independent source
review agree. The received output remains unchanged. The separate bid and
negotiating-position findings match the source. No new fixture is needed.
Batch 55 repeats two existing proposal-check failures. The adjusted,
source-labelled September 20 Party 1 Proposal is jointly derived, but the
model reports only the target origin of its earlier term sheet. It also
identifies a base plus adjustments without supplying the required combined
proposal and separate consideration chains. The cash funding and dividend
must count once, not as two payments to shareholders. The received answer is
preserved. Existing controls already cover joint origin and incomplete
proposal composition; no new fixture or model-profile change is added.
Batch 60 repeats the calculation-support failures. Two calculations treat
the dollar symbol as express USD support. The Guggenheim valuation also
treats the CVR label as express support for contingent payment timing,
although the supplied passage states no payment contingency. The separate
Board assessment, two Board decisions and Pfizer announcement-timing position
remain supported. In particular, the announcement date is expressly stated;
the later conversation and Pfizer's possible unwillingness thereafter remain
separate timing facts.
Batch 61 repeats those currency and payment-timing failures in two further
calculations. It also emits support rows for null or empty values across all
five candidates. Those extra rows fail the existing output-format check;
they are not missing facts. The proposal, contact and increase meanings are
otherwise supported. Root inspected the saved candidates and received
findings. These are existing defect classes, with no new fixture or profile
change. All received answers remain unchanged.
Batch 62 correctly flags the Goldman premium's unspecified USD fields and
preserves the Board discussion's links to the same Pfizer proposal and timing
position. Its Goldman attendance repair repeats the null-field output error:
the proposed role is null but receives a support row. The management attendance
repair has a stated role and does not have that defect. Both use the expressly
identified later Board meeting. No new defect class is added.
Batch 63 repeats that null-role repair error for Paul, Weiss and Guggenheim
attendance. Its meeting, Board determination and separate adviser review and
fairness-opinion findings preserve the source meaning and opinion qualifications.
Batch 67 repeats the extraction-boundary note defect. Its Board-discussion
description says the factors are not stated in the source unit. That is a
comment on extraction, not the disclosed event, and the supplied wider window
contains the following factors. The audit supports the whole description
without removing the note. Root and independent source review agree that the
existing boundary-note control applies. The other five findings preserve the
source meaning; four remain uncertain because their concepts have no supplied
canonical definitions. A mechanically valid response is not semantic approval.
The existing display projection retains all four uncertain candidates as
flagged and unqualified, with concept-fit warnings. None disappears or becomes
eligible for automatic acceptance.
Batch 68 correctly leaves an incomplete final proposal unresolved. A null date
is permitted in a saved candidate but does not satisfy the required complete
proposal check. Root rejected the initial contrary review. Batch 69 repeats
the extraction-boundary note defect: its CVR increase description includes
“The source unit ends before stating the amounts”, and the audit supports the
whole description from the financial fragment. The adjacent source supplies
the amounts, but not the required change date. This is a support error, not
a failure to emit a complete repair. No source rule is changed.
Root's actual issue projection confirms that the false clean support produces
no boundary-note warning for that candidate. Its incomplete value and global
unqualified status are separate protections, not detection of the note defect.
Batch 70 repeats batch 51's single-contact classification error. Contacting
a number of alternative counterparties across a sale process is not one
contact. The model recognises that distinction but returns UNCERTAIN instead
of UNSUPPORTED. Root checked the actual source, candidate and response.
The actual projection retains the contact as concept-fit uncertain; it does
not silently discard the finding or treat it as supported concept fit.
Batches 71-75 preserve the disclosed risks, closing factors, stockholder
interest and qualified opinions. The signing finding correctly does not use
the September 21 ownership date as an agreement execution date. Unknown
concepts remain uncertain. The superior-proposal permissions, termination
right and recommendation-change terms retain their stated conditions.
The outside-date Board determination remains incomplete without its own time;
the agreement's deadline is not substituted for the date of that determination.
None of these checks grants automation eligibility.
Batch 77 correctly repairs the termination-fee currency from inferred USD to
the literal dollar symbol. Its conditions remain qualified, and the proposed
repair passes the bound validator. Batch 79 repeats the null/empty support-row
format defect in two otherwise source-grounded Board timing repairs. Root's
validator check refuses both with FIELD_SUPPORT_INVALID. Their original
findings remain separate. The disclosed officer and director interests retain
the source's qualified wording, not an added legal conflict classification.
Batch 84 correctly rejects two years of aggregate adviser compensation as one
fee. Its proposed normalisation still places that historical compensation in
a fee formula and repeats null/empty support rows. Root's actual validator
refuses the proposal with FIELD_SUPPORT_INVALID and
SOURCE_AUDIT_PROPOSAL_VALUE_INVALID. The correct original classification is
not evidence that the proposed repair is valid. Received records remain intact.
Batch 85 correctly rejects the aggregate service relationship and compensation
as single instances. It restores a bookrunner role from a sentence continued
across source units, but that otherwise grounded proposal repeats null/empty
support rows and fails FIELD_SUPPORT_INVALID. All five original findings pass
the output-format check. This is not a new defect class or an accepted repair.
Batch 86 repeats batch 84's invalid historical-compensation fee repair.
All six batch 87 repairs contain null-field support rows and fail the existing
format check. Batch 89's actual transaction fee remains a valid concept, but
its currency-null repair fails both the support and value checks. Batch 90
has three original findings with null/empty support rows. Batch 91 incorrectly
supports USD from only the dollar symbol, repeating the known currency error.
Root verified a hypothetical copy changing only that fee's currency to the
literal dollar symbol, with its existing exact support: the complete proposal
passes the actual validator. The model missed an available repair. The initial
review claim that no complete repair existed was withdrawn. No saved answer
was changed by this read-only experiment.
Root checked the received values and actual validator results separately.
Three model-contract gaps remain unqualified: the date of a disclosed holding
versus the date of disclosure; an alias for an identified group versus a generic
defined class; and one negotiation versus an aggregate negotiating process.
Opposite model answers on these gaps are not both accepted as correct. Initial
independent-review claims to that effect were withdrawn after root challenge.
These gaps need explicit technical definitions and development checks, not a
change to the preserved historical answers or a new lawyer acceptance.
Root and the source reviewer checked batches 92 and 93 against their complete
source windows and actual validator results. Possible adviser services,
holdings and investments remain qualified, not actual holdings or legal
conflicts. The split long/short sentence is joined correctly. August 13 dates
management's forecast presentation, not the Board's preparation instruction
or either fairness opinion. Missing opinion details remain missing. Forecast
preparation and express non-provision to Pfizer retain open-world uncertainty.
Neither batch has a repair proposal or a finding-format error.
The final two batches also have no repair proposals or finding-format errors.
Forecast descriptions remain open-world. The final Board approval and
recommendation are separate decisions with missing timing, not invented dates.
The completed audit contains 533 assessments for 533 distinct original
candidates. Its model reports 401 supported, 36 unsupported and 96 uncertain
concept classifications. These counts are not independent accuracy measures.
There are 42 proposed repairs, of which 17 pass format/value checks and 25
fail; none is applied. Nineteen assessment rows have finding-format errors.
The saved issue view contains 183 candidate rows and seven dependency rows,
affecting 189 distinct candidates. Completion does not qualify automation.
This is audit progress, not automation qualification. Task order and checklist
completion counts remain unchanged.
The tenth batch also has a separate recorded development test for its
consideration calculation. It preserves the model's original SUPPORTED result.
The expected check flags three USD currency fields and the fixed cash
component's UPFRONT timing, neither of which is expressly stated in the
quoted passage. The other seventeen checked fields remain separate. Exact
saved model and derivation records match the fixture. This records a source
support issue; it does not change the historical answer or qualify automation.

Batch 11 has the same four unsupported currency and upfront-payment fields.
Its separate recorded development test preserves the original answer and
passes both checks. A paired batch 13/14 test separates Board observations
from the express instruction to obtain financial analyses. Literal support
for what the Board noted does not by itself establish a Board decision.
The paired test preserves both complete model records and passes both checks.
Batch 17 is clear after checking the sentence's grammar. Metsera and its
advisers are the subject of the stated purpose of the discussions. The initial
attribution concern was withdrawn; no negative test is adopted. Batch 18 again
treats an unspecified dollar currency as USD. Its separate missing conversion
formula is correctly left unresolved. These are development findings, not
changes to the saved model answers or human adjudications.

The batch 20 timing concern was withdrawn after root and independent review
of the complete supplied context. The later August 16 proposal expressly
retains the August 15 consideration and identifies upfront consideration
payable at closing. Together with the two-component structure, this supports
the first stock component's UPFRONT timing. The three USD fields remain a
separate unsupported currency assumption. The earlier batch 10/11 windows
do not contain that later timing statement. Keep this distinction in the
recorded development examples; do not reject a field from its main quotation
alone when the supplied linked context expressly supports it.
The recorded positive-control fixture is now integrated. Its four tests bind
the exact model, candidate, source quotations and derivation. They check all
supplied source units in the earlier negative controls, not just the main
quotation. The combined recorded-example and checklist checks pass 14 of 14.
This is a development distinction, not a general semantic validator.

A further recorded test reuses the unchanged Metsera August 13 fixture.
The source describes a draft version of the Forecasts, not an express count
of all versions prepared. The complete recorded answer contains no projection
version count. The test pins the request, source bytes, complete response and
ordered concepts. It passes without a model call. It does not supply a positive
count example or close the projection-version checklist item.
The paired SecureWorks control preserves the complete saved model record.
Its fiscal years 2025, 2026 and 2027, with extrapolations through 2035, describe
the forecast period, not a count of versions. Both recorded controls pass and
remain development-only, with no human adjudication or qualification claim.

A read-only search of both complete saved Background runs found no express
positive projection-version count and no expressly distinct forecast versions.
Metsera's draft and later defined Forecasts set do not establish two versions.
SecureWorks' partial disclosure and later detail describe the same Projections
set. The existing recorded model outputs emit no version count for those
passages. The positive control remains open. No example was invented and no
unseen evaluation deal was used to supply a development example.

The real SecureWorks READY version 3 package also passed a separate local
review round trip under the network guard. The test uses an in-memory review
store and an explicitly synthetic development reviewer. The production package
verifier checks the saved receipt, file hashes and records on each opening.
The test selects one of the
510 saved proposals, retains a test decision reason, publishes once, recreates the
runtime and reopens the decision, release and exact evidence within that same
release scope. A repeated publication returns the original result. All three
package files remain byte-for-byte unchanged. This is runtime evidence, not a
browser test, human approval, legal coverage confirmation or live review write.
The local proof is retained at
`/private/tmp/ds-real-secureworks-review.CuLYRZ/round-trip.test.cjs`.

The saved decision note now also returns through the selected-review read
response. It is bound to the validated operation for that exact review group,
candidate and current decision. An unrelated decision supplies no selected
note. The screen shows the server's current note once and does not replace it
with an older local acknowledgement. Older browser records remain readable;
only a genuinely missing field may be added at the same saved version. An
explicit null or existing note cannot change at that version. Pending requests
and later unsent notes remain intact. Root first reproduced the missing note
against the real SecureWorks package, then reran the same test successfully
after integration. All source files remained unchanged.
The complete selected-review, rendered-screen and checklist checks pass
229 of 229 under the network guard. This first change did not recover a
review-group identity lost from browser storage.

Server-backed group discovery is now integrated locally. It lists only the
authenticated reviewer's groups for the exact saved analysis. A fresh browser
restores one group through reads only. Several groups require an explicit
choice, with saved times and labelled counts. Pages contain at most ten groups.
A failed read does not count as no saved groups and cannot offer a new create
action. Existing pending requests, orphan drafts and later unsent notes are
preserved. Independent review passed after fixing a race with a pending local
selection. The real SecureWorks package passes a network-blocked, in-memory
test of empty discovery, saved-note recovery, publication and cold reopening.
All three source files remain unchanged. This adds no separate comment action,
live review write or human approval.
The integrated selected-review, rendered-screen, checklist and boundary-note
checks pass 243 of 243 with network access blocked. Type checking and focused
lint also pass. An isolated browser check of the actual view confirms that
failed discovery leaves the draft and evidence controls visible and offers a
read-only retry. The group picker shows saved times and labelled counts.
Its actions now have distinct accessible names even when two groups share
the same mode and timestamp. The browser reports no JavaScript errors.
The final render checks pass 20 of 20.

Actual route inspection exposed a remaining connection gap: the paged draft
passes no selected-review controller. Review, comments and saved-group discovery
appear only after every result page has loaded and the complete set is verified.
The new discovery code therefore does not yet help the initial 48-row view.
Connect optional review to verified loaded proposals without downloading all
rows, losing pending local work on page append or weakening server-side checks
of the complete saved package. This is the next minimum-path task, not broader
layout work or automation qualification.

The isolated controller repair now passes a real SecureWorks package check
with 48 initial rows and 510 total rows. A synthetic local review selected
one loaded fact and one fact on the next page. It saved a note and published
before loading the remaining pages. Appending all pages preserved that note.
A fresh browser store then restored the same note and current publication
with only the initial page loaded, without another write. All three original
package files retained their exact contents, sizes and permissions. This was
an offline in-memory review, not Ben's approval or a live data change.
The controller check does not prove the rendered page preserves its state
when a later page conflicts with a restored review item. That rejection and
retry check remains required before integrating the isolated repair.
Root also found that the proposed page-acceptance connection requires an
optional review controller even when browser storage or locks are unavailable.
Reading later verified pages must remain possible in that state. The repair
must distinguish unavailable optional review from an active review conflict,
without bypassing checks on an active saved review.
The isolated repair subsequently passed browser checks using the real review
controller: a conflicting page retained the typed note and old cursor, the
correct retry displayed both rows, and unavailable optional review still
allowed reading the next page. Root imported the exact thirteen-file change,
verified byte equality and preservation of all 65 original files, and reran
the 102 focused checks, lint and type checking successfully. Two further
mounted checks remain before deployment: returning from a reviewed version
after pages append, and choosing a new filing while an older page is loading.
Earlier transport and static-render tests did not prove those two interactions.
Both missing interactions then passed direct local browser checks. Returning
from the reviewed version showed both proposals after the draft had expanded
from one to two. Choosing another filing during a held next-page response
immediately opened an enabled new-source form. Resolving the old response did
not replace that form or submit a request. These checks used the actual page
components with synthetic local data. Temporary routes and browser sessions
were removed. The thirteen-file repair is ready for private Preview deployment;
no live review or production change is claimed.
The repair is now deployed at the stable private Preview address from commit
`4a179c4`. Authenticated checks returned 200 for the draft and checklist;
the checklist exactly matched the committed plan. Production remains on its
original deployment. No review decision was submitted during deployment checks.

Ben's in-app browser then reported ERR_INVALID_AUTH_CREDENTIALS on the live
SecureWorks draft. The same URL opened in Chrome and displayed the first
48 of 510 proposals. Authenticated HTTP checks returned 200 for the draft
and checklist. No credential, protection setting or review data changed.

The current SecureWorks preview reads its saved first page, not the whole
analysis. The READY version 3 job has a serving attachment and a manifest
for 12 prebuilt pages, covering 510 proposals and 411 separate evidence
objects. The live first-page response is 222,277 bytes and contains 48 rows.
Four authenticated GET checks completed in 1.819, 1.190, 0.726 and 1.134 seconds.
The last response passed the production page decoder. These are data-response
times, not browser display times or a reliable latency target. The separate
test browser reached Vercel login, so no new browser display time is claimed.
The read path checks the job, attachment, manifest and requested page. It does
not enter the historical full-result fallback for this job.
Read-only presentation review confirms that individual rows still cannot
collapse, and opening Source reveals a second evidence button rather than
immediately showing the text. Keep those improvements in the existing layout
work, without changing the current task order.

The saved three-passage Metsera omission example is now integrated as a
development test. Exact completed model requests and responses remain unchanged;
all three omit `process.deal_jump`. The separate expected result describes
Metsera's change from Party 2 exclusivity to actual renewed Pfizer and Party 1
discussions on September 4. It keeps the Board's instruction to assess other
counterparties separate from action actually disclosed. The source reason
concerns Party 2's inability to issue stock and Metsera's possible future
capital raise after its September data, not past fundraising. Source review
and all three integrated checks pass. This records an extraction omission;
it does not claim a repaired model, lawyer adjudication or automation qualification.

The separate 2.2 omission test now supplies all three original passages and
their 12 existing candidates in one bounded request. Root verified the exact
snapshot, request and process-definition identities, and the unchanged legacy
2.1 prompt bytes. The 18 focused checks pass; the earlier combined provider
and omission run passed 108 checks. The separately pinned, single-call
development experiment then completed with one saved response and no retry.
It returned no additional candidate for any of the three passages. All exact
citations, response fields and target coverage passed validation, but it still
missed the expected cross-passage change in transaction path. Its final reason
assessed the renewed conversations alone, despite receiving the preceding
termination and Board decision. This is evidence that context availability
alone does not repair the omission, not evidence of factual completeness.
The completed 2.1 history and all online review state remain unchanged.
The exact failed response is now preserved in a separate regression fixture.
Root verified equality with its durable response record and the original
expected semantic target. Four checks pass, including production prompt
rendering with a temporary non-executed binary identity. This avoids relying
on the historical CLI installation or authentication directory. Independent
review confirms exact provenance, no credentials and one active-suite entry.
Commit 9b35884 preserves this result and is deployed at the stable private
Preview. Authenticated checks confirm the exact committed checklist, readable
SecureWorks page and OFFLINE worker status. Production remains on
dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj with its three original hostnames.
The complete current Metsera store exceeds the 2.2 omission request limit.
The served SecureWorks store has 312 source units and 510 candidates, not the
older 121-unit development store. Its 2.2 plan fits, but its largest omission
request has only 257 bytes of spare capacity. A separate 2.3 implementation
is reducing repeated candidate metadata while retaining values, exact source
quotes and identity checks. It must leave completed histories unchanged.
Root rejected the first complete 2.3 implementation after a zero-call check
against the actual Metsera snapshot. All 72 batches fit the size limits, but
the real provider rejected batch 56 because one valid unreviewed candidate
has a non-exact primary quotation and no evidence-span ID. The compact format
had discarded the warning state and then required an exact span. The repair
must retain that candidate and its explicit inadequate-proof state without
turning an unverified quotation into evidence. Request-size checks alone are
not sufficient verification of usable model input.
Root's repaired 2.3 check now passes all four cases, including the exact
completed Metsera and served SecureWorks stores. All 72 Metsera requests and
82 SecureWorks requests pass provider preparation with no model transport.
The compact inventory retains non-exact primary quotation states and their
inadequate-proof reasons. Metsera's largest omission prompt is 130,997 bytes,
75 below the 128 KiB limit; SecureWorks' largest is 102,081 bytes. These are
input and preservation checks, not proof that the model detects the known
cross-passage omission. Independent code review remains in progress.
The 2.3 change is now integrated locally after independent review. A proposed
identity defect was narrowed to arbitrary direct provider calls: the ordinary
runner creates each request from the unchanged snapshot, and assembly and
reopening recreate and compare the exact batch. Root added a regression that
individually changes a candidate ID, evidence ID and legal value, recalculates
the batch identity, and verifies that assembly still refuses every change
against the original snapshot. That check passes. The other 26 integrated
omission and recorded-history checks pass, including the unchanged historical
2.2 request and negative model response. No completed history was rewritten
and no new model call was made. This is not deployment or factual
qualification of the new profile.

The first two continuation responses are saved. Source review found a
classification inconsistency in the regular Board-updates proposal: the model
recognises a continuing series with no distinct event, but records UNCERTAIN
instead of UNSUPPORTED under the saved single-event definition. Both states
remain ineligible for automatic acceptance. Preserve the response and record
the mismatch as a development regression; do not rewrite this running audit.
The incomplete aggregate-to-per-share calculation remains unresolved because
its conversion inputs and formula are not disclosed.

Two recorded Metsera tests now preserve the regular Board-updates proposal
and the numerous diligence-responses proposal. Both represent continuing
activity rather than one event under the exact saved 2.1 definition. The tests
retain the model's original UNCERTAIN and SUPPORTED answers separately from
the expected UNSUPPORTED result. They bind complete saved requests and model
responses, candidate identities, source bytes and the exact concept-definition
digest. Independent review passed. Root compared both complete model records
to the saved store and verified all four checks after integration. These tests
capture known errors; they do not claim that the model now classifies them
correctly or that any fact has received lawyer acceptance.

The remaining calculation check concerns the source-reported inputs and their
display, not a new arithmetic engine. The bound concept expressly preserves
reported figures without calculating. Root and independent source review
confirmed that summing typed consideration inputs would not establish that
they are additive or on the same valuation basis. Reported risk-adjusted values
and missing formulae remain unchanged. Verify the actual ordinary draft view
with the recorded examples; do not add an extra model pass or arithmetic schema
to complete this Phase 2 item.
The actual ordinary draft component now has a recorded rendering check for
all six existing Metsera calculation examples. Each input's own labelled row
must retain its exact amount, currency, basis and payment timing. Result,
calculation kind and adviser-bearing subject must remain exact. Missing formulae
and conversion inputs display as not stated. All three rendering and recorded
identity checks pass after integration. No production code changed. This proves
these examples' display, not independently reproduced arithmetic or the whole
saved-package-to-screen path.
Commit c20fa64 contains these recorded tests and the current failure status.
It is pushed and serves the private alias through READY deployment
dpl_4WVtxK6G7XtCsQdXZx7CvvTnyYpc. Authenticated unique and stable checks both
return HTTP 200 for the checklist and SecureWorks draft. The online checklist
matches the committed plan at 48 of 116 tasks and four of nine phases. Type
checking and focused lint pass. Production remains on its unchanged prior
deployment and hostnames.

The concept-level SecureWorks inventory accounts for all 510 candidates across
78 proposed concepts, with one audit assessment per candidate and no foreign
or duplicate assessment links. Root checked the two standstill paragraphs in
the preserved bundle. They concern the seven sponsors' 2023 confidentiality
agreements and the 33 counterparties' 2024 agreements. The linked material-event
proposals retain the disclosed restriction wording and timing qualifiers.
Neither those statements nor a literal search establishes that exclusivity
was absent. No absence or legal-completeness conclusion is added.

The integrated suite after the distinct six-candidate profile addition passes
1,976 of 1,976 checks with zero failures. Type checking passes. The original
65 user-owned file contents remain unchanged. These checks cover the current
integrated repairs, not the isolated failure-resolution implementation.

Preview commit b642b83 is now live at deployment dpl_J22jJgGxCRgsuFCWmdfh8YpsaM6V,
behind the existing private alias. Authenticated HTTP checks prove the online
checklist exactly matches this plan at that commit: 48 of 116 tasks and four
of nine phases, last verified September 8. The saved-job page opens and an
unauthenticated request redirects to login. The new failure-resolution code
was integrated after this deployment and is not yet live. Production remains
dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj with its original hostnames.

The actual saved 447-proposal route baseline returns 1,417,493 bytes. A local
read through the exact deployed runtime took 9,410 ms; its second full read
took 8,717 ms and one evidence read took 8,980 ms. These include Preview storage
access, not browser painting or a network latency guarantee. The first-response
target is at most 250,000 bytes for a bounded group, retaining all later rows.
The baseline fails that target. The existing evidence request is separate, but
each request downloads and verifies the full three-file package again. Measure
that cost separately before choosing the storage-reuse repair.

The instrumented repeat confirms three object downloads per request, totalling
39,305,928 bytes, plus a 1,996-byte result record. Storage reads took 2,796 ms
of a 9,827 ms first result, 1,714 ms of an 8,469 ms second result, and 2,163 ms
of a 9,239 ms evidence request. The remainder includes verification, assembly
and other request work. Do not attribute the entire delay to network transfer
or claim that pagination alone removes repeated verification.

The online checklist was refreshed separately on Preview deployment
`dpl_HDwGybP1QvgPZzbQ9B3bjhX1LPTM`, commit `1d7ece9`. It retains the existing
deployed application code and exact three-file source package from `49a9a45`;
only the checklist text, status parser and its tests changed. The protected
page matched the plan from `b6c612f` exactly, and the stable Preview alias
passed the same HTTP check. Root refreshed Ben's open browser tab and observed
both Phase 2 and Phase 3 marked In progress, with unchanged completion counts
of 45/116 tasks and 4/9 phases. Unauthenticated access still redirects to sign-in;
the application review API still refuses a request without its reviewer login.
No production hostname or review data changed.

The default automation assessment is now connected to local result reads.
It derives factual diagnostics from the exact saved job, snapshot, audit and
original proposal, then records an explicit unqualified policy and an
exclusion for every finding. Development, evaluation and legacy inputs remain
distinct. Even a finding with no factual issue is excluded from automatic
publication while no policy is qualified. Public output contains no private
execution settings or invented reviewer. The legacy diagnostics shape remains
available for existing review callers. Root inspected the eight-file diff and
the final file hashes; the implementer reported 31 focused passing checks and
the final four assessment checks passed after the public-contract assertion.
The new test is included in the active suite. This local connection does not
qualify automation, persist an automated published version or complete the
Phase 3 automation item.

The selected-review publication core now supports one atomic publication
operation over the displayed accepted findings. It records each human
decision, all excluded findings and partial source scope. A later group may
carry only unchanged, currently accepted facts from its prior published
version. Changed or rejected facts are excluded; old versions stay readable.
Exact retries return the original result without replacing a later version.
No complete-coverage or absence confirmation is invented.

Independent review found that a changed prior version could pass the writer's
checks while the saved reader refused it. The writer now uses that same saved
reader validation before carrying any fact. The exact regression failed
before the repair and passed afterwards. All 52 selected-publication and
read-scope checks pass after this repair. The manager inspected the four-file
diff and verified all 65 original user-owned file contents unchanged. This
is local core behaviour; the ordinary route and Publish control are not yet
connected, and no live review state or deployment changed.

The ordinary server route is now connected locally to that publication core.
The server derives the snapshot and reviewer from the verified saved package
and authenticated request. It checks the displayed summary identity and saved
versions, then returns a checked public summary or publication acknowledgement.
Private review provenance and execution records stay server-side. The joined
saved-package check covers a first version, a successor and an exact historical
retry that cannot replace the newer version.

Independent inspection found two valid-data refusals before browser work was
accepted. The public exclusion validator now includes the producer's existing
`review_queue` state. A real 325-candidate SecureWorks summary was 135,880 bytes
internally but only 1,865 bytes after public projection; reusing the 128 KiB
request cap rejected it. Internal plain-data results now have a separate 8 MiB
bound, with the unchanged 128 KiB cap reapplied after public projection. The
same private-field, shape and confirmation checks remain. Thirty route checks
pass after the size repair, and an independent three-case check covers these
boundaries and the saved-package publication history. The Publish control and
saved-version browser path are still being connected. Nothing in this paragraph
claims a deployed feature or a live lawyer-review write.

The ordinary browser publication path is now implemented at `8d5386a`.
Separate standards and plan reviews found no blocking defect in the fourteen
changed files. Root then checked the actual Next.js page in an isolated local
browser with a disposable saved package. The page opened a prior version with
one accepted fact and exact evidence, returned to the draft, and saved the exact
publication request before a simulated lost response. After a reload, the page
offered only the saved retry. Both request bodies were identical. The returned
version contained two accepted facts, no draft proposals or review controls,
and exact evidence for each fact. Returning to the draft preserved the review.
No browser error or framework error screen appeared.

This browser check used captured responses from the real route and in-memory
store, not a live database write at each click. It proves the browser behaviour
alongside the joined route and storage tests, not a deployed end-to-end flow.
The temporary browser adapter required UTF-8 decoding to preserve accented text;
its packet and application code were unchanged. Ben's existing browser session,
local checklist server and live review data were not used by this check.

The private local worker configuration also passes its actual command-line
configuration check and a read-only connection to the Preview queue. Its two
explicit 1.2 sources contain 229 Metsera and 312 SecureWorks units, both marked
development. Starting with a zero-call ceiling stopped before any job claim or
model call. This is configuration evidence only: no ongoing worker or complete
ordinary filing submission flow is claimed. Temporary duplicate credential
files were removed; only the private worker configuration retains its Preview
connection settings.

The local source worker can now use the existing protected CLI sign-in without
copying credentials or changing global permissions. Commit `0ad4255` retains
the model's denial of access to the complete sign-in directory. The configured
directory is owned by the current user and is not group- or other-writable;
its real, single-link credential file is private to that user. The exact paths
also passed a separate no-ACL check. Twelve focused tests and independent Sol
review pass. This verifies configuration and identity stability, not an actual
credential-refresh event or an active service.

Four ordinary-analysis settings are now installed only for Vercel Preview:
the Preview store designation, database URL, sensitive server credential and
one Metsera development selection. Readback confirmed Preview-only scope and
no branch override. Production settings were not changed. Dynamic source
choices and the host setting still await the reviewed source-preparation
configuration. No new web deployment or ordinary model job is claimed.

The combined configuration now passes the actual service command's check with
all network access blocked, zero model calls and unchanged saved configuration.
Preview still has no ordinary jobs, intakes or source packages. Its three
existing review versions and complete state checksums remain unchanged, and
the private tables and buckets retain browser-role refusal. The deployed
package constraint and complete guard function body match the forward lineage
repair exactly. That repair's separate migration-history entry is absent;
the actual definitions already contain the repair, so no redundant schema write
was performed or installation event claimed.

Source-preparation commit `9824997` now binds the ordinary opt-in policy to the
expanded 1.2 ranges. The exact new identity is required; a changed ID cannot
reuse its content digest to select the old 1.1 path. Genuine legacy identities
retain their saved behaviour. Changed recognised source bytes fail. Only a
genuinely unknown source may use the guarded Background-only reader. Independent
review and the manager's public preparation checks pass, including retained
recaptures. The new test is included in the active suite. The full suite passed
1,570 tests before the last narrow policy/provider repairs; the affected checks
passed afterwards. No source was refetched or accepted during these checks.

The four local source-worker settings are now installed in the private service
configuration. The actual command-line configuration check passed with network
access blocked and zero model calls; every pre-existing setting was preserved.
The two remaining web settings, worker host and Metsera source-intake catalogue,
are installed only for Preview. Exact readback confirms their values and scope,
with no branch override. The source policy selects the verified 1.2 ranges and
the execution policy remains 2.1. The worker remains stopped at a zero-call
ceiling. A new deployment and a real ordinary submission-to-result check are
still required. All 65 pre-existing user-owned file contents remain unchanged.

Preview deployment `dpl_2bL6r8btYqzveKMc8gUPxvqeVvtA`, commit `89e26ba`,
passed its remote build. Its private filing page and source catalogue pass
authenticated HTTP and browser checks; unauthenticated API access returns 401.
The online checklist matches the committed plan at 46/116 tasks and 4/9 phases.
The upload contains the three intended private source files, not model journals
or credentials. Independent live reads preserve the old 345-proposal draft,
three reviewed facts, exact scoped evidence and unchanged review workspace.
The stable Preview alias has not moved to this deployment.

One real browser submission saved Metsera through the shared source component
and created analysis job
`ordinary-analysis-job:3bc8d369837ada5a682e77079a725e726d8ce65dddbb6e0232193c2a957f30c5`.
The initial service had an absolute four-call allowance and five iterations.
It stopped FAILED after one iteration with zero reserved model calls. The page
shows the failed analysis without presenting a draft. The source package and
original request are retained. A copied-source, zero-call reproduction identifies
`ORDERED_SECTION_RANGE_PROVENANCE_INVALID`: the ordered reader compares heading
objects by JSON key order after storage has sorted those keys. The bounded repair
must accept identical field content without weakening source or range checks.
No failed job is reset, no source is silently refetched and no review is supplied.

The content-comparison fix passed independent production-code review, the
active product suite and type checking. Root's isolated replay reaches the
first extraction unit with one offline stop stub and zero real model calls;
the original captured source and empty analysis remain byte-identical. Review
requested stronger tracked identity-preservation tests. Those now pass the
manager's guarded 22-test run and independent review. Reordering heading keys
preserves the manifest, request and prompt identities; extra, missing and
wrong-typed fields remain refused. The capture-to-real-runner test also checks
unchanged source bytes, document, queue, registry and saved request. That full
chain uses a retained local fixture and skips if it is absent; the synthetic
identity and refusal regressions are tracked and do not have that limitation.
The existing explicit acknowledgement operation archived only the exact local
FAILED result with network access blocked. The online failed job remains
version three. A separate explicit browser submission created intake
`ordinary-source-intake:be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521`
and analysis job
`ordinary-analysis-job:48a690facd9f6196ee6bd060fcf1abbbcf22625d398a270623960e01ef465103`.
This is a new capture and request, not a retry under the old identity. Its
ordinary worker saved four source-unit results and stopped cleanly at the
four-call ceiling. The remote job is PAUSED at version twelve, and the live
page displays four of 229 passages. The old failed job remains FAILED at
version three. The next local allowance is twenty calls in total, permitting
sixteen additional calls without changing any other private setting. A complete
ordinary result is not yet proved.

The same ordinary service has now saved eighteen of 229 source-unit results.
Its local analysis file is 205,523,168 bytes because every saved partial
snapshot repeats the full document. This measured growth will exceed the
existing read limit before the filing finishes. The current twenty-call total
ceiling stays fixed while a lossless storage change is designed. It must retain
every historical snapshot, source, model record and identity, preserve cold
reopening and keep the existing private result-package contract. Raising the
file limit or deleting history is not the solution.

The service stopped cleanly at twenty completed units and twenty reserved
calls, snapshot
`analysis-snapshot:aca3c6203b1a107fa0ff380a599ec24f271e5fe60c08626ce3645fc71b3cbb33`.
Root verified unchanged hashes for the first four unit results, five context
checkpoints, eight model records, four snapshots and original source bundle.
All 65 pre-existing user-owned files also retain their original hashes.

The authorised storage repair keeps the existing store methods. A versioned
local format stores immutable records by exact-byte hash and uses a small
index to find them. Ordered collection references share repeated documents,
source units and historical items without changing their reconstructed JSON
or domain identities. Reads verify hashes and refuse changed or unsafe files.
Writes take an exclusive store lock, save durable record files first, then
atomically replace the index. Interrupted writes cannot expose an index that
points to missing records. An explicit offline migration retains the exact old
file and verifies every reconstructed run, model record and snapshot. It must
not migrate a live writer or remove old history. The private result packager
continues to export its existing thin three-file format. Test migration,
preservation, interrupted writes, conflicting writers and cold reopening on
copies before changing the paused ordinary store or raising its call ceiling.

The manager independently inspected the storage implementation and verified
a separate copy of the actual twenty-unit ordinary store. All one run,
twenty snapshots and forty model records reconstruct exactly, including their
order and identities. The exact 228,761,313-byte legacy file remains as a
backup. Active storage is 15,293,546 bytes: a 16,960-byte index and 981 shared
record files. The ordinary status reader reopens twenty of 229 units as paused
without a writer lock or file changes. The original store is unchanged.
Sixty-five focused checks pass. Review identified three new tests whose
default inputs already used the new format; those tests must start explicitly
in the old format and prove migration before their migration claims are
accepted. Those three tests now explicitly create the old format, assert that
migration occurred, and pass the manager's focused run. The exact paused
ordinary store has now migrated successfully. Independent readback verifies
the same run, twenty snapshots, forty model records, original snapshot ID and
byte-identical legacy backup. The call ceiling is now thirty-six in total,
permitting sixteen further calls with all other private settings unchanged.
The frozen worker configuration passed its check. After the independently
cleared exclusion repairs were installed into that runtime with matching file
hashes, the manager started the bounded worker continuation. New passage
progress is now verified: twenty-two of 229 passages are saved, with twenty-three
reserved calls in total. The service stopped after three further calls and
reported the job failed. The next received response is retained exactly; its
mixed current-source and prior-context references exposed a provenance check
failure. The resolver correctly keeps unavailable prior references unresolved,
but a later check then rejects the unchanged prior-context provenance after
only the current-source reference survives. Prepare a zero-call reproduction
and a narrow repair without inventing a link or changing the saved profile.
The failed job is not reset or automatically retried. No private credential
was copied or changed.
The mixed-reference repair now passes a red-to-green integration regression
and independent review. It preserves raw declared prior support only when
the original field actually attempted that prior reference and its evidence
was supplied. The unavailable link remains unresolved and bound to its owning
proposal; no target is invented. A pure current-source field cannot borrow
unrelated earlier evidence. The actual copied ordinary run now advances from
twenty-two to twenty-three of 229 units using the exact saved response and no
provider call, then pauses before another call. Its product reader retains
the current Board-meeting reference, keeps the unavailable earlier references
unresolved, and returns the exact August 13 meeting quotation. All 1,108 files
in the original intake tree remain byte-identical. The new copied snapshot is
`analysis-snapshot:5a2f2c03a9546addd713c9218a8b5c6c7b38794bc185be22407c7c52a3ea81e9`.
The original failed job is still unchanged; its normal recovery route remains
under inspection. All forty original model records, twenty
unit results and twenty-one checkpoints remain exact after the real worker
continuation. The old source bundle and legacy backup are also unchanged.

The minimum product recovery will append a linked successor analysis job from
the existing intake page. The failed job, outcome and intake binding remain
unchanged. A server-only transaction derives the source and profile binding
from that failed parent, permits one successor, and returns that same successor
for an exact repeated request. The page saves its retry intent before sending
and shows the failed attempt as history after reopening. A worker may replay
only a positively identified completed response with exact source, request and
native-response identity. Its first recovery step makes no provider call and
pauses before ordinary continuation. Missing, pending, failed or conflicting
transport evidence requires recovery attention, not a new call. Repeated
failure remains a new failed attempt, never a rewritten success. Prove atomic
creation, concurrent refusal, crash recovery, no refetch, no model call during
replay and browser reload before installing this repair in Preview. No live
job change or database migration is authorised by implementation dispatch.

Independent review found two remaining restart defects. A cold restart must
recheck the exact saved model and native response, not just the number of
completed passages. Also, later fresh calls must not silently run new parser
settings under an old job-settings hash. The narrow repair preserves the job
and intake history and records an explicit, job-specific execution transition
in the existing immutable worker archive. It pins the old settings hash, the
effective settings hash, child and parent jobs, and the sole allowed parser
change from 1.0 to 1.1. Each later claim must validate that same transition and
the saved model/native evidence before a new call. No new database mechanism
is needed. Same-version recovery must record its real parser version. The
original ordinary intake remains failed while these repairs are verified.
Root's focused offline run passed 67 helper, worker, runtime and registry
checks. Further independent review found three remaining cases: a restart
after the runner result is saved must still recheck exact evidence; a final
source response may finish without another call and must be checked against
the saved finished analysis and selected audit; and same-parser recovery must
also require and reverify its replay proof on later claims. Source owns these
narrow repairs and a joined proof using a private copy, real worker,
coordinator, helper and local runner. The earlier copied proof exercised only
the helper and local runner, not the complete ordinary job path. No original
job, database or deployment has changed.
The final recovery repair has cleared independent review. Root read its
complete copied-flow script and reran it with outgoing network blocked.
The real worker, coordinator, helper and local runner advanced the copied
source from 22 to 23 with zero provider-boundary calls. A later fresh claim
verified its archive, reserved exactly one call and reached a counted refusal
boundary once, with no external call. Nine malformed or missing proof cases
refused before reservation or transport. The copy uses a synthetic parent
and child job with the original execution binding, not the real failed job.
Root also verified all 1,108 original source files remain exact, with no extra
files. This proves the local job path, not the database RPC or browser flow.
The actual local intake page also passes its recovery browser check through
the real route handlers and a synthetic in-memory store. The retry intent was
saved before submission. A deliberately lost reply left one successor;
reload found that same job without another recovery POST or source enqueue.
The page retained the failed attempt and displayed the paused successor.
There were no page errors. No database, source fetch or model call occurred.
This browser proof complements the copied worker proof; it is not yet a
live database recovery or deployed feature.
The final frozen implementation passed all nine active offline test groups,
1,691 tests, plus scoped lint and type checking. The Preview database is
reachable through the existing authenticated direct connection. Read-only
inspection confirms two saved jobs and two intakes, with the recovery function
not yet installed. Prepare its rollback, preservation and overlapping-session
checks before applying the accepted migration to Preview only.
The clean Preview copy passed 1,670 tests with 21 explicit local-source-fixture
skips and no failures; its separate type check also passed. Those skips are
not counted as passes. A subsequent check using the actual unchanged private
service settings failed with ORDINARY_SOURCE_WORKER_RUNTIME_CONFIG_INVALID.
Diagnose and repair that saved-configuration path before deployment or live
job recovery. No original job, source, configuration or database was changed
by the read-only check. Passing copied-worker tests alone did not cover this
service-startup boundary.
The saved-configuration defect is now repaired. Only the exact content-derived
parser-1.0 predecessor of the current parser-1.1 execution policy may reopen
for recovery. That mode cannot reserve or capture a new source; current-policy
configuration keeps the ordinary source driver. Near, future and custom-parser
bindings remain refused. Root inspected the two-file repair and verified both
the actual repository module and the refreshed clean staging module with all
network and child-process calls blocked. Both return CONFIG_OK and preserve
all 1,137 saved source, configuration, registry and worker-state files. The
31 affected staging checks and type check pass. New-intake configuration still
needs an explicit current-policy update; no old request is rebound by this fix.

The failed-job recovery migration is now installed only in Preview database
`ioszocoyphyxbgsugumg`. Root retained a private backup, executed the exact pinned
migration inside a rolled-back transaction, and verified the unchanged complete
job, intake and review rows before installation. The installed function bodies,
constraints, indexes and both functions' permissions match the rehearsed schema
exactly. Three separate connections then proved a real overlapping retry: the
second session waited for the first and returned the same advanced child.
A different request conflicted, only one child existed, and the sixteen-step
limit refused a further child. Exact synthetic rows were removed; all original
rows and trigger settings remain unchanged. No model call or production write
occurred. This completes the database recovery check, not live job recovery
or the deployed source-to-result flow.
The refreshed clean Preview copy passes all nine active test groups: 1,674
passes, no failures and 21 explicit local-source-fixture skips. The new
reported-calculation tests ran. Its type check and actual saved-configuration
check also pass. The skipped checks are not counted as passes.

Preview commit `8d0561a` is deployed as
`dpl_DXBdcKCkNQXCKg2pFT8JpwuvLWk1` and now serves the stable Preview alias.
Its remote build passed in 43 seconds. The authenticated intake page,
catalogue and exact committed checklist pass live HTTP checks; unauthenticated
catalogue reads return 401. Draft scope retains 345 proposals and zero facts;
the process reader's reviewed scope retains three facts and zero proposals.
Mixed scopes remain refused. A request through the separate refinement reader
correctly refuses that process-reader release scope. The three private source
files retain their exact hashes. Live browser inspection shows the intake form
without creating another request. No review or production write occurred.

Preview commit `7b0363f`, deployment
`dpl_2CKvvRxyNNttUq1VKs8Xycr8gMhQ`, now serves the same stable private alias.
Its remote build passed in 43 seconds. Root verified the exact committed
checklist, intake page, catalogue, saved 345-proposal draft, scoped quotation
and existing refinement workspace over authenticated HTTP. Unauthenticated
catalogue access returns 401. Two read-only checks initially timed out while
accessing Vercel; repeated reads passed without resubmitting a job. All three
private source-package files remain exact. All three Preview review versions
and state checksums are unchanged. Production still uses
`dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` and its same three hostnames. The new
failed-job successor and reconnect-parser repairs are not in this deployment.
Fresh authenticated browser inspection also shows 46 of 116 checklist items
and four of nine completed phases. The previously open tab still showed an
older render; the newly opened page matches the deployed plan.

The recovery implementation is now deployed separately at commit `4fa2063`,
Preview `dpl_AKTEfoU2D4mzh523C4EvLSp5DVdC`, URL
`https://deal-storylines-joli52ftv-codenamehashs-projects.vercel.app`.
Its remote build and authenticated checklist, intake, catalogue and separate
draft and reviewed reads pass. Unauthenticated catalogue access returns 401.
The upload inventory contains exactly the three intended private source files,
not local model journals or credentials. The stable Preview alias has not moved.
One actual Retry saved response action now creates child
`ordinary-analysis-job:73eaa9ab129d2f8b36fe3f6c137904b4d937d8c4646659efff69629d4b594426`
from the existing failed Metsera job. The browser saved the exact recovery
intent before its sole POST, validated the queued reply, showed success and
cleared that intent before reload. Reload shows the failed parent and queued
child with no second POST or page error. This verifies live job creation and
browser recovery, not worker replay or a complete result. No new source was
submitted and no review decision was made.

The real ordinary worker then replayed the exact saved response and paused
the child at 23 of 229 passages. It stopped with RECOVERY_REPLAYED after one
iteration, still at 23 total reserved calls, with zero native model-spawn
attempts. The failed parent remains unchanged. Its prior local terminal record
and the new child's recovery record are archived. The exact configuration,
registry, source bundle, 23 native journals, all 1,082 prior analysis objects,
immutable execution files and tracked application files are preserved.
The next separate ordinary continuation may use only the thirteen remaining
calls under the unchanged absolute ceiling of 36 and sixteen-iteration limit.

That continuation completed with exit zero: exactly thirteen new model calls,
thirteen native response journals and thirteen saved snapshots. The same
recovery child is paused at 36 of 229 passages, version 42. Its failed parent
and source intake remain unchanged. All earlier archives, journals, model
records, snapshots, analysis objects, source bytes, configuration and tracked
files passed the helper's exact preservation checks. No source capture or
hidden retry occurred. The next bounded continuation may raise only the
absolute reservation ceiling from 36 to 49, retaining sixteen iterations,
the same child, native invocation and historical source policy.

That second thirteen-call continuation also completed with exit zero. The
same child is paused at 49 of 229 passages, version 81. Exactly thirteen new
native calls, response journals and snapshots were saved. Every prior archive,
model, snapshot, object, journal, source file and tracked file passed the
preservation checks. The failed parent and source intake remain unchanged.
There was no source capture or hidden retry. The next bounded continuation
may raise only the absolute reservation ceiling from 49 to 62, keeping the
sixteen-iteration limit and the same execution identity. Do not start it
while tracked implementation files are being changed.

The third thirteen-call continuation completed with exit zero, reaching 62 of
229 passages at child version 120. Exactly thirteen new calls, response
journals and snapshots were saved, with 26 model records including clean
pauses. All prior archives, source, model, snapshot, object, journal and tracked
file checks pass. No source capture or hidden retry occurred. The ordinary
worker is now safely paused while the minimum saved-job link is implemented.
That link must reopen the exact existing attempt and recovery history without
a new submission or dependence on browser request storage. The next separate
continuation may raise only the absolute call ceiling from 62 to 75 after
tracked implementation edits finish.

That fourth continuation completed with exit zero, reaching 75 of 229 passages
at child version 159. Exactly thirteen new native calls, response records and
snapshots were saved, with thirteen completed and thirteen pause model records.
All prior archive, model, snapshot, source, object, journal and tracked-file
preservation checks passed. No source capture or hidden retry occurred. The
live saved-job client reopens that exact paused child and its original failed
parent using read-only requests. The next separate continuation may raise only
the absolute ceiling from 75 to 88, retaining the same sixteen-iteration limit.
Correction implementation remains in its isolated copy while this worker is
running; tracked integration waits for the worker's clean pause. This keeps
the two authorised work items parallel without changing their order.

The fifth continuation completed with exit zero at 88 of 229 passages. It
saved exactly thirteen native calls, thirteen response records, thirteen
snapshots and twenty-six model records, split equally between completed and
pause records. Prior archives, models, snapshots, source, runtime and native
responses are unchanged. There was no source capture or hidden retry.
Tracked correction integration can now proceed after final verification.

Integration and private Preview verification are complete. The next ordinary
continuation may raise only the absolute call ceiling from 88 to 101, retaining
the same child, sixteen-iteration limit and original execution identities.
Finish tracked edits before starting that continuation.

The sixth continuation completed with exit zero at 101 of 229 passages.
It reserved exactly thirteen calls and saved thirteen native response records,
thirteen snapshots and twenty-six model records. Earlier archives, source,
responses, stored results and tracked runtime files passed preservation checks.
No source capture or hidden retry occurred. Tracked integration can now resume.
Root read the new source and proposed values through passage 96. The September
21 negotiation preserves "on or around" and "may not"; the following Board
discussion links the same proposal and position. A bid-change paraphrase still
says "increased" where the source says "would increase". Preserve that
development issue. Opinions retain their qualifications, signing retains its
relative timing without an invented exact date, and announcement has its
express September 22 date. The later repeated Board recommendations need
reconciliation, not an assumption that each is a new decision.

The preceding thirteen completed producer records, for passages 62-74, report
606,872 milliseconds of combined model time, 578,858 input tokens, 106,624
cached input tokens and 17,448 output tokens. The CLI does not report dollar
cost. These measured development calls are not a forecast for final-product
latency or cost.

Root and the independent reader checked all 61 proposals from passages 75-87
at snapshot `analysis-snapshot:6d4622eece3a469f494d8988e0e375f0c9ab3b9eeaf01b2f4dfd9dd91c2499ab`.
There are 61 primary and 50 supporting citations. The September 20 willingness
to pay is not proved as a concrete proposal or offer-round change; the next
paragraph expressly says no concrete proposal had followed September 11.
The various conversations do not establish one contact. The adjusted Party 1
proposal retains its source label, but its discussion dates do not prove an
issue date. BofA expense reimbursement and indemnification are separate from
the $10 million fee's closing condition. Management and Board commentary on
negotiation history must not all be attributed to Party 1. These six issues
remain unapplied development findings. The target-originated term sheet,
conditional CVR payments, unsigned execution versions, Board risk assessments
and split-sentence context retain their source distinctions.

Root read the thirteen new ordinary passages and their proposed values in
source order, with the preceding September 13 Board passage for context.
The September 22 announcement aim is not an executed agreement. The September
14 target-side counterproposal remains distinct from Pfizer's later proposal.
The $5, $7 and $8 CVR milestones remain separate from their $20 aggregate.
Remaining development issues include the split September 10 Pfizer reference,
multi-day contacts represented as one contact, joint attribution in an adviser
record and the old profile's UPFRONT classification without express payment
timing. These are retained for source checking, not accepted or repaired here.

The saved-job link now passes independent review and 36 affected guarded
checks. It authenticates before accepting one exact job identity, reads the
saved recovery chain, and opens only a result matching the final attempt's
analysis, snapshot and source-audit identities. Missing audit diagnostics are
refused. Root inspected the four-file diff and checked the actual React page
in an isolated browser: the draft and evidence open, and switching attempts
removes the earlier draft and evidence without a new submission. Analysis
request storage is not needed; unavailable optional review storage leaves the
draft readable. No browser error occurred. The test uses synthetic responses,
not a complete ordinary filing result. The frozen change is ready for private
Preview deployment; all 65 original user-owned files remain unchanged.

Preview `dpl_3KWRidrNT6L7kYC4wpAHgioNRwNL`, commit `8881e9b`, subsequently
refreshed the stable private alias. Its remote build and authenticated intake
and exact committed-checklist reads passed. Application code and the three
private source-package files were unchanged from the recovery deployment.
This checklist update does not claim a complete ordinary result.

The recovery Preview at `dpl_AKTEfoU2D4mzh523C4EvLSp5DVdC` passed its
authenticated readback. Draft and reviewed page
and API reads agree, exact scoped evidence opens, and mixed or unknown scopes
remain refused. All three complete review rows match the pre-recovery backup.
Production remains on `dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with the same three
hostnames. No new human review or publication occurred.

The earlier stable private Preview was `dpl_EYkm7RKw8pcRGGtYCn5zihbT9we8`,
commit `b0d89df`, at
`https://deal-storylines-4tvtgldct-codenamehashs-projects.vercel.app`.
Its remote build succeeded. The stable alias returns its exact committed
checklist and an available authenticated intake page. The three intended
private package files remain exact. Production and its three hostnames are
unchanged. This deployment predates the completed 81-batch audit, the latest
49-passage result and the SecureWorks storage conversion recorded above.

The stable private Preview now uses `dpl_1har99M5mbvHkngvT6g1uhtWyv7h`,
commit `ec8c4f5`, at
`https://deal-storylines-7hvhf2qmo-codenamehashs-projects.vercel.app`.
Root found that the preceding build and its replacement both omitted the
non-secret source-directory setting, so saved scoped reads correctly refused
them. The repaired deployment explicitly sets
`STORYLINES_PROCESS_SOURCE_BUNDLE_DIR=server-data/metsera-phase1c-process`
for build and runtime. Retain this setting in every later Preview deployment.
Authenticated API reads and stable-address page reads now show 345 draft
proposals with zero facts, or the three existing reviewed facts with zero
proposals. Exact scoped evidence opens. The stable checklist matches its
committed plan. All three complete review rows remain identical to the
pre-recovery backup. Production and its three hostnames are unchanged.
This still uses the original three-file process package, not the newer local
447-candidate Metsera package or a completed ordinary 229-passage result.

The ordinary results reader now recognises the exact saved six-candidate
audit profile used by the local 447-candidate Metsera run, while retaining
the historical 32-candidate profile. Root inspected and imported the shared
resolver after independent implementation, then passed 32 focused checks,
type checking and lint. The actual 120-passage, 81-group run reopens on an
isolated copy with zero provider requests. Its immutable result package also
reopens with the exact saved identities and unchanged original files. This
has not yet changed the online selection or published a result package.
The old 345-candidate review workspace and its selected source remain fixed.

The actual saved 447-candidate result has now been delivered through the
ordinary worker on a separate local worker host, with zero new model calls.
Job `ordinary-analysis-job:6975f12f51da54f74b38a06b93b6f9bed05715eb0178ffd704ac0243d066a82f`
is READY at version three and binds the original 120-passage snapshot and
81-batch audit. A cold service restart retains that same job and three-file
result receipt without another enqueue or call. The original 101-passage job,
its failed parent, intake, source files and three review workspaces are unchanged.
This is the completed local development extraction, not completion of the
separate 229-passage ordinary ingest.

Preview `dpl_6V1JWDE9Sm3VHZYAk23KN1BwrXcD`, commit `9b46530`, now serves
the stable private alias. Its exact committed checklist, old 345-proposal
draft, three reviewed facts and authenticated intake page pass HTTP checks.
All 1,395 uploaded source files match the clean staging copy. The three private
source files, complete review rows, production deployment and production
hostnames remain unchanged. The new saved-job page and job status return 200,
but its full result returns 503. An isolated read reproduces the exact cause:
the draft diagnostic calculation still requires the historical 32-candidate
audit profile and rejects the correctly bound six-candidate profile. Repair
that check and verify the actual full result and source click before presenting
the new link as usable. No selection or source-package replacement is required.

The diagnostic repair is now independently reviewed and integrated locally.
Root's actual saved-package read returns READY with 447 proposals, 447 source
diagnostics and 447 unqualified automation assessments. Preparing one optional
review item in memory succeeds without a database write. Thirty-five affected
tests, type checking and lint pass. The online deployment still needs this
repair. A separate correction-flow check found that the browser's closed
result decoder omits the new optional correction status; that decoder repair
must pass before the combined correction change is deployed.
The actual public result route and browser decoder also pass in the isolated
repaired runtime. Its complete response is 1,417,493 bytes, with all 447
proposals, diagnostics and assessments retained. An exact source-evidence
read returns 200 under the same analysis scope. Root inspected that proof;
the full integrated active suite completed with exit zero. Deploy only the
independently cleared diagnostics and restart-reader changes while the
separate correction repairs continue. This does not change the work order.

Preview `dpl_CezRpyQembeaGAVscTcXsz1TAvmj`, commit `77f8a37`, now serves
the stable private alias. The remote build completed successfully in 43 seconds.
Root verified the actual 447-proposal result through the public client and
browser, opened exact evidence and reloaded with zero writes or page errors.
The clean deployment copy passed 48 affected checks and type checking.
All 1,395 uploaded source files match that copy. Only the same three private
source files are packaged. The old 345-proposal and three-reviewed-fact views
remain distinct and their source evidence opens. All three complete review
rows, the production deployment and its three hostnames remain unchanged.
The correction display changes are excluded from this deployment.
The full active suite passed after this import. The intake-to-runner regression
now uses a deterministic tracked HTML fixture and has no private-file skip.
Independent review confirmed the real shared capture and runner path. A final
restart check also preserves source-package and analysis-store bytes, registry
selection and queued job; all six integration tests pass without a skip.

Preview `dpl_6MWFy9NWoFH9B7YpsxGTwL7K78bW`, commit `7870b21`, now serves
the stable private alias at
`https://deal-storylines-lpv2dqz6d-codenamehashs-projects.vercel.app`.
Its remote build is ready. Authenticated checks verify its exact committed
checklist, 345 draft proposals with zero facts, three reviewed facts with zero
proposals, and exact scoped evidence. The actual saved-job client reopens the
88-passage child at version 198 and its failed parent using three reads and no
writes. All 1,393 uploaded source files match the clean staging copy; the only
private package files are the same three verified source files. The separate
built-output tree is not counted as uploaded source. All three complete review
rows remain equal to the pre-recovery backup. Production and its three
hostnames remain unchanged. This does not install the newer 447-candidate
package or claim a complete ordinary result.

Implementation basis:

The ordinary screen submits a selected source and a unique request key to a
durable queue in the separate Preview database. A named local worker processes
that queue using the authenticated local model connection. Web requests only
save or read queue state; they do not start a model process. The browser cannot
choose a local file path, model binary, prompt, retry or execution budget.
The worker verifies the complete saved source, profiles and execution settings
against the job before it creates a provider. Each iteration permits one model
call and retains the existing local single-writer lock and response journal.
A lost or uncertain response cannot trigger another call. Expired ownership,
an unsafe lock or an interrupted run requires visible recovery, not automatic
reclaim. Normal clean pauses can resume saved work without repeating completed
calls. The first database slice is offline code and disposable tests only.
Routes and the worker follow verified storage, with no production writes.

The queue migration is now installed only in Preview project
`ioszocoyphyxbgsugumg`. The real database confirms row-level security, no browser
role privileges, five server-only functions that use the caller's permissions,
and no callable trigger function. The security checker reports only the
intentional absence of browser row policies for private tables. A rolled-back
server-role test passed exact repeated enqueue, claim, refusal of the wrong
owner, clean pause, resume and ready completion. All three existing review
versions and state checksums stayed unchanged. A connector-based concurrency
attempt did not overlap and was not counted as proof. A later direct PostgreSQL
check used two distinct sessions with transaction-local server roles. The
second claim took the other job while the first transaction still held its
row lock. Expired-host recovery passed the same overlapping-transaction check.
Running jobs were not reclaimed, and exhausted host reads returned null.
Synthetic test jobs were removed by their exact IDs; the queue was empty
afterwards. No model calls were made by these database checks.

The read-only claim-token lookup now lets an interrupted worker find the one
job it claimed before it saved that job's ID. It never claims a second job.
Independent review and hostile-response tests passed, including duplicate
rows, wrong tokens, wrong states and malformed database replies. The combined
queue and storage tests pass 34 cases.

The one-iteration worker is implemented and independently reviewed. It checks
source and profile compatibility before provider creation, renews ownership,
records one durable call allowance and checks ownership after the response is
saved. Separate process tests prove that a second worker cannot enter the same
iteration. Crashed locks and uncertain calls require recovery. A reported READY
result must match the actual saved analysis and selected source audit. Completed
iterations are archived by their sealed record, so repeated empty polls do not
collide. The two-empty-polls-then-work regression and 145 neighbouring tests
passed independent review. This is not yet a running service or a complete
ordinary user flow; the local command, result delivery and screen remain.

The local command now performs exactly one worker iteration. A separate
acknowledgement accepts a private file containing the exact previous terminal
result and does not poll or claim another job. The local runtime checks the
source, profile, model connection and complete website selection before
creating its Preview database client. Independent inspection and 33 focused
worker/runtime/command tests pass. No live model run has used this command.
The command also reports legitimate local recovery before a database result
exists, including no job identity or the first claimed version. Such output
does not authorise acknowledgement; the saved worker must still be finalised.
Four command tests verify this distinction and reject malformed identity pairs.

The saved source-audit reader and private three-file package now accept the
explicit selected audit profile. Independent inspection and seven focused
tests confirm that a non-empty 2.1 extraction packages and reopens its selected
2.1 audit with no additional model calls. Asking for a different audit does not
fall back or create output. The legacy default package path remains unchanged.

The new private `/api/storylines/analysis-jobs` interface lists configured
source choices, saves a job and reads its public status. It does not start a
model or expose worker actions. Authentication and production hiding precede
runtime creation; writes require the same origin, a small JSON body and exactly
a selection key plus request nonce. The server alone owns source and execution
bindings. Six offline tests and independent review passed. No live selection
configuration or screen has been enabled. Result delivery must also make the
saved draft, selected source audit and exact source references available to
the website; a queue READY identifier alone does not complete that user flow.

The private result byte store is implemented and independently reviewed.
It constructs its own connection from the checked Preview settings, refuses
public buckets, writes without replacement and accepts a save only after
the downloaded bytes match. Twelve offline tests include the installed
Supabase library, lost upload replies, conflicting writes, access failures,
invalid paths and size limits. The separate Preview bucket is now created
and verified as private. Its exact per-file limit is 52,428,800 bytes, shared
by the code and receipt validator. The initial 64 MiB request was refused by
the service, so no global limit or account plan was changed. Real synthetic
checks passed exact save/readback, repeat preservation, conflict refusal and
anonymous/public access refusal. All synthetic objects were removed. The
bucket and queue were empty afterwards, with no browser storage policies.
The ordinary screen still needs integration.

The result receipt and delivery path now pass independent review and 25
combined offline tests. The receipt binds the exact ready job, source,
profiles, saved analysis, audit and three file hashes. Downloads validate
the receipt before creating local files and recheck the saved records before
returning a draft. The availability marker is written only after the three
objects are saved. Temporary cleanup checks the created directory identity
and refuses to delete a replacement. The web result reader is next.

The two package-creation failure paths now use the original directory identity
as well. Independent replacement-folder tests reproduced the old deletion
defect and now preserve the unrelated replacement and its contents. An internal
ownership token does not change package JSON, receipt fields or saved bytes.
The manager reran 24 package, delivery, publisher and saved-audit tests.

The authenticated read-only result route and local publishing command now
pass independent review and 15 focused tests. The route returns only the
selected draft or its exact evidence, and removes its temporary package on
success or refusal. Pending delivery and required recovery remain visible.
The publishing command reads a ready job, verifies the local execution and
uploads its checked package. Partial uploads cannot create an availability
marker; a lost marker reply is accepted only after exact readback. Neither
path starts a model call, changes the job or writes lawyer review decisions.
The ordinary screen is now verified locally against the real Preview queue
and private result store. One Start click created one synthetic job. Reload
preserved its request and job identity. A saved synthetic result appeared
without review actions, and its exact evidence opened through the new route.
Cold browser reopening passed with no JavaScript errors. Authentication,
wrong-job and mixed-scope refusals passed. Browser storage read, write and
reset failures remained visible and recoverable; a mocked lost submission
reply retried the identical saved request and never offered a second run.
The browser check found and fixed a server-only import in the client build
and an invented document-ID prefix; the evidence test now uses real saved
Shared Source Core output. The final 23 focused tests and type check passed,
after the full active suite passed before the last narrow scope check.

All four synthetic result objects, the exact synthetic job and its private
local fixture were removed. The normal service account correctly has no
queue DELETE permission, so only the identified test row was removed through
the authorised Preview test connection. The queue and private bucket are
empty again. All three existing review versions and state checksums are
unchanged. No live model call, lawyer-review write or deployment was made.
This proves browser-to-saved-result integration, not model accuracy or a
running ordinary service. Automatic local worker continuation and delivery
are next. They will reuse the existing lock and durable records, require a
finite saved-call ceiling, and retain uncertain work for recovery.

The worker now holds its existing lock across a complete service session,
including result delivery and waits. Saved current and completed records
supply the model-call count across restarts. A finite limit is checked again
immediately before a new reservation; saved responses and result delivery can
continue without another call. Independent review found and repaired malformed
archive accounting and mismatched claim details. The manager reran 61 worker,
command, service and real offline integration checks successfully. Separate
database-backed tests verify the bounded host-job reader, including ordered
pagination and unchanged stored rows. This does not activate a service. The
foreground command and startup recovery checks remain under verification.

The remaining ordinary-use gap is starting and supervising that local service
without a developer. The next isolated implementation adds a local supervisor
around the existing service, not another model runner. It may continue after
an iteration limit only with unchanged settings and remaining cumulative call
allowance. All other safe stops, uncertain reservations and stale locks remain
stops, including after a supervisor or machine restart. The command's exit
code alone cannot authorise continuation. Initial
work is code and offline tests only, with no installation, configuration,
database or live-worker change. The four supervisor files are now integrated
locally. Root reran 67 supervisor, service, command and checklist checks, plus
type checking and lint. Tests cover durable stops, exclusive ownership, changed
settings during waits, signal races and a reserved call retained across a
simulated supervisor failure. They do not prove recovery from an actual machine
reboot. The supervisor is not installed or active. Authenticated worker
availability is the next isolated implementation, not yet verified.
Root found and added the two supervisor test files missing from the normal
test runner's explicit list. The first full-suite run stopped at one existing
child-timeout test: startup could exceed its 200 ms deadline before installing
the signal handler. Root reproduced that cause with a delayed child, then
changed the test to await readiness before starting the actual deadline.
The forced-stop and confirmed-exit assertions remain unchanged. The focused
nine tests and lint pass; independent review confirms the actual timeout path
is still exercised. Root then reran the complete network-guarded active suite
successfully, including the newly registered supervisor tests. No production
code or timeout allowance changed for the test repair.
Commit 29ab12c is deployed to the stable private Preview.
Authenticated checks returned 200 for the checklist and saved SecureWorks
draft, and the checklist matched the committed plan exactly. Production's
deployment and three hostnames remain unchanged.

The observational worker-health storage and authenticated Preview GET are now
integrated locally from the reviewed isolated implementation. Root found and
reproduced a null-count loophole that could hide a decrease or change a known
limit within one worker generation. The repair refuses that sequence. Fifteen
focused tests cover actual database rules and rollback, real installed-client
response handling, stalled bodies, privacy and request checks. Root's combined
48 health, supervisor and checklist checks, type checking and lint pass.
The eight integrated files match the reviewed commit exactly. The reviewed
health migration is now installed only in Preview branch ioszocoyphyxbgsugumg.
The live database confirms private table permissions, row-level security and
three server-only functions using caller permissions. It contains zero health
rows. The actual runtime reads it successfully without writing. All three
existing review versions and state checksums remain unchanged.
No heartbeat is running yet. Connecting truthful health to
the supervisor is the next isolated step; status cannot grant work authority.
Root has not accepted the first isolated lifecycle implementation. It copied
a previous process's call count into a new process with a new limit before
observing current work. It also reported AVAILABLE before the actual worker
acquired its lock. The repair must start new counts as unknown and report
availability only from actual worker ownership. No lifecycle is active.
The second isolated lifecycle attempt also remains rejected. An actual
database-and-service test proved that its new generation cannot replace the
previous live terminal row, leaving SAFE_STOPPED visible during the next
working session. The isolated repair must permit only an exact-version
handoff from a terminal generation, retain live-writer protection and record
exceptional exits before releasing worker ownership. No new migration has
been applied for this repair.

The third lifecycle implementation is now integrated locally from f06ca183.
It reports availability only inside actual worker ownership, starts each
generation with unknown counts, and records normal or exceptional stops before
releasing ownership. Its separate forward migration permits an exact-version
handoff from a terminal predecessor, not a live writer. Root independently
ran 101 combined service, supervisor, health and database checks in the main
workspace. Type checking and lint pass. The rollback test restores the exact
original function, permissions and saved row. Competing queued calls on one
local database connection admit one successor; this is not a multi-connection
concurrency claim. The new health test is registered in the active suite.
All 65 pre-existing user files remain byte-exact. The new migration is now
installed only in the verified non-default Preview branch
ioszocoyphyxbgsugumg. The database has zero health rows and all four health
functions retain server-only permissions and caller privileges. All three
review rows remain unchanged, with aggregate checksum
1f7146298303ec3e69cfbd235790eb21. No persistent service is enabled. A separate
real-process check is addressing stale supervisor locks after forced shutdown; it must preserve
all deliberate stop states and existing work limits.
Commit 895bc7e is pushed and deployed at the stable private Preview. The
authenticated checklist exactly matches that committed plan; SecureWorks and
the completed Metsera draft open successfully. Worker health remains OFFLINE
with unknown counts because no worker is enabled. The complete network-guarded
active test suite passed after integration. Production deployment
dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj and its three hostnames remain unchanged.

The supervisor crash repair is now integrated locally. It holds an operating
system lock on a distinct, empty private file for the whole session. Actual
child-process tests cover forced termination before and after acquisition,
restart and competing owners. Old lock files still cause a safe refusal;
the code never deletes them or guesses that an earlier model call did not run.
Root's 92 combined checks pass. A separate renderer produces the proposed
macOS service configuration, with private file permissions and a 30-second
restart delay. All three renderer checks pass, including the installed macOS
configuration parser. Nothing is installed or enabled. Deliberate STOPPED
state remains sticky. A further audit reproduced four inner file locks that
can block restart after a crash. Their isolated repair must keep saved-call
recovery rules unchanged before unattended operation can be tested.
The complete network-guarded active suite, type checking and scoped lint now
pass with these integrations. Independent review found no defect in the
supervisor lock or configuration renderer, but did not claim an installed
service or live restart verification. All 65 pre-existing user files remain
byte-exact.
Commit 8efc226 is pushed and deployed at the stable private Preview. Its
authenticated checklist matches the committed plan exactly. SecureWorks opens,
and the actual Metsera client loader reads READY version 295 with the expected
snapshot, 52 first-page proposals and zero accepted facts. Worker health stays
OFFLINE. No production hostname or worker installation was changed.
Further integration review found that the repository's existing automated
checks run on Linux. The shared lock repair must therefore preserve real Linux
ownership as well as macOS ownership, not skip the existing store tests.
A local workflow change keeps Linux checks and adds a separate macOS native
test job. Only the installed macOS configuration-parser assertion is skipped
on other hosts. Root verified the workflow syntax and all four local renderer
checks. This does not yet prove either hosted job has run. The shared-helper
tests must be added after integration. Read-only GitHub protection queries
returned HTTP 403 because the private repository's account plan does not
enable those features; no required-check enforcement is claimed or changed.
The inner-lock repair remains unaccepted while root checks source-process
survival across parent death. A warning written only after an unreaped child
is reported does not cover a parent killed during source capture. Source
work must have durable protection before it starts and must not start if that
protection cannot be saved. Confirmed child completion, not elapsed time or
parent death, must determine when that protection can be cleared.
Two new provider-ordering regressions now pass in MAIN. They use the actual
file journal and a non-network fixture transport to prove that a PENDING
record is readable before transport starts, and that journal creation failure
prevents transport. They do not by themselves prove full worker restart.
The first frozen shared-lock slice, 29fa09b, remains rejected. Root reproduced
a new placement error: a valid private source folder under a normal readable
parent folder fails because the new external lock placement requires the
parent to be private too. The existing Linux temporary-folder tests use this
layout. The repair must preserve the private-source-folder contract while
keeping runtime locks out of immutable delivered packages. It must not solve
this by relaxing lock-file permissions or skipping Linux tests.
The revised scoped lock now lives inside the verified private source folder
and is removed on normal release. Root's 20 native lock and local-run checks
pass, including the public-parent case and a real process killed after its
model-call reservation is saved. Reopening that run makes no second transport
call and preserves the saved journal bytes. A further 19 supervisor and
restart checks pass on this Mac, including a live source child surviving its
parent and blocking a source-disabled restart. Independent review is still
in progress. These local results do not prove Linux execution or accept the
slice. Root is also checking bounded, safe reading of the source guard before
it is cleared. The original 65 user-owned paths remain preserved exactly.
Independent review found a real restart defect: an uncertain source-intake
reservation, before capture starts, leaves the source guard permanently set.
The repair must clear it only for production-driver errors proved to occur
without a live child, and retain it for unreaped, active, stopped or unknown
cases. The guard reader also needs a bounded, non-following regular-file read
before parsing. Lock retirement assumes cooperating processes honour the
private kernel lock. A same-UID actor that replaces a pathname between the
final inode check and deletion is outside that protocol; no atomic
unlink-by-inode guarantee is claimed. Existing visible-replacement refusal
tests remain required. The slice is not yet accepted.
The repaired guard delta has now passed independent review and is integrated
locally. Root's 74 worker and intake-driver checks pass. An actual reservation
failure before capture makes zero capture calls, clears the guard and permits
a fresh worker. Unreaped, active, stopped and unknown failures remain blocked.
The guard read is bounded to 1,024 bytes and rejects symbolic links, unsafe
file metadata and visible pathname replacements before removal. All 20
integrated lock/guard files match the reviewed checkout. Scoped lint and the
combined type check pass. The full active suite is running; no hosted Linux
result or new deployment is claimed yet.
The full local run passed Phase 0 and source admission, then stopped in the
extraction group at 1,190 passes and one failure. The failing saved-response
recovery test exposed a real compatibility error: macOS supplies a valid
temporary directory through `/var/folders`, while its physical path begins
`/private/var/folders`. Root repaired the public local-runner and status
boundaries to resolve ancestor aliases and verify the same private directory
identity, while still refusing a symbolic link as the final source directory.
The strict shared lock and migration checks are unchanged. Independent review
cleared the repair. All 26 local-runner and saved-response checks pass,
including the original failure, shared ownership through both paths and
direct-symlink refusal. The remaining active groups completed successfully in
a separate run. A further 81 affected status, CLI, worker and Phase 2 integration
checks pass. The post-repair type check and scoped lint pass. This is evidence
from the initial run, the causal repair and the remaining groups, not a claim
that a fresh full-suite invocation passed. Hosted Linux and macOS checks remain
to be observed. All 65 pre-existing user-owned files are unchanged.
Commit `9160f77` is now on the stable private Preview. Its build and authenticated
checklist, SecureWorks page and OFFLINE health checks pass. The actual Metsera
client reopens READY version 295 with 52 first-page proposals, zero accepted
facts and no pending-result state. Production and its aliases are unchanged.
Draft pull request 23 started the required hosted workflow. Its macOS job passed.
The Linux job stopped in source admission on a fixed package-hash expectation,
before later groups or the build. Root reproduced the exact failure using the
official Node 22.23.2 runtime: its compression library produces different
compressed source-map bytes from Homebrew, while raw text, canonical text and
the uncompressed map remain identical. The shared component intentionally
includes compressed bytes in document identity. No component or saved identity
is changed. Independent public-contract review confirms that the app must keep
saved bytes intact. The test-only repair recomputes fresh package hashes from
the exact graph and retains the old complete package and body as a frozen
cross-runtime replay case. All eleven checks pass on both runtimes, with zero
fetches during saved-package replay. Hosted verification of that repair remains
pending; routine automation is still unqualified.
Commit `260bcbd` subsequently reached the stable private Preview. Authenticated
checklist, SecureWorks and OFFLINE health checks pass; production is unchanged.
Hosted run `34285660771` passed the macOS job but failed on Linux in paragraph
collection and one worker-lock test. The lock failure came from a test-only
macOS command path. Its independent native probe now selects the correct
platform command and reports process-start errors. All thirteen focused local
checks pass. The paragraph failure was reproduced on official Node 22.23.2:
a 20 KiB candidate label caused the Unicode matching expression to overflow
before the next paragraph request. The remaining failures followed from that
missing result. A one-line guard now avoids compiling a label longer than its
target passage. All 31 context and range checks pass on that exact runtime,
including Unicode case and word-boundary cases. Request identities are unchanged.
No full hosted pass is claimed. The compression-runtime question was sent to
Precedent Machine as Q-0008 on the approved coordination branch, commit
`8982b893a3b5984bb8623a2a2e22e31e27e81b35`. It is non-blocking and does not
change the shared component or saved source identities.

The local review display now shows boolean values as Yes or No. Previously,
React left these values blank. The actual SecureWorks projection-update value
is false. Its two checked source spans remain separate, with a note to read
them together. A set of 36 render/account checks, including two causal render
tests, passes. A disposable local browser view using the actual component and saved
source confirms No, both expandable source spans and no browser errors. This
is a scoped display check, not a full live-product check or factual acceptance.

Six saved SecureWorks adviser-fee candidates and selected audit findings are
preserved in a development fixture. Four tests check exact evidence and retain
the known currency, fee-condition and historical-aggregate issues. This is a
selected-findings fixture, not a complete model-response replay. A separate
stockholder fixture preserves the complete saved audit request and response,
five exact source units, three candidates and two derived assessments. Root
compared all of these with the saved store. Two tests retain the rejected source
ID typo and the unlinked notice continuation across page furniture. Neither
fixture silently repairs an audit or supplies human acceptance. Checklist
counts remain 48 of 116 and four of nine phase exits.

The first three-window ordered-reading experiment has now completed. The
windows contain passages 42-43, passage 44, and passages 42-44 of the same saved
Metsera source. No existing candidate inventory or expected answer was supplied.
The isolated setup first selected an older global CLI and refused configuration
before an answer; that attempt remains saved. A separate execution bound the
existing working project CLI and completed exactly three Astra calls, each with
a two-minute limit. All three returned NO_INSTANCE_PROPOSED, with zero proposed
deal jumps. The complete source window therefore did not fix this omission in
this test. It is not evidence of qualified automation or of the superiority of
either reading approach. The comparison still asks about a specific concept;
it does not yet test a neutral chronological event account followed by concept
classification. No saved product fact, review or acceptance was changed.
Independent review found that the negative outputs are defensible under the
strict supplied concept rule. They are not a human ruling that this sequence
does, or does not, qualify as a deal jump. Root verified the comparison and
preserved both execution histories, exact source requests and frozen code in
`.extract-runs/architecture-experiments/ordered-reading-20260908/recorded-experiment.json`.
The next diagnostic will compare two otherwise matched full-catalogue mapping
requests, one with a separately generated paragraph account and one without it.
The three-call diagnostic was attempted without changing product facts.
One run per mapping arm is a small diagnostic, not a reliable accuracy or
speed comparison. Exact quotations validate source links, not the truth of
every proposed interpretation. Empty output means no complete mapped proposals,
not proof that the passages contain no events.
The first call returned a 17-item paragraph account and passed the format and
exact-quotation checks. The second call, mapping with that account, timed out
after 120 seconds without a final response. The third call did not start.
Execution is recorded as UNCERTAIN and was not retried. There is no matched
mapping result. Root preserved the completed account, state, two journals,
frozen code and exact source subset in
`.extract-runs/architecture-experiments/neutral-reading-20260908/recorded-experiment.json`
and verified the embedded hashes. This result does not establish which reading
method is better.

Commit `e6737c3` is now on the stable private Preview at deployment
`dpl_DiTCs46Jwbqa6E9TdaK8xwwWqe5C`. The authenticated checklist matches this
commit's plan, the SecureWorks page returns 200, and worker health is OFFLINE.
Root fetched the deployed browser asset and verified that it contains both
the Yes/No repair and the multi-span source note. Local browser interaction
was verified separately above. Hosted run `34287782739` completed successfully:
the native macOS ownership/configuration job and the Linux active product,
build, and authentication/secret-boundary steps all pass. Root inspected the
terminal run and exact commit. This is the first full hosted pass after the
cross-runtime repairs. Production remains unchanged.

Sequential Metsera review continued through passages 45-50. A recorded
regression preserves the shared September 8 proposal lead-in, two bullet-only
passages and both bidders' detailed terms. The header audit contains passages
42-47, so it misses Party 1's terms in passage 49; the detailed audit contains
45-51. This is omitted audit context, not absent disclosure. The fixture retains
both complete model records, six candidates, six assessments and 37 audit
evidence spans. Root compared all rows with the saved store and checked exact
UTF-8 quotation ranges. Three tests pass. Cash-to-UPFRONT support remains a
recorded question, not a repaired fact or new timing definition.
The first fixture omitted three concept-fit evidence rows. Root reproduced
that gap with a full-reference check, added the exact saved rows and verified
all 37 references. The related stockholder fixture now also includes its six
referenced audit evidence rows, with a new passing closure check. A bounded
scan confirms that all three matching active fixtures have complete evidence
references. None of the saved product assessments was changed.

The existing shared package already supplies the exact raw HTML, canonical
text and source map needed for a downstream structural grouping. Storylines'
current locator already reads that map and raw tag ancestry. The first repair
slice adds an opt-in grouping interface there: keep a table row or list item
together without classifying bullet characters or relying on extracted
candidates. Legacy source-unit bytes, IDs and projector outputs stay unchanged.
Partial or ambiguous groups must fail closed. The later manifest and audit
selector extensions will receive new versions and identities. They are not
activated for saved analyses. No PM ingestion change or new source intake is
required. The bounded first slice is integrated locally, not activated in source
preparation or audits. Review found and repaired two cases: implicitly closed
table-cell ancestry and unrelated filing metadata outside the selected range.
The initial recorded-text test uses synthetic markup. Separately, implementer
and root replayed the actual retained package through its public raw-byte API.
All 95 Background units retain their saved IDs, text and byte ranges. Each
September 8 bidder row contains its bullet and complete proposal, in separate
groups. The real raw ranges are Pfizer [344294,345253) and Party 1
[345473,346358). The focused and legacy suite now has 22 passing tests.

Sequential review also reached passages 51-55. Root checked the saved source
and candidates. Passage 53 says Metsera made the counterproposal, while one
original bid candidate names Pfizer as bidder. Passage 55 retains an unresolved
prior-bid link. A later proposed revision does link its revised bid, but the
ordinary draft deliberately shows original values and records a later-revision
warning. The display implications are under review; audit history must not be
rewritten. Passage 51's conditional fundraising plan remains in its description.
That condition applies to intended fundraising, not the completed S-1 filing,
so an empty filing-conditions array is not itself a proven factual defect.
The paragraph 53 regression preserves the original mismatch, recorded audit
rejection and correctly attributed negotiation/contact comparison candidates.
Root compared these with the saved store, including all seven referenced audit
evidence rows. Three tests pass; no fact was repaired or accepted.

The minimum draft inspection view now has a collapsed later-proposed-revisions
section. It retains original audited values as primary, shows every later
proposal separately with labelled values and saved source links, and does not
select or accept a revision. Reviewed releases do not display draft history.
Root passed 27 focused/existing render tests and a local browser check using the
actual Metsera offer-change and calculation revisions. Both sections start
closed, source text loads only on request, all four source controls work and
the browser records no errors or horizontal overflow. This is a local component
check, not a new live deployment or a full review-write test.
Independent review found that a correction with more than one prior revision
was initially omitted. Root reproduced the failure, reused the existing parent
validation, and added a regression that shows both earlier branches and their
combined proposed correction. Every prior revision identifier remains visible.
Commit `a744231` now supplies the stable private Preview at
`dpl_FLX1Wuu4xvh58hCcLsDachTxj78B`. Root verified the unique deployment and stable
alias: checklist matches the committed plan, analysis page returns 200, deployed
browser asset contains the later-revision display, and worker health remains
OFFLINE. Production still points to `dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with its
unchanged production aliases. Hosted run `34291681707` completed successfully
for this exact commit. Root independently verified both the main checks and
native macOS job were terminal successes.

The next bounded source slice builds and validates a separate V2 collection.
V1 remains the default and retains its exact identities. V2 adds verified group
membership to ranges and their manifest. It does not enter source preparation,
audit selection or ordinary runtime. Review found that the current Phase1A
entrypoint could otherwise treat an unknown collection as a generic section;
the slice therefore includes a narrow rejection before creating a run or
calling a model. Raw-HTML authenticity remains the projector's responsibility,
not a claim made by the manifest's internal consistency checks alone.
Before integration, root reproduced a rehashed V2 ordering defect: reversed
group order could disagree with canonical manifest order. The implementer is
adding an explicit canonical-order check and stronger altered-input tests.
The ordering repair now passes independent review and is integrated locally.
It compares both the declared source order and complete group-member order
with canonical passage order. Fully rehashed reversal and cross-range attacks
are refused. The independent Node 22 run passed 43 checks, with nine explicit
retained-source skips and no failures. V1 remains the default; Phase1A refuses
V2 before creating a run or calling a model. No saved analysis uses V2.
The next isolated change will reopen V2 source bundles by rebuilding their
groups from the verified raw HTML and source map. Unknown explicit versions
will be refused. This does not activate V2 intake, extraction or source audits.
The three-file bundle change passed independent review and is integrated
locally with exact reviewed bytes. It rebuilds V2 groups from the verified
package, refuses rehashed group alterations and unknown versions, and retains
the Phase1A rejection before any model call. Its isolated checks passed 16,
with eleven explicit retained-source skips. Root's combined checks are next.
The next isolated slice adds a dormant source-audit profile 2.4.0. Existing
2.3.0 compact omission output and all historical profile identities stay fixed.
The new selector counts complete structural groups, not individual fragments,
while retaining mandatory external evidence and existing byte/count bounds.
One shared pure group validator will serve manifest construction and audit
planning. It checks internal group consistency, not raw HTML authenticity.
No runtime resolver, intake policy or extraction activation is included.
The actual serving Metsera package also passes Node 22 V2 save/reopen in a
private temporary directory: 229 units, 176 groups and bundle `9e7c28fb`.
Its V2 section remains `f38cbe02`; default V1 section remains `fe5fe930`.
SecureWorks likewise preserves 312 units/groups and V2 section `2d3d86d9`.
Both retained packages remain byte-identical. No serving package was replaced.
Read-only grouping across both actual packages found no partial/malformed
selected range: Metsera has 229 units in 176 groups, at most two units per
group and 2,760 text bytes per group; SecureWorks has 312 one-unit groups,
at most 1,905 text bytes. These are observed sizes, not new configured limits.
Sequential source review reached passages 61-65. Board directions remain
distinct from completed acts. The split sentence across 63-64 exposes a saved
processing note in one candidate subject; the audit already proposes a
two-passage correction, not an accepted fact. Passage 65 repeats the target-side
counterproposal classification issue. Its nominal calculation is separately
supported, while currency and payment-timing assumptions remain flagged.
Root found no general USD convention in the retained filing that mechanically
resolves that earlier-round currency question. Payment-procedure and financial-
statement currency wording do not establish it for every historical proposal.
The split-negotiation fixture is now integrated. Root compared its candidate,
two source passages, complete assessment, proposed correction and nine evidence
rows with the actual saved store. Its five Node 22 tests pass. The processing
note remains recorded as unsupported; the two-passage correction remains a
machine proposal, with no human acceptance or qualification claim.
Root continued ordered review through passages 66-75. The September 14 Pfizer
offer preserves all three CVR milestones and their dates; the nominal aggregate
must not be added again to its component payments. Its saved audit still misses
the known currency, cash-timing and processing-note issues. Later revisions add
the revised-offer link without resolving the earlier offer or removing the note.
Board directions and the later letter retain their announcement aim, not an
executed transaction. The counsel draft positions remain proposed terms.
Party 4 access follows its September 15 meeting without an invented access date.
The September 18 Board repair would duplicate the separately recorded direction
to maximise Party 1's upfront value and remains unapplied. The aggregate
negotiation classification remains a previously recorded definition gap.
Independent review also found a narrower timing overstatement in passage 67.
Root checked the exact paragraph and candidate `2f020458`: counsel's feedback
preceded its report at the meeting, but the source does not establish that it
preceded the meeting's start. The saved candidate says "Before the Board
meeting" and its audit misses that distinction. This remains a development
finding, not a changed candidate or human review decision.
Ordered review now covers zero-based source indices 76-85. The Party 4
withdrawal and Party 3 timing limitation remain distinct. In index 78, the
audit correctly rejects the September 20 willingness statement as an offer,
but later calculation revision `3513cf2e` still links to that rejected offer
candidate. Root checked the exact saved revision and source; a mechanically
resolved link does not establish a sound factual dependency. The aggregate
contact also repeats the known multiple-conversations classification problem.
Index 80 preserves all eight target-side term-sheet positions and their
conditions, not completed payments. Index 81 separately records the expressly
named result of the parties' agreed milestone adjustments. Shared execution
versions in index 82 do not prove signing. BofA's express non-delivery of an
opinion remains distinct from its closing-contingent fee. The four reported
valuations in index 84 remain source-reported, not verified arithmetic; the
audit flags their unsupported USD designation. The sentence across 84-85 is
read together and retains the Board-update attribution.
Root has now read through the final Background source index 94. The final
Pfizer proposal preserves its announcement basis and possible unwillingness
to transact thereafter. The later Board discussion and its continuation
remain linked to that proposal, without changing the attributed judgement
into an objective prediction. Adviser analysis, delivered opinions, five
Board decisions, two signing events and the public announcement remain
separate. The reported-only advice normalisation still exposes the known
completeness-rule mismatch; no source substance is invented to fill it.
Independent checking of index 90 and two new recorded regression cases is
in progress. This development review is not human coverage confirmation.
The broader Node 22 run passed Phase 0, then stopped at four source-preparation
checks, with 326 of 330 passing in that group. The same two targeted test files
pass all fourteen checks on Node 25. The runtime-specific failure is under
diagnosis; no full-suite success or V2 deployment is claimed.
The same four failures reproduce on clean committed `a744231`. Both runtimes
produce identical raw text, canonical text and complete uncompressed maps;
only the compression encoding changes. Root's local repair selects range
templates by those three verified content hashes after package validation.
Each package's own compressed hash is still checked, and source bytes and
component-issued document identities are retained. The original fourteen
Node 22 checks now pass without skips. Additional negative assertions and
independent review remain in progress.
Independent review cleared the narrow compression repair. Root's combined
Node 22 source/profile/bundle/range run now passes all 58 tests without skips,
including the additional corrupt-compression assertions. Type checking and
scoped lint pass. A fresh complete active run is in progress with CI mode and
the network guard enabled; no full-suite result is claimed yet.
That fresh active run is now complete: 2,279 tests pass across all nine groups,
with no failures or skips. Exact zero-based index 90 also passed independent
source review. The integrated bundle and runtime-compatibility slice is ready
for private Preview assembly; the dormant audit 2.4 implementation and new
temporal/dependency fixture remain isolated and are not included in this slice.
Commit `204b954` is pushed and deployed to the stable private Preview through
`dpl_GwX52cTMK8jhjViPPxgdGAstAuHj`. Authenticated unique-URL and stable-alias
checks return 200, and the online checklist matches this committed plan.
The actual Metsera client reopens READY version 295 in three GET requests,
with 52 first-page proposals, no pending result and zero accepted facts.
Worker health remains OFFLINE. Production still points to
`dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with the same three production aliases.
Hosted run `34295568871` has now passed both jobs, including active product
tests, the hosted production build and authentication checks. All 65
pre-existing user files remain unchanged.

The recorded temporal/dependency fixture is now integrated locally with three
passing Node 22, network-blocked tests. It preserves the actual saved source,
candidates, assessments, later revision and evidence. It does not accept a fact
or repair a model value. The dormant 2.4 audit change remains isolated pending
independent review of its stronger document, paragraph and manifest checks.
Read-only source review now covers Background indices 0-94 and Board-reasons
indices 95-110. Indices 106 and 110 omit the Board's stated consideration from
the candidate set. The CVR increase spans indices 110-111 and has two candidate
occurrences, creating a duplicate-counting risk. These observations do not
constitute human review or confirmed legal coverage.
Root then checked indices 111-120 against the saved candidates and assessments.
The audit correctly distinguishes the final negotiated CVR amount from a dated
offer, and rejects the Board's highest-price belief as a decision. The aggregate
contact and negotiation candidates retain uncertainty about distinct events.
Index 119 has no candidate for the stated financial-condition and prospects
consideration. The duplicate CVR-change risk at 110-111 remains recorded, not
silently merged. The synthetic dependency-warning regression is integrated
locally and passes all 13 process-review checks. It uses production audit
construction and exact source quotations. Calibration acceptance retains the
unsupported-reference warning and cannot create coverage or a publication.
Ordered read-only review now extends through index 160. The proposed values
retain financing and development risks, conditional agreement rights, the
separate voting ownership date and signing event, and the two dated fairness
opinions with qualifications. Unknown concepts remain uncertain. The split
regulatory-risk discussion at 129-130 remains two proposed occurrences, not
proof of two distinct risks. No acceptance or legal coverage was added.
The isolated 2.4 checks passed 63 tests with both retained sources and no skips.
Root then reproduced a further invalid-input case: fully rehashed negative
canonical positions reached omission prompt sizing. The implementer is adding
explicit non-negative integer bounds and a causal regression before acceptance.
The complete 2.4 repair is now independently cleared and integrated locally.
It also refuses overlapping units and a paragraph divided across groups. The
split-paragraph negative control fails when only the new rule is removed,
proving that the regression is not masked by a bad group reference. The combined
local audit, range, review and new CVR-fixture checks pass 56 tests without skips.
The CVR fixture preserves both actual candidates, complete assessments and all
four referenced audit evidence rows. Root compared them with the saved store.
It records the duplication risk without deciding to merge the occurrences.

The next V2 extraction design reads one complete verified structural group per
call. A group contains all fragments of each included paragraph. Every candidate
and quotation retains its owning source unit. Prior context contains only
completed groups. Response-local citation and candidate references are verified
and converted to durable IDs by code; the model cannot invent those IDs. All
member results must be saved together or none is saved. V1 requests and saved
identities stay unchanged. The first isolated implementation is a pure group
output normaliser and its tests. It does not register a provider purpose, change
the active extraction profile, process another deal or activate V2 intake.
Downstream inspection corrected one compatibility assumption: V1 evidence
origins cannot honestly describe a scalar supported by a sibling in the current
group. V2 must retain a distinct CURRENT_GROUP origin with exact sibling spans
and group binding. It must not mislabel that evidence as prior context or reject
supported cross-member fields merely to fit V1. The first pure result therefore
has an explicit new schema and is not a legacy unit-results object. V2 consumer
validation and storage integration must be extended explicitly before activation;
existing V1 identities and meaning remain unchanged.
Root's network-blocked, in-memory planning check now handles all 229 saved
Metsera source units and 533 candidates under 2.4: 85 bounded batches, with at
most 12 source units each. It uses the actual rendered prompt size. No model
was called, no snapshot was saved and no existing analysis was upgraded.
The integrated retained-source checks pass another 30 tests without skips.
Type checking and scoped lint pass. The delegated full active suite completed
on official Node 22 with the network guard: 2,300 tests pass, with no failures
or skips across all nine groups. Root's scoped checks and exact diff review
also pass. The 65 pre-existing user files remain byte-identical.

Commit `55d814ecda527a2f5b5b10acb6336fa6114134b9` is pushed. Hosted run
`34298398155` completed successfully, including active behaviour, build,
authentication and native macOS worker checks. Its private deployment
`dpl_D1HoMdeG2TAP3SNiHi7b5PVfkaZi` is ready and serves the stable preview alias.
Authenticated reads confirm the checklist matches the committed plan, the
SecureWorks page responds, and the retained Metsera draft opens through the
actual three-read client flow. The worker remains offline. Production remains
`dpl_6dyKTBn3twYB9CabUXWRBvtyrxSj` with its existing three aliases unchanged.
The read-only comparison on the same retained Metsera input gives 72 batches
for 2.3 and 85 for 2.4, both capped at 12 source units. Maximum rendered request
sizes are 130,997 and 131,017 bytes respectively. These are workload observations,
not an accuracy result or authority to run either profile on new material.

The real-source grouping check limits what this change can fix. The September 8
lead-in and the two bidder rows are three consecutive groups, not one group.
The CVR continuation at indices 110-111 also crosses consecutive groups. Complete
groups therefore do not by themselves solve these saved failures. V2 integration
must retain exact earlier source context and links across completed groups,
including a relevant lead-in that has no proposed fact. These recorded cases
must be exercised before any claim of improved extraction accuracy.
The existing context selector carries candidates and unresolved references only;
a completed paragraph with neither loses its text from later model context.
The next V2 context interface must carry exact earlier source evidence separately
from proposed facts. Execution completion is not semantic coverage: a fully saved
group with partial proposed coverage may still supply its verified source text.
Missing, failed or in-flight group execution cannot enter the completed prefix.
These source-only records must never become occurrences, accepted facts or review
decisions merely because they are available as context.
The first pure group normaliser is now integrated after independent review.
It verifies owner, sibling and prior quotations, resolves local candidate links,
keeps exclusions and coverage explicit, and refuses future evidence, cycles and
unresolved model-local IDs. Shared exact evidence may support distinct candidates.
The combined normaliser and fee-fixture tests pass 18 checks on Node 22 with no
network access. The module remains inactive and explicitly does not support
runtime execution or direct links to prior-group candidates. The next isolated
change adds source-only prior evidence to this interface. Selection, saved group
checkpoints, prior-candidate links and runtime integration still remain.

The ordered read-only source pass now covers all 229 selected Metsera units.
It is development inspection, not lawyer acceptance or legal coverage. The
remaining adviser disclosures repeat the historical-compensation and currency
issues. The Goldman transaction-fee candidate drops the source's estimated and
approximate qualifications at index 216. Holding-status dates at index 211 are
treated inconsistently as disclosure dates by the saved audit. These defects
remain recorded; no field policy or saved candidate was changed. Repeated Board
approvals and opinions remain repeated mentions, not assumed separate events.

The recorded adviser-fee fixture is integrated locally. All five tests pass on
Node 22 with network access blocked. It preserves the exact saved source,
candidates, assessments and all eleven referenced audit evidence rows. The
estimated Goldman fee and fixed Guggenheim fee remain distinct. The fixture is
not legally adjudicated, does not repair saved values and cannot qualify an
automated result. The active test runner includes it once.

The finite foreground service is now implemented and independently reviewed.
It completes local saved work before checking for orphaned jobs. Startup
delivery reads at most 100 ready jobs per step, verifies saved packages before
reuse and stops on corrupt or uncertain output. Missing availability receipts
can be rebuilt at the existing call limit without rerunning extraction. A
job that needs recovery stops new claims. The service keeps its lock through
delivery, then records completion. Repeated stop signals finish the active
operation before exit. Queue and storage timeouts cover response bodies, not
just headers; independent checks use the installed Supabase consumers.

The manager reran 49 focused checks, type checking and lint. The complete
active suite passed before the final three additional restart regressions,
which are included in the manager's focused rerun. All six new service test
files are in the active suite. No service was activated and no model call or
deployment was made. Ordinary source URL entry still needs persistent shared
source admission; a configured prepared source remains the current input.

Ten new offline source regressions preserve the exact Metsera advice, express
non-binding proposal and Board-copy/update examples. They run from committed
fixtures without a local extraction directory. They also preserve the known
limits: structural checks do not detect falsely labelled advice substance or
an omitted binding qualifier. Truthful reported-only advice stays incomplete,
and the existing audit proposal validator refuses that incomplete correction.
Human acceptance alone does not establish completeness. No existing audit,
profile, candidate or source identity was changed, and these injected semantic
judgements are not evidence of automatic detector accuracy.

Persistent source preparation is now under implementation. The existing
Shared Source Core wrapper accepts a complete asynchronous store interface.
It checks document ownership before caching an admission and bounds saved
binary fields and source-map expansion. The manager reran the source wrapper,
bundle, intake and Phase 0 tests, 30 checks, plus type checking and lint.

Source bodies now have a separate fixed private object store. The common byte
storage code preserves the existing result-store interface, limits and error
codes. Both stores require exact readback and refuse replacement. Independent
review passed, and the manager reran 33 storage, delivery and publishing tests.
The source store has not been created online. The database record adapter,
durable intake and ordinary URL-to-analysis connection remain unfinished.

The intake request record now separates its retry identity from its complete
content fingerprint. Reusing the request key with a changed URL or server
selection can therefore be refused before another fetch. The server owns the
transaction anchor, source role and policy versions. The browser supplies only
the selected source key, canonical SEC document URL and request key. Closed
data validation rejects hidden fields, sparse arrays and accessor properties
without running them. Independent review and 23 focused intake and queue tests
passed. This record does not create a transaction or document identity, and
the durable intake processor is not yet connected.

The server-owned source catalogue is implemented and independently reviewed.
Its public list exposes only labels and expected source roles. Transaction and
policy bindings remain server-side. Duplicate choices and invalid bindings are
refused. Nine catalogue and request tests pass. No live source selection has
been configured.

The shared source database migration passes independent review and 15 offline
tests against its actual SQL. It preserves immutable transaction, locator,
document and admission records. One transaction lock serialises version
updates. A failed batch leaves no partial database write. An exact existing
admission can be replayed without changing its retained version history.
Browser roles have no table or function access. Tests also refuse competing
transaction ownership, changed source roles, missing or foreign parents,
duplicate admission members and incorrectly typed identity fields. These
single-backend tests do not prove overlapping live-lock behaviour. The
migration has not been applied online.

The six-method database adapter now passes independent review and 41 combined
offline checks. It verifies full source objects, exact database query results,
component records and admission membership. Replaying an old, already saved
admission after a later version changes no object or database row. A new
admission cannot use that exception to change retained history. The manager
also reran 14 store and source-scope tests plus type checking.

A separate scope check reports missing required source roles against the named
intake policy. It checks the exact transaction, admission, requested URL and
source role before assessing the submitted source. It does not interpret legal
coverage or claim completeness. Three actual-component tests and an independent
valid-but-unrelated-record probe passed. No live intake path is activated.

Ordinary intake will save the verified package at the released component's
existing store interface before committing its registry batch. This preserves
the exact bytes, metadata, source map, retrieval time and component-produced
identities for recovery without another fetch. It does not preserve a raw
response that the component refused before producing a package. Such a failure
must stay visible and must not claim a captured package. An interrupted
operation without a saved package requires recovery, not automatic refetch.
The component's private network implementation will remain unchanged.

The verified package journal now implements that restart boundary. It binds
the complete intake request, transaction, original URL and source role on both
first save and cold reopening. Confirmation requires the committed registry
and verified source objects, not an admission ID alone. An exact committed
admission can retain different version-history fields from the proposed batch;
the registry's immutable history stays authoritative. No new admission gets
permission to rewrite history. Independent review and eight journal tests pass.

The pure intake job record distinguishes one fetch reservation from later
saved-work recovery. Recovery retains the original claim and cannot authorise
another fetch. Closed data checks now also reject inherited array methods
before they can execute. The manager reran 42 journal, record, intake and codec
tests plus lint. The database intake processor and ordinary screen connection
remain under implementation.

The private intake database and its adapters now preserve one irreversible
fetch reservation, the exact saved package and the original request time.
Package confirmation requires the registered transaction, matching admission
and immutable source records. Tests cover malformed nested fields, a valid
package from another transaction, direct database writes that try to bypass
time or source checks, and delayed exact retries. Browser database roles have
no access. Independent review and 70 combined offline checks passed; the
manager also reran the active regression suite and type checking.

The intake coordinator and server runtime can queue and read a source request
without fetching it. Public progress excludes the request nonce, claim,
credentials and execution settings. The source and package adapters now also
have tests through the installed Supabase client, not only database doubles.
The migration has not been applied online. The web endpoint, bounded source
worker and dynamic analysis connection remain under implementation.

The authenticated Preview-only source-intake endpoint now lists server-owned
source choices, accepts the three browser request fields, and returns saved
progress. It reuses the existing private access and same-origin write checks.
It does not fetch a filing or run analysis inside the web request. Eighteen
route and request tests pass, including the installed database client with
offline responses and rejection of private or mismatched result fields. The
endpoint has not been deployed. The new private `/admin/storyline-ingest` page
uses it for source choices and saved progress. The existing prepared-source
page and browser state remain separate.

The intake page has one filing submission action, then bounded progress checks
and the existing source-backed result view. It saves the original request
before submission and retains that identity after an uncertain response or
storage failure. A late reply cannot overwrite another tab's different saved
request. Unsupported filings and uncertain saved state stop visibly. Forty-five
focused client, page, request and route tests pass. Local desktop and mobile
browser checks passed with synthetic credentials and responses, including
same-request retry and refresh after removal of the original source choice.
These checks did not fetch SEC material, use the model or write online data.

A submission whose reply was lost can now recover its original saved intake
even if the server has since removed that source choice. A rejected retry makes
one bounded read by the original intake identity. Only an exact matching reply
can update browser state. Missing, changed, timed-out or cancelled replies keep
the pending request without creating a new request identity. The manager reran
all twenty intake client and page tests successfully.

The source capture now has a bounded child-process implementation. It checks
the supplied database reservation twice,
refuses an existing saved package, and uses the unchanged released downloader
once. The parent enforces the deadline, stops and waits for its own child,
and refuses another capture under the same claim. An unconfirmed child exit
blocks further work in that process instance. Twenty offline runtime, entry
and process tests pass, including real harmless child processes and a delayed
timer regression. Independent review passed. The parent must still prove the
saved journal and source records before preparing or queuing analysis. The
intake driver now grants capture only from a fresh reservation response,
never from a saved claim or a restart read. A saved live reservation waits
for expiry; an expired one can only complete from saved data. An uncertain
reservation or an unconfirmed child exit stops that driver instance. Eleven
offline driver tests and independent review passed. The driver still needs
connection inside the service's existing exclusive worker session.

The child output now has one exact JSON-line representation. Added whitespace
or a different field order is refused. The private execution registry can
install and reopen an intake-specific source bundle without changing the
existing prepared-source configuration. It checks the complete installed
execution policy, the source request and exact bundle bytes. It refuses source
gaps before creating a directory. Ten registry checks and twenty capture
checks passed offline. The service connection remains under implementation.

Saved-package completion can now confirm or replay the saved admission,
prepare its committed source bundle, install its private execution selection
and enqueue analysis with the original request nonce. It binds the saved,
confirmed, full-record and prepared-package identities before installation.
Expired ownership first becomes visible recovery; later completion retains
the original claim. Missing packages never cause another download. Twenty-three
offline checks pass, including lost queue and final-link responses, changed
package identities and executable scalar rejection. Independent findings were
repaired and checked by the manager. Joined service verification is pending.

One joined offline test now takes the retained Metsera filing from the public
request through a fresh reservation, the actual capture runtime and released
Core, the saved journal, default bundle preparation, private execution registry
and analysis queue. It retains the original nonce and keeps the agreement
anchor separate from the proxy source. Restart and terminal replay make no
second Core or transport call. The manager reran it successfully. It uses
in-memory adapter storage and skips explicitly if the retained fixture is
absent; database integration and online operation are not proved by this test.

The local service now runs source intake inside its existing exclusive worker
session, after unfinished analysis recovery and the model-call limit check.
It combines prepared and newly ingested source choices without rewriting
configuration. An unconfirmed source-child exit preserves the existing durable
worker lock, including across a restart with source processing disabled. No
automatic lock removal or process-ID-based termination is introduced. Offline
service, worker and restart tests pass. Three source-runtime tests also cover
the actual default constructors, with no database, storage or model request.
Independent review found that result publication still used only prepared
choices. Publication now uses the same live catalogue pair as the worker,
including during startup recovery. The direct dynamic-job publication test and
runtime wiring tests pass; independent review found no remaining defect there.
The two new database migrations, separate source bucket, web deployment and
live source-service configuration remain unapplied.

The ordinary draft now has a tested read-only diagnostic calculation. It binds
the exact original displayed value and base revision to the selected saved
audit. Uncertain meaning, unsupported fields, extraction warnings and linked
audit issues remain visible. Later or competing revisions are shown as history,
not silently chosen or treated as audited. Every item stays an unqualified
draft, including items with no recorded exception. Seven new tests and twelve
existing source-audit review tests pass independent review. The result reader
now rebuilds these checks from the exact saved snapshot and audit. The browser
offers All or Flagged only without another request or a review write. It keeps
original proposal numbers and opens their checked evidence. Independent review
found and repaired accepted-state inconsistency, nested private reviewer fields
and evidence-ID grammar mismatch. Forty-one combined result, client and render
tests, type checking and lint pass. Local desktop and 390-pixel phone checks
pass after wrapping long evidence IDs. The browser used synthetic data and
credentials with outgoing network blocked; it is not an accuracy evaluation.
All 65 original user-owned files remain unchanged. This slice is not deployed
and does not qualify automation or enable publication.

Optional selected-group review is implemented locally. Opening a draft will
not create a review workspace. An explicit selection will bind each original
displayed value, base revision, evidence, saved job and audit. Later model
clarifications must not replace the value being reviewed. Calibration and
exception modes stay separate; development and untouched evaluation labels
come from the server's saved designation and never imply qualification.
Batch records and decisions reuse the existing append-only review store.
Legacy workspaces and publication behaviour remain unchanged. First-use
creation and batch saving must be one atomic operation, with exact-request
retry and refusal of overlapping selections. Decision saving must preserve
unsaved edits and recover uncertain replies without repeating human decisions.

The selected-group record and decision core passed independent Sol reviews
and 46 combined offline checks. The cold reader recomputes candidate,
revision and evidence identities and refuses executable data. An explicit
decision applies to the original value shown, even when later model changes
exist. Reconsideration follows the lawyer's saved decision history. Existing
review validators and legacy publication behaviour are retained. The ordinary
screen and durable decision-retry connection remain unfinished.

The local selected-group storage operation now creates the workspace and
saves its first group in one database transaction. Exact retries return the
original group. Changed requests, overlapping selections, conflicting
assessment labels and legacy workspace keys are refused. Independent review
found and repaired ambiguous saved requests, malformed review history, an
incomplete evidence union and malformed success replies. A second review
found that retries also needed to refuse conflicting ownership and assessment
labels already present in saved groups. The manager added these checks to
both stores and the history check to the memory test store. Seventeen focused
storage checks pass, including refusal of corrupt saved fields during a
disjoint append. The earlier combined storage and legacy run passed 50 checks. Lint and type
checking also pass. The disposable database runs requests serially; this is not proof
of two independent database connections writing at once. No local PostgreSQL
server tools are installed. The new migration is local only. Its rollback
removes the new function and preserves saved rows. All 65 original user-owned
files remain unchanged.

The local server connection for optional selected review is implemented.
It reopens the verified saved source package and binds the group to its exact
job, source, snapshot and source check. A server-owned job list permits only
development review; the browser cannot choose an evaluation label or reviewer
identity. Existing groups remain readable if that list changes. The ordinary
draft and evidence paths retain their prior behaviour.

Each decision has a request key, a unique label for that save. The decision
and its saved request record are written together. Retrying the same request
returns the original decision, even after a later decision has been saved.
A changed request conflicts. An uncertain database reply triggers one read
to check whether the save happened, not another write. Cold reads verify
decision identities and source links. Reconsideration must follow the latest
decision for that finding and cannot revive an older rejection. Independent
Sol review is clear after the specific corruption checks were repaired.

The new local endpoint returns only the selected findings and safe save
acknowledgements. Fifteen route checks pass, including a joined synthetic
source-package test: select two findings, save two deferrals with comments,
retry after the later save, reopen both decisions and preserve the original
draft. Private source/model fields, malformed copied data, wrong source links
and stale request identities are refused. Lint, type checking and the complete
active offline test suite pass, with the new runtime and route tests included.
Browser selection controls and draft persistence are now connected locally;
they are not yet available in the deployed application. These checks do not
establish extraction accuracy or qualify automation.

The local browser now selects a review group without changing the ordinary
draft. One decision action saves its optional note. A deliberately lost reply
retained the exact original request; retry confirmed the same decision and
note without submitting later text. Reload preserved the saved decisions,
edited value and separate unsent note. Exact evidence opened from the saved
source. Desktop and 390-pixel phone checks showed no horizontal overflow or
page errors. These checks used synthetic records and the real local route,
with no SEC fetch, model call or online write. Independent Sol review cleared
the client, controller, route and display changes. The joined offline tests
also refuse another tab's changed draft without explicit new intent.

The browser check exposed two ordinary-use gaps in this local connection. A later unsent note
on a decided item is preserved but has no supported next action. Editing a
saved decision must leave that decision current until one explicit save
records the replacement and its history together. New jobs also required a
manual configuration entry before review was available. The local implementation now
binds a server-selected development or evaluation designation into a new
version of the immutable intake and analysis request. The browser cannot choose
that designation. Existing requests keep their identities and saved reviews;
unknown, legacy-undesignated and evaluation jobs cannot create new development
review groups. This removes the per-job configuration step without treating
evaluation input as development data.

The selected-review decision writer now saves a replacement and its history in
one atomic update. Initial decisions keep their existing request and response
format. A failed save leaves the old decision current. An exact retry returns
the original saved result without replacing a later correction. Independent
manager inspection and a separate cold-reopen history regression verify two
successive value edits and an older retry, with unchanged source proposals.
The protected route checks both history records and returns only safe display
fields. Review caught and repaired a check that incorrectly required an edited
value to equal its prior value. The connected protected-route test now passes
through the actual runtime, saved package and decision writer. It verifies the
changed value and note, one atomic save, unchanged source proposals, exact retry
and fresh read. Independent Sol review cleared the connection.

The local browser now edits a saved decision through one explicit save, leaving
the prior decision current until that save succeeds. Opening and closing the
editor make no server write. A lost-reply test confirmed an identical retry
without submitting a later unsent note. Reload retained the corrected value,
confirmed note and separate unsent draft. Saved source evidence opened without
a fetch. Desktop and 390-pixel phone checks found no horizontal overflow or
page errors. Independent review found and repaired a close-button mismatch:
another item's save must not prevent closing an unrelated editor. Its focused
two-item regression passes. All nine active offline test groups completed,
with 1,492 passes and no failures or skips, before that narrow repair; the
affected 44 checks, type checking and lint pass afterwards. The test wrapper's
final shell assignment failed after the tests, so its exit code is not reported
as a successful test-process exit. These are synthetic local checks, not online
review actions or automation qualification. Earlier review-group navigation
and explicit retention of unfinished notes when starting another group were
still under implementation at that checkpoint. The deployed application is unchanged.

Previous review groups are now available in the local ordinary screen. Opening
one does not change the current selection. A separate explicit action can
retain an unfinished note on a decided item while starting another group.
Browser checks verified the saved note and separate unsent text after a cold
reload, then saved that retained note with one replacement action. The current
selection record stayed byte-identical. Navigation made no review write, and
the earlier group's exact evidence remained available. Desktop and 390-pixel
phone checks found no horizontal overflow or page errors. Contradictory group
identities in saved browser history are refused without replacing a pending
request. Original source proposals remain unchanged.

Independent review cleared the navigation changes after delayed-read checks
were repaired. A note save that fails and settles during a navigation read
must leave its group, conflict and exact text visible. The full active offline
suite finished with exit zero and 1,512 passes, with no failures or skips,
before that final two-file repair. The affected 52 checks, lint and type check
pass afterwards; the independent reviewer also ran the two direct race cases.
All 65 original user-owned file contents remain unchanged. This is local
synthetic verification, not deployed review or automation qualification.

All three new server-choice catalogues require an explicit DEVELOPMENT or
EVALUATION designation. The saved intake carries that choice into the dynamic
execution record and new analysis job. The worker refuses changed or invalid
designations before calling the provider. New review groups require a verified
DEVELOPMENT job; legacy groups remain readable and editable. The old per-job
environment map is removed. The forward database change accepts the new request
format without rewriting old records. Disposable database checks verify legacy
preservation, transaction rollback, changed-request refusal and private access.
Actual local service and dynamic intake tests pass with the new format. This
change has not been applied online and does not qualify automation.

The optional editor now recognises the existing 2.1 bid and advice schemas.
It preserves the proposal's express binding wording and the separate state
for whether advice substance was disclosed. Four rendered-component checks
cover the new controls and unchanged 2.0 fields. A browser inspection of the
actual editor confirmed the supplied values and disclosure choices. No source
meaning, extraction profile or saved decision changed.

Source recovery now records whether a package introduces a new admission or
reuses an already complete admission. Only complete reuse permits differences
in the two retained version-history fields. The database checks this while
holding the same transaction-row lock as the registry writer. The bundle
reader applies the same distinction. A new lineage-only regression reproduced
and repaired the reader's overly broad exception. The six focused bundle
checks and the complete active offline suite pass after this repair.
No migration has been applied online. Disposable single-backend tests do not
prove two-connection contention. All 65 pre-existing user files are unchanged.

A confirmed source package can now produce the analysis bundle directly from
the committed source records. This preparation makes no fetch, model call or
write. It refuses missing required source roles and unsupported section
profiles. Six offline tests pass, including a new capture of the retained
Metsera fixture. The original fixture bytes remain unchanged.

Exact recaptures of the two supported filings can now reuse their approved
section boundaries. The resolver requires matching full raw and canonical
hashes, source map, released conversion profile and filing identity. It derives
a new selection-profile identity for the new component-produced document ID,
while preserving the original ranges, exclusions and profile version. Changed
or unknown content is refused. Both real offline recaptures and cold bundle
reopening passed using the retained Metsera and SecureWorks fixtures. Those
two tests explicitly skip when the local fixtures are absent; the unknown-source
refusal test does not. No filing was fetched or copied into the repository.

A new filing no longer needs to match either frozen filing to prepare its
Background section. After committed source identity, bytes and required roles
pass, the preparer first tries the exact range resolver. Only its explicit
unknown-profile result permits the existing structural Background reader.
The saved bundle retains the same verified Background format and reopens
through the existing verifier. Missing, duplicate or empty section structure
remains unsupported; source-integrity failures remain failures. The two frozen
multi-range profiles are unchanged. Independent manager inspection and sixteen
guarded offline checks pass, including both real retained recaptures, public
synthetic intake, cold completion without recapture and unsupported structures.
No model call or online source request occurred. This provides Background-only
input for other structurally supported filings, not supplemental-section or
full-filing coverage. Routine extraction accuracy remains unqualified.

The four saved source-registry, intake, selected-review-group and assessment-
designation migrations are now installed in Preview project
`ioszocoyphyxbgsugumg`. Before installation, one database transaction loaded
all four, checked private access and existing workspace contents, then rolled
back successfully. Installation retained the same three workspace versions
and complete state checksums. The six new tables have row-level protection
and no browser-role access. The review-group function is server-only. The
security check reports only informational missing-policy notices, consistent
with this private server-only design.

The separate `shared-source-records` bucket is private, accepts JSON only and
has the existing 52,428,800-byte limit. The actual source-storage adapter passed
exact save/readback, repeat preservation, changed-byte refusal and anonymous
and public-read refusal. Its single synthetic object was removed by exact key,
and the bucket is empty again. A rolled-back server-role check also verified
legacy, development and evaluation jobs, exact retry, changed-request refusal,
source reservation, refusal of a repeated reservation and exact terminal retry.
No synthetic job or intake remains. These are single-connection checks, not
proof of overlapping writers. No source capture, model call, user-review write,
web deployment or production change occurred. Service configuration and the
ordinary online source-to-result flow remain unfinished.

Each worker iteration first resolves any saved unfinished iteration. It saves
its claim token before requesting a job, then saves the returned job and
version before processing. It binds the exact native provider identity and
reserves one call slot before transport. Restarting with changed execution or
authentication settings is refused. A reserved call can replay a matching
received response, but cannot create another attempt. Failed or pending calls
require recovery. The existing runner receives `maxModelCalls: 1`; it is not
called twice in one iteration. Ownership is checked before transport and again
after the response is saved, before that response enters the analysis. Display
callbacks do not control ownership. Lost finalisation responses require exact
state readback, not another model run. Service-only host-scoped expiry recovery
may expose a stranded job as RECOVERY_REQUIRED, but never requeue it.

- [x] Add or adapt authenticated transaction, source URL, document-role and
      run-status screens. Let the user freeze the admission set and see typed
      source gaps.
      The intake page shows the source URL, readable document roles and configured
      gaps. One explicit action binds the displayed configuration to the request
      using a server-derived revision. Changed or missing revisions cannot start
      new work. Exact saved requests survive catalogue changes; confirmed drift
      offers explicit reselection without silently replacing uncertain requests.
      Admission still requires successful source capture. Saved result gaps are
      shown without implying absence or legal completeness. Root verified all
      229 source tests with no skips, type checking and preserved user files.
      Independent review is clear. This closes the screen and request behaviour,
      not a fresh live ingestion while the worker remains offline.
- [x] Extend the proven Phase 1B review queue and evidence view to every fact
      group and linked reference.
      All 26 active fact types use the profile-driven review validation and
      their field types have editors. Selected review now carries checked
      references into the editor and links them to exact source evidence.
      Invalid reference shapes or changed local references cannot retain a
      checked label. Unverified references remain visible. Independent review
      is clear; root verified 205 combined checks and type checking. The
      active-type matrix and linked-source examples are synthetic interface
      checks, not recorded-source examples or legal acceptance. The linked
      integration uses the actual core and protected route with runtime stubbed.
- [x] Add calibration and exception-review modes, with an automatic draft for
      ordinary ingestion and no mandatory per-fact publication process.
      The ordinary page supports both modes. Exception review selects only
      flagged findings, enforced by the browser and server. Completed analysis
      automatically saves its proposed draft without a lawyer action. Optional
      publication covers only selected decisions and records unselected findings
      separately. Existing controller, batch and publication checks verify these
      behaviours. This closes the implementation, not legal acceptance or a
      claim that the currently offline worker can process a new filing.
- [x] Add explicit selected-batch review with per-finding attribution and
      autosaved decisions. Never claim unselected findings were human-reviewed.
      Implementation verified by `ordinary-selected-review-browser-flow.test.js`
      and `ordinary-selected-review-runtime.test.js`: selected findings retain
      server-verified reviewer identity, decisions and optional notes survive
      reopening, and unselected findings remain proposed. This does not confirm
      legal coverage or complete the Phase 3 exit.
- [x] Add the versioned automation-policy and assessment seam from section 2,
      defaulting to unqualified until measured evaluation permits automation.
      The immutable versioned default policy and each assessment have identities
      derived from their contents. Assessments bind the exact saved finding,
      evidence, profiles, execution coverage and development/evaluation partition.
      The READY draft includes them. Every finding remains excluded from automated
      publication with no eligible revision. Root verified all five assessment
      tests; independent review also verified both READY-projector tests. This
      closes the initial interface only. No policy or fact family is qualified.
- [x] Extend review actions to add-missing-fact and reclassify, with autosave.
      Missing facts, reclassification and later corrections use one explicit
      acceptance action. Incomplete drafts save in the browser and can be closed
      and reopened without losing text. Pending or conflicting work blocks
      publication across tabs. Exact selected source text remains bound to the
      accepted fact; the extraction snapshot is unchanged. Independent code
      review and synthetic browser verification are clear. Root verified the
      actual runtime append, retry, reopen and publication flow, browser clients,
      protected routes and legacy database compatibility. No migration is needed.
      This closes implementation, not real lawyer acceptance or deployment.
- [x] Replay corrections after re-extraction. A non-exact evidence match
      returns to review.
      The ordinary review page accepts an earlier analysis link, lists saved
      groups and shows readable corrections. Exact matches retain the original
      reviewer, time and corrected value. Mismatches remain proposed with saved
      reasons. Requests survive lost responses and reopening; uncertain requests
      cannot start publication or another group. Independent review is clear.
      Root verified 277 combined checks and type checking. The two-snapshot
      integration uses the actual runtime/core/protected route with verified
      delivery stubbed; delivery verification remains separately tested. No real
      correction or legal approval was created to obtain this result.
- [x] Move Sale Process into the agreed black-and-white shell.
      The scoped page uses the agreed black navigation rail, white content,
      square rules and responsive layout. The existing immutable reader,
      paging and evidence links are unchanged. Desktop and mobile browser
      checks, independent review and 33 integrated route/render checks pass.
- [x] Use older timeline graphics only where they improve this page.
      Reviewed the older timeline and process graphics. None improves the
      current source-first page without importing legacy data or adding a new
      derived-data adapter, so none is reused. Independent fit review is clear.
- [x] Populate Overview process facts from the same release.
      Reviewed versions expose an explicit Overview destination using the same
      accepted revisions, lawyer-authored facts and exact evidence scope as Sale
      Process. Draft proposals do not populate it. Facts have readable headings,
      labelled details and expandable sources. Partial, empty and unknown
      coverage remain explicit. No legacy party data or inferred counts are
      added. Independent review, 92 integrated checks, type checking and desktop
      and mobile synthetic browser checks pass. No real approval was created.
- [x] Remove legacy or static reads from this route.
      The private Sale Process route uses only the saved job/release scope.
      Verified with both real deal jobs under the Phase 2 reader item above.
      The separate production branch is unchanged until authorised cutover.
- [x] Apply default-deny private access before shared deployment.
      Ordinary draft pages, result/evidence reads, selected review writes and
      scoped Sale Process/reviewed-version reads require authentication before
      accessing saved data. Missing credentials deny access. Writes also require
      same-origin JSON; private responses cannot be cached. These private routes
      remain unavailable in production. Root verified the route boundaries and
      88 checks across the four page/route suites. This closes private-preview
      access, not authorisation for a production cutover.
- [x] Require governed source coverage confirmation before any complete
      statement is published. Require a separate concept-level negative
      inventory and confirmation for each absence statement.
      Human confirmation is the initial calibration path. The approved bounded
      Background-section disclosure-negative statement must ultimately support
      qualified automation without a per-result human confirmation, as recorded
      in the 2026-09-09 decision above. Qualification remains in the agreed later
      phase; do not describe unqualified output as automatically publishable.
      Source preservation is implemented. New prepared bundles retain the exact
      source policy, filing roles, examined units and range limits through the
      saved run, snapshot and result reader. Changed or missing bindings are
      refused. Older saved records retain their original shape and identity.
      Independent review, all 2,476 active tests and type checking pass.
      This does not add a coverage confirmation or
      an absence claim: whole-filing coverage remains false and the SEC cut-off
      remains unknown. Publication of a confirmed concept-specific negative
      finding remains open; extraction silence is not evidence of absence.
      The dedicated Background examination and proposed negative inventory are
      now implemented and independently reviewed. The integrated source,
      examination and inventory checks pass (29 tests, no skips). That merge
      passed the wider active suite (2,533 tests, no skips) and type checking.
      The real queue-code-to-database test also passes, including a lost save
      response and refusal of another worker's ownership token. The worker is
      independently reviewed, with 41 checks covering saved-result validation,
      failed writes and reopening an examination from disk without repeating
      completed calls. Confirmation and source reading are now connected to the
      existing Publish action. Independent review found and repaired mismatched
      source-page and prior-version response shapes, and refused a truncated
      source page that omitted examined passages. Nine browser-code tests and
      the combined route/runtime/browser checks pass (56 tests, no skips).
      A local visual check shows labelled source passages and exactly one
      Publish button. The combined saved-data flow now passes: the real page
      client reads the protected source, publishes once without selecting a
      fact, and reopens the current result without another write. The seven
      protected checks also cover combined fact/negative publication, forged
      evidence refusal and bounded source paging. Empty review workspaces now
      support this path; malformed selected-review data remains refused. The
      wider tests also exposed an invalid prior-version fallback, which is now
      removed. Mixed fact/negative versions must pass the full fact-review
      checks. All 2,592 active tests now pass, with no failures or skips; type
      checking and independent review are clear. The original 65 user-owned
      changed files remain unchanged. Commit e7b31cb is pushed and its private
      Preview deployment is ready. Authenticated checks open the exact checklist
      and saved Metsera draft; unauthenticated review requests are refused.
      The separate Preview database now has the examination queue. Its table
      and functions are unavailable to browser roles. All seven analysis jobs
      and three review workspaces retain their exact before-install contents.
      Commit c2f6f64 is now live at the stable private Preview with the feature
      setting enabled only there. The first Metsera examination stopped before
      any model call: the saved run's exact execution entry was missing from
      the local worker configuration. Its failed job is preserved at version 2;
      the total call count remains 371. Reinstating the exact saved execution
      entry passes the binding check without changing source or model settings.
      An explicit linked retry is implemented and independently reviewed. The
      Retry examination button creates one new attempt for the same saved
      source and preserves the failed attempt. Root's 101 affected checks,
      including the seven protected integration checks, pass without skips;
      type checking and preservation of the original 65 user files also pass.
      The additive retry database change is installed only in Preview. All
      seven analysis jobs, four workspaces and the failed attempt retain their
      exact pre-install contents. Commit 6a424a2 is live on the private Preview.
      The linked Metsera retry completed all 95 Background passages in ten
      ordered batches, using exactly ten new model calls. All responses are
      saved. The result is DISCLOSED, with no proposed absence finding. The
      saved retry is READY at version 20 and the failed predecessor is intact.
      Database storage changed object field order, exposing an incorrect
      validation check when reopening the completed result. A local fix now
      reopens that exact unchanged result. It retains the ordered batch list
      and refuses missing or altered model bindings. The same defect caused
      the supervisor's post-save error; its stopped record is preserved and
      no completed model call is repeated. This version includes the read fix.
      All 43 affected checks, including protected reads and a multibatch saved
      result with reordered database fields, pass. Type checking, lint and
      preservation of the original 65 user files also pass. The seven analysis
      jobs, four review workspaces and failed predecessor remain unchanged.
      The three new retry test files are now in the normal test command.
      No new deal, production change or publication is included. No real
      absence finding has been approved or published. The checklist headings state
      the five-deal pilot and deferred 50-deal expansion, with a rendered-page
      regression. This does not change task order or completion counts.
      The separate SecureWorks examination is now READY at version 24:
      job `748260f350edb173788a74beaa3bae242bcbc25fca991e63cd4b4b7f5a05a45a`.
      Its 12 batches cover all 121 source units, with none missing. The live
      protected result returns 200 and HUMAN_CONFIRMATION_REQUIRED for:
      "No exclusivity arrangement is disclosed in the examined Background
      section." This is a machine proposal, not legal confirmation, publication
      or a claim that no arrangement existed. It does not cover the whole
      filing or establish an SEC cut-off. All seven earlier analysis jobs,
      five review workspaces and both earlier examination jobs retain their
      exact database contents. The saved SecureWorks execution entry is now
      retained in the private local configuration; all other settings and the
      call allowance remain unchanged. No worker was restarted, no completed
      model call repeated, and no further deal added. This checklist item
      remains open until the required confirmation and publication are proved.
      On 2026-09-10 Ben confirmed this exact SecureWorks finding. One approved
      Publish action saved release
      `storyline-release:93c1bdffd74247ae2d2a21e4d54ac22a72779189042b7d59b62287ea2dda50fa`
      at 11:08:35 UTC. The publication summary reopens as CURRENT and contains
      only that negative finding. The initial published-version read failed
      because the route rejected the valid negative-disclosure output format.
      Commit `f135a8b` repairs that validation without changing the saved record.
      Its Preview deployment `dpl_AmBHMXbEFtM6L7zdtwgrdXn83gmc` is READY and
      serves the stable Preview address. Root's authenticated GET returns 200
      for this exact reviewed version, with one accepted negative finding,
      all 121 examined source-unit identities, no positive facts and no
      whole-filing claim. The returned data passes the product Overview
      validation. The stable Sale Process page also returns 200, contains the
      exact saved version and renders its accepted finding. No second
      publication or model call occurred. Fourteen
      affected route tests and type checking pass. Visual reopening remains
      unverified: the connected browser's existing tab reports invalid login
      credentials and cannot be inspected. The checklist item stays open
      pending that user-path check. Preview login was separately reset using
      a server-side password hash; reviewer identity and production are unchanged.
      That remaining check now passes on Preview commit `db4eac3`. A fresh
      authenticated Chrome session opens the exact accepted release, renders
      its statement, expands Source and limits and reloads successfully.
      The expanded view identifies 121 Background passages and states that
      the finding does not cover the whole filing or later filings, or prove
      that no arrangement existed. Root inspected the screenshot. There are
      no browser errors or writes, and no second publication. The same check
      passes at the stable Preview alias. Independent review confirms this
      closes the item. Automation qualification remains deferred to its agreed
      later phase; no per-result automation is claimed.
- [x] Publish the reviewed Storyline through
      `publishReviewedStoryline`. Create an inactive release first, then make
      its pointer current inside one explicit user publish action.
      The ordinary runtime now uses the named public method. Selected-scope
      requests use the existing atomic operation, which constructs the release
      before its active pointer and saves both together. Legacy inactive-release
      calls retain their behaviour. Root verified 92 checks, including failed
      writes, exact retries and predecessor preservation. Independent review is
      clear. This closes code implementation, not the first real lawyer publish.
- [x] Let the lawyer reopen a published Storyline and publish a successor
      without losing the prior release.
      The ordinary selected-review page exposes Edit decision and Save new
      decision, then Publish reviewed version. The existing replacement action
      preserves the old decision and publication. The protected-route regression
      in `ordinary-selected-review-replacement-integration.test.js` publishes an
      accepted value, corrects it, publishes a successor and reopens both through
      the saved Storyline reader. The original value and both release pointers
      remain intact. Both focused tests pass. This verifies selected reviewed
      versions; it does not confirm complete source coverage or legal acceptance.
- [x] Persist the appropriate human, qualified-machine or excluded outcome for
      every current proposal. Keep deferred, open-world, failed and source-gap
      items visible in the release trust envelope.
      Every current valid proposal is saved as human accepted or excluded.
      Excluded proposals retain their review state and routing classification;
      readers verify the complete partition and the exact historical outcome.
      No machine outcome is qualified. Failed units and source gaps remain
      visible. Malformed extraction rows remain separate recorded draft
      exclusions, not selected-release proposal outcomes. Independent review is
      clear; the active suite and targeted historical-exclusion checks pass.
- [x] Prove the existing Phase 3 source-to-result exit through ordinary operation.
      This tracks the exit already stated below, not a new feature or a change
      of order. It permits selection of the real saved Metsera source without
      unnecessary re-extraction of unchanged text. The old STOPPED supervisor
      records are archived with their original bytes and permissions. The
      count remains 371 ordinary calls plus 22 negative examination calls,
      below the corrected absolute service limit of 394.
      Completed 2026-09-10: one normal Start analysis action selected the saved
      complete Metsera Background source and created job
      `ordinary-analysis-job:a47edae33312d1bec3acd8967fb149d01b70c26af65d403dcc66b37e0ff79ada`.
      It reached READY without manual job changes and reused exact run
      `analysis-run:b456cf959e092deb345f08b5999005b91ac899e6358487c7f90a069abd47d569`.
      Chrome verified complete 229-unit coverage, progressive proposals,
      the exact job-bound source quotation, 20 distinct account events and
      identical reload, with no page errors. The final preservation check
      passed for all 10,927 files and every prior database row. Only this job
      and its attachment were added. All 393 calls are unchanged; the worker
      cleared its active record normally. The existing checked correction,
      review and historical-publication paths complete the composed exit.
      The startup source-validation repair passed 50 affected checks and
      independent review. It retains byte hashing and source validation.
      One earlier SESSION_FAILED remains unexplained. After the normal
      service restart, the same queued request completed automatically.
      No second request, fresh source capture or model call was needed.

Exit:

Ben can submit or select the real Metsera source, observe processing, review
the complete result, correct an answer, save progress, rerun, retain the
correction and trace every displayed fact to useful source context. No
developer or manual fixture is required.

Ben confirms source coverage and publishes the first reviewed Storyline. The
reviewed release contains only current accepted revisions. The prior release
remains addressable after a later edit.

### Phase 4. Add grounded output, search and comparison

Work status: In progress

Current lawyer-facing acceptance checklist, rebuilt 12 September 2026:

- [ ] Deliver the concise original-style deal chronology with Design A cards.
      One actual event appears once. Keep qualifications visible where needed
      for meaning. Put full saved detail, sources and comments behind the event.
      Validate against Ben's 36 saved Metsera comments, including withdrawals.
      Full comment mapping on 13 September identifies the remaining mechanical
      items as comment 21's hover-to-sidebar history and comment 36's adviser
      scope definition appearing as an event. The latter now has a locally
      verified display correction: only wholly scope-only adviser groups move
      outside the chronology into collapsed Adviser background. Original
      anchors, Details, Source and Comments remain, and actual advice and mixed
      groups remain chronological events. The 59 affected checks, type check
      and independent 28-check review pass. Live 43f341b verifies 218 chronology
      events and two collapsed adviser-background disclosures, with the original
      Goldman comment and exact source context. Advisers still includes the
      disclosure; its exact link opens the collapsed section and Back restores
      the adviser row. A 390-pixel screen has no overflow or browser errors.
      The shared private Preview serves this correction; all saved records remain.
      Comment 21's short hover history and pinned sidebar now pass local and
      independent checks. The first page is shared when a user clicks during
      loading; dated lines retain review labels and Escape dismisses the tooltip.
      Combined chronology, adviser and proposal checks pass 65 tests. Browser
      acceptance of this hover change is pending. Browser testing of d001fc2
      confirmed three exact-topic dated lines from one Background read, but
      exposed Escape leaving the tooltip visible while still hovered. The
      b80eef2 correction explicitly dismisses it and passes 30 related checks.
      A second browser check found that a complete first page was adopted but
      not rendered in the sidebar, and that a narrow-screen tooltip crossed
      the screen edge. Both repairs are implemented: the complete page is
      rendered only while current, and tooltip position is measured without
      an animated transform and kept within the viewport. Inactive tooltips
      do not occupy layout space. The clean 7cb7c8b checkout passes type checking
      and the full active test suite. Its Git-built private Preview opens all
      three checked deal views and the checklist. Final browser acceptance of
      7cb7c8b passes: both screen edges retain a 16-pixel margin, inactive
      tooltips do not widen a 390-pixel screen, resize remains bounded, and
      Escape dismisses while the pointer remains over the trigger. Exact
      topic lines retain review warnings. A fresh price hover followed by
      immediate click makes one shared topic read; the pinned sidebar renders
      all eight Party 1 rows and jumps to the exact event. There are no browser
      errors or data writes. The shared private Preview now serves 7cb7c8b.
      Comments 20, 29 and 34 retain their source/classification review warnings.
      A fresh read-only check on 13 September separates their remaining display
      issues. Comment 20's proposal-omission wording is now correct and has an
      exact supporting quotation, but the first attached quotation provides
      date context about Party 1. Comment 34's contact wording is supported by
      the third quotation; its first two quotations supply the antecedent and
      page-break bridge. Evidence IDs are sorted as identifiers, not by their
      role. Source ordering and purpose labels are being repaired using exact
      saved identities, without changing facts or publishing another snapshot.
      Comment 29's source supports the drafting activity, but the saved category
      requires one contact rather than several exchanges over a date range.
      Its warning needs to distinguish supported fields from category fit.
      The saved warnings remain; comments are not instructions to accept facts.
      Private c9aa024 verifies the bounded source-metadata read for comments
      20 and 34 against their exact saved candidates and original quotations.
      The browser client verifies quotation hashes. No data was written.
      The source interface now orders original quotations first and combines
      field-use labels when records share a quotation. Local tests cover slow
      requests, navigation, unavailable metadata and unchanged review status.
      Combined aa5c9d2 browser acceptance passes. Comment 20 opens the original
      omission quotation first, retaining both context quotations. Comment 34
      renders quotations while their role read is pending, then puts the exact
      contact quotation first. Comment 29 distinguishes supported original
      fields from the unsupported category, retaining its full saved reason.
      At 390 pixels the page and all three event panels fit without clipping
      or browser errors. No write requests were made. Existing comments and
      SecureWorks' reviewed Background finding are unchanged. The full active
      run found three old test-harness failures in one file; its missing ref
      support and expected source labels are corrected in ce726a9, with all
      11 checks passing. All remaining test groups pass. The clean product
      type check and private build pass. These changes do not accept a
      candidate or authorise another display publication.
      Comment 31 and overall concision still need Ben's product review. The
      other comments are implemented, explicitly withdrawn or excluded because
      they refer to content outside Background. Feedback is not factual acceptance.
- [x] Keep every current deal view and search within the verified Background
      section. Detailed views add detail from that section, not other sections.
      Retain outside and unconfirmed records privately without exposing them
      through full-filing switches, error fallbacks or direct event links.
      Do not remove saved extraction, comments or review data.
- [x] Deliver a Board meetings view and matching expandable timeline entries:
      attendees beside the meeting, concise topics, advice, every supported
      determination and follow-up action. Support topic/action search and
      supported links to prior and later discussions. Do not confuse similar
      subject matter with an established continuation or resolution.
- [x] Deliver Documents as a useful record of NDAs, merger-agreement points
      negotiated and other agreements: compact party positions by date and
      topic, supported changes, full details, source context and event links.
      Distinguish disclosed terms from possession of an actual document.
- [ ] Finish Proposals as a compact value history with readable charts,
      per-share then aggregate value, cash/stock/CVR components, premiums,
      conditions and exact event links. Label calculations and contingent
      amounts. Keep economics with the relevant proposal, not separate events.
      Local completion work on 13 September exposes the saved 53% premium in
      Proposal history without inventing its missing proposal link. Separate
      disclosures retain their stated basis, qualifications, warning and exact
      source/event route. Exactly linked calculations stay with their proposal,
      including disclosures that cannot be reduced to a compact value. The
      29 proposal/subview checks pass. Private d001fc2 browser acceptance finds
      24 separate economics disclosures and both existing linked calculations.
      The 53% premium opens its exact three source spans; Back restores its
      original row. At 390 pixels there is no horizontal overflow or browser
      error. A follow-up keeps unformatted raw calculation details collapsed
      and removes the repeated source-origin label. The 7cb7c8b browser check
      confirms that all eight raw calculation-detail disclosures start
      collapsed, with no desktop overflow. The exact premium
      association is still missing, so this item remains open.
- [x] Finish Advisers and parties with disclosed roles, fees, advice and
      interests. Do not turn a defined role or attendance into an engagement
      event. Retain source, date and qualification detail where disclosed.
- [x] Make the interface consistent across deal views, library, search,
      inspection, review and checklist. Verify direct links, back navigation,
      source context, retained comments, keyboard use, narrow screens and
      bounded initial loading. All events remain reachable without a manual
      load-next-events button.
- [ ] Add useful topic and event search over existing saved details, starting
      with reasons for rejecting a bid. Distinguish actual rejection from
      conditional refusal and a concern without a rejection. Show the proposal,
      stated reason, Board action and source. Explain the match, keep draft and
      reviewed results separate and open exact event/context. This does not
      by itself close natural-language compilation or semantic retrieval below.
      Local implementation on 13 September reuses extraction, source checking
      and review through opt-in profile 2.4. Older profiles and defaults are
      unchanged. It retains draft response categories and stated reasons on
      each decision, or a native Board/committee discussion event for a concern
      without a decision. It does not create a decision or classify by keywords.
      Search 1.2 matches category, bidder and words within the same response.
      Exact original proposal quotations resolve source references before the
      Background filter; an outside, ambiguous or context-only proposal cannot
      supply a classified match. Unclassified wording remains available.
      Each response retains its record type, review status, reason, conditions,
      proposal and exact source links. Offline extraction-to-search/client
      verification passes, including exclusion of the linked proposal from
      Background. Synthetic browser checks cover all categories, unclassified
      and reviewed results, exact quotations, Back/refresh and 390-pixel layout.
      No manual-only assessment workflow, model call, default-profile activation
      or saved-data write is authorised. Real classified results are not yet
      available, so this checklist item remains open. Independent review is
      clear after adding record-level type validation for mixed meetings.
      The full active offline suite and type check pass on clean 1c59a82.
      Private 5542e94 HTTP checks pass: wider response search returns 20 saved
      results, exact sources open, outside-Background text is excluded, and all
      three new category filters honestly return zero on the unchanged records.
      Query 1.2 supports combined topic and event filters. Existing comments,
      reviewed Background findings, deal views and checklist reads are unchanged.
      Private 5542e94 browser acceptance passes: all three category filters
      retain the honest 0-of-359 result, broader search retains 20 results and
      exact sources, and combined topic/event filtering works. Event-to-Back
      and refresh restore the exact 1.2 query. At 390 pixels the page and body
      fit the viewport, all controls remain visible, and the console has no
      errors. The isolated browser is closed. The shared private alias receives
      this verified runtime with this checklist update. No factual classification,
      database update, further display publication or model call was made.

Latest scope correction, 12 September 2026: Ben rejected keeping other filing
sections in the detailed views and current search. At private Preview 3b249b7,
Metsera's timeline filter shows 359 Background records out of 533 saved records.
The other 174 records are outside Background; none has unknown membership.
The stable shared URL now points to private Preview 2a86f5c, including the
b366f99 scope correction and f7b3df9 narrow-screen layout repair, with the same
boundary across Timeline, Proposal history, Board
meetings, Documents, Advisers, Inspection, Overview and search. Outside and
unconfirmed records cannot return through the full-filing switch, related
items or mixed-event details. Reviewed Background findings and original
comments remain available. A narrative covering a wider fact set is withheld.
The saved-data check confirms 359 included records, four children in the June
meeting and a separate later letter. The August 11 calculation is grouped
with its proposal. No source or comment is being deleted, and no deal is
being rerun. The one authorised Metsera display publication is complete as
generation 2, attachment b94001411a78a4ad3d0fa9f25ca2cbe81ba2f2ea535ef84f552bc73cf8c65ad9.
Live reading verifies 220 groups, 359 records and the exact meeting/calculation
membership. Search verifies that an outside-section phrase returns zero and
the Background contact example returns one result. Source opening and exact
event navigation work in the browser. At 390 pixels, the page has no horizontal
overflow or browser error. The full active suite, 103 focused integration checks,
type checking and private remote build passed. Original attachment, job and
comment hashes remain unchanged. Inspection was checked in the browser with
359 Background records, each retaining its source and comment controls.
SecureWorks Overview retains its reviewed Background absence finding and
honest empty narrative state. Final browser checks passed for Proposal history,
Documents, Advisers and Board meetings, including inside and outside section
controls. The Board topic selector exposed a width problem; the shared detail
grid repair passed at 1280 and 390 pixels in private Preview f7b3df9 with no
horizontal overflow or browser errors. An old outside-event link does not
restore the excluded event or a full-filing switch.

Two interface gaps were confirmed during this verification. Search navigation
is now repaired and browser-verified in private Preview 00bc49b. Returning from
an event restores the exact submitted query, selected deals and freshly checked
results. Running a different search and pressing Back also restores the first
search. The outside-section example still returns zero across 359 Background
events. No result facts are cached in browser storage. Private Preview code
5f38fb5 adds a bounded, verified, on-demand context read without changing or
republishing saved evidence. Live API and browser checks returned the exact
411-byte quotation inside 2,393 context bytes. The preceding and following
sentences appear, the quotation is highlighted, and an outside-Background
request is refused without source text. Desktop and 390-pixel checks passed;
saved comment controls remain intact and no test comment was added.
A bounded typed-filter compiler and its Search-page controls are implemented.
They support explicit Board-response requests and typed filters,
not general natural-language questions. Unsupported rejection questions produce
a refusal and a separate broader-search offer, never an automatic classification.
The context reader and Timeline/Search wiring pass independent review. Ten
automated checks cover the complete new record-authorisation method. The full
active suite, type checking, targeted lint and remote build pass for 5f38fb5.

Live opening fault found during final verification: draft page requests
occasionally returned 503 or exceeded 55 seconds. A read-only trace reproduced
a 50-second storage bucket-metadata request ending in HTTP 502. Every saved
object read repeated that metadata check. The server also loaded all meeting
evidence to produce an initial reading page that the Background UI discarded.
Commit 7bf969f removes that duplicate initial meeting-evidence read while
retaining exact job, account and source identity checks. Against the same saved
data locally, the initial read took 2.240 seconds rather than 12.255 seconds.
These are backend timings, not a claimed live page-load result. The small
opening repair is live and the page shell passes, but the Background content
request still failed in the latest browser check. A separate request-scoped
storage read session is implemented to check private bucket settings once per operation, still
checking every object's original bytes and rechecking settings on the next
operation. Its read-only saved-data check returned in 5.933 seconds with one
bucket check, 107 object reads, no failed reads and no writes. In combined
Preview 5f38fb5 the complete Background loaded with 220 groups and 359 records.
Cold loading remains too slow: the browser recorded a 31.805-second initial
Background read, then four continuation reads of 2.800-3.696 seconds. One API
attempt exceeded 55 seconds; a subsequent timed read passed all pages. Cold
typed search took 41.524 seconds, while the explicit broader search then took
1.984 seconds. Source opening took about 16 seconds. These are known remaining
performance issues, not a completed bounded-loading checklist. Local tracing
separates the serving read (4.792 seconds) from the complete-package Background
scope proof (7.848 seconds). A narrower equivalent proof is implemented and
independently reviewed. It reads only the original analysis object pinned by
the validated database attachment, plus its display manifest. It never trusts
a replacement receipt. The saved Metsera check returned the exact same complete
scope object in 1.897 seconds, with 359 Background and 174 outside records.
Tests reject modified analysis bytes, mismatched run/profile/completion proof,
and attempts to use full-package fallback after a failed pinned read. Draft
timeline and search use the new path; reviewed scopes keep full verification.
Private Preview 7c40261 verifies the narrower read live: all 220 groups and
359 Background records loaded; browser requests took 3.304-3.424 seconds each.
The full API check also preserved the June meeting and proposal calculation
groups. Search and exact source checks pass, with the outside phrase excluded.
At 390 pixels there is no horizontal overflow, no load-next-events button and
no outside event restored. No browser errors were recorded. The browser also exposed
a second Back-navigation issue after leaving Search for an event. The repair
now records the exact Search URL in the router's history metadata, handles
restored browser pages and prevents stale responses from restoring an earlier
query. Tests cover two Back steps, a new search after Back and repeated returns
to the same query. Private Preview f17d8b2 passes that complete browser sequence:
11 supported matches, 20 broader matches, the exact event, Back through both
queries and finally the empty Search page. Each address agrees with the visible
filters and results. A different search after Back and repeated event returns
also pass, with fresh result requests. Unsupported rejection wording makes no
search request. Search requests took 2.441-4.211 seconds; the deeply linked
event appeared after five Background requests, about 20 seconds total. At
390 pixels there is no horizontal overflow or browser error. No new extraction,
publication or database write is involved.

Documents acceptance passed on private Preview 2a86f5c, 13 September 2026.
The Background-only page shows 89 document rows across three sections and 69
negotiated-topic groups. It includes saved standstill terms, diligence access
and September 21 execution-version MAE terms. Initial and execution disclosures
for termination fees and CVR terms appear together without claiming resolution
or supersession. Topic families are neutral and not deal-specific. Proposal
changes show their saved descriptions. The one-party engagement wording reports
disclosed execution without inventing another signatory. The exact MAE source
sentence and bounded before/after context opened, but took about 62 seconds.
Source-opening speed remains open under interface performance. Desktop and
390-pixel checks preserve the exact document row, saved job and scroll position
after opening an event and pressing Back. No overflow or browser errors were
recorded. Comment controls remain intact; no comment was written. Independent
review, 68 focused tests, type checking and the remote build pass. Documents
functionality is verified; Ben's next product review is still welcome.

Next detail-view work, 13 September 2026: private Preview b8ef354 shows payment
forms and contingent labels in Proposal history, with economics attached only
through an existing exact proposal-calculation link. Browser checks show 23
proposal disclosures, two linked calculations, the value chart and no
horizontal overflow at 390 pixels. Other same-date economics are not attached
by inference. Adviser summaries in private Preview a4d3675 show 25 Background
disclosures, including the stated $10,000,000 contingent BofA fee and its payment
conditions. Role definitions still say "identified as", not "engaged". These
changes pass focused tests and independent review. At private Preview 4d948a3,
Proposal and Adviser event round trips return to their exact rows. The Board update keeps
each compact topic/action overview inside its meeting. Its completed live
check at 4d948a3 restored the query, topic and exact child row after Back. The
initial loading screen had briefly hidden the controls; it was not filter
loss. URL-backed filters now pass the server and component checks for refresh
and bookmark retention. Unknown topics clear, empty filters remove the address
parameters, and failed browser-history writes do not undo the user's input.
The change passes independent review and 58 focused checks. Live Preview
fbb537a exposed a missing page-to-view filter property. That property and a
regression check are now added. Live f43eacb acceptance passes: exact bookmarked
query and topic survive hard refresh and the child-event round trip. Clearing
both removes the parameters and restores 18 meetings, including after refresh.
An unknown topic clears without losing the valid query. Narrow-screen layout,
attendee wrapping and browser-error checks pass.
Attendees appear beside the Board heading on desktop and wrap at 390 pixels,
with their exact names, roles and source controls retained. The Board and
Advisers acceptance items are complete for these existing saved results.
Proposal premiums without an exact saved link remain a separate limitation.

Search proposal context in private Preview a4d3675 follows exact saved candidate
references only. Reviewed references map to the current included revision in
the verified saved version. The linked proposal retains its own issue flag and
source control, separately from the Board source. The reviewed-reference fix
passes independent review and 58 Search checks. Live acceptance passed on
a4d3675: 20 Board-response results, separate exact proposal and Board sources,
source retry, 390-pixel layout, and preserved search state after an event round
trip. Saved records still lack a separate rejection classification and
reason field, so this does not close the rejection-search checklist item or
claim general natural-language search. No model call or saved-data write was
made. The older review page now uses the shared product navigation in private
Preview 4d948a3. Authenticated page checks confirm Deals, Search and Checklist
links. Browser checks confirm the comment editor, disabled empty Save action,
no horizontal overflow at 390 pixels and no page errors. No comment was saved.

Combined verification at 4d948a3 is not complete. The full offline test command
stopped in a category with 1,446 passing tests, one failure and four skips. Two
simultaneous recovery callers returned a write conflict and a partial result,
instead of one ready result. The same test passed three isolated runs, but
that does not clear the full-run failure. A deterministic regression reproduced
the intermediate partial state. The repair saves the final recovery record,
audit and ready state in one locked write. Both recovery paths and collision
rollback pass independent review and 46 focused checks. The combined full
suite must run again. Its next run passed the 1,453-test extraction category
with four declared skips. A later review-render test still inspected the old
page wrapper instead of the keyed saved-view child. That assertion is updated
to check both children exist and their keys differ; all 24 focused review and
navigation tests pass. All remaining test groups subsequently passed,
including 847 review checks, 68 extraction-execution checks, 16 correction
checks, 43 resolution checks, 25 source-to-review checks, 54 narrative checks
and 48 trust/release checks.
No deal was rerun. The stable shared URL was subsequently moved to verified
private Preview 7c48fc7, including the source-opening repair below.

Source-opening repair, 13 September 2026: draft source context now reads the
original analysis and source objects pinned by the saved delivery record. It
checks the exact event and Background boundary without rebuilding the full
audit package. Reviewed and combined-source results keep their existing
verified path. Changed or mismatched objects do not trigger a fallback.
Independent review and 37 runtime/route, 58 search and 10 existing context
checks pass. A read-only Metsera comparison returned identical quotation and
context bytes: 10,093 milliseconds on the old path and 3,932 on the new path.
The outside-Background record was refused. These are local service timings,
not a live browser performance claim. At private Preview 7c48fc7, HTTP
checks return the same full quotation/context result as the old reader and
refuse the outside record with the unchanged generic error. The independent
411-byte quotation/2,393-byte context check also passes. Live browser checks
opened the exact April 22 NDA source in 16.838 seconds and two separate Board
and proposal sources in 15.118-15.469 seconds. Exact highlighted quotations and
bounded context were retained, with no browser errors. Source opening is still
too slow; the local timing is not the deployed timing. No saved data or model
call changed.

Proposal-history clarity: an unpriced, termless introductory disclosure now
starts collapsed only when its same named bidder has a priced or termed
proposal in the same verified group. Its own text, warning, source and event
link remain accessible. Standalone and different-bidder disclosures remain
full rows. Independent review and 39 focused presentation checks pass. Live
Preview f43eacb retains all 23 disclosures, with only two introductions collapsed.
The Pfizer introduction retains its exact text, warning and original event link.
Opening that event and pressing Back restores its exact proposal row. The
390-pixel layout has no overflow or browser errors. This does not close the
separate premium-link limitation.

Saved comment 20 exposed a remaining wording error. The exact live occurrence
8633ece337ae38d5e17248077da48dfbf1bd98143a7e07965d33fb16c27a7efd
maps to candidate 8a65168d7518070728eacd8c97b0291703d4a12586ed5dad10c2c2da22946aeb.
Its source supports the proposal's omission of the open items, not the extra
sentence saying that the parties held negotiations about them. The original
audit flags that distinction. The display now keeps the saved omission sentence
alone under a neutral heading, without clearing its warning or changing its
source, comment, classification or review state. The change passes 44 focused
presentation checks, type checking and independent review. Live Preview
258bc44 shows only the supported omission sentence. Its original warning and
Ben's source-support comment remain visible on the exact event. No horizontal
overflow or browser error occurs at 390 pixels. The exact checklist and three
deal routes also pass authenticated HTTP checks.

Common navigation acceptance passed on fbb537a and carries forward through the
unrelated f43eacb display changes. Library, exact saved deal, Proposal history,
Documents, Advisers, Search, exact result, Inspection, saved analysis and checklist
links preserve their intended saved scope. Empty results, failed Search and an
unbound legacy route show explicit states and recovery controls. Actual keyboard
navigation retains visible focus. All checked pages fit 390 pixels with no
browser errors. Loading time remains open: some transitions took 18-40 seconds.
The Inspection paging banner also reports the whole saved extraction count
before its Background filter; its wording and rendered membership are being
checked. These findings do not close the combined interface/performance item.

Bounded loading repair: the measured old Timeline took 24.497 seconds from
navigation to all 220 groups. Five sequential requests rebuilt the same saved
package. A new optional batch response opens the verified package once and
returns at most six unchanged pages, 1,000 event records and 1.5 MB. Larger
results continue automatically from the original next-page marker. The old
single-page response stays compatible. The client checks exact saved identity,
page order, unique event/group IDs, bounds and continuation before display.
It rejects missing initial pages, repeated markers and pages after the end.
Independent server review passes. A local read-only comparison returned identical
five-page objects in 2.672 seconds rather than 14.943 seconds, using 111 rather
than 575 storage/database requests. The Inspection banner now counts visible
Background candidates against the verified Background total, not the full audit.
The implementer reports 150 passing related checks. Root's combined set passes
102 checks and type checking. The complete active offline test command passes
on clean commit a4f909e. Live HTTP returns exactly the same five page objects,
including an exact non-zero continuation. The old multi-request check took
26.444 seconds and the batch took 4.948 seconds, including command overhead.
Actual browser navigation completed the full Timeline in 6.660 seconds, compared
with 24.497 seconds before. One batch request took 3.945 seconds and transferred
87,848 bytes. The result contains 220 groups and 359 records. Pfizer filtering
returns 78 groups and 171 records; clearing restores all events. Exact-event
Back navigation passes. Inspection shows 52 loaded of 359 Background proposals.
An aborted filter batch retains the prior 359 records and offers Retry; retry
returns the exact filtered result. Narrow-screen and browser-error checks pass.
This completes the shared-interface item. On-demand source opening remains a
known 15-17-second usability limit, not a claim of instant access. No model,
saved-data or publication write was made.

The repeated timeline warning is now the compact, explicit "Unconfirmed:
unresolved issue", followed by the same exact-item Review issue control. Full
warnings remain in expanded details and Inspection. Conditions and draft status
are unchanged. Independent review, 28 focused checks and type checking pass.
Live 9155877 shows the shorter warning before the unchanged event summary;
Review issue opens the exact original source-check explanation. The original
comment remains attached. Narrow-screen layout and authenticated page/checklist
checks pass. The shared private preview now serves this version; no new
extraction or display publication occurred.

Plain-English Search preparation, 13 September 2026: supported event questions
now compile to the existing saved-event filters for one bidder, inclusive dates
and quoted search words. All words must occur, but their order can differ.
Unsupported conditions are refused, not discarded. A broader Board-response
search requires a separate action and a fully recognised request; it cannot
silently drop a party, date or price condition. The original explicit filters
remain available. Independent review found and fixed lost-qualifier cases;
22 compiler/UI checks and 59 related Search checks pass. Read-only browser
acceptance passes on private Preview beaf76f: a Board-decision question with
Pfizer, inclusive dates and quoted words returns 11 of 359 saved Background
events and opens the exact source. The shared Preview now serves beaf76f.
Unsupported rejection qualifiers make no
request. Quoted "rejected" remains a text search, not a classification. Explicit
filters, the separate broader-search action, Back/Forward, keyboard submission
and 390-pixel layout pass with no browser errors or saved-data writes.
This does not supply the missing rejection classifications or
close general natural-language, semantic retrieval or comparison acceptance.

Ordinary narrative connection, code-only verification: a browser request now
creates one saved job for the exact reviewed version and narrative input. The
existing private worker saves the response and a generated draft; page reads,
edits and history use that same version. A lost admission reply retains its
request identity. A completed response interrupted before draft saving can
resume under a new owned claim with zero new calls. Uncertain responses stay
in recovery. The existing global call limit is unchanged. Generation status
failure does not hide saved narrative text, and status checks are serial and
bounded. Root's 88 focused checks pass, including the full synthetic request,
worker, edit and crash-recovery flow and executable local database checks.
Independent review verifies the repaired release binding and expired-claim
replay. These checks used fake model transport, not a real generation. The
private migration, configuration enablement and first real generation remain
held. Independent UI review also passes. The first full active test run stopped
at an old exact method-list expectation which omitted the two new narrative
methods; after that correction, the complete active suite passes on clean
cd4a2cf. A further eligibility correction gives a precise no-eligible-facts
status and refuses generation before queue creation for negative-only reviewed
versions. The page explains the limit and offers no request. All 34 affected
checks and type checking pass, including the protected negative-only publication
path and six page-flow cases. No narrative acceptance checkbox is closed by
these code checks.

Structured comparison preparation, 13 September 2026: the private Compare page
and authenticated read-only request path are implemented. One fixed package
binds the exact reviewed deal versions, their complete Background fact IDs,
source links, conditions and coverage to a content-checked index. Requests
reopen the saved versions and refuse changed content or a different snapshot.
No match is not reported as an absence finding. Changed selections cannot
restore stale results. Independent review and 24 comparison/navigation checks
pass, including the two exact private file-bundling paths. The future package
must be supplied before build at
`server-data/ordinary-analysis-comparison/comparison-package.json`, with its
exact SHA256 configured server-side. No real package or configuration has been
added. Comparison therefore remains unavailable on existing data, not a
completed product item. Non-empty browser testing uses synthetic reviewed
fixtures only. Actual activation still requires eligible reviewed facts from
at least two existing deals and the expressly held configuration authority.
The retained zero-positive-fact SecureWorks version cannot satisfy this need.
The submitted comparison query now remains in its URL: exact saved-set ID,
selected deal versions and event type only. Refresh and event-to-Back restore
those controls and request verified results again. No result facts are kept
in browser history. Invalid or changed sets clear without requesting facts.
Independent review and 43 comparison/Search regression checks pass. A synthetic
browser round trip retained two selected deals and Proposals, with a changed
response marker proving a fresh read. Temporary fixtures and routes were removed.
This is code and synthetic verification, not activation on the existing deals.

Semantic retrieval remains separate and open. The repository's existing
retrieval and phrase-clustering paths are lexical. There is no verified vector
index for current Background facts. Do not label keyword matches as semantic
results. A real content-bound embedding index and authorised query encoding
are required before that feature can be activated.

Read-only narrative preflight: the only reviewed release attached to a current
READY ordinary job is SecureWorks. It has zero eligible positive facts and
cannot support narrative generation. The current Metsera job has no reviewed
release; its older release is not attached to that job. Private Preview has no
narrative queue table, generation is disabled and the local service is stopped.
The recorded call total remains 393 of the 394 limit. A real acceptance check
requires an eligible reviewed version from an existing job and separate approval
for the private migration, configuration, one request and one worker iteration.
Do not accept facts on Ben's behalf or broaden eligibility to create a demo.

Earlier implementation status, not completion, 12 September 2026: private Preview ba9b43f now
has a Board meetings view, dated document negotiation subjects, compact adviser
rows and retained detail. The timeline shows the first saved Board action with
its conditions, with further discussion and actions expandable. Search can
filter Board responses to proposals and words in saved detail. It shows the
saved action, context and conditions, without classifying every result as a
rejection. Source passages open within the search page on request.

Read-only browser checks passed for the Timeline, Board meetings, Documents,
Advisers, Proposal history and Board-response search. The search returned 22
matching saved events and its source and exact-event return links worked.
The stable shared URL has not yet been moved to this unique Preview.

Authenticated narrative read, edit and explicit wording-review controls are
connected to retained versions. Synthetic tests cover lost replies, stale edits
and source-bound history. They do not establish supported real-model narrative
or a finished live product. No generated narrative has been accepted on Ben's
behalf. The Background-only timeline is implemented and passes its local
scope-switching and exact-event tests. It still needs combined live verification
with the saved June meeting publication. That publication is authorised but
not yet applied. A large saved review workspace exposed an overly small
summary-read limit; its fix passes local regression tests and needs the
original live request checked again.

Ben authorised this specific parallel path on 2026-09-12: advance the final
deal page alongside the next plan work. Use the existing deals. Lead with a
readable chronological storyline, with labelled data and exact sources in
separate expandable sections and bounded initial loading. Keep the original
Deal Storylines experience as the reference. Do not present draft proposals
as eligible facts or a lawyer-reviewed narrative. Page work may now proceed
without waiting for evaluation-source expansion. This does not authorise
another deal, the 50-deal run or any other change of task order. The narrative
checkboxes below remain open until their actual behaviour is implemented and
verified, not merely because the page looks finished.

The initial 2026-09-12 reading-page implementation uses the exact saved selection
title, compact date groups and separate Details and Source controls. A Source
action loads at most one record page and its first exact quotation. Further
records remain explicit actions. Failed quotations retry their exact saved
source without losing earlier text. Collapsed rows keep notices for omitted
material fields, and all draft rows remain labelled as machine drafts.
SecureWorks retains its reviewed negative finding in Overview. The combined
70 affected tests pass. This is presentation work on existing results, not
generated narrative, new factual qualification or another deal run.
Private Preview server checks pass for both saved deals. Chrome verifies
one-click exact quotation and independent labelled Details on Metsera.
The live window check found header text overlapping the record count; the
count now stays in normal page flow instead of covering the scope notice.

Ben also requested per-item comments on this page on 2026-09-12. This is a
parallel page task, not a change to the extraction order. Comments belong to
the exact saved event and remain separate from factual review decisions.
The comment implementation passes 31 focused checks, including a saved note
surviving a lost reply and a closed/reopened test database. The private Preview
table is installed with server-only read/append access. The live page at
`ea64712` displays Comments beside each event. Browser checks confirm loading
saved comments, typing, empty-note refusal and a readable full-width editor.
Exact-item reads succeed; a mismatched saved account is refused. No test note
was placed on a real deal. No new narrative or evaluation checkbox is closed
by this feature.

Ben supplied 22 item comments on the Metsera page on 2026-09-12, including
one withdrawal of the missing-bidder point. The follow-up page work keeps
every saved occurrence and comment identity, but groups explicitly linked
meeting records and proposal conditions for reading. A call after a meeting
remains separate. Bidder and event filters apply to the complete saved account
before selecting a small page. The first grouped page is rendered on the
server. Dates move out of repeated prose; NDA, diligence and presentation
headings become specific. Original qualifications and records remain in
Details. Source opens all attached extracts together, with four concurrent
reads and retry of failed extracts only. Related disclosure previews can stay
open as a side panel. Calculated calendar-day differences are underlined and
explained, without claiming a contractual duration or inferring share counts.
The challenged August 15 Party 2 proposal-omission sentence has exact source
support; the earlier page hid that third extract behind another action. The
additional generated negotiation sentence did not have that support and is
corrected in the later saved-comment-20 update above. No saved
extraction, comment or factual acceptance was changed. Focused page, comment,
route and source-boundary checks pass. The full active test command also passes.
Preview commit `aa05738` is live on the stable deal-page address. Read-only live
checks confirm the first 12 grouped events arrive in the initial response,
all 532 saved occurrences remain in 455 reading groups, the linked January 23
meeting contains four records, and combined bidder/event filters work across
the account. Saved comments are unchanged. Chrome checks confirm that one
Source action opens all three extracts on the tested item, related CVR
disclosures open on hover and stay in a side panel on click, calculated
calendar-day explanations appear, and the mobile panel fits a 390-pixel screen.
No browser errors or live test comments were introduced. This closes the
initial page-feedback implementation, not the narrative or deal-evaluation work.
Independent review then found that accepted revisions use different record IDs
from draft candidates. The reading page now follows the exact candidate-to-
accepted-revision mapping supplied by the verified reviewed account. It retains
the concept and evidence checks, refuses ambiguous or unselected mappings,
and leaves canonical account and comment identities unchanged. The reviewed
first response and later filtered reads use the same mapping. The repair
passes 42 affected checks, type checking and independent review.

Ben requested a further compact-page revision on 2026-09-12: single-line NDA
and bid summaries with category, party and price pills; company first in an
NDA; one board-meeting card with attendees, subject, discussion and actions;
internal categories kept in Details; specific event descriptions; and all
events shown without a load-next button. This revision is live at ee5f503.
Chrome verified 455 groups and 532 occurrences, including the January 23
board card and both January 24 items. The remaining summaries took five
requests of roughly 24-32 KB each on the observed browser load. Source text
and full records remain on demand. Authenticated checks preserve saved
comments and the reviewed SecureWorks negative finding. All 65 original user
files are unchanged. Focused checks, type checking, lint, the Preview build
and the full active test run pass.

Ben then expressly authorised building search in parallel. This adds a
parallel path to Phase 4 without changing the deal-test order. The first
usable slice searches existing saved deals by bidder, event and stated date,
with readable deal selection, separate draft/reviewed status and exact-item
source links. It does not authorise new deals. Structured filters alone do
not close natural-language compilation, semantic retrieval, comparison or
automation qualification.

Ben's next reading-page review remains open: combine source-linked meeting
records beyond January 23; remove repeated proposal headings and condition
quotations; add exact-item comments in Inspection and beside unresolved issues;
restore the original timeline's short-summary hierarchy; fix the proposal
sidebar spacing; group the August 17 proposal and its exclusivity terms where
their saved relationships support this; and show the September 10 discussions
with Parties 3, 4, 6 and 7 as one short disclosure. Use the retained original
Merger Brief components as the visual reference. Keep all original records,
conditions, citations and comments available without printing each record as a
separate full summary. The work proceeds in the existing visible UI, grouping
and review tasks. No new deal run or evaluation retry is authorised by this
feedback. Ben has since authorised the numbered-display database update and
one Metsera display publication. The database update is applied; the display
publication is pending. Do not mark this
review complete until the actual revised page has been checked.

The compact display and comment changes are integrated locally. One exact
"Review issue" action opens the saved reason and that item's comment editor.
Inspection shows an editor for each displayed item without fetching all saved
comment histories at page load. Duplicate proposal introductions and repeated
detail text are suppressed only in the short summary; conditions, original
records, source links and comment identities remain available. The layout
uses the original timeline's quiet date column and narrower divisions, and
removes the proposal sidebar's extra right-hand gap. Browser checking of the
first candidate found two defects before updating the stable Preview: a sole
unparsed consideration was hidden, and the comment controls looked for an
occurrence ID at the wrong level of the saved proposal. Both are repaired.
The comment controls now use the same checked base-revision identity as the
timeline. The exact captured August 11 proposal has a regression test for
both its issue reasons and Inspection editor. All 66 affected checks, type
checking and focused lint pass in the UI-only deployment copy. Independent
review and the exact live response replay pass. Commit 0b09cd3 is now live on
the stable private Preview. Browser checks confirm both August 11 issue
reasons, one-click comments, 52 visible Inspection editors with no history
request burst, retained unsaved text, exact sources, all 532 occurrences,
the proposal graph and sidebar, and 390-pixel layouts. Authenticated HTTP
checks preserve existing comments and the reviewed SecureWorks finding.
These checks made no live writes and did not need the held database update.

Ben also authorised a parallel cross-page consistency pass on 2026-09-12.
Use the existing deal-page visual style across Deals, Search, saved analysis,
Inspection and the checklist. Check navigation, page titles, spacing, buttons,
working destinations and return links that preserve the exact saved deal.
This is shared product work in Phase 4, not a change to the deal-test order.
It authorises no database update, new deal run or evaluation retry. The visible
UI task owns implementation, and the visible review task checks routes and
link behaviour independently.

The cross-page audit found bare Deals links that cannot select a saved
analysis, links that drop reviewed scope, and recovery links that lose job
identity. These are repaired without relaxing exact selection or
allowing private saved-scope URLs to become unrelated production content.
The checklist now has a reviewer-access guard and same-origin result links.
Shared navigation preserves the selected deal and reviewed version.
Ben reviewed the four local designs and selected A for the recurring proposal,
Board meeting and NDA cards. Apply its compact dated rail to the live reading
page, preserving every saved occurrence, qualification, source and comment.
He also requested Proposal history, Documents and Advisers views under each
deal. These must use the same saved result and exact event links. Documents
must distinguish disclosed agreement terms from an original document held
by the product. The views and selected design are implemented and verified
in private Preview. A mobile grid correction keeps the navigation strip from
widening the screen. This does not approve the held database change.

Ben then requested detailed issue explanations on the review page. Show the
specific saved extraction and source-check findings for each event, including
affected fields, relevant source context and what requires review. A generic
flag must not be presented as proof that the underlying event is wrong.
If the saved record gives no finer reason, state that limit. Keep comments
bound to the exact event and do not infer factual acceptance from a note.
This read-only diagnostic display is implemented without new model calls,
saved-result changes or database publication. The existing Review issue
action opens the richer detail and comment controls. Inspection shows the
initial explanation immediately and fetches the full saved source check only
on request. The exact August 11 Pfizer record shows the saved finding about
omitted consideration and a duplicate offer entry, with the $39/$34/$5 source
quotation. The June 3 decision distinguishes an unresolved reference to
another event from the later supported source check. Unsupported identity
requests fail without returning a different event's detail. No user comment
or saved legal acceptance was written during verification.

- [x] Select five distinct evaluation deals. Together with Metsera and the
      calibration deal, these seven count towards the internal 50.
      Selected 2026-09-10 from the existing proposal, without opening new
      filings or running models. Initial three, after preview-limit clearance:
      Kansas City Southern / Canadian Pacific, 2021
      (`kansas-city-southern-canadian-pacific-2021`);
      QTS Realty Trust / Blackstone, 2021 (`qts-blackstone-2021`);
      Inphi / Marvell, 2020 (`inphi-marvell-2020`).
      Hold the other two source/result sets unseen until the initial evaluation
      preview: Taleo / Oracle, 2012 (`taleo-oracle-2012`), and
      Tiffany / LVMH, 2019 (`tiffany-lvmh-2019`).
      These are programme identities from PROOF-CORPUS-PROPOSAL.json, not yet
      verified SEC filing identities. Expected variety includes proxy,
      registration-statement and tender-offer sources, different sectors,
      older formats, competing bids and changed agreements. Filing paths
      still require verification. Retain unsupported cases as recorded
      failures rather than silently replacing them with easier deals.
      Independent review found no other repository use of these five names.
      SkyWater, Cooper Tire and TopBuild were rejected for this evaluation
      because existing rules, fixtures or expected values already use them.
      This is a deliberate variety sample, not a statistical sample. Results
      describe these five deals only. The 50-deal execution remains deferred.
- [ ] Freeze their source inputs and record first-pass extraction results
      before any tuning against them.
      Ben approved the next three on 2026-09-12 after the existing-deal page
      was shown: Kansas City Southern, QTS and Inphi. Preserve their source
      inputs and first-pass results before tuning. Keep Taleo and Tiffany
      unseen until the initial three-deal evaluation preview. This approval
      does not permit the 50-deal run or tuning against retained unseen results.
      Source captures are now frozen through Shared Source Core 1.0.3. KCS
      has a verified 183-unit Background bundle, `39add29d0bcf54b175b18d287a8b2f12522882a5d2d06fb97014d9de6dee506e`.
      QTS's definitive proxy and required August 18 supplement share admission
      `696d76898513845355fc1615af018db185880e6448182b5f346dfd790a6df16a`.
      Inphi's target-filed definitive proxy is preserved under admission
      `12ee2cf037cbb4acf0f6db0bf8b376be1e2eee6481a310b32ad9c668fa848918`.
      Its first automatic section selection refused the plural heading.
      The admitted source and that refusal are retained, as is an earlier
      wrong-issuer refusal. The narrow plural-heading repair passes 33 focused
      checks and preserves earlier singular and combined-heading output.
      KCS's first pass started as job
      `ordinary-analysis-job:db2102f292ac8d710881d67cec39d87c6dca35ad17287b87a724a11b4be1d6e3`,
      with a separate initial allowance of 12 calls. Its first saved results
      retain the fixed 2.1 extraction and standard 2.1 source-audit profiles.
      This five-deal item remains open. Historical clean checkpoints saved
      KCS 36/183 units, QTS 48/74 and
      Inphi 36/76, using 120 new model calls through those checkpoints. Further
      units then continued. The three deals ran in
      separate bounded workers within this same checklist item. No transport
      failure or retry occurred in those batches. QTS proxy job is
      `ordinary-analysis-job:fdc749d1aff9a5a517edb89d8eabf6bd9ea08d1019a9d56ce9b9d7c298c22bdf`;
      Inphi job is
      `ordinary-analysis-job:509224edcea6bf3b02b6b537c0a772a72a2d05bc080f6b9de0f7e1bc0fef06c1`.
      QTS's supplement stays unqueued until its proxy run finishes. The
      next bounded continuations preserve these jobs, sources and settings.
      QTS's proxy attempt then stopped at unit 69 with
      `CONTEXT_FIELD_SUPPORT_INVALID`. The first 68 of 74 source units and all
      69 received responses remain exact. Job version 207 is FAILED with no
      claim; 68 completed worker records and the finalised failed record are
      retained. There was no transport failure or silent retry. The partial
      snapshot is `analysis-snapshot:8cb4d167f1cd2927409698c71f0241077f5781c1f4e71cf12d659a05c9ff06c7`,
      with 263 candidates. No result attachment or usable completed draft is
      claimed. A no-new-call local replay reproduces the exact failure.
      The model cited a supplied unresolved-reference passage marked
      CONTEXT_ONLY. Its original quotation, “Representatives of”, occurred
      twice, so the passage had been widened for context only. The validator
      correctly excludes that passage as field support, but the frozen
      ordered-section prompt did not state that restriction. The valid prior
      meeting candidate was also absent from this bounded context. This is a
      recorded prompt/context contract gap, not an invented source reference.
      No extraction prompt, profile, source selection, saved response or
      acceptance has been changed. KCS and Inphi retain their frozen settings.
      With the proxy attempt terminal and preserved, the independently
      admitted QTS supplement is authorised for its own three-call first pass.
      Its isolated worker reads exactly three supplement units and one exact
      raw prior-proxy paragraph. It uses the same frozen settings, has no
      source-intake configuration, and cannot alter or retry the proxy job.
      This is not completion of the proxy, combined coverage or an output merge.
      The supplement attempt then failed before any model call: job
      `ordinary-analysis-job:fa61303b96dcac9302dce48fb06b4020a63f3fd59c9fe6cae8f333685fe1f5ea`
      is FAILED at version 3 with no claim, run, snapshot or result attachment.
      Its finalised worker record has no reserved call. The 2.1 extraction
      profile does not permit prior-filing evidence. A memory-only start with
      the existing 2.3 profile exposed a second preflight defect: source
      preparation permits a supplement update to start at a verified prose
      block, but analysis validation permits only a heading for that role.
      The saved QTS range is valid under its preparation contract. It will not
      be regenerated or relabelled to evade the check. A narrow validator
      alignment and regression were then verified in an isolated checkout.
      Both failed QTS jobs, their source bundles and the KCS/Inphi code remain
      unchanged. A separate authorised v2 supplement job,
      `ordinary-analysis-job:9483b68f29a480e01f765eec667ec9c463136231d3d06fe5cd186869908bef81`,
      used the existing 2.3 profile and this validator alignment. It reached
      READY at version 15 with no claim after five calls: three source units,
      one relationship batch and one source-audit batch. Its final snapshot is
      `analysis-snapshot:1c092709d0f1236984dc660cf2c8847e0df4ebb44b8ad82cf4e1a03a4f94757c`.
      Both proposals remain FLAGGED and UNQUALIFIED, with no accepted facts
      or eligible automation revisions. Independent source review confirms
      that all asserted fields are quoted accurately, but the paragraphs
      aggregate three NDA counterparties and discussions with two parties.
      They do not identify one signing or one contact. The concept-fit flags
      are correct. No legal question, acceptance or further model call is
      needed for this run. This does not complete the failed proxy or establish
      whole-filing coverage. Authenticated deployed GET checks pass for the
      exact READY job, bounded draft page, reading view and source quotation.
      The reading view has two groups, partial source coverage and no claim
      of accepted facts. The isolated validator patch is not required to read
      the completed attachment. No additional catalogue entry has been added.
      A later historical checkpoint recorded KCS 60/183 and Inphi 76/76 source
      units. Inphi was PAUSED at version 228 with no claim, not READY. Completion
      of source reading does not close its relationship checks, source audit
      or result delivery.
      The old service's unused claim and stopped supervisor records were
      retained byte-for-byte after confirming that no job owned the claim.
      The old service remains stopped. New evaluation work will use a separate
      local service identity and the current provider identity, without
      changing historical bindings or refetching the frozen sources.
      Inphi's prepared Background now contains 76 units. QTS has a 74-unit
      proxy Background and a separate three-unit supplement update. The
      supplement retains its amendment instructions and one exact prior-proxy
      paragraph, independently checked against its printed-page reference.
      The two QTS runs will keep separate results and coverage; prior text is
      supporting evidence only. No new combined-analysis schema was added.
      The source changes pass 56 affected checks; three older local-fixture
      checks are skipped. The type check, focused lint and independent review
      also pass. Existing profile values and source captures are unchanged.
      Final first-pass status, independently read on 2026-09-12: KCS is FAILED
      at version 246 with no claim, after 81/183 completed source units and
      82 received model responses. Its final provider response was received
      successfully; the run failed during validation, not transport. Inphi
      is RECOVERY_REQUIRED at version 255 with no claim. It completed 76/76
      source units and eight relationship batches, but its first source-check
      call timed out with no final response. It retains 85 reserved calls,
      84 completed provider calls and zero of 15 completed source-check
      batches. Neither worker nor supervisor remains active, and neither
      lock is held. No retry, lock change or source modification occurred.
      The three jobs remain separate from the ready, flagged QTS supplement.
      Exact linked status pages show the correct saved job status but currently
      use the generic source label "Saved analysis". They are status evidence,
      not a completed three-deal summary preview. Taleo and Tiffany stay held.
- [ ] Generate a Storyline narrative only from eligible occurrences and cited
      passages.
- [ ] Preserve generated, edited and accepted narrative revisions.
- [ ] Distinguish generated draft, machine-checked narrative and human-reviewed
      narrative. Evaluate narrative support separately before allowing automatic
      narrative publication; otherwise retain draft status or obtain review.
- [ ] Build the frozen, independently checked qualification set for each
      proposed automation-policy scope. Fix sample and uncertainty requirements
      before evaluating it, and retain failures rather than select only passes.
      Before qualification, run the exact proposed model, prompt, profile and
      source form against frozen development examples for every known semantic
      failure class. Compare with independently fixed expected results and
      refuse qualification on failure. Saved-response and synthetic-provider
      tests alone do not prove model repair. Keep this development regression
      check separate from the untouched qualification set. In particular,
      extraction commentary must not pass as supported financial content,
      and aggregate contacts must not pass the single-contact meaning.
- [x] Add typed natural-language query compilation and refusal.
      The declared grammar covers 26 saved event types, one bidder, inclusive
      dates, quoted words and the three exact saved response categories.
      Unsupported fields, operators and qualifiers produce a typed refusal,
      without dropping the qualifier or running a broader query automatically.
      Local follow-up on 13 September unifies the form, compiler, saved URL
      and server event vocabulary. Unknown concepts now fail before any saved
      result read; the same fix covers Comparison. Inherited programming-object
      names cannot become event or response terms. The 101 focused checks and
      type check pass; independent vocabulary and parser reviews are clear.
      Private 547bacc passes the live request check: unknown event types are
      refused in all three query versions, while 45 saved Board decisions
      remain searchable. The stable private alias points to that build.
      Private browser acceptance passes: one valid natural query makes one
      exact request; an inherited-name term and an unknown saved event URL
      both show a refusal and make no search request. No page errors occurred.
      This closes the declared bounded compiler, not general language search.
      Semantic
      retrieval and five-deal product acceptance remain separate requirements.
- [ ] Add deterministic structured search and comparison.
      Local matching-record display repair: an event-filter result now takes
      its short wording and primary sources from the exact matching records,
      rather than the first unrelated record in a shared occurrence. Event
      links, review warnings, conditions and response-specific detail remain
      unchanged. The unfiltered display is unchanged. All 102 neighbouring
      Search and Comparison checks pass. Private b4caed1 returns exact saved
      Board wording and record-bound sources. All 45 saved Board results have
      one event type, so the mixed-record case is verified by the synthetic
      regression, not claimed as a live saved-data case. Browser verification
      passes: 45/359 Board results, exact source context, and the original
      job and occurrence retained in the event link. No page errors or writes.
- [ ] Add labelled semantic retrieval for differently worded passages.
- [ ] Create a named, versioned comparison universe before showing unusual
      findings.
- [ ] Build an immutable `CorpusScope` from exact eligible release IDs,
      comparison-universe version and search-index version.
- [ ] Run the complete feature set on the five frozen evaluation deals.

Exit:

Across five frozen evaluation deals, a lawyer can search for a process concept, find
differently worded precedent, compare results, inspect exact context,
distinguish absence from incomplete coverage and create a reviewed grounded
restatement.

### Phase 5. Measure the retained five-deal pilot

- [ ] Verify the correct filings manually. Do not wait for automated EDGAR
      discovery.
- [ ] Measure selection time, machine time, review-queue size, reviewer time,
      model cost, error rate, rerun rate, correction replay and long-tail
      failures.
- [ ] Compare proposals and narratives with an independent atomic lawyer
      inventory.
- [ ] Measure automatic-processing rate, exception-review rate, falsely
      automated findings, omissions and human time per fact family. Report the
      denominator and unqualified families, not only the successful cases.
- [ ] Qualify or refuse each bounded automation policy using its frozen unseen
      evaluation. Prove policy invalidation after relevant model/profile changes
      and refusal of forged or inapplicable machine assessments.
- [ ] Fix shared error classes once. Do not add deal-specific phrase patches.
- [ ] Test repeated quotations, bid ranges and conditions, changed bidder
      aliases, implied attendance, supplements, filing versus agreement
      amendments, partial conflicts, incomplete coverage, changed evidence,
      stale review writes, mixed-support narrative sentences, wrong-concept
      semantic matches and missing expected source roles.
- [ ] After these deals inform fixes, describe them as the pilot set, not as
      held-out evaluation data.
- [ ] DEFERRED: Freeze the exact 50 transaction identities as necessary product input.
      The manager chooses them. Do not create a separate approval record.
- [ ] DEFERRED: Choose five retained validation deals from the remaining 43 after pilot
      fixes are complete. Use source metadata only: include at least three
      merger-proxy deals, one tender, one material supplement or amendment, and
      different issuers. Do not run or tune against them yet.
- [ ] Set release thresholds: zero unsupported eligible or published assertions,
      whether human-accepted or machine-checked, zero false
      absence claims, exact evidence for every eligible fact, and every
      material omission corrected or visible as unresolved.
- [ ] DEFERRED: Publish the remaining-43 estimate from measured throughput. Add a 20 per
      cent engineering repair reserve. Keep lawyer-review time separate.

Exit:

All five deals work through the ordinary product without developer
intervention. Routine eligible findings do not require individual human clicks.
Every observed failure is resolved, visible or placed in exception review. The
checklist contains measured automation coverage, with human work separated
from machine work. Selecting the 50-deal corpus, its further validation subset
and forecasting the remaining 43 are deferred with the expansion. They do not
block the current private-product goal.

### Phase 6. Deferred: 50-deal expansion

Deferred by Ben. Retain this future scope for reference, but do not execute
the 50-deal run or work solely needed for that expansion without his renewed
approval. Current work closes the preceding product and pilot items, subject
to the five-deal limit above.

- [ ] Manually select and verify the correct filings for the remaining deals.
- [ ] Run the same admission, extraction, review, narrative, search and
      comparison path for every deal.
- [ ] Run the retained validation subset only after the model, prompts and
      extraction profile are frozen. Compare its first-pass output with an
      independent atomic lawyer inventory and apply the release thresholds
      from Phase 5.
- [ ] If a retained result causes a relevant code, prompt, model or profile
      change, mark that subset spent. Apply the thresholds again on five fresh
      untouched deals, or complete an independent atomic lawyer inventory for
      every remaining deal affected by the change.
- [ ] Keep deal-specific uncertainty visible and fix systemic failures once.
- [ ] Verify the exact released Precedent Machine package if available. Do not
      block Storylines completion on an unavailable package. Do not claim Deal
      Terms coverage without it.
- [ ] Use one private authenticated deployment.
- [ ] Keep credentials, raw model records and reviewer identities server-side.
- [ ] Process all 50 with the same automation and exception rules. Qualified
      routine findings and narratives use machine provenance; lawyers resolve
      material exceptions and supply required legal coverage/absence approvals.
      Human-reviewed versions use one explicit publish action. Qualified
      automated versions use the governed automatic publication path. Agents
      never impersonate a reviewer or self-qualify an automation policy.
- [ ] Demonstrate new eligible ingests proceeding from source to usable
      storyline without per-fact review or four-click publication. Exercise
      correction feedback, policy disablement and visible exceptions. A wholly
      manual 50-deal collection is not completion of the automation outcome.
- [ ] Rebuild and pin the final Storylines search index and named comparison
      universe from the 50 eligible releases, with review provenance visible.
- [ ] Activate each release pointer and its new corpus-scope membership
      atomically so search cannot point to a former deal release.
- [ ] Run the active product suite and production build after the final
      relevant change. Rerun either only after a relevant fix.
- [ ] Apply the release thresholds again after the final relevant change.
- [ ] Back up and restore the database in a separate environment.
- [ ] Export the eligible releases, review/automation provenance, pinned
      policies and corpus scope as a digest-verified
      bundle. Dry-run its import in the restored environment and prove that
      identities, evidence and active pointers are unchanged.
- [ ] Prepare the inactive release and rollback before asking for cutover.
- [ ] Ask Ben for final internal cutover approval only after every other exit
      condition is true. The approval covers production import and activation.
- [ ] After approval, import and activate the release and run an authenticated
      live smoke covering a real deal, source click, search and comparison.
      Test reopen and revision on a designated canary draft, not an accepted
      release.
- [ ] If the smoke fails, roll back, repair and repeat only the affected check.
- [ ] Update the latest verified product result in this file and refresh the
      online checklist.

Exit:

- All 50 deals provide every Deal Storylines internal-release feature.
- Unresolved, unexamined and unsupported items remain visible.
- A private user can operate the product without a developer.
- Routine qualified ingests are automated. Calibration and material exceptions
  do not impose a permanent review click on every ordinary fact.
- Readers can distinguish machine-checked findings from lawyer-reviewed facts.
- Every material displayed statement reaches useful source context.
- A published deal can be reopened and revised without losing its prior
  release.
- Rollback has been demonstrated.

## 8. Lean verification

Every check must name the failure it prevents.

During implementation:

- A prompt, parser or extraction-profile change runs its recorded fixtures.
- A shared router, provider, resolver, coverage or context change runs all
  active recorded fixtures.
- A user-interface change receives one browser check of the changed flow.
- A persistence change runs migration, preservation and rollback checks in an
  inactive environment.
- A phase boundary runs the active source-to-review integration test.
- Repeat a failed check after a relevant fix. Do not repeat an unchanged pass.

Required pull-request CI:

1. Active product behaviour tests.
2. Production build.
3. Direct authentication and secret checks.
4. Migration and rollback tests only when persistence changes.

Use one workflow per pull request. Remove blocking phase allowlists, document
digest checks, source-code regular-expression tests, registration or seal
tests, routine full historical replay, green skipped jobs and programme-wide
validation. Keep the runtime protections named in section 6.

## 9. Core-document reset

Keep four short live documents after Phase 3:

1. `docs/core/PLAN.md`: this plan and checklist.
2. `docs/core/OPERATING-RULES.md`: source safety, legal escalation, runtime
   security, verification and cutover rules only.
3. `docs/core/LEGAL-RULES.md`: approved Storylines vocabulary and legal
   decisions used by extraction profiles.
4. `docs/core/CODEBASE-GUIDE.md`: current source-to-screen path, under 250
   lines.

Other programme documents remain historical evidence in Git and are not
required reading.

## 10. Sol Manager Loop

The manager remains GPT-5.6 Sol in `/goal` mode and owns this checklist for the
full build. The manager is the sole writer of this file. Implementers report
evidence and proposed corrections but do not edit it.

Before dispatch, the manager inspects Git status and current diffs. Every
pre-existing modified or untracked file is user-owned. No agent resets, cleans,
stashes or overwrites it. The implementer starts from the current working tree
so it can see this plan and the current product work.

The manager captures the initial path and hunk baseline in its task context,
assigns file ownership before delegation and reviews a path-scoped diff after
each return. An agent does not edit an existing dirty hunk unless the manager
first isolates that work. Commits and deployments stage only explicit verified
files or hunks, never the whole dirty tree.

The manager immediately starts one GPT-5.6 Sol implementer and sends:

```text
/goal Complete Phase 0 of docs/core/PLAN.md completely, extremely well. Do not
stop until every checklist item and the phase exit condition are true. Run only
the checks required by section 8. Report changed files, observed product
behaviour, test results and any plan correction that repository evidence
requires. Do not create authorities, receipts, registrations, new programme
gates, work orders or duplicate status documents.

The ban applies only to programme-management artefacts. It does not prohibit
runtime source and corpus manifests, model-run records, source-admission
evidence, corrections, migrations, backups, rollback results or
external-package verification. Delegate bounded mechanical work to the
cheapest model that can do it safely. Inspect and verify all delegated output.
```

When the implementer finishes, the manager independently inspects the diff,
observes or reruns applicable checks, exercises the product behaviour and
verifies every checklist item and exit condition. If anything fails, it sends
the same implementer a bounded repair command and verifies again. It accepts
or rejects any plan correction in this checklist. It then sends the equivalent
command for Phase 1A, Phase 1B, Phase 1C and each later phase through Phase 6. The manager
keeps its `/goal` active between phases and does not return merely because an
agent or phase finished.

Use the same implementer unless its context causes visible drift. Use bounded
additional Sol agents only for safe work whose files and outputs do not
overlap. The manager and primary implementer remain the owners.

Both manager and implementer may subdelegate bounded mechanical work to a
cheaper model where quality and safety do not fall. Use the weakest justifiable
model. The delegating Sol remains responsible for the result and verifies it
before using it.

Suitable cheaper-model tasks include file inventory, isolated test-fixture
construction, mechanical refactors with fixed acceptance criteria, CSS polish
inside an approved design, and focused test execution or failure collection.
Keep architecture, legal meaning, source and evidence rules, trust states,
security, migrations, release assembly and final integration verification with
Sol. A cheaper agent does not edit this checklist. The manager and primary
implementer each remain in `/goal` mode while delegated work runs and resume
their own checklist immediately when it returns.

Progress means real source material moving through the working product. A
completed document, passing test, completed phase or returned subagent is not
the outcome.

This command authorises authenticated non-production preview deployment for
the checklist and phase verification. It does not authorise a production
hostname change, production release activation or production-data write.

## 11. Decision boundary

The manager decides architecture, module boundaries, prompts, provisional
technical vocabulary, schemas, identities, storage, samples, tests, task order,
reuse, retirement and documentation changes.

Ask Ben only when:

1. two plausible readings of source language produce materially different
   legal output;
2. a compact omission could hide a legal distinction;
3. a published absence statement needs legal confirmation and is not covered
   by the approved claim, exact source scope and a qualified automatic policy;
4. the internal release standard would need to weaken;
5. an irreversible or material production-data action is required; or
6. final private cutover needs approval.

Complete every safe mechanical step before asking the smallest exact question.

## 12. Exact manager prompt

```text
/goal Own the Deal Storylines private internal launch through completion.

Work in:
/Users/bengoodchild/Documents/Claude/deal-storylines

Read docs/core/PLAN.md in full before acting. It is the sole executable plan,
checklist and manager brief. Follow its product scope, interfaces, phases,
verification rules, decision boundary and Sol Manager Loop. You are its sole
writer. Do not create another plan or tracker.

Inspect the actual repository and preserve every pre-existing dirty file and
hunk. Immediately start the separate GPT-5.6 Sol implementer required by
section 10, using the exact Phase 0 command there. Keep yourself and the
implementer in /goal mode. Verify the actual diff, product behaviour and exit
conditions before you accept a phase or send the next phase.

Make the authenticated online checklist an early Phase 0 output. It must derive
its state from docs/core/PLAN.md.

Use the shared Precedent Machine-compatible SEC-ingest component required by
the plan. Do not build a second ingest stack. Use only the specified Git
handoff for Precedent Machine coordination. Keep its Deal Terms product and
release-package contract fixed. Adapt Deal Storylines when needed.

You and the implementer must delegate bounded mechanical work to the weakest
model that can do it safely. Sol retains architecture, legal meaning, source
and evidence rules, trust states, security, migrations, release assembly and
final verification. Sol inspects every delegated result.

Remain in /goal mode across all phases. A returned agent, document, passing
test or completed phase is not the outcome. Ask Ben only at the legal and
cutover boundaries in section 11. Close the agreed private-product and pilot
checklist so Ben can use the complete source-to-reviewed-Storyline product
without a developer. Show the product before expanding beyond five deals.
Phase 6 and work solely for the 50-deal expansion are deferred, not completion
requirements of the active goal. Keep all other agreed exclusions in place.
```

The active user-edited goal takes precedence over historical dispatch wording.

## 13. Expanded manager brief

The detailed brief below is retained for reference inside this Markdown file.
Do not paste it into the `/goal` field. Section 12 is the executable prompt.

```text
/goal Own the Deal Storylines private internal launch through completion.

Work in:
/Users/bengoodchild/Documents/Claude/deal-storylines

Use this as the single executable plan:
docs/core/PLAN.md

Adopt its checklist and update that checklist in place. You are the sole writer
of the plan. Do not create another plan, tracker, status ledger, authority,
receipt, registration, work-order tree or programme gate. Runtime records that
protect the product are allowed. These include source-admission evidence,
source and corpus manifests, model-run records, corrections, migrations,
backups, rollback results and external-package verification.

First inspect the actual repository, Git status and current diffs. Treat every
pre-existing modified or untracked file as user-owned. Do not reset, clean,
stash or overwrite it. Reconcile the proposed interfaces and phase details with
the working code. Change Deal Storylines when compatibility with Precedent
Machine's Deal Terms product requires a change. Do not require its Deal Terms
product or release-package contract to change. A narrow packaging change may
expose its existing SEC ingest as the shared versioned component. Consume Deal
Terms only through a released package that passes its supplied verifier.
Never read or depend on Precedent Machine internal files, fields, database or
credentials.

Capture the initial path and hunk baseline in your task context. Assign file
ownership before delegation and inspect a path-scoped diff after each return.
Do not let an agent edit a pre-existing dirty hunk unless you first isolate the
work. Stage only explicit verified files or hunks. Never stage the whole dirty
tree.

Use one shared versioned SEC-ingest component for both products. It must own
SEC fetch, admission, exact response bytes, canonical text, source maps,
document identity and amendment or supplement relationships. Use Precedent
Machine's proven ingest behaviour as the starting point and coordinate the
contract through the existing Git handoff. Do not copy, fork or rebuild SEC
ingest in Deal Storylines. Adapt Storylines downstream when its needs differ.
For that coordination, use only `CodeNameHash/precedent-machine`, branch
`coord/deal-terms`, directory
`docs/codex-program/handoffs/deal-terms/`. Read `PROTOCOL.md` and `PINS.md`
first. Obey their file-ownership, polling, rebase and push rules. Do not push
to another Precedent Machine branch.

As the earliest safe Phase 0 output, publish the plan checklist at a stable,
authenticated, non-production URL that Ben can open. The page must read this
plan directly at build or request time. It must not maintain separate progress
state. Record the URL at the top of this file. Keep it current as you accept
work.

Immediately start a separate GPT-5.6 Sol implementer task from the current
working tree. Put that implementer in /goal mode and send:

"/goal Complete Phase 0 of docs/core/PLAN.md completely, extremely well. Do
not stop until every checklist item and the phase exit condition are true. Run
only the checks required by section 8. Preserve every pre-existing modified or
untracked file. Report changed files, observed product behaviour, test results
and any plan correction that repository evidence requires. Do not edit
docs/core/PLAN.md. Do not create authorities, receipts, registrations, new
programme gates, work orders or duplicate status documents. This ban applies
only to programme-management artefacts. It does not prohibit runtime source and
corpus manifests, model-run records, source-admission evidence, corrections,
migrations, backups, rollback results or external-package verification. As an
early output, implement and deploy the authenticated read-only online checklist
specified in Phase 0. Delegate bounded mechanical work to the weakest model
that can do it safely. Keep architecture, legal meaning, source and evidence
rules, trust states, security, migrations, release assembly and final
integration verification with Sol. Inspect and verify every delegated result."

Remain in /goal mode for the whole build. When the implementer finishes,
inspect the actual diff, product behaviour, relevant tests and every phase exit
condition. Do not accept its report as proof. If an item fails, send the same
implementer a bounded repair command, inspect the repair and verify again.
Accept or reject proposed plan corrections and update the single checklist
yourself. Then send the equivalent /goal command for Phase 1A, Phase 1B, Phase
1C and Phases 2 through 6. Keep the same Sol implementer unless its context causes
visible drift.

You and the implementer may use cheaper agents for bounded mechanical tasks
when quality and safety do not fall. Use the weakest justifiable model. Good
examples are file inventory, isolated fixture creation, mechanical refactors
with fixed acceptance criteria, isolated CSS work and focused test execution.
Do not delegate legal meaning, architecture, source identity, evidence rules,
trust states, security, database migrations, release assembly or final
verification away from Sol. The delegating Sol owns and verifies the output.
Do not let agents edit the same files.

Use one independent Sol reviewer after a material legal-meaning or architecture
change and for the final release diff. The reviewer must not write the work it
reviews. Resolve its concrete findings before proceeding. Do not run reviews
of reviews.

Judge progress by a real SEC source reaching a useful, reviewed, source-backed
Storyline in the product. A document, passing test, phase completion or returned
agent is not the outcome. Keep every safe task moving. Do not re-run an
unchanged passing check.

Only Ben or a named lawyer may supply human acceptance, human narrative review,
legal coverage confirmation or publication labelled REVIEWED. Qualified routine
automation follows section 2, records its own provenance and never borrows a
human identity. Queue genuine exceptions in the product, continue independent
work, and ask the smallest exact legal question only at the boundaries in
section 11. This prompt authorises an
authenticated non-production preview deployment. It does not authorise a
production hostname change, production release activation or production-data
write. Prepare backup, restore, inactive release, smoke test and rollback before
asking Ben for final cutover approval.

Continue until Ben can load real SEC material, observe processing, review and
correct proposed facts, confirm coverage, publish a Storyline, trace every
material statement to useful source context, search and compare differently
worded processes, obtain a grounded restatement, and reopen and revise the
published Storyline later across the agreed private-product pilot. The 50-deal
expansion and tasks solely needed for it remain deferred. They are not part of
the active goal. Show Ben the product before expanding beyond five deals.
```
