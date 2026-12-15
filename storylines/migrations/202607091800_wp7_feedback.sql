-- WP7: feedback loop + re-extraction contract (docs/spec/wp/WP7-feedback.md).
--
-- 1. Event supersession without a successor. Two supersession paths produce
--    no replacement row: a `hallucination` correction (the event is retracted)
--    and a re-extraction that no longer produces an old event. `superseded_at`
--    marks a row non-current in both cases; `superseded_by_id` additionally
--    points at the successor when one exists. The current-row predicate is
--    now `superseded_by_id is null and superseded_at is null` everywhere.
--    `superseded_reason` names why for the history view
--    ('correction:<type>' | 'reextraction:<new version>').

alter table events add column if not exists superseded_at timestamptz;
alter table events add column if not exists superseded_reason text;
create index if not exists events_current_deal_idx
  on events(deal_id) where superseded_by_id is null and superseded_at is null;

-- 2. Re-extraction contract: old rows are superseded, NEW rows are inserted
--    under the new `_extractor_version` (WP7 §Re-extraction, steps 1-2) —
--    never updated or deleted. The WP1 unique key deduped across extractor
--    versions, which made a re-extraction under a new version silently keep
--    old-version rows; scoping the key by version restores "insert new,
--    supersede old" while keeping same-version batch replays idempotent
--    (lib/extract/ledger.js resume contract). Correction-produced rows use a
--    per-correction version tag, so they never collide either.

alter table events drop constraint if exists events_filing_version_id_char_start_char_end_event_type_key;
do $$ begin
  alter table events add constraint events_fv_span_type_version_key
    unique (filing_version_id, char_start, char_end, event_type, _extractor_version);
exception when duplicate_table then null;
end $$;

-- 3. Corrections bookkeeping. `filing_version_id` is set on every correction
--    (denormalized from the event; required for `missing_event`, which has no
--    event_id) so the ">= 3 corrections on one filing_version" re-extraction
--    trigger is a plain count. `applied_event_id` links to the row a
--    correction produced (replacement copy or missing-event insertion).

alter table event_corrections add column if not exists filing_version_id uuid references filing_versions(id);
alter table event_corrections add column if not exists applied_event_id uuid references events(id);
alter table event_corrections add column if not exists applied_at timestamptz;

alter table event_corrections drop constraint if exists event_corrections_type_valid;
alter table event_corrections add constraint event_corrections_type_valid
  check (correction_type in ('wrong_type', 'wrong_date', 'wrong_actor', 'hallucination', 'missing_event', 'other'));

alter table event_corrections drop constraint if exists event_corrections_target_present;
alter table event_corrections add constraint event_corrections_target_present
  check (event_id is not null or filing_version_id is not null);

create index if not exists event_corrections_filing_version_idx on event_corrections(filing_version_id);

-- 4. Storyline feedback verdict vocabulary (WP1 comment made contractual).

alter table storyline_feedback drop constraint if exists storyline_feedback_verdict_valid;
alter table storyline_feedback add constraint storyline_feedback_verdict_valid
  check (verdict in ('correct', 'wrong', 'partial', 'boring'));
