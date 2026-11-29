# WP-V5-010 rollback series (down migrations)

One down file per up migration in `migrations/202607241001–1006_v5_*.sql`.

These files live in a subdirectory ON PURPOSE: `scripts/run-migration.js`
applies every `*.sql` directly inside `migrations/` in sorted order, so a down
file named `migrations/*.sql` would be auto-applied right after the ups and
destroy the schema. `fs.readdirSync` does not recurse, so this directory is
invisible to the runner.

To roll back, apply manually (integration owner only), in REVERSE numeric
order (1006 → 1001), e.g.:

    psql "$SUPABASE_DB_URL" -f migrations/202607241900_v5_down/202607241006_v5_serving.down.sql

then delete the corresponding rows from `schema_migrations`.

Each down file drops ONLY objects its up migration created (tables, indexes,
columns added to pre-existing tables). Down 1002 also deletes the
`backfilled-lineage` pipeline_runs rows it minted. Data in dropped tables is
lost — these are schema rollbacks, not point-in-time restores.
