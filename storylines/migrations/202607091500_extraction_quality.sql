-- Extraction quality follow-up (WP3, extractor v0.3.0).
--
-- 1. exclusivity_requested: a party ASKING for exclusivity is a distinct
--    process event from exclusivity being granted (user-surfaced on Metsera:
--    "requested exclusivity for 14 days" was buried inside an outreach event).
-- 2. Structured per-event bid pricing. Bidders sometimes quote TOTAL deal
--    value; the UI must never plot totals on a per-share axis. The extractor
--    now emits explicit fields (unit is carried by the column):
--      price_per_share  — per-share value the FILING itself states
--      price_total_usd  — aggregate value the filing states
--      price_note       — verbatim qualifier ("up to", "includes CVR", how a
--                         per-share equivalent was stated/derived)
--    Both nullable; a fee/break-fee amount is NEVER a bid price (it lives in
--    termination_fees).

alter type event_type add value if not exists 'exclusivity_requested' after 'exclusivity_granted';

alter table events add column if not exists price_per_share numeric;
alter table events add column if not exists price_total_usd numeric;
alter table events add column if not exists price_note text;

-- 3. Banker/board-attributed implied per-share value INCLUDING the CVR
--    (e.g. "an implied value of $37.30 per share including the CVR"). The UI
--    plots this when present, else cash + CVR-upside marker.
alter table price_terms add column if not exists implied_value_incl_cvr numeric;

alter table events drop constraint if exists events_price_per_share_positive;
alter table events add constraint events_price_per_share_positive
  check (price_per_share is null or price_per_share > 0);
alter table events drop constraint if exists events_price_total_usd_positive;
alter table events add constraint events_price_total_usd_positive
  check (price_total_usd is null or price_total_usd > 0);
