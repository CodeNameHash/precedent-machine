# WP7 — Feedback loop and re-extraction contract

## Goal

Capture attorney corrections so extractor and rule quality improves over time. Define the re-extraction contract so old rows are preserved and new rows are auditable.

## Correction surfaces

Every rendered event, actor, storyline, and derived field is right-clickable → "Correct this". The correction UI writes to `event_corrections` or `storyline_feedback` (WP1 tables).

Correction types:
- `wrong_type` — event's `event_type` is wrong; user picks a replacement
- `wrong_date` — dates off; user provides replacement
- `wrong_actor` — actor identity wrong; user picks correct actor
- `hallucination` — event doesn't exist in the source; drop it
- `missing_event` — an event is missing at this span; user provides new payload
- `other` — freeform

## Re-extraction contract

When any of the following happens:
- New `filing_versions` row for a deal (DEFA14A, amendment, correction re-fetch)
- Extractor version bumped
- Rule pack version bumped
- ≥ 3 `event_corrections` accumulated on one filing_version

Then:
1. Old `events` for that (deal, filing_version) get `superseded_by_id` set on re-extraction, not deleted.
2. New `events` inserted with new `_extractor_version`.
3. Storylines re-evaluated; superseded storylines carry `superseded_by_id`.
4. UI defaults to `WHERE superseded_by_id IS NULL` on all queries.
5. History view lets the user compare current vs superseded rows.

## Eval set generation

Corrections auto-populate an eval set:
- Every `hallucination` correction → negative fixture (extractor must not produce this event).
- Every `missing_event` → positive fixture (extractor must produce this event).
- Every `wrong_type` → correction fixture (extractor must produce type X, not Y, for this span).

Run the eval set on every extractor prompt change; regressions block merge.

## Verify

- [ ] Correcting an event's date updates only the current row (superseded_by chain intact).
- [ ] Correcting an event to `hallucination` adds it to the negative eval set within one build.
- [ ] Extractor v0.2 candidate cannot be merged if it fails > 5% of accumulated eval fixtures.

## Exit criteria

Feedback loop is closed: a partner corrects an event, the correction lands in the eval set, and the next extractor version is measured against it before shipping.
