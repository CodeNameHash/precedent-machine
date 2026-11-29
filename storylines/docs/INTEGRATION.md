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
lockfile. Those belong to the host. Imports reach it as `@storylines/*`.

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

Five standalone routes collided with host routes (`/`, `/query`,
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
   agreement database, for deal identity, through the host's variables.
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
   class names and `--mtx-*` variables, which collide with nothing in the
   host, and load app-wide.
7. **No second font source.** The host self-hosts every face
   (`styles/mtx-fonts.css`, `styles/pw-fonts.css`). This module's own
   `mtx-fonts.css` and its Google Fonts import are gone.
8. **Host Tailwind vocabulary.** The older Tailwind-styled components used a
   second token set (`foreground`, `muted-foreground`, `brand`, `font-body`).
   Three of those names mean something else in the host theme. They are
   rewritten to the host's (`ink`, `inkLight`, `accent`, `font-ui`).

## Environment variables for a deployment

| Variable | Needed for |
| --- | --- |
| `STORYLINES_SUPABASE_URL`, `STORYLINES_SUPABASE_SERVICE_ROLE_KEY` | every Sale Process page that reads its database |
| `STORYLINES_SUPABASE_DB_PASSWORD` or `STORYLINES_SUPABASE_DB_URL` | the older chronology reviewer and corrections path, and migrations |
| `STORYLINES_ANALYSIS_JOB_SUPABASE_*`, `STORYLINES_REVIEW_SUPABASE_*`, the `STORYLINES_*_ENABLED` switches, the reviewer credential variables | unchanged from the standalone deployment |
| `CRON_SECRET` | already set for the host; now also required by the Sale Process cron |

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
npm run storylines:validate   # the Sale Process programme registers
```

Sale Process tests and scripts run with `storylines/` as the working
directory, as they did when it was a repository root.

## Prepared artefacts and where a build can run

Each prepared artefact under `server-data/` (company profiles, process
summaries, search inputs) records the hash of every `lib/` file it was
compiled from, and the server re-checks those hashes when it reads the
artefact. Any change under `storylines/lib` makes the committed artefacts
stale, and a stale artefact is refused at request time. So `npm run build`
first runs `scripts/compile-for-build.cjs`, as the standalone build did.

Two of the three compilers read a private reading package that is installed on
the owner's machine and is not in the repository. On a clean clone they cannot
run. `compile-for-build.cjs` reports that and lets the build continue; the
pages that need those two artefacts then refuse them. This integration changed
`lib/` files, so until a build runs where the private package is installed,
company profiles and prepared search inputs are stale. Process summaries were
recompiled here and are current.

## Open, for the owner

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
8. **Tests in CI.** `npm run storylines:test` is not a CI step. On a clean
   clone about a hundred of its tests fail for want of the same private
   package and local extraction runs, in the standalone repository as much as
   here. The host's `test:active` does run `tests/sale-process-integration.test.js`.
