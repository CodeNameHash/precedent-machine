# WP0 — Repo scaffold and PM handshake

## Goal

Stand up a new repository `deal-storylines` alongside `precedent-machine`. Prove the `deal_id` handshake against PM before writing any extractor code.

## Deliverables

1. New GitHub repo `CodeNameHash/deal-storylines`.
2. Next.js Pages Router app (mirror PM's stack to reduce cognitive load).
3. Supabase project (separate from PM's for now, same org).
4. `.env.local.template` with:
   - `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` (Storylines project)
   - `PM_SUPABASE_URL` / `PM_SUPABASE_ANON_KEY` (read-only against PM)
   - `SEC_USER_AGENT` — required by SEC EDGAR; must include email
   - `OPENAI_API_KEY`
5. `scripts/pm-resolve-deal.js` — given a target name or CIK + announce date, resolves against PM's `deals` table and returns the canonical `deal_id`. If PM has no match, returns `null` (never mints locally).
6. CI: lint + unit tests + typecheck. PR template requires linking to a `WPn` file.

## Conventions

- **Every migration** goes in `migrations/YYYYMMDDHHMM_description.sql`, applied via `scripts/run-migration.js` (mirror PM).
- **Every extractor version** carries a semver tag stored in `_extractor_version` on rows it produces. Bumping the tag requires a re-extraction plan.
- **PRs must link the WP file they implement.** No unlinked PRs merge.

## PM handshake — the actual contract

Read-only cross-DB access. Steps:

1. `scripts/pm-resolve-deal.js --target "Redfin" --announce 2025-03-09`
2. Query PM `deals` table on `(ilike target, announce_date within ±30d)`.
3. Return `{deal_id, acquirer, target, sector, announce_date}` on match.
4. On no match, return `null` and log to `pm_resolution_misses` table locally.
5. **Never** create a `deal_id` locally. `deals_local` stores foreign `deal_id`s only.

Follow-up: on cron (hourly), scan `pm_resolution_misses` and retry — PM may catch up.

## `deals_local` table (WP0-owned)

```sql
create table deals_local (
  deal_id text primary key,                    -- FK to PM.deals.id, no ref
  pm_last_synced_at timestamptz,
  pm_target text,
  pm_acquirer text,
  pm_sector text,
  pm_announce_date date,
  storylines_status text default 'pending',    -- pending|extracting|ready|failed
  storylines_last_run_at timestamptz,
  created_at timestamptz default now()
);

create table pm_resolution_misses (
  id uuid primary key default gen_random_uuid(),
  target_hint text,
  cik text,
  announce_date_hint date,
  first_seen_at timestamptz default now(),
  last_retry_at timestamptz,
  resolved_deal_id text
);

create table deal_id_aliases (
  canonical_deal_id text not null,             -- current PM id
  alias_deal_id text not null,                 -- prior id
  source text default 'pm',
  resolved_at timestamptz default now(),
  primary key (alias_deal_id)
);
```

Rationale: PM may re-mint `deal_id` (v3 defect #22). `deal_id_aliases` lets us resolve stale references without losing history.

## Verify

- [ ] `npm test` passes.
- [ ] `scripts/pm-resolve-deal.js --target "Redfin" --announce 2025-03-09` returns a real PM `deal_id`.
- [ ] `scripts/pm-resolve-deal.js --target "NoSuchCompany" --announce 2020-01-01` returns `null` and logs to `pm_resolution_misses`.
- [ ] Cron job configured to retry misses hourly (Vercel cron or Supabase edge function).
- [ ] PR linked back to this file.

## Exit criteria

Codex can call `resolveDeal(name, date) → deal_id` from any script or route in the repo. No local `deal_id` minting exists anywhere. `deals_local` is the *only* table with `deal_id` as PK.
