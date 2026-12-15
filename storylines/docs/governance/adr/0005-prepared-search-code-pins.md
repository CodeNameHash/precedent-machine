# ADR 0005: Pin prepared search to the code it loads (proposed)

Status: proposed, pending owner confirmation (TASK-POOL P2). Not implemented.

## Context

`server-data/prepared-search-inputs/index.json` is a committed cache of each
installed deal's search input. `lib/server/prepared-search-inputs.js`
accepts it only if `requiredCodeFiles()` (every file under `lib/` plus every
`server-data/*.json`, 880 files at base) has exactly the recorded SHA-256
values. Any added, deleted or edited file anywhere in `lib/` therefore makes
every entry refuse, and search falls back to building the runtime from the
reading packages. At base the cache loads for all 12 deals; after this
branch's first `lib/` change it loads for none.

The fallback needs the private packages for Inphi
(`INPHI_PRIVATE_PACKAGE_UNAVAILABLE` here), and `pnpm build` cannot recompile
without them. So an unrelated `lib/` edit couples to a cache rebuild that only
a machine with the private packages can do. The Process summary cache
(`server-data/prepared-process-summaries/index.json`) already uses the
narrower rule: it pins the 259 modules it actually loads
(`loadedCodeFiles()`).

## Options

1. Keep the whole-`lib/` pin. Maximum conservatism; every `lib/` change needs
   a private rebuild.
2. Pin the modules loaded while compiling search (as Process does) plus the
   `server-data/*.json` inputs. A change to code search does not load no
   longer invalidates it; a change to code it does load still does.
3. Pin a declared list of search modules. Easier to read, but a missed
   dependency would let changed code reuse a stale cache.

Recommended: 2. It is the rule the repository already trusts for Process.

## Why it is not done here

It changes when a cached search result may be served, which is a
cache-validity and evidence-integrity rule, and it would require recompiling
the committed index. Both need the owner and an adversarial review.
