'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewBrowserFixture }
  = require('./helpers/ordinary-selected-review-browser-fixture');

test('the protected route saves a changed terminal value and retries its exact atomic history', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  async function post(body) {
    const response = await f.fetcher('/api/storylines/selected-review', {
      method: 'POST', body: JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const created = await post({ action: 'create_batch', job_id: f.jobId,
    mode: 'CALIBRATION', selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' });
  const item = created.result.items[0];
  const initial = { action: 'append_decision', job_id: f.jobId,
    selected_review_batch_id: created.result.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: created.result.overlay_head_id,
    decision: 'ACCEPT', reason: 'Initial synthetic review.' };
  const accepted = await post(initial);
  const replacement = { ...initial,
    decision_request_id: '33333333-3333-4333-8333-333333333333',
    expected_displayed_revision_id: accepted.result.overlay.reviewed_revision_id,
    expected_overlay_head_id: accepted.result.overlay.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL', decision: 'EDIT',
    edited_value: { ...item.current_value, subject: 'Changed synthetic subject.' },
    reason: 'Later synthetic correction with a note.' };
  const before = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  const saved = await post(replacement);
  assert.deepEqual(saved.result.overlay.reviewed_value, replacement.edited_value);
  assert.equal(saved.result.overlay.reason, replacement.reason);
  assert.equal(saved.result.reconsideration_overlay.reconsidered_review_overlay_id,
    accepted.result.overlay.review_overlay_id);
  const committed = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(committed.version, before.version + 1);
  assert.deepEqual(committed.state.review_overlays.map(row => row.decision),
    ['ACCEPT', 'RECONSIDER', 'EDIT']);
  assert.deepEqual(committed.state.analysis_snapshot, f.snapshot);
  assert.deepEqual(await post(replacement), saved);
  assert.deepEqual(await f.memory.readVersioned(f.snapshot.analysis_snapshot_id), committed);
  const response = await f.fetcher('/api/storylines/selected-review?' + new URLSearchParams({
    job_id: f.jobId, selected_review_batch_id: created.result.selected_review_batch_id
  }));
  assert.equal(response.status, 200);
  const reopened = await response.json();
  assert.deepEqual(reopened.result.items[0].current_value, replacement.edited_value);
  assert.equal(reopened.result.items[0].current_review_state, 'ACCEPTED');
  assert.equal(reopened.result.overlay_head_id, saved.result.overlay.review_overlay_id);
});
