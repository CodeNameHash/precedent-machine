# Sale Process inside the Precedent Machine app

Deal Storylines was a separate application. Since 2026-11-29 it is the Sale
Process module of the Precedent Machine app: one web application, one login,
one masthead, one build. The two source-to-data pipelines and the two
databases stay separate. The decision is in `docs/core/DECISIONS.md` ("one
application; two data pipelines").

This document records how the two are joined, the rules that keep them joined,
and what is still open. Paths are from the repository root unless they start
with `lib/`, `docs/` or `tests/`, which are inside `storylines/`.

## Where things are

| Thing | Location |
| --- | --- |
| Sale Process library, components, committed data, scripts, migrations, tests, documents | `storylines/` (imported with its full history) |
| Sale Process pages | `pages/storylines/**` |
| Sale Process API routes | `pages/api/storylines/**` |
| Sale Process cron | `pages/api/cron/storylines-retry-pm-misses.js` |
| The product's sections, for every masthead | `lib/product-sections.js` |
| The shared masthead | `components/chrome/TopBar.jsx` |
| File-tracing rules for Sale Process routes | `storylines/next-file-tracing.js`, merged by `next.config.js` |
| The pinned shared-source-core release | `packages/shared-source-core` |

`storylines/` has no Next, Tailwind, PostCSS or Vercel configuration and no
lockfile. Those belong to the host. Its `package.json` remains: the module's
own scripts and tests read it, and nothing installs from it. Host route files
import the module by relative path; inside the module, `@/` is its root.

## Routes

Everything Sale Process serves is under one prefix.

| Standalone application | Here |
| --- | --- |
| `/storylines/**` | unchanged |
| `/api/storylines/**` | unchanged |
| `/admin/**` | `/storylines/admin/**` |
| `/api/admin/**` | `/api/storylines/admin/**` |
| `/`, `/deals/<id>`, `/deals/<id>/background`, `/classic/<id>`, `/query`, `/canon`, `/draft-background`, `/review-chronology` | `/storylines/legacy/<same path>` (`/` is `/storylines/legacy`) |
| `/api/corrections`, `/api/deal-objects`, `/api/draft-background`, `/api/draft-background-export`, `/api/event-history`, `/api/review-chronology`, `/api/review-docx`, `/api/storyline-feedback` | `/api/storylines/legacy/<same name>` |
| `/api/trust/report` | `/api/storylines/trust-report` |
| `/api/cron/retry-pm-misses` | `/api/cron/storylines-retry-pm-misses` |

Six standalone routes collided with host routes (`/`, `/query`,
`/deals/<id>`, `/admin/programme`, `/api/corrections`, `/api/trust/report`).
Rather than move only those, every older and admin route moved under the
prefix, so one rule covers login, styling scope and file tracing.

## The rules

1. **One prefix.** A Sale Process page is under `/storylines`; a Sale Process
   API route is under `/api/storylines`. `pages/_app.js` treats that prefix as
   the module boundary: it renders the shared masthead above the page and
   wraps it in `.sale-process`.
2. **One root resolver.** Sale Process code reads a great deal of committed
   data from disk. It finds its root only through `lib/root.js`. It must not
   call `process.cwd()` to locate a file: under the host server the working
   directory is the host repository, one level up. Four checks that refuse a
   dangerous directory still compare against `process.cwd()`; that is what
   they mean.
3. **Two databases, never crossed.** In this process the bare variables
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are the agreement database.
   Sale Process credentials come only from `lib/server/env.js`: the module's
   own `storylines/.env.local`, or the `STORYLINES_SUPABASE_*` variables when
   that file is absent. `lib/server/env.js` used to delete the bare variables
   from `process.env` on every call. In a shared process that would wipe the
   host's credentials, so it no longer reads or changes them at all.
   `lib/env.js` loads the module's `.env.local` under the `STORYLINES_` prefix
   for the same reason. `lib/pm.js` is the one place Sale Process reads the
   agreement database, through the host's variables and the host's
   service-role key (the standalone app could be given an anonymous key). It
   is used for deal identity, for a deal's value on the older deal view, and
   by the older canon tool's provision mode, which pages through the whole
   `provisions` table. "Agreement database" here means the host's original
   database (`SUPABASE_URL`), not its separate product database
   (`PRODUCT_SUPABASE_*`).
4. **One login gate.** Every Sale Process page and API route is behind the
   host session gate (`middleware.js`, `lib/auth/gate.js`). The cron route is
   under the gate's self-gated prefix, so it is its own gate; it now refuses
   when `CRON_SECRET` is unset, where the standalone handler let the request
   through.
5. **One section list.** `lib/product-sections.js` names the product's
   sections. `TopBar`, `PwBar` and the index page's masthead all render it.
   Deal Terms is Index and Compare; Sale Process is its own section.
6. **Scoped older styles.** `styles/globals.css` in this module was a global
   stylesheet with selectors such as `.wrap` and `.empty`. Every rule is now
   under `.sale-process`. The other stylesheets use only `.mtx-*` and `.brf*`
   class names and `--mtx-*` variables, and load app-wide. `tokens.css` also
   set `color-scheme` on the document root, which would have darkened native
   controls on every Deal Terms page for a dark system theme; that
   declaration now sits on `.sale-process`.
7. **No second font source.** The host self-hosts every face
   (`styles/mtx-fonts.css`, `styles/pw-fonts.css`). This module's own
   `mtx-fonts.css` and its Google Fonts import are gone.
8. **Host Tailwind vocabulary.** The older Tailwind-styled components used a
   second token set (`foreground`, `muted-foreground`, `brand`, `font-body`).
   Three of those names mean something else in the host theme. They are
   rewritten to the host's (`ink`, `inkLight`, `accent`, `font-ui`).

## Every Sale Process function carries the same few files

`next-file-tracing.js` ships `lib/root.js`, the query compiler
(`lib/query-nl`, `lib/query-ir`), the seed vocabularies, the rule pack and the
drafting norms with every Sale Process route. `lib/root.js` is the marker the
root resolver looks for, so a function without it would resolve paths against
the host root. The others are read through the root resolver, which Next's
file tracer cannot follow; as a standalone app they were found because the
code spelled out `process.cwd()`.

## Environment variables for a deployment

| Variable | Needed for |
| --- | --- |
| `STORYLINES_SUPABASE_URL`, `STORYLINES_SUPABASE_SERVICE_ROLE_KEY` | every Sale Process page that reads its database |
| `STORYLINES_SUPABASE_DB_PASSWORD` or `STORYLINES_SUPABASE_DB_URL` | the older chronology reviewer and corrections path, and migrations |
| `STORYLINES_ANALYSIS_JOB_SUPABASE_*`, `STORYLINES_REVIEW_SUPABASE_*`, the `STORYLINES_*_ENABLED` switches, the reviewer credential variables | unchanged from the standalone deployment |
| `CRON_SECRET` | already set for the host; now also required by the Sale Process cron |

Also for a deployment:

- **Node 22.** `package.json` now declares `engines.node >= 22`. The Supabase
  client the process side requires (2.110) needs it, and CI already runs 22.
  If the hosting project is pinned to an older Node, change it.
- **`PM_SUPABASE_*` is retired.** Nothing reads it.
- **The Analysed section** is still in the navy bar on the analysed pages and
  is not in the white mastheads, as before.

The standalone deployment set the Sale Process database as bare
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`. Those must be re-entered under
the `STORYLINES_` names. Until they are, pages that read that database fail
with a message naming the missing variables.

## Running it

From the repository root:

```text
npm run build                 # recompiles the prepared artefacts, then one build for both modules
npm run storylines:compile    # the recompile step on its own
npm run storylines:test       # the Sale Process active test groups
npm run storylines:validate   # the Sale Process programme registers (fails today: see Open, 9)
```

Sale Process tests and scripts run with `storylines/` as the working
directory, as they did when it was a repository root.

## Prepared artefacts and where a build can run

Each prepared artefact under `server-data/` (company profiles, process
summaries, search inputs) records the hash of every `lib/` file it was
compiled from, and the server re-checks those hashes when it reads the
artefact. Any change under `storylines/lib` makes the committed artefacts
stale. A stale artefact is not served: the loader returns nothing and the
page computes the same result live, more slowly. So `npm run build`
first runs `scripts/compile-for-build.cjs`, as the standalone build did.

Two of the three compilers read a private reading package that is installed on
the owner's machine and is not in the repository. On a clean clone they cannot
run. `compile-for-build.cjs` reports any step that could not run and never
stops the build, so a Sale Process artefact cannot block a Deal Terms deploy
(`STORYLINES_COMPILE_STRICT=1` makes it stop). This integration changed
`lib/` files, so until a build runs where the private package is installed,
company profiles and prepared search inputs are stale and computed live.
Process summaries were recompiled here and are current.

## Standalone branches

Step A1 of `ABSORPTION-PLAN.md`, checked 2026-12-15. `storylines/` was added
from `deal-storylines` `main` at `6d43566` (2026-11-11). Six standalone
branches had commits with no equivalent patch in that history (`git cherry
6d43566 <branch>`). `codex/old-preview-online-20260914` (4 commits) and
`codex/private-reader-20260914` (10) are prefixes of
`codex/private-reader-20261017` (58), so 63 distinct commits remain.

Method. For every commit, each line it added (four or more characters,
whitespace trimmed) was looked up in the same file on this branch, under
`storylines/` or the mapped page path in "Routes". The figure in each row is
added lines found over added lines checked, leaving out `.extract-runs/`
outputs, Vercel tracing and the two data packages named in their rows. The
private-reader work reached standalone `main` as one squashed commit,
`16d7b49` ("Complete Stage 4 deal storyline reader", 2026-10-28), which is in
this repository's history. Where a file falls short, the row names the later
commit that rewrote it, or says the squash itself reworked it.

Three things were missing and are added with this section:

- the saved-summary package, `storylines/server-data/saved-narrative/`,
  read by `/storylines/summary` in preview and development;
- the one-member comparison readiness package,
  `storylines/server-data/ordinary-analysis-comparison/`, read by
  `/storylines/compare` and `/api/storylines/analysis-comparison`, now traced
  as that whole directory in `next-file-tracing.js`;
- the access boundary for the older APIs under
  `pages/api/storylines/legacy/`: never in production, private uncached
  responses, same-origin writes, corrections and feedback attributed to the
  session subject, and the two model tools (`draft-background`,
  `review-chronology`) off unless `STORYLINES_LEGACY_PUBLIC_RESEARCH_ENABLED=1`.
  The standalone version used a second reviewer password; here the host
  session is the login (rule 4), read by `lib/auth/session-reviewer.js`. The
  retry cron now also refuses any method but GET.

Both packages load and verify under the current loaders; neither enables
anything in production.

| commit | branch | subject | verdict | evidence |
| --- | --- | --- | --- | --- |
| `785f5b4` | private-reader-20261017 | Preserve saved Deal Storylines preview for private online reading | present; tracing superseded | 148/176 added lines here (`storylines/lib/server/lawyer-reading-e739-archive.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `e227b4a` | private-reader-20261017 | Remove saved preview banner | present | 1/2 added lines here (`storylines/tests/lawyer-reading-e739-archive.test.js`), via `16d7b49` |
| `a2e6adf` | private-reader-20261017 | Set Corpus page title for saved preview | present | 8/8 added lines here (`storylines/lib/server/lawyer-reading-e739-archive.js`), via `16d7b49` |
| `39973bc` | private-reader-20261017 | Publish checked Metsera Pfizer private preview | present; tracing superseded | 90/95 added lines here (`storylines/lib/server/lawyer-reading-e739-archive.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `019f92c` | private-reader-20261017 | Deliver private Metsera reader and linked search | present; tracing superseded | 14724/15551 added lines here (`storylines/lib/storylines/automated-source-correction.js`), via `16d7b49`; `LawyerAdvisersView.js` rewritten later (`86512e2`), `LawyerEventBody.js` rewritten later (`4c74918`), `ProposalValueChart.js` rewritten later (`d19eae2`), `combined-reading-card-policy.js` rewritten later (`86512e2`), `run-active-tests.js` rewritten later (`2f585fc`). Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `30b1c74` | private-reader-20261017 | Report safe private reader failure codes | present | 17/19 added lines here (`storylines/lib/server/registered-combined-reading-page.js`), via `16d7b49`; `registered-combined-reading-page.js` rewritten later (`4c74918`) |
| `e681a5e` | private-reader-20261017 | Identify saved reader file and validation failures safely | present | 18/21 added lines here (`storylines/lib/server/lawyer-reading-preview.js`), via `16d7b49` |
| `e54378f` | private-reader-20261017 | Include exact private reader files in Vercel directory traversal | superseded | only `.vercelignore` tracing; replaced by `storylines/next-file-tracing.js` |
| `93b56ae` | private-reader-20261017 | Filter Board meetings by saved attendance fields | present | 91/96 added lines here (`storylines/components/storylines/LawyerReadingAccount.js`), via `16d7b49`; `LawyerReadingAccount.js` rewritten later (`4c74918`) |
| `289b51e` | private-reader-20261017 | Link related events in both directions and preserve reading history | present | 790/808 added lines here (`storylines/components/storylines/LawyerReadingAccount.js`), via `16d7b49` |
| `ede458c` | private-reader-20261017 | Add source-checked Board topics and document and adviser detail | present; tracing superseded | 1006/1027 added lines here (`storylines/lib/server/combined-board-topics.js`), via `16d7b49`; `LawyerReadingAccount.js` rewritten later (`4c74918`). Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `c4bd912` | private-reader-20261017 | Group document histories by checked parties and complete process participation | present; tracing superseded | 890/1305 added lines here (`storylines/lib/server/combined-process-participants.js`), via `16d7b49`; `LawyerDocumentsView.js` rewritten later (`6d43566`), `lawyer-advisers-view.test.js` rewritten later (`86512e2`), `lawyer-documents-view.test.js` rewritten later (`2f585fc`). Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `023a02f` | private-reader-20261017 | Complete typed value and attendance searches with checked answer reuse | present | 718/736 added lines here (`storylines/lib/server/combined-search.js`), via `16d7b49` |
| `8bdd62b` | private-reader-20261017 | Add source-checked final Board assessment with exact evidence links | present | 129/166 added lines here (`storylines/server-data/metsera-checked-search-supplements.json`), via `16d7b49`; `checked-search-supplements.js` reworked within `16d7b49` |
| `edd0b4f` | private-reader-20261017 | Add source-checked negative unknown and no-match search answers | present | 367/375 added lines here (`storylines/server-data/metsera-checked-search-questions.json`), via `16d7b49`; `registered-combined-meaning-answer.js` reworked within `16d7b49` |
| `6b6ca91` | private-reader-20261017 | Keep fact filters while searching original Background text | present | 28/29 added lines here (`storylines/components/storylines/CombinedReadingSearch.js`), via `16d7b49` |
| `d1a49d4` | private-reader-20261017 | Clear recovered Background search errors | present | 6/6 added lines here (`storylines/components/storylines/CombinedReadingSearch.js`), via `16d7b49` |
| `aef5c82` | private-reader-20261017 | Add SecureWorks private reader with scoped proposal prices | present; tracing superseded | 323/371 added lines here (`storylines/lib/server/combined-reading-detail-correction.js`), via `16d7b49`; `LawyerProcessView.js` rewritten later (`4c74918`), `combined-reading-account-summary.js` reworked within `16d7b49`, `ordinary-reading-display-groups.js` reworked within `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `0ccbb05` | private-reader-20261017 | Enable source-bound SecureWorks search with unresolved reference warnings | present; tracing superseded | 95/114 added lines here (`storylines/lib/server/combined-reference-search-facts.js`), via `16d7b49`; `combined-reading-search.js` rewritten later (`5e3a43d`). Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `30996d0` | private-reader-20261017 | Include reviewed agreement exchanges in document history | present; tracing superseded | 15/17 added lines here (`storylines/lib/server/registered-combined-reading-runtime.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `7935803` | private-reader-20261017 | Correct obsolete reading notes with checked history replay | present; tracing superseded | 89/96 added lines here (`storylines/lib/server/combined-reading-limitation-review.js`), via `16d7b49`; `combined-reading-account-summary.js` reworked within `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `e9623c3` | private-reader-20261017 | Connect checked prior offers to private SecureWorks reader | present; tracing superseded | 208/214 added lines here (`storylines/lib/storylines/lawyer-proposal-comparison.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `0e34cbb` | private-reader-20261017 | Preserve checked correction history in private reader | present; one test superseded | 628/632 code lines present (`storylines/lib/server/combined-reference-correction-history.js`); its replay test read gitignored `.extract-runs/` and is superseded by `storylines/tests/combined-reference-correction-history.test.js`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `e7dc5be` | private-reader-20261017 | Enable private questions and persistent reviewer comments | present; tracing superseded | 2414/2424 added lines here (`storylines/lib/storylines/ordinary-analysis-semantic-search.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `14d61b2` | private-reader-20261017 | Restore event-card focus when closing direct-linked detail | present | 10/12 added lines here (`storylines/components/storylines/LawyerReadingAccount.js`), via `16d7b49` |
| `853665e` | private-reader-20261017 | Label source-only question findings separately from extracted facts | present | 14/14 added lines here (`storylines/components/storylines/CombinedQuestion.js`), via `16d7b49` |
| `4d739f9` | private-reader-20261017 | Record private reader activation and bounded verification | present | 90/90 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `d702bb5` | private-reader-20261017 | Improve reader navigation, document layout and verified load performance | present | 1207/1822 added lines here (`storylines/components/storylines/LawyerProcessView.js`), via `16d7b49`; `LawyerEventBody.js` rewritten later (`4c74918`), `useLawyerReadingDemand.js` rewritten later (`177721b`), `registered-combined-reading-runtime.js` rewritten later (`2f585fc`), `lawyer-documents-view.test.js` rewritten later (`2f585fc`), `lawyer-event-body.test.js` rewritten later (`4c74918`), `lawyer-process-view.test.js` rewritten later (`86512e2`) |
| `365013a` | private-reader-20261017 | Prepare verified private reader packages before serving pages | present; tracing superseded | 333/357 added lines here (`storylines/lib/server/compiled-registered-reading.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `2c6b675` | private-reader-20261017 | Clarify process overview and compact proposal history | present | 65/224 added lines here (`storylines/components/storylines/LawyerProcessView.js`), via `16d7b49`; `LawyerProposalHistory.js` rewritten later (`4c74918`), `LawyerProposalHistory.module.css` rewritten later (`4c74918`), `lawyer-process-view.test.js` rewritten later (`86512e2`), `lawyer-proposal-history.test.js` rewritten later (`4c74918`) |
| `6b6a2e7` | private-reader-20261017 | Clarify source-bound Board summaries and retain checked search | present; tracing superseded | 484/513 added lines here (`storylines/lib/server/combined-summary-review-rebind.js`), via `16d7b49`; `combined-reading-search.js` rewritten later (`5e3a43d`), `scoped-deal-product-navigation.test.js` rewritten later (`4c74918`). Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `9954159` | private-reader-20261017 | Keep review validators statically traceable in private deployments | present | 141/145 added lines here (`storylines/lib/server/combined-calculation-associations.js`), via `16d7b49` |
| `3971fa5` | private-reader-20261017 | Constrain saved question selector to the mobile reading width | present | 11/11 added lines here (`storylines/components/storylines/CombinedReadingSearch.module.css`), via `16d7b49` |
| `2d62d0d` | private-reader-20261017 | Connect private deal entry and source-reported proposal premiums | present; tracing superseded | 184/216 added lines here (`storylines/lib/server/current-private-readings.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `666e717` | private-reader-20261017 | Retain checked counterproposals in private proposal history | present | 360/493 added lines here (`storylines/server-data/metsera-proposal-history-review.json`), via `16d7b49`; `LawyerProposalHistory.js` rewritten later (`4c74918`), `LawyerReadingAccount.js` rewritten later (`4c74918`), `lawyer-proposal-history.test.js` rewritten later (`4c74918`) |
| `7c1748d` | private-reader-20261017 | Link reported Board valuations to exact proposals in private reader | present; tracing superseded | 446/450 added lines here (`storylines/lib/server/combined-valuation-association-proof.js`), via `16d7b49`. Run outputs under `.extract-runs/` are gitignored on standalone `main`; Vercel tracing moved to `storylines/next-file-tracing.js` and the `server-data/completed-readings/` packages |
| `b49a0d9` | private-reader-20261017 | Record verified proposals and defined evaluation thresholds | present | 27/28 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `006e928` | private-reader-20261017 | Reconcile retained Inphi measurements without claiming review completion | present | 10/10 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `4cb244b` | private-reader-20261017 | Record corrected extraction tests and narrative support preparation | present | 27/30 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `c76de27` | private-reader-20261017 | Reuse completed reading detail batches across view changes | present | 59/64 added lines here (`storylines/components/storylines/useLawyerReadingDemand.js`), via `16d7b49`; `useLawyerReadingDemand.js` rewritten later (`177721b`) |
| `3c02d51` | private-reader-20261017 | Update private checklist with verified extraction and loading progress | present | 83/89 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `70d3f49` | private-reader-20261017 | Identify linked saved analyses without enabling held sources | present | 66/67 added lines here (`storylines/lib/client/saved-analysis-labels.js`), via `16d7b49` |
| `7175fa5` | private-reader-20261017 | Record verified intake integration and saved analysis labels | present | 14/14 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `aa0c4cd` | private-reader-20261017 | Add source-checked saved summary preview and clarify plan status | code present; data missing, ported | code 311/326 added lines present (`storylines/lib/server/compiled-saved-narrative.js`); the package files never reached standalone `main` and are added here under `storylines/server-data/saved-narrative/` |
| `4745834` | private-reader-20261017 | Expose verified comparison readiness without enabling cross-deal results | code present; data missing, ported | code 641/647 added lines present (`storylines/lib/server/ordinary-analysis-comparison-runtime.js`); the package files never reached standalone `main` and are added here under `storylines/server-data/ordinary-analysis-comparison/`, with tracing in `storylines/next-file-tracing.js` |
| `1b7c652` | private-reader-20261017 | Record verified private summary and comparison readiness delivery | present | 12/12 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `10ec3d7` | private-reader-20261017 | Improve checked reader details, party filters and mobile navigation | present | 515/654 added lines here (`storylines/lib/server/combined-proposal-recipient-presentation.js`), via `16d7b49`; `LawyerDocumentsView.js` rewritten later (`6d43566`), `registered-combined-reading-runtime.js` rewritten later (`2f585fc`), `lawyer-documents-view.test.js` rewritten later (`2f585fc`), `lawyer-process-view.test.js` rewritten later (`86512e2`) |
| `7b8b2fe` | private-reader-20261017 | Keep timeline concise with checked topics and price ordering | present | 405/443 added lines here (`storylines/lib/server/combined-board-topic-presentation.js`), via `16d7b49`; `lawyer-proposal-history.test.js` rewritten later (`4c74918`) |
| `84c82db` | private-reader-20261017 | Clarify proposal history, contingent milestones and meeting timing | present | 633/666 added lines here (`storylines/server-data/metsera-board-valuations-board-timing-review.json`), via `16d7b49`; `LawyerEventBody.js` rewritten later (`4c74918`), `LawyerReadingAccount.js` rewritten later (`4c74918`), `registered-combined-reading-runtime.js` rewritten later (`2f585fc`), `lawyer-proposal-history.test.js` rewritten later (`4c74918`) |
| `f811e74` | private-reader-20261017 | Clarify Board advice and add source-backed topic histories | present | 932/960 added lines here (`storylines/server-data/metsera-party2-cvr-efforts-history-review.json`), via `16d7b49`; `LawyerEventDetails.js` rewritten later (`177721b`) |
| `41f5c04` | private-reader-20261017 | Add checked prior-offer history and concise consideration cues | present | 523/551 added lines here (`storylines/lib/server/explicit-proposal-value-history.js`), via `16d7b49`; `LawyerEventDetails.js` rewritten later (`177721b`), `LawyerProposalHistory.js` rewritten later (`4c74918`), `combined-proposal-history-presentation.js` reworked within `16d7b49`, `registered-combined-reading-runtime.js` rewritten later (`2f585fc`) |
| `e72cf26` | private-reader-20261017 | Keep proposal conditions concise without losing source detail | present | 523/527 added lines here (`storylines/server-data/metsera-aug11-proposal-term-collapse-review.json`), via `16d7b49` |
| `6b9cf35` | private-reader-20261017 | Reveal exact linked records after detail loads | present | 109/112 added lines here (`storylines/components/storylines/LawyerReadingAccount.js`), via `16d7b49` |
| `76d4732` | private-reader-20261017 | Record released evaluation runs and current test findings | present | 48/58 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `f09fa0c` | private-reader-20261017 | Show resumed testing in online checklist status | present | 8/11 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `64e3723` | private-reader-20261017 | Update retained pilot selection and review evidence | present | 67/67 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `bf34373` | private-reader-20261017 | Update private checklist with pilot source review findings | present | 33/36 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `31bcb81` | private-reader-20261017 | Expose current review findings in checklist status | present | 8/9 added lines here (`storylines/docs/core/PLAN.md`), via `16d7b49` |
| `852e4f7` | wp6-polish | WP6 polish WIP: editorial chart, unit-guarded prices, parties matrix, coverage merge | superseded | merged as PR #12 (`726583c`), then replaced by `618fc83` and later deal-page work; recorded in `storylines/docs/core/CODEBASE-GUIDE.md` "Preserved branch decisions" |
| `4e11369` | wp6-polish | WP6 polish: v0.3.0 structured pricing, CVR decomposition rule, editorial chart fixes | superseded | merged as PR #12 (`726583c`), then replaced by `618fc83` and later deal-page work; recorded in `storylines/docs/core/CODEBASE-GUIDE.md` "Preserved branch decisions" |
| `0bfafc7` | wp6-redesign | WP6 redesign: SVG process timeline, tabbed deal page, AI overviews, Corpus styling | superseded | merged as PR #8 (`25c7cfc`), then replaced by `726583c` and `618fc83`; recorded in `storylines/docs/core/CODEBASE-GUIDE.md`. `ProcessChart.js` survives at `storylines/components/ProcessChart.js` |
| `0b6f1a1` | wp6-redesign | WP6 v2: two-chart process view (per-bidder price lines + tab-driven event strip + brush), affiliation roll-up, per-advisor conflict coverage, two-column parties | superseded | merged as PR #8 (`25c7cfc`), then replaced by `726583c` and `618fc83`; recorded in `storylines/docs/core/CODEBASE-GUIDE.md`. `ProcessChart.js` survives at `storylines/components/ProcessChart.js` |
| `843a70b` | readiness-fixes-20261028 | Improve Inphi reader views and close legacy API access gaps | missing, ported (access controls); superseded (reader, CI) | Reader views and `inphi-reader-presentation-review.json` replaced by the Inphi reader rebuild `0c40952`, `c09d5a6`, `74a995a` (`storylines/server-data/inphi-compiled-reader-20261031/`). CI changes replaced by the host `.github/workflows/ci.yml`. Retry cron fail-closed already at `pages/api/cron/storylines-retry-pm-misses.js`; its GET-only check and the legacy API boundary were missing and are ported here: `storylines/lib/server/legacy-review-route.js`, `lib/auth/session-reviewer.js` reworked within `16d7b49`, `storylines/tests/legacy-review-route.test.js` reworked within `16d7b49` |

## Open, for the owner

The steps that close these, sized for delegation, are in
`docs/ABSORPTION-PLAN.md`.

1. **Two logins.** A Sale Process reviewer page still asks for its own
   reviewer credentials (HTTP Basic, `lib/server/phase1b-review-route.js`)
   after the host login. The host has one shared login plus a reviewer
   preference cookie; Sale Process attributes review work to a named,
   authenticated reviewer. Making a host session satisfy the Sale Process
   check means choosing one identity model for both. That is a decision about
   who is recorded as having reviewed what, so it was not made here.
2. **Where the application is built.** Deal Terms deploys from git. The
   standalone Sale Process deployment was uploaded from the owner's machine,
   where the private reading package and the local extraction runs exist
   (`.vercelignore` re-admits the hosted ones). A git build of the merged
   application serves Sale Process without the two artefacts described above.
   Either the merged application is also uploaded from that machine, or the
   private package moves somewhere a git build can read it.
3. **External readers.** Anything that fetched the standalone deployment's
   routes without a host session now gets a redirect or a 401. The standalone
   deployment is untouched and keeps serving them until it is retired.
4. **The standalone repository.** Frozen on 2026-12-15
   (deal-storylines#26 puts a banner in its README). Nothing committed there
   after that date is pulled here; its last change, #25, arrived as #499.
   Every earlier branch has a verdict under "Standalone branches". What is
   left is for the owner: archive it in GitHub (Settings, General, Danger
   Zone, "Archive this repository").
5. **One deal page.** The two modules share a masthead and a section list.
   They do not yet share a deal page: a deal's agreement review and its sale
   process are separate pages, and Sale Process still renders Deal Terms
   through its own release-contract pages (`/storylines/terms`).
6. **Design.** Sale Process pages sit under the host masthead but keep their
   own palette inside the page (`styles/tokens.css`, the older Corpus blue
   and rounded corners). The host has moved to the Paul, Weiss system. Moving
   Sale Process onto it touches every one of its stylesheets and the token
   parity test.
7. **Database merge.** Not done and not proposed. It is a production data
   migration.
8. **Tests in CI.** `npm run storylines:test` is not a CI step yet. It now
   passes on a clean clone (not as root: one worker test checks file
   permissions that root ignores). 110 tests in 42 files skip there, each
   naming the local run under `.extract-runs/` or the private reading package
   it needs (`storylines/tests/helpers/local-artefacts.js`); on the owner's
   machine they run. Six end-to-end package-bound tests take from two minutes
   to over an hour each. Whether CI runs the suite, and with or without those
   six, is Ben's call (ABSORPTION-PLAN E4). The host's `test:active` does run
   `tests/sale-process-integration.test.js`.
9. **The programme-register validator fails.** `npm run storylines:validate`
   now accepts the recorded inventory's `derived_by` key and stops at the
   next error: every recorded W0A route row uses the field names of
   `docs/reports/w0a-route-inventory.schema.json`, and the validator expects
   others (ABSORPTION-PLAN E3a). The validator and the
   W0A close-out verifier compare against records taken at the audit commit,
   so they still name the standalone route paths, deliberately.
10. **Page furniture under the shared masthead.** The masthead is rendered
   above each Sale Process page and scrolls away. Three fixed elements were
   positioned for a page that started at the top of the window and now sit
   over it: the programme page's left rail, and the timeline and deal-page
   side panels when open.
