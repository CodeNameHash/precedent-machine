'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewBrowserFixture }
  = require('./helpers/ordinary-selected-review-browser-fixture');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');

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

test('a published accepted value is replaced and both reviewed releases reopen unchanged', async t => {
  const f = await createOrdinarySelectedReviewBrowserFixture(t);
  async function request(url, options = {}) {
    const response = await f.fetcher(url, options);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.result;
  }
  const post = body => request('/api/storylines/selected-review', {
    method: 'POST', body: JSON.stringify(body)
  });
  const publicationSummary = batchId => request('/api/storylines/selected-review?' + new URLSearchParams({
    job_id: f.jobId, selected_review_batch_id: batchId, view: 'publication_summary'
  }));
  const publish = (batchId, summary) => post({
    action: 'publish_reviewed_version', job_id: f.jobId,
    selected_review_batch_id: batchId,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id
  });

  const candidate = f.snapshot.candidates[0];
  const originalValue = structuredClone(candidate.value);
  const correctedValue = { ...originalValue, subject: 'Changed synthetic subject.' };
  const created = await post({ action: 'create_batch', job_id: f.jobId,
    mode: 'CALIBRATION', selected_candidate_ids: [candidate.candidate_id],
    request_id: '44444444-4444-4444-8444-444444444444' });
  const item = created.items[0];
  const accepted = await post({ action: 'append_decision', job_id: f.jobId,
    selected_review_batch_id: created.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: created.overlay_head_id,
    decision: 'ACCEPT', reason: 'Initial synthetic review.' });
  const first = await publish(created.selected_review_batch_id,
    await publicationSummary(created.selected_review_batch_id));

  const replaced = await post({ action: 'append_decision', job_id: f.jobId,
    selected_review_batch_id: created.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.overlay.reviewed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: accepted.overlay.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL', decision: 'EDIT', edited_value: correctedValue,
    reason: 'Later synthetic correction with a note.' });
  assert.deepEqual(replaced.overlay.reviewed_value, correctedValue);
  const successor = await publish(created.selected_review_batch_id,
    await publicationSummary(created.selected_review_batch_id));
  assert.equal(successor.parent_release_id, first.storyline_release_id);
  assert.equal(successor.former_release_id, first.storyline_release_id);

  const reader = createSavedStorylineReadScopeReader({ directory: f.saved.sourceDirectory,
    reviewStore: f.memory });
  const original = await reader.read({ storyline_release_id: first.storyline_release_id });
  const corrected = await reader.read({ storyline_release_id: successor.storyline_release_id });
  assert.deepEqual(original.facts.map(fact => fact.value), [originalValue]);
  assert.deepEqual(corrected.facts.map(fact => fact.value), [correctedValue]);
  assert.equal(original.release.parent_release_id, null);
  assert.equal(corrected.release.parent_release_id, first.storyline_release_id);
  assert.equal(original.release.storyline_release_id, first.storyline_release_id);
  assert.equal(corrected.release.storyline_release_id, successor.storyline_release_id);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(saved.state.release_pointer.active_release_id, successor.storyline_release_id);
  assert.equal(saved.state.release_pointer.former_release_id, first.storyline_release_id);
  assert.deepEqual(saved.state.releases[first.storyline_release_id], original.release);
});
