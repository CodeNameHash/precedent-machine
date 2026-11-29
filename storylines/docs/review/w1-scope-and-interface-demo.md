# W1 scope and interface demo

Status: candidate prepared, Ben review pending.

This review covers scope and interface only. All deal facts and evidence in the
prototypes are fixture data. No item is admitted corpus evidence.

## Open locally

- Overview shell: `http://127.0.0.1:4174/prototypes/metsera-pfizer-overview-preview.html`
- Workflow prototype: `http://127.0.0.1:4174/admin/prototype/deal-workflows?view=documents&variant=A`
- Programme roadmap: `http://127.0.0.1:4174/admin/programme`

The workflow prototype has eight views: `documents`, `sale-process`,
`deal-terms`, `closing-status`, `opinions-projections`,
`management-interests`, `cross-deal`, and `access-boundary`. Variants answer
only two layout questions: Documents and the Sale Process reader. `variant=A`
is the approval candidate. `variant=B` and `variant=C` remain available only
for those two views. The switcher also uses the left and right arrow keys when
focus is not in a text field.

## Approval package

The candidate and all required case identifiers are in
`docs/reports/w1-worked-examples.json`. The separate approval record is
`docs/reports/w1-approval-gate.json`. It remains pending. Tests and AI
evaluations cannot change a Ben disposition.

The required review paths are:

1. Static shell, equal masthead, compact date line and Overview hierarchy.
2. Restrained governed attention facts, Details summaries, premia and exclusivity.
3. Documents, including the separate filing-amendment, instrument-amendment and duplicate-byte paths.
4. Sale Process, with source disclosure text first and a bounded fixture evidence drawer.
5. Deal Terms entry, module ownership and the mock correction handoff.
6. Closing Status, as a signed-not-closed historical fixture snapshot as at 30 September 2025. It is separate from the static shell's later completed state.
7. Opinions and Projections as a full owned destination.
8. Management and Interests as a full owned destination.
9. Cross-deal search and comparison, with source, module owner and typed-missing-state shape, but no live query.
10. Real internal sign-in and session boundary. The prototype has no fake sign-in or session. W3C owns its implementation.

## Verification

Run:

```sh
pnpm validate:programme
pnpm exec eslint pages/admin/programme.js pages/admin/prototype/deal-workflows.js
pnpm typecheck
NODE_OPTIONS='--require=./tests/helpers/ci-no-network-guard.cjs' node --test tests/w1-2-prototype.test.js
```

W1 does not close until the approval record binds the exact candidate manifest
and every required case has a Ben disposition.
