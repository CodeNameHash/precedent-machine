-- Down for 202607241006_v5_serving.sql (WP-V5-010). Drops only tables that
-- migration created. Apply FIRST when rolling back the v5 series. Never
-- auto-applied — see README.md in this directory.
drop table if exists deal_summaries;
drop table if exists coverage_index;
drop table if exists agg_stats;
drop table if exists cluster_id_map;
drop table if exists phrase_index;
