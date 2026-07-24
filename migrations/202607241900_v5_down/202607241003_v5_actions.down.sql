-- Down for 202607241003_v5_actions.sql (WP-V5-010). Drops only objects/columns
-- that migration created (incl. the open_world sentinel row). Apply AFTER the
-- 1004–1006 downs. Never auto-applied — see README.md in this directory.
alter table positions drop column if exists action_id;
alter table positions drop column if exists produced_by_run_id;
alter table positions drop column if exists lineage_key;
alter table positions drop column if exists row_version;
alter table postures drop column if exists action_id;
alter table postures drop column if exists produced_by_run_id;
alter table postures drop column if exists lineage_key;
alter table postures drop column if exists row_version;
drop table if exists open_world_candidates;
drop table if exists action_type_history;
drop table if exists action_links;
drop table if exists action_participants;
drop table if exists actions;
delete from action_types where key = 'open_world' and added_in_version = 'v5-schema';
