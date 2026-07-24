-- Down for 202607241001_v5_registries.sql (WP-V5-010). Drops only objects
-- that migration created. Apply AFTER 1002–1006 downs (they reference these
-- tables via FKs). Never auto-applied — see README.md in this directory.
drop table if exists stat_registry;
drop table if exists stat_families;
drop table if exists concept_versions;
drop table if exists concepts;
drop table if exists boundary_rules;
drop table if exists attribute_registry;
drop table if exists attribute_dimensions;
drop table if exists link_types;
drop table if exists action_types;
drop table if exists vocab_versions;
