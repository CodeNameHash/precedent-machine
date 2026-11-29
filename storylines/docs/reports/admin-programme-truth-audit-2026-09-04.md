# Admin programme truth audit, 2026-09-04

## Scope

This audit checks the local admin page against adversarial finding M1 in [docs/reports/plan-adversarial-audit-2026-09-04.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/reports/plan-adversarial-audit-2026-09-04.md).

I used:

- live route `http://127.0.0.1:4174/admin/programme`, verified `200 OK`
- [pages/admin/programme.js](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js)
- [docs/core/ROADMAP.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json)

## Verdict

M1 is still open.

The page now shows decisions, child tasks, generated-work metadata and external dependencies inside task inspectors. That is real progress.

But it still does not present full programme truth. The remaining gaps are structural, not cosmetic.

## What is already fixed

### 1. Open decision blockers are visible

The Flow view shows open milestone blockers at [pages/admin/programme.js:578](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:578) to [pages/admin/programme.js:583](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:583).

The Decisions view shows status, authority, dependency, evidence and blocked milestones at [pages/admin/programme.js:643](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:643) to [pages/admin/programme.js:724](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:724).

### 2. Generated-work contracts are at least named

Parent inspectors show `generated_children.plan_path`, `result_root`, `completion_evidence_path`, outcome vocabulary and reducer at [pages/admin/programme.js:539](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:539) to [pages/admin/programme.js:549](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:549).

That matches the W9 and W13 roadmap metadata at:

- [docs/core/ROADMAP.json:3525](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3525)
- [docs/core/ROADMAP.json:3745](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3745)

### 3. External dependencies are no longer fully invisible

Task inspectors split internal and external dependencies at [pages/admin/programme.js:437](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:437) to [pages/admin/programme.js:441](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:441), then render both at [pages/admin/programme.js:524](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:524) to [pages/admin/programme.js:527](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:527).

## Remaining defects

### High 1. External work is still removed from the visible roadmap

The page still filters external workstreams from the main collection:

- [pages/admin/programme.js:33](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:33) to [pages/admin/programme.js:39](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:39)

That means the main Flow and Tasks views cannot show a read-only external lane, even though M1 requires one.

Effect:

- external blockers remain second-hand text inside an internal task
- DA rows cannot be seen as first-class schedule objects
- users cannot see where the external critical path sits

Exact change still needed:

- keep external rows in loaded roadmap state
- add a read-only external lane in Flow
- add read-only external rows in Tasks
- prevent prompt-copy and edit actions for those rows

### High 2. Parent status is still editable, even though parent truth is derived

Parent inspectors still let the user edit `status`, `gate`, `start_after`, `completion_requires` and estimates directly:

- [pages/admin/programme.js:459](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:459) to [pages/admin/programme.js:509](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:509)
- edits are applied to the live local roadmap copy at [pages/admin/programme.js:1051](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1051) to [pages/admin/programme.js:1057](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1057)

This still conflicts with M1 and with the W9/W13 parent design, where parent completion is derived from children and generated results.

Effect:

- a user can make a parent look complete or unblocked without changing child truth
- exported proposals can carry false parent state

Exact change still needed:

- make parent status read-only when a workstream has children or `generated_children`
- compute displayed parent state from child states, decision blockers, external blockers and generated-work completion evidence
- allow proposal notes on parents, but not direct status mutation

### High 3. Generated work is described, not validated or loaded

The page shows the contract paths for generated work, but it does not read any generated artefact files.

Evidence:

- inspector only prints roadmap strings at [pages/admin/programme.js:539](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:539) to [pages/admin/programme.js:549](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:549)
- `getServerSideProps()` loads only ROADMAP, FEATURES and brief JSON, at [pages/admin/programme.js:1260](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1260) to [pages/admin/programme.js:1273](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1273)

Missing from load:

- `docs/reports/w9-tranche-plan.json`
- `docs/reports/w9-tranches/**`
- `docs/reports/w9-completion-evidence.json`
- `docs/reports/w13-tranche-plan.json`
- `docs/reports/w13-tranches/**`
- `docs/reports/w13-completion-evidence.json`

Effect:

- parent progress for W9 and W13 cannot be truthful
- hidden failures in generated runs cannot surface
- the UI cannot distinguish planned generated work from completed generated work

Exact change still needed:

- load generated artefacts when the roadmap names them
- validate presence, digest bindings and per-member outcomes before showing progress
- show counts for planned, accepted, review-required, repair-pending, failed and missing members

### Medium 4. Task counts and blocked counts exclude external rows and derived parents

Metrics are computed only from `visibleWorkstreams`:

- [pages/admin/programme.js:1042](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1042) to [pages/admin/programme.js:1049](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1049)

Because `visibleWorkstreams` excludes external rows, the top-line numbers understate real blockers and real schedule load.

Because parent states are not derived, blocked-group counts can also be wrong.

Exact change still needed:

- separate metrics into team-owned, external and total
- compute parent blocked state from child truth plus open decisions and required external dependencies

### Medium 5. Stage-aware timing is still flattened

The page still shows one generic note:

- [pages/admin/programme.js:1155](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1155) to [pages/admin/programme.js:1157](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:1157)

And task cards still show only `estimateLabel()`:

- [pages/admin/programme.js:215](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:215) to [pages/admin/programme.js:223](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:223)
- [pages/admin/programme.js:409](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:409)
- [pages/admin/programme.js:760](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:760)

This does not surface the stage split required by M1:

- build time
- measured execution time
- repair tail
- external wait

Example:

W9 has `estimate_kind: "formula"` and an `estimate_basis` tied to W8 measurements at [docs/core/ROADMAP.json:3528](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3528) to [docs/core/ROADMAP.json:3531](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3531). The UI reduces that to `Calculated later`.

Exact change still needed:

- show estimate basis beside estimate label for formula and measured rows
- show build-path days separately from measured execution and repair tail
- show external wait as its own stage, not inside one range

### Medium 6. Critical path is shown as a label, not as a computed path

Task cards call a group estimate a critical path at [pages/admin/programme.js:409](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:409), but the schedule helper only computes a finish window from top-level dependencies:

- [pages/admin/programme.js:308](/Users/bengoodchild/Documents/Claude/deal-storylines/pages/admin/programme.js:356)

The UI never tells the user which child chain causes that path.

Effect:

- the displayed "critical path" is a number only
- it does not explain why W3B, W9 or W13 take that shape

Exact change still needed:

- compute and show the blocking child chain
- include external dependencies and open decisions in that explanation

### Medium 7. Hidden generated failures cannot appear

W13 roadmap truth says non-terminal generated outcomes include:

- `missing`
- `review_required`
- `review_rejected`
- `repair_pending`
- `rule_excluded`
- `source_missing`
- `typed_failure`
- `failed`

See [docs/core/ROADMAP.json:3830](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3830) to [docs/core/ROADMAP.json:3839](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/ROADMAP.json:3839).

The admin page currently cannot load or aggregate those outcomes, because it does not read result files.

Exact change still needed:

- read generated result artefacts
- summarise non-terminal outcome counts
- mark parent state blocked or in progress from those counts

### Low 8. Live HTML confirms the same truth gap

The live route returns `200 OK`. The rendered page still shows:

- "External input, A dependency only. This view tracks team-owned work."
- no external lane in the Flow grid
- no generated progress counters in the visible cards

This matches the code findings. It is not only a stale source concern.

## Exact UI and data changes still required

### Data loading

Add read-only loading for:

- external roadmap rows as first-class display items
- generated tranche plan files
- generated result files
- generated completion evidence files

### Derived state

Add derived parent fields:

- derived lifecycle state
- derived blocker reason
- generated progress summary
- open decision count
- external blocker count
- stage-aware forecast summary

### Flow view

Add:

- read-only external lane
- generated-progress pill for W9 and W13
- parent blocker reason line
- critical-path explainer, not only a number

### Tasks view

Add:

- external rows with read-only styling
- generated progress columns
- derived parent state column
- blocker source column, internal, external, decision, generated-result

### Inspector

Change:

- parent task fields to read-only when state is derived
- generated-work section from contract-only text to validated progress summary
- external rows to read-only with no prompt-copy or local mutation controls

## Recommendation

Treat M1 as still open.

The next exact repair is not styling. It is truth plumbing:

1. load external and generated artefacts
2. derive parent state from child and generated truth
3. expose stage-aware timing and critical-path explanation
4. make parent and external rows read-only
