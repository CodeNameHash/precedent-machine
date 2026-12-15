-- WP-V5-014 (step 12) — GIN index over actions.verbatim_span.
--
-- RAISED BY: the WP-V5-015 agent. lib/query-exec/kinds/text-search.js runs
-- TEXT_SEARCH against actions.verbatim_span and carries an honesty flag
-- (`actions_span_indexed`) because no full-text index exists — so the executor
-- has to disclose that the query is a sequential scan rather than an index hit.
-- II.7 is explicit that "coverage lookups are index hits, never scans", and
-- III.0's perf budget assumes the same of TEXT_SEARCH.
--
-- Ownership note: VII.4 assigns `migrations/2026*v5*` to step 5 (WP-V5-010).
-- This file is written by the step-12 agent at the integration owner's
-- instruction to close the gap the step-13 agent flagged; it is additive,
-- creates no function/RPC/edge function, and touches no existing object.
--
-- Depends on: 202607241003_v5_actions.sql.

-- The expression must match what the executor searches with. text-search.js
-- composes `verbatim_span.plfts(english).<query>`, i.e. plainto_tsquery over
-- the english configuration, so the index is built on the same expression —
-- an index on a different configuration would simply never be used.
create index if not exists v5_actions_verbatim_span_tsv_gin
  on actions using gin (to_tsvector('english', verbatim_span));

-- Trigram support for the substring/ILIKE fallback the executor uses when a
-- query is a fragment rather than a word set. Guarded: pg_trgm is available on
-- Supabase but the index is skipped rather than failing the migration if the
-- extension cannot be created.
do $$
begin
  create extension if not exists pg_trgm;
  execute 'create index if not exists v5_actions_verbatim_span_trgm_idx
             on actions using gin (verbatim_span gin_trgm_ops)';
exception
  when insufficient_privilege or feature_not_supported then
    raise notice 'pg_trgm unavailable — trigram index skipped; the tsvector GIN index above still applies';
end
$$;
