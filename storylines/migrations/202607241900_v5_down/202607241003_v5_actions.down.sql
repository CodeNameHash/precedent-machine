-- Down for 202607241003_v5_actions.sql (WP-V5-010). Drops only objects/columns
-- that migration created (incl. the open_world sentinel row). Apply AFTER the
-- 1004–1006 downs. Never auto-applied — see README.md in this directory.
alter table positions drop column if exists action_id;
alter table positions drop column if exists produced_by_run_id;
alter table positions drop column if exists lineage_key;
alter table positions drop column if exists row_version;
alter table positions drop column if exists stance;          -- F2
alter table positions drop column if exists value_struct;    -- F3
-- F4 restore: the v2 inline channel check (202607101400_v2_positions.sql),
-- re-added under its Postgres auto-assigned name with the v2 list verbatim.
alter table positions drop constraint if exists positions_channel_check;
alter table positions add constraint positions_channel_check
  check (channel is null or channel in
    ('call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release'));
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
