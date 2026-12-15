-- Widen concepts.status to admit 'active_amended' — the signed seed dialect
-- (db/seeds/vocab/concepts.json: 13 active / 7 active_amended / 1 proposed per
-- Ben's taxonomy sign-off). The 202607241001 check predated the dialect and
-- allowed only active|proposed|retired, so activation was impossible. The
-- query executor (lib/query-exec/concepts.js) admits both active statuses.
-- Applied live 2026-07-25 via Supabase MCP apply_migration, together with the
-- activation UPDATEs (status + approved_by='ben/2026-07-24' on the 20 signed
-- rows; activation is data, not DDL, and is not repeated in this file).
alter table concepts drop constraint v5_concepts_status_chk;
alter table concepts add constraint v5_concepts_status_chk
  check (status = any (array['active'::text, 'active_amended'::text, 'proposed'::text, 'retired'::text]));
