-- Down for 202607241002_v5_lineage.sql (WP-V5-010). Drops only objects/columns
-- that migration created and the backfilled-lineage rows it minted. Apply
-- AFTER 1003–1006 downs, BEFORE the 1001 down. Never auto-applied — see
-- README.md in this directory.
alter table events drop column if exists produced_by_run_id;
alter table events drop column if exists chain_exception;
alter table filing_versions drop column if exists normalized_text_hash;
alter table filing_versions drop column if exists normalizer_version;
drop trigger if exists v5_l2_revisions_append_only on l2_revisions;
drop table if exists l2_revisions;
drop function if exists v5_l2_revisions_append_only();
drop table if exists releases;
delete from pipeline_runs where notes = 'backfilled-lineage';
drop table if exists pipeline_runs;
