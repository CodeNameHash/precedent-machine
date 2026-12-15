# Development plan

Status: provisional for Ben review. The roadmap foundation can lock after the
current adversarial pass. W0A, W0P, W1 and the W2 chain remain first-wave
execution work and keep their own evidence gates.

Updated: 2026-09-04.

## How to read this plan

A programme group is a roadmap summary. It is not assigned to one agent or one
Git branch. Expand it to see its executable child tasks. Each child task is one
result that an outside agent can own on one Git branch. `Start after` names work
that must finish before the branch begins. `Completion requires` names work that
can run beside the branch but must finish before the branch can close. Parallel
branches must also have non-overlapping file ownership.

An estimate is working time for a focused agent. It is not elapsed calendar
time. A programme-group estimate is its expected critical path, not the sum of
all child estimates. The forecast assumes three builders and one integration
reviewer. The integration reviewer owns shared contracts, merges, combined
tests, and core documents.

The 50-deal internal proof is the first complete release. Public launch expands
coverage and operating capacity. It does not introduce missing core product
features.

Authority rule: the ordered source list in `docs/core/OPERATING-RULES.md`
governs programme and product truth. Code and tests are implementation and
current-state evidence only. They help us correct stale lower-authority status
text. They cannot override `DECISIONS`, `PRODUCT`, `TECHNICAL-SPEC`,
`FEATURES`, `ROADMAP`, this plan, or `OPERATING-RULES`.

## Milestones

| Milestone | Meaning | Forecast from the current programme state |
| --- | --- | --- |
| Foundation ready | The roadmap, core documents and change process are locked after the adversarial pass. This is not product approval and not first-wave execution complete. | No extra focused-agent days after the current audit pass. |
| Five-deal gate | Five varied deals pass every required module and lawyer workflow | Recalculate after foundation-ready lock from the W1 and W2 critical path, later branch capacity, and a five-deal Deal Terms package approved for internal display |
| Internal proof | Feature-complete product on exactly 50 accepted deals | Current-to-five-deal-gate forecast, then the full W9 formula: fixed W9-1 through W9-4 path at 6-11 days plus measured generated execution, review-start lag, reviewer throughput, pipeline tail and repair time, including W9's own 20% reserve. Then add W10 once at 7-12 days. Do not add a second 20% reserve. |
| Public forecast | Measured after a 250-deal run | Internal-proof forecast, then the critical path through W6F, W6G, W6I, W11, W11Q and W12. W12 measures accepted deals per day and operating capacity. External DA-R250 timing is shown separately and blocks the measured run. Do not guess those values now. |
| Public launch | 2010-present corpus and production operations pass | Public-forecast path, then the W13 measured expansion formula and W14 release work. External DA-RU timing is shown separately from DA-R250 and still blocks launch. |
| Post-launch drafting and review | Private chronology drafting and reverse review over released public evidence | Public launch, then W15P for the enterprise private-data boundary and provider controls, then W15V for independent hostile proof, then W15 for drafting and review. Keep this work outside the internal-proof and public-launch forecasts. |

An absent or late Deal Terms handoff moves the combined gates. It does not stop
independent Core Product or Sale Process work.

## Workstream map

| ID | Workstream | Status | Duration | Start after | Completion requires | Gate |
| --- | --- | --- | ---: | --- | --- | --- |
| W0 | Baseline repository recovery | complete | 2-3 days | none | none | M0 |
| W0A | Baseline code and recovery audit closeout | complete | 2-3 days | W0 | none | M1 |
| W0P | Precedent Machine handoff receipt verification | complete | 1-1 days | W0 | none | M1 |
| W1 | Product scope and interface lock | in_progress | 5-8 days | W0 | none | M1 |
| W2B | W2 foundation brief review | not_started | 2-3 days | W1 | none | M1 |
| W2 | Shared technical contracts | not_started | 13-20 days | W1, W2B | DA-C3, W0A | M1 |
| W2I | Plan, contract and brief integration | not_started | 2-3 days | W2 | none | M1 |
| W2R | Shared-contract structural closeout | not_started | 3-5 days | W2I | none | M1 |
| W3A | Source admission and UTF-8 byte evidence | not_started | 9-14 days | W2R | none | M1 |
| W3B | Sale Process native authoring, revisions and corrections | not_started | 15-22 days | W2R | W3A, W3C, W6H | M1 |
| W3D | Runtime dependency security baseline | not_started | 6-10 days | W2R | none | M1 |
| W3C | Internal auth and bounded serving | not_started | 10-14 days | W3D | none | M1 |
| W4 | Deal Terms release importer | blocked | 7-12 days | W2R | W3A | M1 |
| W5A | Core shell and static Overview states | not_started | 6-9 days | W3D | none | M1 |
| W5B | Live evidence, corrections and module integration | not_started | 7-12 days | W3C, W5A | W3A, W3B, W4, W6A, W6B, W6C, W6D, W6E, W6H, W7 | M1 |
| W6A | Curated 50-deal filing manifest and review | not_started | measured after five-deal manifest pilot, manual-50 remains unquantified until that pilot lands | W2R | W3A | M1 |
| W6F | Automated SEC discovery and transaction binding | not_started | 17-29 days | W10 | W3A | M3 |
| W6G | Automated amendments and supersession graph | not_started | 9-15 days | W6F | none | M3 |
| W6H | Section and table extraction foundation | not_started | 8-13 days | W2R | W3A, W6A | M1 |
| W6I | Automated filing completeness, review and live monitor | not_started | 13-21 days plus direct Ben decision delay | W6G | W6H | M3 |
| W6B | Last-disclosed closing and status feed | not_started | 8-14 days | W2R | W6A, W6H | M1 |
| W6C | Opinions, fees and projection-version proof | not_started | 7-13 days | W2R | W6A, W6H | M1 |
| W6D | Management and Interests proof module | not_started | 9-16 days | W2R | W4, W6A, W6H | M1 |
| W6E | Overview transaction, governance, people and board reasons | not_started | 6-10 days | W2R | W3B, W4, W6A, W6H | M1 |
| W7 | Cross-module search and comparison | not_started | 10-15 days | W2R | W3B, W3C, W4, W6B, W6C, W6D, W6E, DA-R5W | M1 |
| W8 | Five-deal combined gate | not_started | 13-22 days across W8-1, W8-2A, W8-2B, W8-3A, W8-3B, W8-4A and W8-4B | W5A | W3A, W3B, W3C, W3D, W4, W5B, W6A, W6H, W6B, W6C, W6D, W6E, W7, DA-R5G | M1 |
| W9 | Fixed 50-deal processing and review | not_started | fixed W9-1 through W9-4 path at 6-11 days plus measured generated execution, review-start lag, reviewer throughput, pipeline tail and repair time, with one 20% reserve on the W9 total | W8 | DA-R50 | M2 |
| W10 | Internal proof release | not_started | 7-12 days across W10-1 through W10-5 | W9 | DA-I50, DA-R50 | M2 |
| W11 | Public accounts, operations and basic alerts | not_started | 9-15 days across W11-1 accounts and RLS, W11-2 subscriptions and saved-query subjects, W11-3 delivery ledger and idempotency, W11-4 released intake consumers and rollback, W11-5 hostile proof, and W11-6 operations freeze | W10 | W6I, W7, W3C, W3D | M3 |
| W11Q | Measured public-quality technical gate | not_started | 3-5 days across W11Q-1 candidate contract and calibrated threshold proposals, and W11Q-2 technical gate closeout | W11 | W8, W9, W10 | M3 |
| W12 | All-module scale validation and 250-deal run | not_started | 10-15 days across W12-1 sample freeze, W12-2 exact Deal Terms binding, W12-3 measured run, and W12-4 bounded-serving closeout | W11Q | none | M3 |
| W13 | 2010-present corpus expansion | not_started | W13-1 freeze and planning, plus measured generated execution, review and repair time, then fixed W13-2 and W13-3 reconciliation. External DA-RU wait is separate. | W11, W12 | none | M3 |
| W14 | Public release gate | not_started | 5-9 internal days across W14-1 through W14-4. External DA-RU wait is separate and still blocks launch. | W13 | none | M3 |
| W15P | Enterprise private-data boundary and provider controls | not_started | 4-7 days | W14, W3C | none | M4 |
| W15V | Enterprise private-data boundary verification | not_started | 2-3 days | W15P | none | M4 |
| W15 | Post-launch private chronology drafting and review | not_started | 6-10 days | W15V, W14, W3B, W3C, W7 | none | M4 |

## W0. Recover the real baseline

Status: complete for repository recovery only. W0 does not certify the code,
route, security, scale or Precedent Machine boundary audit. W0A owns that
closeout.

Outputs:

- durable repository outside `.Trash`;
- all remote and Trash-only Git refs preserved;
- unreachable Trash commits preserved under archive refs;
- selected development baseline with written reasons;
- local archive refs for the otherwise unreachable Trash commits.

Acceptance:

- the selected baseline contains Trash main and the intended later development
  history;
- every Trash branch and otherwise unreachable commit remains addressable in
  the durable clone;
- no recovery action changes the Trash or Precedent Machine working trees.

Working recovery rule:

- old UI-only branches are merged only if they still add a live behaviour that
  the selected baseline does not already provide;
- old schema or resolver branches are never cherry-picked into the baseline
  without a fresh contract review, migration plan, and adversarial review;
- useful retired ideas become named future workstreams and feature-register
  entries.

## W0A. Close the baseline code and recovery audit

Status: complete at commit `2a0cf04`. W1-4 can now rely on the sealed W0A
evidence. The evidence remains bound to its audited commit and does not change
when later programme work moves the branch tip.

Outputs:

- a machine-readable closeout bound to the exact audited commit;
- a full source-derived inventory of every API route and server-rendered product
  page, including authentication, CORS, data access and owning workstream;
- an exact branch and archive-object manifest with one evidence-backed
  disposition for every item;
- successful test, typecheck and build command records with output digests;
- every critical, high and medium finding closed or mapped to one owner and
  blocking gate;
- any recovery-durability gap recorded as a named later follow-up with bounded
  effect and owner.

Precedent Machine commit `99d9e952e039b2853320a5faafd1ee710945c41d`
may inform design learning. Only `PROTOCOL.md`, `PINS.md` and numbered A records
state producer-consumer contract facts. Deal Storylines cannot import or build
against Precedent Machine runtime modules, internal fields, database state, CI
or credentials. Copying or adapting code needs a later explicitly approved and
licence-cleared brief.

W0A remains in progress until the evidence exists. Local archive refs and the
Trash object database alone are not a durability closeout. W0A records that
state and the later owner, but it does not block W2 on a remote archive write.

## W0P. Verify early Precedent Machine handoff receipts

Status: complete. W0P captured and verified the four-message Precedent Machine
handoff chain at coordination commit `2a48ace`. It gates only consumers that
need those exact package-contract facts.

Outputs:

- one exact live snapshot receipt contract for DA-C3 and DA-A0008;
- one exact receipt per required live PM handoff row, with optional A-0004 and
  A-0006 history from the same fetched tip;
- exact binding of the fetched coord/deal-terms tip, `PROTOCOL.md`, `PINS.md`,
  and the numbered `A-*` message bytes used by each required row;
- proof that A-0008 remains informational only.

Acceptance:

- no early PM external row can complete from prose alone;
- the verifier rejects a made-up A-message, wrong source path, stale digest, or
  missing copied evidence file;
- A-0008 stays informational only. It is not a release, gate, admission, or
  Ben approval.

## W1. Fix product scope and interface

Goal: turn the product discussion into screens and pass-or-fail lawyer
workflows before implementation changes the shell.

Ben supplied the first design reference set on 2026-09-03. The design basis is
recorded in `docs/core/PRODUCT.md`. More references can be added during W1
without changing the source-of-truth rule.

Outputs:

- exact proposed 50-deal proof-corpus package, with structure, era, filing and complexity coverage, plus pending-state and approval-boundary records;
- proof-corpus assembly record that makes clear the package is not approval, and that `D-PROOF-CORPUS-50` remains the approval gate;
- proof-feature matrix in `docs/core/FEATURES.json`, with source documents,
  producing workstream, data owner, evidence and correction rule, surface and
  pass test for every proof feature;
- reproducible rule for the 2010-present public deal universe;
- interactive HTML states for deal index, deal Overview, Deal Terms, Sale
  Process, evidence, comparison, and programme administration;
- a local-only `/admin/programme` planning view with flow, task and feature
  registers; it exports proposed changes for Git review and is not generated in
  production builds;
- a Metsera / Pfizer shell and Overview prototype first, used to settle the
  shared masthead, module navigation, fact hierarchy and evidence interaction;
- exact Overview field hierarchy, including DealPoint-derived candidate facts;
- module availability rule, with no empty future modules;
- one fixed workflow pack with required approval cases for the full Closing
  Status destination, the Opinions and Projections destination, the Management
  and Interests destination, cross-deal search and comparison, real internal
  sign-in and session, and the earlier Overview, Documents, Sale Process, Deal
  Terms, evidence and correction workflows;
- dated Deal Terms handoffs for one, five, 50, and public-corpus outputs.

Acceptance:

- each visible fact names its source module, evidence rule, empty state and
  correction route;
- each lawyer workflow has a concrete example and pass condition;
- the W1 workflow pack includes fixed approval coverage for the full Closing
  Status destination, the Opinions and Projections destination, the Management
  and Interests destination, cross-deal search and comparison, and real
  internal sign-in and session;
- W1 records the Metsera scope and interface package as named worked examples,
  not only as a prototype;
- all unresolved choices are in `docs/core/DECISIONS.md`;
- Ben approves only product or legal decisions, not technical implementation.

W1 changes the schedule. Re-estimate W3-W10 when it closes.

W1 is a non-executable parent. W1-1 locks the scope documents. W1-2 owns the
prototype and programme demo surfaces. W1-3 freezes the content-addressed
candidate. Ben then decides `D-W1-SCOPE-INTERFACE` on that exact candidate.
W1-4 reads, but does not own, the direct approval record and closes W1 only
after W0A, that decision and the single four-case `D-PROOF-QUALITY` policy are
approved.

Design note:

- `docs/core/FEATURES.json` is the durable feature and idea register;
- `docs/core/ROADMAP.json` is the durable workstream, dependency, status and
  estimate register;
- the administration view reads these registers and exports proposed changes
  for Git review. It does not keep programme truth only in browser storage.

## W2. Fix shared source, identity and module contracts

Goal: make present modules and future modules fit one system without sharing
their runtimes.

Outputs:

- local content-bound delivery receipts from W4-0 before package verification;
- SEC fetch receipt, source admission and canonical-text contract;
- UTF-8 byte coordinate contract and migration plan;
- content-addressed deal, document, occurrence and revision identities;
- exact shared deal identity and alias rules for competing bids, amendments,
  withdrawn agreements, changed acquirers and deal jumps;
- typed fact states and three-way resolution result;
- correction and review overlay contract that survives re-extraction;
- module manifest for navigation and readiness;
- versioned Deal Terms release and validation contract;
- common query-result and evidence-link envelopes;
- shared party, person and adviser reference contract;
- signed-but-not-closed status contract.

Acceptance:

- representative non-ASCII and malformed-HTML fixtures prove byte positions;
- a changed answer keeps the occurrence and creates a revision;
- an accepted correction survives replay;
- missing, absent, not applicable, not examined and failed stay distinct;
- a bad Deal Terms digest or schema version is rejected;
- an adversarial reviewer finds no unowned identity, evidence or module-boundary
  defect.

This is a structural gate. Do not start broad migrations before its adversarial
review closes.

## W2B. Check W2 foundation briefs

Goal: make the W2 foundation branches safe for a simpler outside agent.

W2B checks only `docs/workstreams/W2-1.json` through
`docs/workstreams/W2-8.json` against `docs/workstreams/BRIEF-SCHEMA.json`.
Each brief records the exact base commit, branch, owner, owned files, read-only
files, pinned inputs, sealed interfaces, expected outputs, targeted behavioural
commands and return format. `docs/core/ROADMAP.json` links to the brief and
records its review state. The integration owner must prove that parallel W2
branches do not edit the same files. Where they must meet, one branch owns the
interface and the other uses a fixture or stub until integration.

No W2 implementation branch starts until a second reviewer checks its brief.
After W2B, later briefs are checked just in time, immediately before their
branch starts. This is an ordinary review unless the brief changes a structural
contract.

## W2I-W2R. Integrate and attack the plan

W2I reconciles the product screens, technical contracts, workstream briefs and
machine registers. It proves that all feature owners, dependencies and file
boundaries agree. W2R gives the integrated package to an adversarial reviewer,
repairs every high and medium finding, and records any accepted lower risk.
`pnpm validate:programme` must pass. The same validation runs in the normal test
suite and rejects missing references, cycles, invalid estimates, gate drift and
weak branch metadata. This is first-wave execution and closeout work. It is not
the prerequisite for the durable roadmap lock itself.

## W3A. Add source admission and UTF-8 byte evidence

Goal: make every source and citation independently verifiable before the corpus
grows.

Outputs:

- recorded fetch receipt and admission decision for SEC, approved official-party
  and approved regulator sources;
- canonical text plus a verified map to admitted bytes;
- UTF-8 byte positions for sections, actions, facts and evidence links;
- migration and compatibility reader for current character-position records;
- recorded-provider fixtures and zero-network CI replay;
- evidence relocation and stale-evidence handling.

Acceptance:

- emoji, curly quote, dash, accented-name and malformed-HTML fixtures prove the
  exact half-open byte ranges;
- downstream code cannot label a character index as a byte offset;
- migrated citations either map exactly or enter review with the old evidence;
- source host and publisher allowlists have positive and rejection fixtures;
- receipt, admitted bytes, canonical text and source map verify by digest;
- the current 12-deal corpus has a reversible migration result.

This workstream owns the evidence-coordinate implementation. W3B can design
against its sealed interface, but must not create a second position system.

## W3B. Add Sale Process native v5 authoring, revisions and corrections

Goal: replace the transitional legacy authoring path with the proof-ready v5
path while preserving working query and UI behaviour.

Outputs:

- pre-classification W3B-0 versioned taxonomy, exact worked-passage package and
  content-addressed approval request. The direct Ben approval remains outside
  execution ownership;
- native v5 action authoring or an explicitly time-bounded bridge removal plan;
- stable occurrence and append-only revision persistence;
- saved correction and legal-review overlays;
- timelines, cited narrative, direct evidence, comparison and search feeds;

Acceptance:

- W3B-3, W3B-8 and W3B-9 cannot publish governed classifications before the
  direct approval matches the exact unchanged W3B-0 candidate;
- re-ingest and replay do not lose accepted corrections;
- every displayed action links to evidence admitted through W3A;
- the existing behavioural suite and new route-level tests pass.

## W3C. Add internal auth and bound Storylines serving

Goal: remove the known public-safety and corpus-scaling defects without changing
legal meaning.

Start after W3D. Security-sensitive route and interface work must use the
accepted runtime dependency baseline.

Outputs:

- internal Supabase SSR sign-in and session provider with pinned
  `@supabase/ssr`, official PKCE and cookie handling, fresh server identity
  verification and roles only from `app_metadata`;
- one same-origin and CSRF primitive bound to the cookie session, adopted by
  W3C-2 for corrections, feedback, draft and logout mutations before body or
  database work;
- explicit authentication and authorisation for corrections, feedback, cron,
  trust and other private or mutating API paths;
- fail-closed behaviour when security configuration is missing;
- route-level denial, role and success tests;
- a machine-checked inventory that classifies every private route as guarded,
  production-disabled or explicitly public, and fails on any new unclassified
  route;
- published or bounded deal-library columns and statistics;
- cursor pagination and cache invalidation;
- removal or isolation plan for the legacy static route family and open CORS.

Acceptance:

- an anonymous request cannot write or invoke a cron action;
- a normal signed-in user cannot perform an admin mutation;
- the provider proof covers sign-in, PKCE callback, cookie refresh, fresh
  identity and logout, while W3C-7 proves the composed authorised SSR and API
  flow plus denial;
- missing or wrong Origin or CSRF token is refused before mutation body or
  database work, and auth responses are private and `no-store`;
- no deployed private route sits outside the default-deny inventory;
- Storylines request work is bounded independently of corpus size;
- a load test proves that increasing the corpus does not cause a whole-corpus
  read on each page request;
- current query answers and evidence links remain unchanged.

## W3D. Set the runtime dependency security baseline

Goal: remove or document every applicable critical and high production
dependency advisory before new interface and authentication work expands the
attack surface.

The 2026-09-03 `pnpm audit --prod --json` receipt reports critical or high
advisories in the installed Next.js 14.2.21 runtime and transitive Nano ID,
PostCSS and Undici packages. Do not assume an advisory applies merely because
the package is installed. Do not dismiss it without a tested non-applicability
record.

Outputs:

- supported framework and dependency versions;
- upgrade and regression branch with rollback point;
- application-path analysis for any remaining advisory;
- a raw production-dependency audit receipt when the command succeeds, or a
  dated unavailable receipt bound to the inherited advisory baseline and exact
  lockfile when the audit service does not return;
- proof that the configured Next.js traced runtime files still resolve after
  remediation; and
- focused post-remediation route smokes for the existing high-risk server
  surfaces, without taking W3C authentication ownership.

Acceptance:

- no applicable critical or high production advisory remains open;
- each remaining advisory has version, affected path, non-applicability proof,
  owner and review date;
- the full test, type check and build commands pass;
- the traced query runtime and focused route-smoke commands pass;
- W3C and W5A start from the accepted runtime baseline.

## W4. Integrate released Deal Terms output

Goal: make the separate Precedent Machine product available through the shared
deal interface without coupling the repositories.

Outputs:

- read-only content-addressed release importer;
- schema and digest validation;
- deal and document identity reconciliation;
- module readiness and failure states;
- provision category navigation, summaries, search and comparison;
- evidence links back to admitted agreement text;
- incremental update and rollback path.

Acceptance:

- one, then five, then 50 released deal packages validate and render;
- a missing, stale or corrupt package cannot appear ready;
- no code, database, CI, credentials or writes are shared with Precedent
  Machine;
- the integration consumes the agreed release, not a live internal table.

External dependency: Precedent Machine must supply dated packages. This
programme can define and test the importer against fixtures while it waits.

### External Deal Terms lane

This lane mirrors the separate Precedent Machine programme. Its source of truth
stays in that repository. The control board records only read-only dependencies:

| External milestone | Required result here |
| --- | --- |
| DA-C1 package contract draft 1 | exact A-0004 bytes retained as the first historical record in the verified contract-delivery chain |
| DA-C2 package contract draft 2 | exact A-0006 bytes retained because DA-C3 depends on this earlier contract-delivery record |
| DA-C3 package contract draft 3 | schema version 1.2.0, the only allowed consumer fields and offline verification contract, but still external here until W0P records the exact handoff receipt |
| DA-E1 first real ten-agreement issue-only run | first real V2 source for a wiring package; review-only by design |
| DA-R1 one-deal review-only wiring package | importer fixture; never user-facing release evidence |
| DA-E2 typed extraction and profile phase | first typed states following the issue-only run |
| DA-R5W five-deal review-only wiring package | search, comparison, update and rollback development input |
| DA-LG M7 V2 legal gate | prerequisite to any legal-gate-passed internal release |
| DA-S5 five-deal search, comparison and internal-display gate | all Deal Terms product functions usable on the five gate deals |
| DA-R5G five-deal internal-display package | W8 combined gate input, distinct from the wiring package |
| DA-C40 40-transaction certification target | ten unique transactions are fixed; the other thirty are not selected and Stage 6 has no date |
| DA-C50 shared 50-deal admission and typed extraction | exactly 50 unique transaction IDs; amendments remain documents under the same transaction |
| DA-I50 50-deal Deal Terms feature and internal-cutover gate | Terms Summary, Provision Analysis, Compare Deals and Search Precedents work across the fixed 50 |
| DA-R50 shared 50-deal internal package | W9 and W10 input under the common schema; binds DA-C50, DA-I50 and the 50-deal DA-LG rerun |
| DA-PA producer public authority and cutover | Ben's one-use public authority and producer cutover |
| DA-RP public release of shared 50 | public re-release of the immutable shared 50 only; it is not a W12 or W13 coverage package |
| DA-R250 exact frozen W12 sample package | Deal Storylines placeholder for an exact Deal Terms package for the W12-1 frozen 250-member request; no adopted PM milestone exists yet, so this cannot start before Ben approves public Deal Terms expansion and a later producer branch is committed |
| DA-RU exact frozen W13 included-universe package | Deal Storylines placeholder for an exact Deal Terms package for every W13-1 included member; no adopted PM milestone exists yet, so this cannot start before Ben approves public Deal Terms expansion and a later producer branch is committed |

This lane relies only on `PINS.md` and numbered answers on the Git coordination
branch. W0P binds A-0004, A-0006, A-0007 and A-0008 from one fetched snapshot,
so the full early contract-delivery chain can be verified offline. `DA-A0008`
stays informational even after its copied bytes are verified. The early one-deal and five-deal packages are review-only
wiring inputs. They cannot satisfy a user-facing gate. Dates after the first
real run remain unknown until the producer provides evidence.

If the Deal Terms corpus does not contain a selected proof deal, the
readiness matrix records a blocking missing package. It does not map the deal to
a near name or silently change the fixed corpus.

## W5A. Build the core shell and static Overview states

Goal: make the product feel like one deal system with modules, not two linked
projects.

Start after W3D. The shell must be built on the accepted runtime dependency
baseline, not on packages already scheduled for replacement.

Outputs:

- deal index and natural-language entry point;
- shared deal header and module navigation;
- Overview information hierarchy;
- legal structure and transaction-status blocks;
- deal-jump and conflict flags;
- advisers, named lawyers, opinion status and basic fees where available;
- source-document and amendment list;
- signed-but-not-closed tracker;
- programme administration view driven by `docs/core/FEATURES.json` and the
  workstream plan.

Acceptance:

- unavailable modules are hidden;
- desktop, tablet, mobile, light and dark states pass visual review;
- the interface contains no unsupported synthesis or generic lawyer summary.

W5A uses sealed fixtures and static states. It does not implement live evidence
or correction writes.

## W5B. Integrate live evidence, corrections and module feeds

Connect the W5A shell to W3A evidence, W4 Deal Terms and the local module
releases. Build the six full detail modules: Documents, Deal Terms, Sale
Process, Closing Status, Opinions and Projections, and Management and
Interests. A user must reach exact evidence in one action. The guarded
append-only correction runtime sends each correction to its owner, shows the
old and new evidence for legal review, and serves a correction only through a
new owner release. Route tests prove permissions and typed unavailable states.

## W6A. Curate the filing manifest for the fixed 50 deals

Goal: give the internal proof the correct source documents without delaying it
for a general automated discovery system.

Outputs:

- a retained five-deal pilot that measures active operator and independent
  reviewer minutes before the remaining 45 are forecast;
- immutable 50-deal source manifest with exact filer CIK, accession, SEC
  document name, form, document role and transaction ID;
- exact agreement, proxy, tender, registration-statement, supplement,
  amendment, vote, closing and termination documents needed by the proof;
- manually assigned relationships for filing amendments, proxy supplements
  and amendments to legal instruments;
- admission receipt and canonical-text digest for each selected document;
- reviewer sign-off that each deal has the documents needed by its proof
  features;
- a W6A-4A content-addressed candidate that binds the reviewed exact 50 for a
  separate direct Ben approval, followed by a W6A-5 technical decision
  closeout. The historical proposal, tests and AI output are not approval.

Acceptance:

- the duration remains unknown until the five-deal pilot receipt exists. The
  receipt is `docs/reports/w6a-manifest-pilot.json`. The five pilot paths stay
  in the final manifest. W6A-3P uses the measured retained-five active effort.
  The remaining operator range uses 45 × the pilot median and maximum operator
  minutes. The remaining reviewer range uses 45 × the pilot median and maximum
  reviewer minutes. W6A then uses the exact planned-path formula
  `W6A = max(W6A-1, W6A-2) + W6A-3P + W6A-3 + W6A-3A + W6A-4 + W6A-4A + W6A-5 + W6A-6`, plus the measured elapsed repair time for W6A-3B. W6A-4A adds 1-2 fixed days for the approval candidate. W6A-6 adds 1-2 fixed days for append-only document correction and exact replay. The pre-pilot duration and repair allowance stay unknown;
- W6A-3A emits a typed repair request for each refused, missing, stale or failed
  source. W6A-3B preserves each prior attempt, records any versioned manual
  replacement, and closes every repair before W6A-4 independent review;
- the exact set is 50 transaction summaries, not 50 source rows. Each deal can
  have many filings and exhibits. Each expected role has a selected source or a
  typed reviewed gap;
- every selected proof feature maps to at least one selected document or a
  typed not-applicable result;
- each selected document is opened and checked, not accepted from its form
  name alone;
- filing amendments are distinct from amendments to underlying instruments;
- a second reviewer checks each complete transaction path before the five-deal
  and 50-deal gates;
- no module searches EDGAR independently during the internal proof.

## W6F. Automate SEC filing discovery after the internal proof

Goal: replace the manually curated source manifest with repeatable discovery
for the public corpus. This starts after W10.

Outputs:

- EDGAR recent submissions, all historical submission shards, filing indexes
  and accession-targeted archives for target, issuer, bidder and reporting-person
  identities, including newly observed unbound filers;
- one governed form-role registry that classifies or explicitly refuses proxy,
  Schedule TO, Schedule 13E-3, S-4, F-4, 425, 424B3, EFFECT, 8-K and 6-K paths;
- filing and exhibit candidate classifier using issuer CIK, target CIK,
  registrant, form, item, exhibit, dates, parties and transaction references;
- immutable fetch receipts, admitted bytes and canonical text through W3A;
- transaction binding with typed confidence and reason codes across target-filed
  proxy, bidder-filed registration and tender paths;
- byte reuse without losing accession-specific filing and document history;
- document-role candidates with explicit ambiguous, unsupported, conflicting
  and no-candidate review states;
- W6F-6 exact replay against every reviewed source, binding and role in the
  final W6A 50, with zero blocking mismatch or refusal.

Acceptance:

- all 50 reviewed deals reproduce the approved source, binding and role set.
  Five varied deals remain diagnostic and cannot close W6F;
- no listed M&A form, historical shard, new filer or filing member disappears
  through an allowlist. Unknown items receive a typed result;
- one target with competing signed transactions binds each filing to the right
  transaction or sends it to review;
- a filing that only shares a company name does not enter the deal;
- CI replays recorded SEC responses and makes no network call.

## W6G. Automate versions, amendments and supersession

Goal: state what changed, what it changed, and when the change became the last
disclosed version.

Outputs:

- document graph linking original filing, filing amendment, supplement,
  refiled identical bytes and amended legal instrument. A waiver, termination
  or closing document is a role or event unless evidence proves a version edge;
- separate `filing_amendment` and `instrument_amendment` classifications;
- exact changed-section and changed-fact candidates with both old and new
  evidence;
- effective-from and superseded-by relationships that preserve history;
- ambiguity review when a filing does not state its relationship clearly.

Acceptance:

- `/A` never by itself proves that the merger agreement changed;
- a proxy supplement does not silently replace the full proxy;
- a new agreement amendment changes only supported facts and retains prior
  revisions;
- duplicate document bytes reconcile without duplicate current facts;
- W6G-5A emits one scoped changed, no-change or blocking effect result for each
  accepted relationship that can change disclosure;
- W6G-6 replays every reviewed relationship and effect across the exact W6A 50.
  Any mismatch, unresolved edge, cycle quarantine or missing effect blocks it.

## W6H. Add shared section and table extraction

Goal: give every specialist module one byte-exact parser for the admitted
document graph.

Outputs:

- proxy and filing section locator for Background, board reasons, opinions,
  projections, interests, golden parachutes and employment disclosure;
- table extraction with cell, row, unit and evidence coordinates;
- common recorded-provider and three-way-resolution seam;
- document-specific positive, absent, not-applicable and ambiguous fixtures;
- a content-addressed format inventory that maps every final W6A admitted source
  to its actual MIME type, parser path, matching fixture and result.

Acceptance:

- every actual W6A source format has exact-once supported fixture coverage. A
  nearby HTML fixture cannot prove a PDF or text source;
- zero sections is a typed result, not a failure or invented match;
- extracted table values retain unit, row label and exact admitted evidence;
- specialist branches use this foundation and do not fork new parsers.

## W6I. Automate completeness, legal review and live updates

Goal: make missing or changed filings visible instead of silently producing an
incomplete deal.

Outputs:

- a versioned expected-document rule catalogue and content-addressed approval
  candidate. `D-W6I-EXPECTED-DOCUMENT-RULES` is a direct Ben decision on that
  exact candidate. W6I-1A runs only after `ben_approved`;
- per-deal coverage matrix under the exact approved rule version, including
  later supplements and later status evidence;
- typed `complete`, `not_applicable`, `not_yet_expected`, `missing`,
  `ambiguous` and `failed` results with evidence and observation time;
- review queue for transaction binding, document role, amendment effect and
  missing expected filings, plus append-only reviewer resolution overlays that
  preserve the original machine state;
- incremental EDGAR polling with durable cursor, overlap, lease, retry and
  historical backfill. Errors and missed windows cannot advance the successful
  watermark;
- separate polling of W3A-approved party and regulator sources, with governed
  receipts and no general web fallback;
- replay-safe update, reviewer-correction replay and rollback tests;
- Documents module and admin coverage view.

Acceptance:

- the final W6I-8 release covers the exact W6A 50 and every governed expected
  role. The five-deal varied pack is diagnostic only;
- a newly filed amendment or reviewer-corrected overlay changes the graph and
  affected facts without rewriting earlier evidence;
- a missing expected filing blocks only the facts and modules that depend on
  it;
- the live poll is proved against a recorded filing sequence after W10 and
  before any public-corpus live intake. It is not used to build or validate
  the fixed 50-deal internal proof;
- the gate has no required missing, ambiguous, conflicting, failed or
  not-examined role, no unresolved review, no missed SEC or official-source
  window and no false summary count.

## W6B. Add last-disclosed closing and status feed

Extract filing stage, vote, material regulatory disclosures, other approved
condition disclosures, amendments, closing and termination. Report last
disclosed status with observation time and staleness. Do not claim actual status
when the allowed sources do not establish it. The legal rule for whether a
filing or approval is required must have a governed source.

## W6C. Add opinions, fees and projection-version proof

Extract advisers, named lawyers where disclosed, opinion existence and date,
disclosed fees and opinion documents. Record each analysis included in an
opinion. Record the number of disclosed projection sets and the differences
between sets where more than one is disclosed. One disclosed set is a valid
result. Do not infer an undisclosed earlier set. Keep methods, ranges,
assumptions, conflicts, fees and projections as separate typed facts so a later
adviser-form library and disclosure drafting tool can reuse them.

## W6D. Add the Management and Interests proof module

Join released agreement treatment with interests disclosure, golden-parachute
tables and employment disclosure. Extract approved award treatment, disclosed
change-of-control amounts, gross-ups and person-level amounts with units. Keep
agreement treatment and disclosed outcomes as separate linked facts.

## W6E. Add Overview transaction, governance, people and board-reason basics

Extract the remaining approved Overview facts that no other proof workstream
owns. Candidate facts are legal structure, dates, consideration components,
premiums, source of funds, vote and support facts, special-committee and
conflict status, parties, directors, officers, counsel and board reasons. W1
decides the exact required set. Do not duplicate adviser facts owned by W6C or
agreement terms owned by Deal Terms.

W6B-W6E acceptance:

- each approved field has positive, absent, not-applicable and ambiguous
  fixtures;
- each displayed source-backed fact has an append-only owner correction path,
  exact replay, mismatch review and a new content-addressed owner release;
- agreement, proxy and later-filing conflicts go to review with both passages;
- basic fields can deepen later without changing their identity;
- taxonomy questions are batched for Ben with full source passages and narrow
  competing readings;
- the feature matrix names each required proof field and pass test.

## W7. Complete cross-module search and comparison

Goal: search legal concepts and language across every proof module.

Federated means one query can ask several module-owned indexes. Each module
still owns the meaning and evidence for its results.

Outputs:

- structured and natural-language search across deals, documents, provisions,
  process events, parties, people and launch facts;
- concept search for similar drafting without exact words;
- selected-deal and cohort comparison;
- typed missing and not-applicable values;
- citation-bearing copy, CSV, JSON and Word-clean exports that preserve release
  identity and access rules;
- server-persisted saved queries, authenticated share state and explicit release
  drift;
- a narrow saved-query subject projection that W11 can use for alerts without
  reading proof UI state or stored result rows;
- at least 50 fixed proof queries with expected results.

Acceptance:

- results name their module, fact state, release and evidence;
- unsupported questions fail clearly instead of returning a guessed answer;
- comparison never treats missing as zero or absent;
- relevance, latency and recall thresholds are written before the gate run.

Natural-language query semantics receive an adversarial review before Gate W8.

## W8. Pass the five-deal combined gate

Choose five deals that cover a one-step merger, tender, stock deal, CVR, deal
jump, amendment and older filing across the set.

W8 runs as seven sequential tasks over an estimated 13-22 focused agent days:

- `W8-1`, five-deal case and workflow binding, 3-5 days;
- `W8-2A`, five-deal runner and harness, 2-3 days;
- `W8-2B`, measured readiness and forecast, 2-3 days;
- `W8-3A`, adversarial record and recorded AI evaluation, 2-3 days;
- `W8-3B`, repair closeout verifier, 2-4 days;
- `W8-4A`, final approval candidate assembly, 1-2 days; and
- `W8-4B`, verification of separate direct Ben approval, 1-2 days.

Run every accepted workflow. Review the complete data path, design, evidence,
corrections, security, search and comparison. Any unresolved critical or high
defect blocks W9. A repair owner and date do not convert a defect into a pass.

For each major proof module and cross-module workflow, show one normal, one
difficult and one correct-refusal case from the five-deal slice. Recorded AI
evaluations may test deterministic outputs against fixed rubrics. Record their
model, prompt, input, output and result so they can be replayed. They do not
replace source evidence, legal review or Ben approval.

Before approval, assemble a separate approval candidate that binds by digest to
the W8-1 workflow and demo artefacts, the W8-2A and W8-2B run, readiness,
measurement and forecast artefacts, the W8-3A and W8-3B adversarial and
closeout artefacts, and
the exact code, data and module identities shown to Ben. Keep that candidate
separate from the final approval record.

W8-4A freezes that candidate before approval. Ben then decides
`D-W8-FIVE-DEAL-APPROVAL`. W8-4B verifies the separate direct approval record.
No W8 execution task owns or writes that record.

Before W9, seal a module-by-deal readiness matrix. Technical thresholds are:

- 100% of displayed legal facts have valid admitted evidence;
- 100% of accepted corrections survive replay or enter an explicit conflict
  review without silent loss;
- 100% of protected routes deny anonymous and wrong-role access;
- zero applicable critical or high production dependency advisories;
- zero unexplained deal-identity duplicates or substitutions;
- zero required workflow failures;
- zero unowned critical or high defects.

W1 must add Ben-approved factual-accuracy sampling, required-field completeness,
and maximum unresolved review-queue thresholds. W8 cannot pass while those
thresholds are blank.

Measure accepted deals per agent day, review items per deal, reviewer items per
day, and repair time. These measurements replace the W9 planning range.

## W9. Process and review the 50-deal proof

Run the approved fixed 50 through the same governed runner shape proved at W8,
but keep orchestration split into small owned tasks. W9-1 freezes the exact
approved 50, pins `DA-R50`, and writes the generated tranche plan from the W8
measured baseline. W9-2 proves restart-safe runner mechanics. Generated
`W9-TNNN` tranche tasks do the actual processing slices. W9-3 reconciles
per-member outcomes into exact-once processing and review ledgers. W9-4 binds
those ledgers and generated results into truthful completion evidence, measures
quality, demand, capacity and release forecast, then closes the workstream
without implying release approval.

Current terminal outcome policy is strict by design. A generated tranche member
is terminal for parent completion only when its outcome is `ready`. Outcomes
`repair_pending`, `review_required`, `review_rejected`, `source_missing`, and
`failed` stay non-terminal at the parent level so W9 cannot false-complete.

The generated-work contract uses a separate frozen-universe file. That file
binds `db/crosswalk/proof-corpus-selection.json` by recomputed digest and
records the governing decision and inclusion-rule version and every source
member as included or excluded, with a reason and a safe evidence path plus
recomputed digest. The tranche plan binds the universe path
and digest and partitions every included member exactly once. Each result
records one `ready` or blocking state per planned member and binds its evidence
path and digest. Completion binds the universe, plan, external release receipt
and all result digests. Missing, duplicate, out-of-universe, review, repair,
source-missing or failed work blocks W9.

W9 duration is calculated after W8:

```text
processing days = remaining fixed-50 members / accepted deals per agent day
review days = expected review items / accepted reviewer items per day
forecast days = review-start lag + overlapped processing/review days
                + pipeline tail + measured repair time
                + 20% integration reserve
```

W9 stays a formula-governed parent because tranche wall-clock comes from W8
measurements plus the generated tranche plan. The fixed child path is:

- W9-1, 1-2 days: freeze approved 50 and tranche plan
- W9-2, 2-4 days: restart-safe runner mechanics
- W9-3, 1-2 days: exact-once processing and review ledgers
- W9-4, 2-3 days: completion evidence, quality sample, measurements, forecast and closeout

W10 uses the measured result and reconciled completion evidence from W9-4.

## W10. Release the internal proof

W10-1 freezes one immutable build from the canonical W6A selection, completed
W9 ready-50 evidence, approved proof-feature set, typed DA-I50 feature and
internal-cutover milestone evidence, and the DA-R50 shared-50 package receipt.
DA-I50 is not a package. Only DA-R50 must prove exact package-member equality
to the governed W9 50. A-0009 fixes the DA-I50 typed gate-receipt fields and
requires a passed outcome bound to the producer commit and governing record.
The DA-R50 receipt must also bind DA-C50, DA-I50 and the 50-deal DA-LG rerun.
Run live smoke tests
for search, comparison, deal review, evidence, correction, status and admin.
Record the fixed 14 operational workflow results as pass, defect, or narrow
legal question. These results cannot satisfy approval.

W10-4 creates a separate final approval candidate. It binds the immutable build,
W9 completion, both external evidence classes, smoke, structured adversarial
results, the schedule reserve, workflow results, the demonstrated runtime and technical closeout by
safe path and recomputed digest. Ben approval attaches to this final candidate,
not the earlier build. Smoke tests, deterministic checks, operational workflow
results, AI evaluations and a substitute demo environment cannot satisfy it.
Ben then decides `D-W10-INTERNAL-PROOF-APPROVAL`. W10-5 reads, but does not own,
the separate direct approval record and verifies it against the unchanged final
candidate.

The internal proof is complete only when all agreed features work across all 50
deals. “Demo-ready” is not a substitute.

The executable path is:

- W10-1, 1-2 days: freeze the immutable build and verify the governed 50 and external inputs;
- W10-2, 2-3 days: run deterministic and live release smokes;
- W10-3, 2-4 days: structured adversarial review, repair reserve and recorded AI grading;
- W10-4, 1-2 days: fixed workflow package, exact-runtime demo, technical closeout and final approval candidate;
- W10-5, 1 day: verify the separate direct Ben approval against that candidate.

## W11-W14. Public scale

W11 is a non-executable parent. It splits public-scale operations into six
sequential child tasks: W11-1 public accounts, sessions and row-level security,
W11-2 subscriptions and W7 saved-query subjects, W11-3 delivery ledger, retry
and idempotency, W11-4 released W6F, W6G and W6I consumers plus monitoring and
rollback, W11-5 hostile security and operations proof, and W11-6 frozen W11
operational package. Final public cutover remains in W14.

W11Q is a standalone technical gate workstream between W11 and W12. W11Q-1
prepares the candidate schema, exact candidate and calibrated numeric threshold
proposals from completed W8, W9, W10 and W11 evidence. W11Q-2 then verifies the
exact candidate, rejects stale or stub evidence and writes the technical
closeout. The field set is fixed in W11Q-1. Numeric thresholds are measured and
frozen there before W12 starts.

W12 starts only after W11Q closes the technical public-quality gate. W12-1
freezes exactly 250 unique transaction IDs, binds the exact W11Q candidate and
technical closeout, and writes a digest-bound request for DA-R250. No adopted
PM milestone exists yet, so the external branch cannot start unless Ben later
approves public Deal Terms expansion and PM adopts a matching package. W12-2
verifies that the later received Deal Terms package has exactly the same 250
members, with no missing or extra member. DA-RP cannot satisfy this check.
W12-3 then runs every module and records accepted deals per day, quality drift,
review demand, model cost and user-path latency. W12-4 closes bounded-serving
proof, structured findings and forecast inputs. It does not defer removal of
the known Storylines whole-corpus request defect.

W13 expands the reproducible 2010-present deal catalogue. W13-1 freezes the
governed universe, writes the exact DA-RU package request and generates stable
tranche identifiers. No adopted PM milestone exists yet, so the external branch
cannot start unless Ben later approves public Deal Terms expansion and PM adopts
a matching package. The freeze binds
`db/crosswalk/public-corpus-selection.json` by recomputed digest and must account
for every source member as included or excluded under a named inclusion-rule
version. W13-2 proves restart, replay
and repair behaviour. Tranche
instances then run from the frozen plan. W13-3 reconciles every included
transaction exactly once. Only per-member `accepted` is ready for parent
completion. `missing`, `review_required`, `review_rejected`, `repair_pending`,
`rule_excluded`, `source_missing`, `typed_failure` and `failed` all block W13.
Rule exclusions belong in the frozen universe, not in execution results. W13
cannot complete until W13-3 binds a repository receipt for DA-RU whose package
membership equals every included universe member, every planned member has an
evidence-backed accepted state, and the
reconciliation has no missing, duplicate or out-of-universe member. Its frozen
universe cannot contain fewer than the 250 members already proved at public
scale in W12. Its duration is the W13-1 freeze and planning step, plus measured
generated execution, review and repair time, then the fixed W13-2 and W13-3
path. External DA-RU wait is excluded from that internal estimate but still
blocks launch. Do not assign an era-per-day estimate before those measurements
exist.

W14 is a four-child release gate. W14-1 binds W11, W12, W13 and DA-RU into one
exact candidate and proves a rollback point. W14-2 runs the production checks,
observes one live filing-intake cycle and records the structured adversarial
result. W14-3 closes all critical and high findings and freezes the final
approval candidate. Ben then decides `D-PUBLIC-RELEASE` on that exact
candidate. W14-4 reads the direct approval record, but no execution task owns
or writes it. W14-4 performs the authorised cutover and verifies that the live
release and rollback identities match the approved candidate. The internal W14
path is 5-9 focused-agent days across W14-1 through W14-4. External DA-RU wait
is excluded from that internal estimate but still blocks launch.
Milestone M3 depends on W14 and DA-RU. It does not depend on DA-RP.

## Later module branches

These features stay in the register now so current contracts can support them:

- adviser-form comparison and opinion-disclosure drafting;
- full Management and Interests analysis and drafting;
- Chronology-to-Background drafting;
- Draft chronology review and comparator analysis;
- unusual-proxy and unusual-term alerts;
- draft agreement review, market comparison, redlining and instructed revision;
- NDA, CVR, voting/support agreement, equity commitment letter, guarantee and
  engagement-letter analysis;
- expanded cross-corpus entity history and enrichment beyond the fixed proof
  corpus;
- private enterprise workbench with GDPR, privilege, retention, audit and model
  boundary controls.

Adding a later module does not change the shared contracts silently. Record the
new requirement, test the existing seam, and use an adversarial review if the
module changes a structural contract.

W15P is the explicit post-launch enterprise predecessor for tenant isolation,
privilege, retention and provider controls over private chronology data. W15V
then proves that boundary independently with hostile tenant, privilege,
retention, provider and public-leak checks. W15 then implements both
Chronology-to-Background drafting and Draft chronology review and comparator
analysis. It reuses the W2 private-draft seams, consumes released Sale Process
and comparison outputs, keeps private chronology data outside the public corpus
boundary, and stays outside M2 and M3.

## Definition of complete for every workstream

- The branch starts from the named commit and contains only owned changes.
- The user-visible result and non-goals match the brief.
- Behavioural tests, type checking and build pass with exact command receipts.
- CI makes no network or paid model calls.
- Security and failure behaviour have tests where the workstream changes them.
- Relevant core documents remain true.
- The branch reports its head commit, remaining risks and any exact legal
  question.
- The integration owner reviews and reruns the checks before merge.

The default combined check is:

```sh
env -u SUPABASE_URL -u SUPABASE_ANON_KEY -u SUPABASE_SERVICE_ROLE_KEY -u DATABASE_URL CI=true pnpm test
pnpm typecheck
pnpm build
git diff --check <base-commit>...HEAD
```

Each brief adds targeted behavioural commands for its own result. A connected
database or live EDGAR check is a separate named receipt. It never replaces the
offline suite.
