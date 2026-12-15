-- Down for 202607241004_v5_tracks_phases.sql (WP-V5-010). Drops only
-- objects/columns that migration created (incl. the deferred FKs it added to
-- actions/action_links). Apply AFTER the 1005–1006 downs. Never auto-applied —
-- see README.md in this directory.
alter table actions drop column if exists track_id;
do $$ begin
  alter table action_links drop constraint if exists v5_action_links_to_track_fk;
exception when undefined_table then null;
end $$;
drop table if exists deal_phases;
drop table if exists track_phases;
drop table if exists tracks;
