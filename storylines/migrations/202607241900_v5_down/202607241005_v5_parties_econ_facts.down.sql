-- Down for 202607241005_v5_parties_econ_facts.sql (WP-V5-010). Drops only
-- tables that migration created. Apply AFTER the 1006 down. Never
-- auto-applied — see README.md in this directory.
drop table if exists gold_fixtures;
drop table if exists edit_overlays;
drop table if exists comparability;
drop table if exists deal_facts;
drop table if exists consideration_packages;
drop table if exists party_relationships;
