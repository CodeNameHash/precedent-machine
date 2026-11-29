# Operating rules

## Sources of truth

Read these before changing the product:

1. `docs/core/DECISIONS.md` for Ben's decisions.
2. `docs/core/PRODUCT.md` for product scope.
3. `docs/core/TECHNICAL-SPEC.md` for current technical contracts.
4. `docs/core/FEATURES.json` for proof scope and future ideas.
5. `docs/core/ROADMAP.json` for machine-readable workstream state and edges.
6. `docs/PLAN.md` for workstream detail and acceptance logic.
7. `docs/core/OPERATING-RULES.md` for programme execution rules.
8. `docs/core/CODEBASE-GUIDE.md`, current code and tests for the current implementation.
9. `docs/core/GRAVEYARD.md` before reviving an old approach.

A lower source cannot override a higher source. If two sources conflict, fix
the lower source before implementation continues.

This ordered list governs programme and product authority. Code and tests are
implementation and current-state evidence only. They can prove what the
repository does today. They cannot override `docs/core/DECISIONS.md`,
`docs/core/PRODUCT.md`, `docs/core/TECHNICAL-SPEC.md`,
`docs/core/FEATURES.json`, `docs/core/ROADMAP.json`, `docs/PLAN.md`, or this
file.

`docs/spec/REBUILD-ROADMAP.md` and `docs/M1-GATE.md` are historical evidence.
They are not current instruction sources.

When code and a status document disagree, inspect the code and tests to find
the current implementation state. Then correct the stale lower-authority
document in the same branch. Do not let the code-vs-status rule override a
higher-authority core document.

## Repository boundaries

Since 2026-11-29 this programme lives inside the Precedent Machine repository,
under `storylines/` (`docs/core/DECISIONS.md`, "one application; two data
pipelines"). Its pages are at `pages/storylines/` and its API routes at
`pages/api/storylines/` in the repository root. `docs/INTEGRATION.md` is the
record of the join.

- Sale Process work stays inside `storylines/`, `pages/storylines/` and
  `pages/api/storylines/`. A change to a file outside them is a change to the
  host application or to Deal Terms: say so in the brief and follow the host's
  `docs/core/OPERATING-RULES.md`.
- The web runtime, the login, the masthead, the design tokens, the build and
  CI are shared with the host. The databases and the pipelines are not.
- Consume Deal Terms data only through a versioned, content-addressed
  release contract. New Sale Process code does not read the agreement
  database or a Deal Terms module directly. `lib/pm.js` is the one existing
  reader, used for deal identity and by two older tools; do not add callers.
- The pinned `@precedent-machine/shared-source-core` release is vendored at
  `packages/shared-source-core` in the repository root, from the pinned
  commit. Change it only by re-vendoring a named release.
- Never read or change the bare `SUPABASE_*` environment variables. They are
  the agreement database. Sale Process credentials come from `lib/server/env.js`.
- Resolve every on-disk path through `lib/root.js`. Do not call
  `process.cwd()` to find a Sale Process file.

### Deal Terms Git channel

Coordinate with the Precedent Machine owner only through branch
`coord/deal-terms` in `CodeNameHash/precedent-machine`, under
`docs/codex-program/handoffs/deal-terms/`.

- Read `PROTOCOL.md` and `PINS.md` first. They and later numbered answers are
  the only producer facts this programme may use.
- Read PM messages from `outbox/A-NNNN-*.md`.
- Write DS messages only to `inbox/Q-NNNN-*.md` and keep
  `status/deal-storylines.md` current.
- Fetch and rebase onto `origin/coord/deal-terms` before each push. Never force
  push and never push another Precedent Machine branch.
- Do not implement against an internal producer file or field. Wait for the
  package schema in a numbered answer.

## Programme groups and executable tasks

A programme group is a roadmap summary. It is not a branch. Expand it into
executable child tasks before implementation. One child task is a coherent
result that one agent can own on one branch. Do not create one branch for every
test or function.

The programme-group duration is the expected critical path through its child
tasks. It is not the sum of all child estimates. The admin roadmap counts and
exports child tasks as executable work. It does not count the parent group as a
second task.

A programme-group brief is planning context. Its broad file inventory does not
grant write authority and is excluded from parallel ownership checks. Only a
checked child brief can authorise implementation. Roadmap foundation lock
checks only the exact next-runnable leaves `W0A`, `W0P`, and `W1-1`. W1-2
through W1-4 are checked just in time before assignment because they follow
sequentially inside W1. W2B is the integration-owner review task for the W2
foundation child briefs and their matching ROADMAP review metadata slice.
After that, the integration owner checks each later brief immediately before
its branch starts.

The integration owner controls shared contracts and shared files. Two parallel
workstreams must not edit the same files unless the brief states how the changes
will be reconciled.

`Start after` means all named work must finish before the branch begins.
`Completion requires` means the named work may run in parallel but must finish
before the branch can close. Do not use one untyped dependency list for both.

## Workstream brief

Every outside-agent brief is stored at `docs/workstreams/<id>.json` and validates
against `docs/workstreams/BRIEF-SCHEMA.json`. The matching workstream in
`docs/core/ROADMAP.json` records its path, branch, exact base commit, owner and
review state. Every brief must contain:

```text
Workstream ID and title:
Base repository and exact base commit:
Branch: workstream/<id>-<short-name>
Goal:
User-visible result:
In scope:
Out of scope:
Files owned:
Files read-only:
Inputs and pinned versions:
Required interfaces or data contracts:
Acceptance checks and exact commands:
Core documents to update if facts change:
Adversarial review gate, if any:
Return: pushed branch, commit SHA, check output, remaining risks, and one exact
legal question only if legal judgement is the sole blocker.
```

The brief must be executable without private conversation history. Define each
technical term that can have more than one meaning. Include examples for data
shapes and edge cases.

No outside agent starts until the integration owner has checked the brief for
base commit, owned files, pinned inputs, sealed interfaces, exact commands and
non-overlapping parallel work.

A drafted brief is a review object, not build authority. While it is drafted,
the roadmap keeps its branch, base commit and worker owner empty. The draft can
name proposed values inside the brief. When the brief is checked, the
integration owner refreshes the base commit and copies the final branch and
owner into the roadmap. The admin page then changes its copied prompt from a
brief-review prompt to an implementation prompt.

An acceptance command describes the proof the implementation branch must make.
It can name a script, fixture or test that the branch is required to create.
The command need not pass before implementation. It must run from the repository
root after the branch creates every owned output.

## Branch and integration protocol

1. The integration owner records the exact base commit.
2. The worker creates the named branch from that commit.
3. The worker changes only owned files and updates affected core documents.
4. The worker runs every acceptance command and pushes the branch.
5. The integration owner fetches the branch and reviews the complete diff.
6. The integration owner runs the checks independently.
7. The integration owner requests changes on the same branch, or integrates it.
8. The integration owner records the integrated commit and updates the plan.

Do not accept “tests pass” without the command and output. Do not accept a
summary in place of a branch. Do not merge a branch with unexplained generated
files, credentials, network-dependent tests, or unrelated changes.

## Agent coordination through Git

Git holds durable work and review. Use a pull-request description or a file in
the branch only when the content belongs with the code. Do not add chat logs to
the repository.

One app can implement a branch while another app reviews it. The review must
cite the base commit and inspected head commit. The integration owner resolves
conflicts and owns the final combined checks.

## Review levels

Routine review checks the brief, tests, types, build, security, and unintended
changes.

Adversarial review is required before locking or activating:

- a module boundary or shared contract;
- identity, evidence, correction, or revision semantics;
- a database schema or destructive migration;
- natural-language query semantics;
- authentication or enterprise data handling;
- an external release or production cutover.

An adversarial reviewer tries to disprove readiness. The author must respond to
each finding with a fix, evidence that it is already handled, or an explicit
accepted risk.

### Independent completion checks for high-consequence work

A high-consequence task is a task that controls a shared contract, generates
the work list for other tasks, consumes an external package, controls security
or release, activates production, or unlocks more than one programme branch.
Before that task's output can activate or unlock dependent work, a fail-closed
completion check must exist outside the implementation task's write authority.
The checked brief must name:

- the task that owns the completion check;
- the exact validator or behavioural test;
- at least one invalid fixture that the check rejects.

The check owner must be an earlier contract task or a separate verification
task. The separate verification task can follow implementation when it must
inspect the completed output. In that case, implementation can complete, but
its output cannot activate, serve data, or unlock consumers before verification
passes. The implementation task must not define or weaken the rule used to
certify its own output. A central integration task can own a small verifier
slice when its brief fixes that slice and a later independent review tests it.

This rule does not apply to an ordinary implementation leaf. Such a leaf can
own its behavioural tests. This keeps routine test-driven development simple
and reserves independent proof for decisions that can affect several modules,
security, external data, or a release.

Unless a governing brief states a stricter structural-closeout rule, no gate,
activation, or release may pass while any critical or high finding remains
open. Medium and low findings may remain only when the closeout record names
the severity, reason, bounded effect, owner, and review date. The programme
plan-lock record is the stricter exception for roadmap foundation lock. W2R
remains the later shared-contract structural gate for its own wave. It does
not review or lock the roadmap foundation.

## Required checks

- Tests use recorded fixtures and make no network calls when `CI=true`.
- The test harness actively denies unapproved network access. Missing
  credentials alone are not proof of an offline test.
- Positions into admitted source text use UTF-8 byte offsets.
- Model calls are injected, recorded, and replayable.
- A dry run reports the proposed model-call count before a paid run.
- Every API that reads private data or writes state has explicit authentication
  and authorisation.
- Every fact can link to exact evidence and keep correction history across a
  re-extraction.
- Build and test receipts name the exact command.

## Documentation rule

Change the relevant core document in the same branch when the branch changes a
product rule, accepted decision, architecture fact, operating rule, or rejected
approach. Do not state progress that the repository cannot prove.
