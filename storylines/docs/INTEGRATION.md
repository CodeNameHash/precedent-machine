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
4. **The standalone repository.** Nothing here changes it. Until it is
   retired, later commits there are brought in with
   `git subtree pull --prefix=storylines`.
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
