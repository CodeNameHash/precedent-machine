# W1 scope and interface demo

Status: candidate prepared, Ben review pending.

This review covers scope and interface only. All deal facts and evidence in the
prototypes are fixture data. No item is admitted corpus evidence.

## Open locally

- Overview shell: `http://127.0.0.1:4173/metsera-pfizer-overview-preview.html`
- Workflow prototype: `http://127.0.0.1:4174/admin/prototype/deal-workflows?view=documents&variant=A`
- Programme roadmap: `http://127.0.0.1:4174/admin/programme`

The workflow prototype has four views: `documents`, `sale-process`,
`deal-terms`, and `pending`. Each view has three layout variants selected with
`variant=A`, `variant=B`, or `variant=C`. The bottom switcher also uses the left
and right arrow keys when focus is not in a text field.

## Approval package

The candidate and all required case identifiers are in
`docs/reports/w1-worked-examples.json`. The separate approval record is
`docs/reports/w1-approval-gate.json`. It remains pending. Tests and AI
evaluations cannot change a Ben disposition.

The required review paths are:

1. Shell, masthead and Overview hierarchy.
2. Attention facts and module summaries.
3. Module navigation and full Deal Terms entry.
4. Source-text-first Sale Process reader.
5. Evidence opening and owner correction handoff.
6. Documents and amendment chain.
7. Signed-but-not-closed status tracker.

## Verification

Run:

```sh
pnpm validate:programme
pnpm exec eslint pages/admin/programme.js pages/admin/prototype/deal-workflows.js
pnpm typecheck
```

W1 does not close until the approval record binds the exact candidate manifest
and every required case has a Ben disposition.
