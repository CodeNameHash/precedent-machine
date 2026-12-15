'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage } = require('../lib/server/ordinary-analysis-result-package');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { prepareSelectedReviewBatch } = require('../lib/storylines/ordinary-selected-review-batch');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { contentId } = require('../lib/storylines/phase0-analysis');

async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const directory = path.join(saved.root, 'replacement-history-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true })
    .getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } }).read({
    analysis_run_id: saved.job.outcome.analysis_run_id });
  const candidate = snapshot.candidates[0];
  const batch = prepareSelectedReviewBatch({ snapshot, job: saved.job, receipt, audit, draft,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [candidate.candidate_id], request_id: '22222222-2222-4222-8222-222222222222',
    reviewer_id: 'lawyer-ben', created_at: '2026-09-06T14:00:00.000Z' });
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_batches = [batch];
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  return { snapshot, batch, store, review: createReviewWorkflow({ store,
    clock: () => '2026-09-06T14:30:00.000Z' }) };
}

function input(f, overrides = {}) {
  const item = f.batch.items[0];
  return { analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id, candidate_id: item.candidate_id,
    expected_displayed_revision_id: item.selected_revision_id,
    expected_displayed_value_id: item.selected_value_id,
    expected_overlay_head_id: null, reviewer_id: f.batch.reviewer_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555', decision: 'ACCEPT',
    reason: 'Checked against the selected exact evidence.', ...overrides };
}

test('replacement history retries the first replacement without changing the second terminal value', async t => {
  const f = await fixture(t);
  const originalSnapshot = structuredClone(f.snapshot);
  const first = await f.review.appendSelectedBatchDecision(input(f));
  const firstEdit = { ...f.snapshot.candidates[0].value, subject: 'First replacement.' };
  const secondEdit = { ...f.snapshot.candidates[0].value, subject: 'Second replacement.' };
  const replace = (edited_value, request_id, baseRevision, baseValue, expected_overlay_head_id) => input(f, {
    decision_request_id: request_id, expected_displayed_revision_id: baseRevision,
    expected_displayed_value_id: contentId('ordinary-draft-value', baseValue),
    expected_overlay_head_id, revision_intent: 'REPLACE_TERMINAL', decision: 'EDIT', edited_value,
    reason: `Replace with ${edited_value.subject}` });
  const second = await f.review.appendSelectedBatchDecision(replace(firstEdit,
    '66666666-6666-4666-8666-666666666666', first.reviewed_revision_id, first.reviewed_value, first.review_overlay_id));
  const afterSecond = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id, reviewer_id: f.batch.reviewer_id });
  const third = await f.review.appendSelectedBatchDecision(replace(secondEdit,
    '77777777-7777-4777-8777-777777777777', afterSecond.items[0].current_displayed_revision_id,
    firstEdit, afterSecond.overlay_head_id));
  const beforeRetry = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id, reviewer_id: f.batch.reviewer_id });
  const versionBeforeRetry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const retried = await f.review.appendSelectedBatchDecision(replace(firstEdit,
    '66666666-6666-4666-8666-666666666666', first.reviewed_revision_id, first.reviewed_value, first.review_overlay_id));
  assert.deepEqual(retried, second);
  const afterRetry = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id, reviewer_id: f.batch.reviewer_id });
  assert.deepEqual(afterRetry, beforeRetry);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), versionBeforeRetry);
  assert.deepEqual(afterRetry.items[0].current_value, secondEdit);
  assert.equal(afterRetry.items[0].current_review_state, 'ACCEPTED');
  const stored = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(stored.state.review_overlays.length, 5);
  assert.equal(new Set(stored.state.review_overlays.map(row => row.review_overlay_id)).size, 5);
  assert.deepEqual(stored.state.review_overlays.map(row => row.decision),
    ['ACCEPT', 'RECONSIDER', 'EDIT', 'RECONSIDER', 'EDIT']);
  assert.equal(stored.state.overlay_head_id, third.overlay.review_overlay_id);
  assert.deepEqual(stored.state.analysis_snapshot, originalSnapshot);
  const cold = createReviewWorkflow({ store: f.store, clock: () => '2026-09-06T15:00:00.000Z' });
  assert.deepEqual(await cold.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id, reviewer_id: f.batch.reviewer_id }), afterRetry);
  assert.deepEqual(await cold.appendSelectedBatchDecision(replace(firstEdit,
    '66666666-6666-4666-8666-666666666666', first.reviewed_revision_id, first.reviewed_value, first.review_overlay_id)), second);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), versionBeforeRetry);
});
