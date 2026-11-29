# Deal Storylines handoff

Date: 28 October 2026

This document supersedes `CURRENT-HANDOFF-2026-10-27.txt` for the deployed
Inphi reader. The older file remains the detailed record of generation and
source-review work.

## Current result

Stage 4 is complete for the private Inphi / Marvell reader.

- Branch: `codex/baseline-audit-20260903`
- Deployed code commit: `8b276a16391061d465469645619f4cd5467b138a`
- Vercel deployment: `dpl_G6U1b5gvYKvPfD5AEm6Fh1ahxzp7`
- Deployment state: Ready
- Production: unchanged
- Access: private Vercel preview with HTTP Basic authentication

Stable review URL:

<https://deal-storylines-inphi-review.vercel.app/storylines/deals/abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df?selection_kind=COMBINED_READING&registration_key=inphi-reviewed-connected-20261027&reading_revision=f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b&view=timeline>

The reader serves 106 events and 76 source passages. Timeline, Board,
Proposals, Process, Documents, Advisers, Background, and literal Search are
available. The saved detail package is immutable and checked before use.

## Saved identities

- Transaction: `abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df`
- Registration key: `inphi-reviewed-connected-20261027`
- Registration: `registered-combined-reading:aeb342dbdf45ad64349c802dc9c19b909de93aba569769f89dcbde0457586520`
- Reading revision: `f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b`
- Preview: `combined-lawyer-reading-preview:18753555596ae16c13665a290e84cadde03a2976eca8cb6f15dce5d83f0b1ca4`
- Search index: `combined-search-index:052a2caf032dab1bcba4311675023a21d096fd4d554e692eb2cc228b5a2fb231`
- Private install: `inphi-reviewed-connected-private-install:52cf148f6034678e3e9e260792153fe958b5721c89f618382ab90e6ca3957596`

The deployable package is in
`server-data/inphi-reviewed-connected-private-20261028-v1`. Its
`install-receipt.json` records the expected hashes. The corresponding local
source package remains in `.extract-runs`. Do not regenerate or replace either
package unless a new reading revision is intentional.

## Work completed in the final deployment pass

The private reader initially worked only through the local development server.
The final pass made the same fixed package work in Vercel preview deployments.

1. The deploy verifier now resolves the repository root from the running
   process. This avoids the changed module path created by the Vercel build.
2. The Vercel server bundle explicitly includes the private Inphi package.
3. Browser-side selected-review validation no longer imports server-only code.
4. Prototype navigation build errors are fixed.
5. Demand, notes, and search requests now select the runtime from the exact
   reading registration. They no longer fall back to the Metsera runtime.
6. Saved Background paragraphs now carry the selected reading revision. This
   makes their existing extraction detail available after the final display
   ordering was saved.

The relevant commits are:

- `16d7b49` Complete Stage 4 deal storyline reader
- `11877a1` Fix prototype navigation build errors
- `7a63348` Keep selected review validation browser safe
- `8251af1` Fix Vercel reader package path
- `8b276a1` Route Inphi saved detail APIs

## Main code paths

- `lib/server/registered-inphi-reviewed-connected-reading.js`: fixed
  registration and package locations.
- `lib/server/inphi-reviewed-connected-private-runtime.js`: reading and search
  runtime construction.
- `lib/server/inphi-reviewed-connected-deploy-package.js`: deployed-package
  integrity checks.
- `lib/server/registered-combined-reading-page.js`: exact page runtime routing.
- `lib/server/registered-combined-reading-api.js`: saved detail and note API
  routing.
- `lib/server/registered-combined-reading-search-api.js`: saved search API
  routing.
- `lib/server/lawyer-reading-prepared-detail.js`: saved detail revision binding.
- `next.config.js`: Vercel file tracing for the private package.
- `tests/inphi-reviewed-connected-deploy-package.test.js`: end-to-end preview
  package, Documents, Background, and Search checks.

## Verification evidence

The final focused run passed 45 of 45 tests. It covered the deployed package,
page route, Documents demand, source demand, Background detail, literal Search,
authentication boundaries, wrong selectors, and existing registered readers.

Run the same checks with:

```sh
node --test tests/inphi-reviewed-connected-deploy-package.test.js \
  tests/registered-combined-reading-route.test.js \
  tests/registered-combined-reading-search.test.js
pnpm exec tsc --noEmit
git diff --check
```

Vercel built the deployed commit successfully. The stable URL returns `401`
without credentials and supplies the expected Basic authentication challenge.
That is the intended private-access result. Authenticated mobile requests had
returned `200` before the final detail fix. The full authenticated interaction
must be checked in the reviewer's browser because the encrypted reviewer
credential is not available to command-line verification.

## Known constraints

- This is a preview deployment. The production environment still rejects this
  explicit private reading.
- Vercel preview authentication must remain configured. Embedded mobile
  browsers can forget Basic authentication. The session can also expire in
  Safari.
- Hosted comments are unavailable unless
  `STORYLINES_REGISTERED_READING_NOTES_STORE=supabase` is configured. This does
  not affect reading, Documents, Background, or Search.
- Meaning-based search is not enabled for this fixed reader. Literal search is
  available.
- `fact_acceptance` remains false. `human_review` remains `NOT_REVIEWED`. The
  independent agent source review is evidence, not human acceptance.
- The 2,400 visible-word figure was an indicative target, not an acceptance
  gate.
- Do not add new deals until Ben supplies the list.

## Next action

Open the stable URL in an authenticated browser. Check Documents, then open one
Background passage and inspect its linked events and extracted records. Check a
literal Search for `Marvell`. If all three work, no further Stage 4 action is
required.

If one fails, inspect Vercel logs for these paths:

- `/api/storylines/registered-combined-reading-demand`
- `/api/storylines/registered-combined-reading-search`

Do not change the saved reading, its registration, or its hashes to repair a
serving problem. Repair the serving route and add a regression test.
