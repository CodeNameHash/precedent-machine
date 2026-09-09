'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOccurrenceId } = require('../lib/storylines/phase1a-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { prepareSelectedReviewBatch }
  = require('../lib/storylines/ordinary-selected-review-batch');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');

function batchFingerprintBody(batch) {
  return {
    schema: batch.schema,
    mode: batch.mode,
    assessment_partition: batch.assessment_partition,
    qualification_effect: batch.qualification_effect,
    request_id: batch.request_id,
    ordinary_analysis_job_id: batch.ordinary_analysis_job_id,
    result_package_receipt_id: batch.result_package_receipt_id,
    source_bundle_id: batch.source_bundle_id,
    analysis_run_id: batch.analysis_run_id,
    analysis_snapshot_id: batch.analysis_snapshot_id,
    candidate_source_audit_id: batch.candidate_source_audit_id,
    reviewer_id: batch.reviewer_id,
    items: structuredClone(batch.items)
  };
}

function resignBatch(batch) {
  batch.request_fingerprint = contentId('ordinary-selected-review-request', batchFingerprintBody(batch));
  const { selected_review_batch_id: omitted, ...body } = batch;
  void omitted;
  batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', body);
}

function resignSelectedDecision(state, requestId) {
  const operation = state.selected_review_decision_operations[requestId];
  const overlay = state.review_overlays.find(row => row.review_overlay_id === operation.review_overlay_id);
  const previousId = overlay.review_overlay_id;
  const { review_overlay_id: omittedOverlayId, review_state: omittedReviewState, ...overlayBody } = overlay;
  void omittedOverlayId;
  void omittedReviewState;
  overlay.review_overlay_id = contentId('review-overlay', overlayBody);
  if (state.overlay_head_id === previousId) state.overlay_head_id = overlay.review_overlay_id;
  operation.review_overlay_id = overlay.review_overlay_id;
  const { operation_id: omittedOperationId, ...operationBody } = operation;
  void omittedOperationId;
  operation.operation_id = contentId('ordinary-selected-review-decision-operation', operationBody);
}

function resignReconsideration(state, overlay) {
  const previousId = overlay.review_overlay_id;
  const { review_overlay_id: omitted, ...body } = overlay;
  void omitted;
  overlay.review_overlay_id = contentId('review-overlay', body);
  if (state.overlay_head_id === previousId) state.overlay_head_id = overlay.review_overlay_id;
}

function rebindSnapshot(snapshot, batches) {
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot',
    Object.fromEntries(Object.entries(snapshot).filter(([key]) => key !== 'analysis_snapshot_id')));
  for (const batch of batches) {
    batch.analysis_snapshot_id = snapshot.analysis_snapshot_id;
    resignBatch(batch);
  }
}

function addClarifications(snapshot, candidate, subjects) {
  const base = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && row.prior_revision_id == null);
  for (const subject of subjects) {
    const body = {
      candidate_id: candidate.candidate_id,
      occurrence_id: base.occurrence_id,
      prior_revision_id: base.revision_id,
      proposed_value: { ...base.proposed_value, subject }
    };
    snapshot.revisions.push({ revision_id: contentId('revision', body), ...body });
  }
}

function decisionInput(fixture, overrides = {}) {
  const item = fixture.batch.items[0];
  return {
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fixture.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    expected_displayed_revision_id: item.selected_revision_id,
    expected_displayed_value_id: item.selected_value_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555',
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: fixture.batch.reviewer_id,
    reason: 'Checked against the selected exact evidence.',
    ...overrides
  };
}

function selectedPublicationInput(fixture, summary, overrides = {}) {
  return {
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fixture.batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: fixture.batch.reviewer_id,
    ...overrides
  };
}

function getSelectedPublicationSummary(fixture, batch = fixture.batch) {
  return fixture.review.getSelectedPublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    reviewer_id: batch.reviewer_id
  });
}

async function fixture(t, { clarificationSubjects = [], selectedCount = 1,
  mutateSnapshot = null } = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'selected-review-decision-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({
    job: saved.job,
    sourceDirectory: saved.sourceDirectory,
    outputDirectory: packageDirectory,
    extractionProfile: require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
  });
  const phase1aStore = createFilePhase1AStore({
    directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true
  });
  const snapshot = phase1aStore.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({
    directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null }
  }).read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const selected = snapshot.candidates.slice(0, selectedCount);
  const batch = prepareSelectedReviewBatch({ snapshot, job: saved.job, receipt, audit, draft,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: selected.map(row => row.candidate_id),
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:00:00.000Z' });
  if (clarificationSubjects.length > 0) {
    addClarifications(snapshot, selected[0], clarificationSubjects);
  }
  if (mutateSnapshot) mutateSnapshot(snapshot);
  if (clarificationSubjects.length > 0 || mutateSnapshot) {
    rebindSnapshot(snapshot, [batch]);
  }
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_batches = [structuredClone(batch)];
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T14:30:00.000Z' });
  return { snapshot, batch, store, review, job: saved.job, sourceDirectory: saved.sourceDirectory,
    receipt, audit, draft };
}

async function replayFixture(t, { mutateTarget = () => {}, selectedCount = 1,
  targetSelectedIndex = 0, sourceDecision = {} } = {}) {
  const prepared = await fixture(t, { selectedCount });
  const sourceSnapshot = structuredClone(prepared.snapshot);
  const sourceBatch = structuredClone(prepared.batch);
  const targetSnapshot = structuredClone(sourceSnapshot);
  mutateTarget(targetSnapshot);
  if (targetSnapshot.admission_set_id === sourceSnapshot.admission_set_id) {
    targetSnapshot.admission_lineage = {
      prior_admission_set_ids: [sourceSnapshot.admission_set_id]
    };
  }
  rebindSnapshot(targetSnapshot, []);
  const targetBatch = structuredClone(sourceBatch);
  targetBatch.items = [targetBatch.items[targetSelectedIndex]];
  targetBatch.analysis_snapshot_id = targetSnapshot.analysis_snapshot_id;
  targetBatch.request_id = '33333333-3333-4333-8333-333333333333';
  resignBatch(targetBatch);
  const store = createMemoryPhase1BStore({ analysisSnapshots: [sourceSnapshot, targetSnapshot] });
  for (const [snapshot, batch] of [[sourceSnapshot, sourceBatch], [targetSnapshot, targetBatch]]) {
    const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
    const state = structuredClone(entry.state);
    state.selected_review_batches = [batch];
    await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  }
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T15:00:00.000Z' });
  const sourceOverlay = await review.appendSelectedBatchDecision({
    ...decisionInput({ snapshot: sourceSnapshot, batch: sourceBatch }, sourceDecision),
    analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
    selected_review_batch_id: sourceBatch.selected_review_batch_id
  });
  return { review, store, sourceSnapshot, sourceBatch, sourceOverlay, targetSnapshot, targetBatch };
}

function replayInput(f) {
  return {
    source_analysis_snapshot_id: f.sourceSnapshot.analysis_snapshot_id,
    target_analysis_snapshot_id: f.targetSnapshot.analysis_snapshot_id,
    source_selected_review_batch_id: f.sourceBatch.selected_review_batch_id,
    target_selected_review_batch_id: f.targetBatch.selected_review_batch_id,
    source_review_overlay_id: f.sourceOverlay.review_overlay_id,
    replay_request_id: '77777777-7777-4777-8777-777777777777',
    expected_source_overlay_head_id: f.sourceOverlay.review_overlay_id,
    expected_target_overlay_head_id: null
  };
}

test('selected correction replay transfers one exact process decision with selected provenance', async t => {
  const f = await replayFixture(t);
  const input = replayInput(f);
  const result = await f.review.replaySelectedCorrection(input);
  assert.equal(result.disposition, 'REPLAYED');
  assert.equal(result.overlay.review_state, 'ACCEPTED');
  const target = await f.store.read(f.targetSnapshot.analysis_snapshot_id);
  const operation = target.selected_review_decision_operations[input.replay_request_id];
  assert.equal(operation.schema, 'storylines-ordinary-selected-review-correction-replay-operation/1.0.0');
  assert.equal(operation.source_review_overlay_id, f.sourceOverlay.review_overlay_id);
  assert.equal(operation.selected_review_batch_id, f.targetBatch.selected_review_batch_id);
  assert.equal(result.overlay.reviewed_at, f.sourceOverlay.reviewed_at);
  assert.equal(result.overlay.reviewer_id, f.sourceOverlay.reviewer_id);
  assert.equal(operation.replayed_at, '2026-09-06T15:00:00.000Z');
  const read = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.targetSnapshot.analysis_snapshot_id,
    selected_review_batch_id: f.targetBatch.selected_review_batch_id,
    reviewer_id: f.targetBatch.reviewer_id
  });
  assert.equal(read.items[0].current_review_state, 'ACCEPTED');
  assert.equal(read.items[0].current_decision.review_overlay_id, result.overlay.review_overlay_id);
  assert.deepEqual(await f.review.replaySelectedCorrection(input), result);
});

test('selected correction replay reapplies an exact human edit when extraction repeats the old value', async t => {
  const editedValue = { ...structuredClone((await fixture(t)).snapshot.candidates[0].value),
    subject: 'Lawyer-corrected subject' };
  const f = await replayFixture(t, { sourceDecision: {
    decision: 'EDIT', edited_value: editedValue, reason: 'Corrected against the exact source.'
  } });
  const result = await f.review.replaySelectedCorrection(replayInput(f));
  assert.equal(result.disposition, 'REPLAYED');
  assert.equal(result.overlay.decision, 'EDIT');
  assert.deepEqual(result.overlay.reviewed_value, editedValue);
  assert.equal(result.overlay.reviewed_at, f.sourceOverlay.reviewed_at);
  assert.equal(result.overlay.reviewer_id, f.sourceOverlay.reviewer_id);
});

test('selected correction replay refuses stale heads and a failed pair write changes neither workspace', async t => {
  for (const changed of [
    { expected_source_overlay_head_id: `review-overlay:${'e'.repeat(64)}` },
    { expected_target_overlay_head_id: `review-overlay:${'e'.repeat(64)}` }
  ]) {
    const f = await replayFixture(t);
    const beforeSource = await f.store.readVersioned(f.sourceSnapshot.analysis_snapshot_id);
    const beforeTarget = await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id);
    await assert.rejects(f.review.replaySelectedCorrection({ ...replayInput(f), ...changed }),
      /STALE_OVERLAY_HEAD/);
    assert.deepEqual(await f.store.readVersioned(f.sourceSnapshot.analysis_snapshot_id), beforeSource);
    assert.deepEqual(await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id), beforeTarget);
  }

  const f = await replayFixture(t);
  const beforeSource = await f.store.readVersioned(f.sourceSnapshot.analysis_snapshot_id);
  const beforeTarget = await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  const failing = createReviewWorkflow({ store: {
    ...f.store,
    async compareAndSwapPair() { throw new Error('SIMULATED_PAIR_FAILURE'); }
  }, clock: () => '2026-09-06T15:00:00.000Z' });
  await assert.rejects(failing.replaySelectedCorrection(replayInput(f)),
    /SIMULATED_PAIR_FAILURE/);
  assert.deepEqual(await f.store.readVersioned(f.sourceSnapshot.analysis_snapshot_id), beforeSource);
  assert.deepEqual(await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id), beforeTarget);
});

test('selected correction replay refuses a different transaction before any write', async t => {
  const f = await replayFixture(t, { mutateTarget(snapshot) {
    snapshot.transaction_id = 'different-transaction';
  } });
  const before = await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  await assert.rejects(f.review.replaySelectedCorrection(replayInput(f)),
    /SELECTED_CORRECTION_REPLAY_TRANSACTION_MISMATCH/);
  assert.deepEqual(await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id), before);
});

test('selected correction replay refuses a different supported process profile before any write', async t => {
  const f = await replayFixture(t, { mutateTarget(snapshot) {
    snapshot.extraction_profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  } });
  const before = await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  await assert.rejects(f.review.replaySelectedCorrection(replayInput(f)),
    /SELECTED_CORRECTION_REPLAY_PROFILE_MISMATCH/);
  assert.deepEqual(await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id), before);
});

test('selected correction replay refuses a changed retry without another write', async t => {
  const f = await replayFixture(t);
  const input = replayInput(f);
  await f.review.replaySelectedCorrection(input);
  const before = await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  await assert.rejects(f.review.replaySelectedCorrection({
    ...input,
    target_selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}`
  }), /SELECTED_CORRECTION_REPLAY_IDEMPOTENCY_CONFLICT/);
  assert.deepEqual(await f.store.readVersioned(f.targetSnapshot.analysis_snapshot_id), before);
});

test('selected correction replay recovers the exact committed result after reply loss', async t => {
  const f = await replayFixture(t);
  let loseReply = true;
  const uncertain = createReviewWorkflow({ store: {
    ...f.store,
    async compareAndSwapPair(input) {
      const result = await f.store.compareAndSwapPair(input);
      if (loseReply) {
        loseReply = false;
        throw new Error('SIMULATED_REPLY_LOSS');
      }
      return result;
    }
  }, clock: () => '2026-09-06T15:00:00.000Z' });
  const input = replayInput(f);
  const result = await uncertain.replaySelectedCorrection(input);
  assert.equal(result.disposition, 'REPLAYED');
  assert.deepEqual(await uncertain.replaySelectedCorrection(input), result);
  assert.equal((await f.store.read(f.targetSnapshot.analysis_snapshot_id)).review_overlays.length, 1);
});

test('selected correction replay sends a non-exact process match back to review without a decision', async t => {
  const f = await replayFixture(t, { selectedCount: 2, targetSelectedIndex: 1,
    mutateTarget(snapshot) {
      const removed = snapshot.candidates.shift();
      const removedOccurrence = snapshot.occurrences.find(row => row.concept_id === removed.concept_id
        && row.source_unit_id === removed.source_unit_id);
      snapshot.occurrences = snapshot.occurrences.filter(row => row.occurrence_id
        !== removedOccurrence.occurrence_id);
      snapshot.revisions = snapshot.revisions.filter(row => row.candidate_id !== removed.candidate_id);
    } });
  const input = replayInput(f);
  const result = await f.review.replaySelectedCorrection(input);
  assert.equal(result.disposition, 'review_queue');
  assert.equal(result.match_count, 0);
  const target = await f.store.read(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(target.review_overlays.length, 0);
  assert.equal(target.replay_issues.length, 1);
  assert.equal(target.selected_review_decision_operations, undefined);
  assert.deepEqual(await f.review.replaySelectedCorrection(input), result);
});

test('selected correction replay does not transfer a decision to a changed proposed value', async t => {
  const f = await replayFixture(t, { mutateTarget(snapshot) {
    addClarifications(snapshot, snapshot.candidates[0], ['Changed after re-extraction']);
  } });
  const result = await f.review.replaySelectedCorrection(replayInput(f));
  assert.equal(result.disposition, 'review_queue');
  assert.equal(result.match_count, 0);
  const target = await f.store.read(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(target.review_overlays.length, 0);
  assert.equal(target.replay_issues.length, 1);
});

test('selected correction replay does not transfer a decision to changed supporting evidence', async t => {
  const f = await replayFixture(t, { selectedCount: 2, mutateTarget(snapshot) {
    const candidate = snapshot.candidates[0];
    const base = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id);
    const additionalEvidence = snapshot.candidates[1].evidence.evidence_span_id;
    const body = { candidate_id: candidate.candidate_id, occurrence_id: base.occurrence_id,
      prior_revision_id: base.revision_id, proposed_value: structuredClone(base.proposed_value),
      evidence_span_ids: [candidate.evidence.evidence_span_id, additionalEvidence].sort() };
    snapshot.revisions.push({ revision_id: contentId('revision', body), ...body });
  } });
  const result = await f.review.replaySelectedCorrection(replayInput(f));
  assert.equal(result.disposition, 'review_queue');
  assert.equal(result.match_count, 0);
  const target = await f.store.read(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(target.review_overlays.length, 0);
  assert.equal(target.replay_issues.length, 1);
});

test('selected correction replay leaves an ambiguous exact match in review', async t => {
  const f = await replayFixture(t, { mutateTarget(snapshot) {
    const duplicate = structuredClone(snapshot.candidates[0]);
    duplicate.candidate_id = `candidate:${'f'.repeat(64)}`;
    snapshot.candidates.push(duplicate);
    const revision = structuredClone(snapshot.revisions.find(row => row.candidate_id
      === snapshot.candidates[0].candidate_id));
    revision.candidate_id = duplicate.candidate_id;
    revision.revision_id = `revision:${'f'.repeat(64)}`;
    snapshot.revisions.push(revision);
  } });
  const result = await f.review.replaySelectedCorrection(replayInput(f));
  assert.equal(result.disposition, 'review_queue');
  assert.equal(result.match_count, 2);
  const target = await f.store.read(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(target.review_overlays.length, 0);
  assert.equal(target.replay_issues.length, 1);
});

test('selected correction replay records when the exact match is outside the named target group', async t => {
  const f = await replayFixture(t, { selectedCount: 2, targetSelectedIndex: 1 });
  const result = await f.review.replaySelectedCorrection(replayInput(f));
  assert.equal(result.disposition, 'review_queue');
  assert.equal(result.match_count, 1);
  assert.equal(result.reason, 'MATCH_OUTSIDE_SELECTED_BATCH');
  assert.equal((await f.store.read(f.targetSnapshot.analysis_snapshot_id)).review_overlays.length, 0);
});

test('a replayed correction can replay again and publish with the original human provenance', async t => {
  const f = await replayFixture(t, { sourceDecision: {
    decision: 'EDIT', edited_value: { ...structuredClone((await fixture(t)).snapshot.candidates[0].value),
      subject: 'Lawyer-corrected subject' }, reason: 'Corrected against the exact source.'
  } });
  const first = await f.review.replaySelectedCorrection(replayInput(f));
  const thirdSnapshot = structuredClone(f.targetSnapshot);
  thirdSnapshot.analysis_run_id = `analysis-run:${'c'.repeat(64)}`;
  rebindSnapshot(thirdSnapshot, []);
  const thirdBatch = structuredClone(f.targetBatch);
  thirdBatch.analysis_snapshot_id = thirdSnapshot.analysis_snapshot_id;
  thirdBatch.analysis_run_id = thirdSnapshot.analysis_run_id;
  thirdBatch.request_id = '44444444-4444-4444-8444-444444444444';
  resignBatch(thirdBatch);
  const store = createMemoryPhase1BStore({ analysisSnapshots: [f.sourceSnapshot,
    f.targetSnapshot, thirdSnapshot] });
  for (const snapshot of [f.sourceSnapshot, f.targetSnapshot]) {
    const prior = await f.store.read(snapshot.analysis_snapshot_id);
    const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
    await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, prior);
  }
  const thirdEntry = await store.readVersioned(thirdSnapshot.analysis_snapshot_id);
  const thirdState = structuredClone(thirdEntry.state);
  thirdState.selected_review_batches = [thirdBatch];
  await store.compareAndSwap(thirdSnapshot.analysis_snapshot_id, thirdEntry.version, thirdState);
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T16:00:00.000Z' });
  const secondInput = {
    source_analysis_snapshot_id: f.targetSnapshot.analysis_snapshot_id,
    target_analysis_snapshot_id: thirdSnapshot.analysis_snapshot_id,
    source_selected_review_batch_id: f.targetBatch.selected_review_batch_id,
    target_selected_review_batch_id: thirdBatch.selected_review_batch_id,
    source_review_overlay_id: first.overlay.review_overlay_id,
    replay_request_id: '88888888-8888-4888-8888-888888888888',
    expected_source_overlay_head_id: first.overlay.review_overlay_id,
    expected_target_overlay_head_id: null
  };
  const second = await review.replaySelectedCorrection(secondInput);
  assert.equal(second.disposition, 'REPLAYED');
  assert.equal(second.overlay.reviewer_id, f.sourceOverlay.reviewer_id);
  assert.equal(second.overlay.reviewed_at, f.sourceOverlay.reviewed_at);
  assert.deepEqual(second.overlay.reviewed_value, f.sourceOverlay.reviewed_value);
  const summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: thirdSnapshot.analysis_snapshot_id,
    selected_review_batch_id: thirdBatch.selected_review_batch_id,
    reviewer_id: thirdBatch.reviewer_id
  });
  assert.equal(summary.status, 'READY');
  const publication = await review.publishSelectedReviewedVersion(selectedPublicationInput({
    snapshot: thirdSnapshot, batch: thirdBatch
  }, summary));
  assert.equal(publication.active_release_id, publication.storyline_release_id);
  assert.equal((await store.read(thirdSnapshot.analysis_snapshot_id))
    .selected_review_decision_operations[secondInput.replay_request_id].source_review_overlay_id,
  first.overlay.review_overlay_id);
});

test('a unique later clarification does not displace the exact selected base revision', async t => {
  const f = await fixture(t, { clarificationSubjects: ['Later clarification'] });
  const beforeSnapshot = structuredClone(f.snapshot);
  const beforeBatch = structuredClone(f.batch);
  const input = decisionInput(f);
  const beforeInput = structuredClone(input);
  const overlay = await f.review.appendSelectedBatchDecision(input);
  assert.equal(overlay.prior_revision_id, f.batch.items[0].selected_revision_id);
  assert.equal(overlay.review_state, 'ACCEPTED');
  assert.deepEqual(input, beforeInput);
  assert.deepEqual(f.batch, beforeBatch);
  assert.deepEqual((await f.store.read(f.snapshot.analysis_snapshot_id)).analysis_snapshot, beforeSnapshot);
});

test('competing later clarifications do not make the immutable base selection ambiguous', async t => {
  const f = await fixture(t, { clarificationSubjects: ['First clarification', 'Second clarification'] });
  const overlay = await f.review.appendSelectedBatchDecision(decisionInput(f));
  assert.equal(overlay.prior_revision_id, f.batch.items[0].selected_revision_id);
  assert.equal(overlay.review_state, 'ACCEPTED');
});

test('the selected base supports exact ACCEPT and EDIT without changing the overlay shape', async t => {
  for (const decision of ['ACCEPT', 'EDIT']) {
    const f = await fixture(t);
    const edited = { ...f.snapshot.candidates[0].value, subject: 'Lawyer corrected subject.' };
    const overlay = await f.review.appendSelectedBatchDecision(decisionInput(f, {
      decision,
      ...(decision === 'EDIT' ? { edited_value: edited } : {})
    }));
    assert.equal(overlay.decision, decision);
    assert.equal(overlay.prior_revision_id, f.batch.items[0].selected_revision_id);
    assert.equal(Object.hasOwn(overlay, 'selected_review_batch_id'), false);
    assert.equal(Object.hasOwn(overlay, 'expected_displayed_value_id'), false);
    if (decision === 'EDIT') assert.deepEqual(overlay.reviewed_value, edited);
  }
});

test('changed displayed identity and a valid later model revision are refused before a write', async t => {
  const f = await fixture(t, { clarificationSubjects: ['Later clarification'] });
  const later = f.snapshot.revisions.at(-1);
  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  for (const changed of [
    { expected_displayed_value_id: `ordinary-draft-value:${'f'.repeat(64)}` },
    { expected_displayed_revision_id: later.revision_id,
      expected_displayed_value_id: contentId('ordinary-draft-value', later.proposed_value) }
  ]) {
    await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, changed)),
      /SELECTED_REVIEW_DISPLAY_MISMATCH/);
  }
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), before);
});

test('ACCEPT, EDIT, REJECT and DEFER retain the existing decision semantics', async t => {
  for (const decision of ['ACCEPT', 'EDIT', 'REJECT', 'DEFER']) {
    const f = await fixture(t);
    const overlay = await f.review.appendSelectedBatchDecision(decisionInput(f, {
      decision,
      ...(decision === 'EDIT' ? {
        edited_value: { ...f.snapshot.candidates[0].value, subject: 'Corrected after source review.' }
      } : {})
    }));
    assert.equal(overlay.decision, decision);
    assert.equal(overlay.review_state,
      decision === 'REJECT' ? 'REJECTED' : decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED');
  }
});

test('stale heads, malformed ownership and altered evidence fail without a write', async t => {
  const f = await fixture(t, { selectedCount: 2 });
  const initial = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    expected_overlay_head_id: `review-overlay:${'f'.repeat(64)}`
  })), /STALE_OVERLAY_HEAD/);

  const duplicate = structuredClone(f.batch);
  duplicate.request_id = '33333333-3333-4333-8333-333333333333';
  resignBatch(duplicate);
  const state = structuredClone(initial.state);
  state.selected_review_batches.push(duplicate);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, initial.version, state);
  const duplicateEntry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f)),
    /SELECTED_REVIEW_BATCH_CANDIDATE_OWNERSHIP_CONFLICT/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), duplicateEntry);

  const repaired = structuredClone(duplicateEntry.state);
  repaired.selected_review_batches = [repaired.selected_review_batches[0]];
  repaired.selected_review_batches[0].items[0].evidence_span_ids = [
    repaired.selected_review_batches[0].items[1].evidence_span_ids[0]
  ];
  resignBatch(repaired.selected_review_batches[0]);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, duplicateEntry.version, repaired);
  const alteredEntry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    selected_review_batch_id: repaired.selected_review_batches[0].selected_review_batch_id
  })), /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), alteredEntry);
});

test('a reconsidered selected decision continues only from the lawyer overlay chain', async t => {
  const f = await fixture(t, { clarificationSubjects: ['Later model clarification'] });
  const rejected = await f.review.appendSelectedBatchDecision(decisionInput(f, { decision: 'REJECT' }));
  const reconsidered = await f.review.reconsiderReviewDecision({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    candidate_id: f.batch.items[0].candidate_id,
    expected_overlay_head_id: rejected.review_overlay_id,
    reviewer_id: f.batch.reviewer_id,
    reason: 'Reopen for another lawyer decision.'
  });
  const decided = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: reconsidered.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', reconsidered.reviewed_value),
    expected_overlay_head_id: reconsidered.review_overlay_id,
    decision: 'ACCEPT'
  }));
  assert.equal(decided.prior_revision_id, reconsidered.reviewed_revision_id);
  assert.notEqual(decided.prior_revision_id, f.snapshot.revisions.at(-1).revision_id);
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(state.review_overlays.map(row => row.decision), ['REJECT', 'RECONSIDER', 'ACCEPT']);
});

test('selected read refuses a reconsideration aimed past the immediate candidate decision', async t => {
  const f = await fixture(t);
  const first = await f.review.appendSelectedBatchDecision(decisionInput(f, { decision: 'REJECT' }));
  const reconsidered = await f.review.reconsiderReviewDecision({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    candidate_id: f.batch.items[0].candidate_id,
    expected_overlay_head_id: first.review_overlay_id,
    reviewer_id: f.batch.reviewer_id,
    reason: 'First reconsideration.'
  });
  const second = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: reconsidered.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', reconsidered.reviewed_value),
    expected_overlay_head_id: reconsidered.review_overlay_id,
    decision: 'REJECT'
  }));
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  const stale = { ...structuredClone(reconsidered),
    previous_overlay_head_id: second.review_overlay_id,
    reconsidered_review_overlay_id: first.review_overlay_id,
    reviewed_at: '2026-09-06T14:31:00.000Z',
    reason: 'Stale target.' };
  delete stale.review_overlay_id;
  stale.review_overlay_id = contentId('review-overlay', stale);
  state.review_overlays.push(stale);
  state.overlay_head_id = stale.review_overlay_id;
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
  await assert.rejects(f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  }), /SELECTED_REVIEW_BATCH_OVERLAY_CHAIN_INVALID/);
});

test('selected read refuses re-signed reconsideration binding drift and a foreign reviewer', async t => {
  for (const variant of ['binding', 'reviewer']) {
    await t.test(variant, async () => {
      const f = await fixture(t);
      const rejected = await f.review.appendSelectedBatchDecision(decisionInput(f, { decision: 'DEFER' }));
      await f.review.reconsiderReviewDecision({
        analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
        candidate_id: f.batch.items[0].candidate_id,
        expected_overlay_head_id: rejected.review_overlay_id,
        reviewer_id: f.batch.reviewer_id,
        reason: 'Review again.'
      });
      const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
      const state = structuredClone(entry.state);
      const overlay = state.review_overlays.at(-1);
      if (variant === 'binding') {
        overlay.admission_set_id = `admission-set:${'f'.repeat(64)}`;
      } else {
        overlay.reviewer_id = 'another-lawyer';
      }
      resignReconsideration(state, overlay);
      await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
      await assert.rejects(f.review.getSelectedReviewBatch({
        analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
        selected_review_batch_id: f.batch.selected_review_batch_id,
        reviewer_id: f.batch.reviewer_id
      }), /SELECTED_REVIEW_BATCH_OVERLAY_CHAIN_INVALID/);
    });
  }
});

test('terminal selected decisions and a batch bound to another snapshot cannot be reused', async t => {
  const f = await fixture(t);
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id
  })), /REVIEW_ITEM_ALREADY_DECIDED/);
  const afterTerminal = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);

  const state = structuredClone(afterTerminal.state);
  const wrongSnapshot = state.selected_review_batches[0];
  wrongSnapshot.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`;
  resignBatch(wrongSnapshot);
  state.review_overlays = [];
  state.overlay_head_id = null;
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, afterTerminal.version, state);
  const beforeRefusal = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    selected_review_batch_id: wrongSnapshot.selected_review_batch_id
  })), /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), beforeRefusal);
});

test('one selected replacement atomically records reconsideration and the new decision', async t => {
  const f = await fixture(t);
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const editedValue = { ...accepted.reviewed_value, subject: 'Lawyer replacement value.' };
  const replacementInput = decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'EDIT',
    edited_value: editedValue,
    reason: 'Saved the later lawyer correction.'
  });

  const result = await f.review.appendSelectedBatchDecision(replacementInput);
  const after = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(Object.keys(result).sort(), ['overlay', 'reconsideration_overlay']);
  assert.equal(after.version, before.version + 1);
  assert.deepEqual(after.state.review_overlays.map(row => row.decision),
    ['ACCEPT', 'RECONSIDER', 'EDIT']);
  assert.equal(result.reconsideration_overlay.reconsidered_review_overlay_id,
    accepted.review_overlay_id);
  assert.equal(result.reconsideration_overlay.previous_overlay_head_id,
    accepted.review_overlay_id);
  assert.equal(result.overlay.previous_overlay_head_id,
    result.reconsideration_overlay.review_overlay_id);
  assert.equal(result.overlay.prior_revision_id, accepted.reviewed_revision_id);
  assert.deepEqual(result.overlay.reviewed_value, editedValue);
  assert.equal(after.state.overlay_head_id, result.overlay.review_overlay_id);
  const operation = after.state.selected_review_decision_operations[replacementInput.decision_request_id];
  assert.equal(operation.schema, 'storylines-ordinary-selected-review-decision-operation/2.0.0');
  assert.equal(operation.reconsideration_overlay_id,
    result.reconsideration_overlay.review_overlay_id);
  assert.equal(operation.review_overlay_id, result.overlay.review_overlay_id);
  const read = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  });
  assert.deepEqual(read.items[0].current_decision, {
    review_overlay_id: result.overlay.review_overlay_id,
    decision: 'EDIT',
    reason: 'Saved the later lawyer correction.',
    reviewed_at: result.overlay.reviewed_at
  });
});

test('an exact replacement retry returns its original pair after a later decision', async t => {
  const f = await fixture(t, { selectedCount: 2 });
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const replacementInput = decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'DEFER',
    reason: 'Replace the accepted decision with a deferral.'
  });
  const replacement = await f.review.appendSelectedBatchDecision(replacementInput);
  const second = f.batch.items[1];
  await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '77777777-7777-4777-8777-777777777777',
    candidate_id: second.candidate_id,
    expected_displayed_revision_id: second.selected_revision_id,
    expected_displayed_value_id: second.selected_value_id,
    expected_overlay_head_id: replacement.overlay.review_overlay_id,
    decision: 'REJECT'
  }));

  const retried = await f.review.appendSelectedBatchDecision(replacementInput);
  assert.deepEqual(retried, replacement);
  assert.equal((await f.store.read(f.snapshot.analysis_snapshot_id)).review_overlays.length, 4);
});

test('a replacement operation refuses a re-signed change to its mechanical reconsideration', async t => {
  const f = await fixture(t);
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const input = decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'DEFER',
    reason: 'Replace the accepted decision with a deferral.'
  });
  await f.review.appendSelectedBatchDecision(input);
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  const operation = state.selected_review_decision_operations[input.decision_request_id];
  const reconsideration = state.review_overlays.find(row => row.review_overlay_id
    === operation.reconsideration_overlay_id);
  const final = state.review_overlays.find(row => row.review_overlay_id === operation.review_overlay_id);
  reconsideration.reason = 'Altered mechanical history.';
  const priorReconsiderationId = reconsideration.review_overlay_id;
  delete reconsideration.review_overlay_id;
  reconsideration.review_overlay_id = contentId('review-overlay', reconsideration);
  final.previous_overlay_head_id = reconsideration.review_overlay_id;
  const priorFinalId = final.review_overlay_id;
  const { review_overlay_id: omittedFinalId, review_state: omittedFinalState, ...finalBody } = final;
  void omittedFinalId;
  void omittedFinalState;
  final.review_overlay_id = contentId('review-overlay', finalBody);
  operation.reconsideration_overlay_id = reconsideration.review_overlay_id;
  operation.review_overlay_id = final.review_overlay_id;
  delete operation.operation_id;
  operation.operation_id = contentId('ordinary-selected-review-decision-operation', operation);
  if (state.overlay_head_id === priorFinalId) state.overlay_head_id = final.review_overlay_id;
  assert.notEqual(reconsideration.review_overlay_id, priorReconsiderationId);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);

  await assert.rejects(f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  }), /SELECTED_REVIEW_DECISION_OPERATION_INVALID/);
});

test('selected replacement is explicit for every terminal state and generic reconsideration stays unchanged', async t => {
  for (const terminalDecision of ['ACCEPT', 'REJECT', 'DEFER']) {
    await t.test(terminalDecision, async () => {
      const f = await fixture(t);
      const terminal = await f.review.appendSelectedBatchDecision(decisionInput(f, {
        decision: terminalDecision
      }));
      const result = await f.review.appendSelectedBatchDecision(decisionInput(f, {
        decision_request_id: '66666666-6666-4666-8666-666666666666',
        expected_displayed_revision_id: terminal.reviewed_revision_id,
        expected_displayed_value_id: contentId('ordinary-draft-value', terminal.reviewed_value),
        expected_overlay_head_id: terminal.review_overlay_id,
        revision_intent: 'REPLACE_TERMINAL',
        decision: 'DEFER',
        reason: 'Replace the terminal decision.'
      }));
      assert.equal(result.overlay.review_state, 'DEFERRED');
    });
  }
  const accepted = await fixture(t);
  const terminal = await accepted.review.appendSelectedBatchDecision(decisionInput(accepted));
  await assert.rejects(accepted.review.reconsiderReviewDecision({
    analysis_snapshot_id: accepted.snapshot.analysis_snapshot_id,
    candidate_id: accepted.batch.items[0].candidate_id,
    expected_overlay_head_id: terminal.review_overlay_id,
    reviewer_id: accepted.batch.reviewer_id,
    reason: 'Standalone reconsideration.'
  }), /RECONSIDERATION_NOT_AVAILABLE/);
});

test('replacement intent on a proposal and changed replacement retries fail without a write', async t => {
  const proposed = await fixture(t);
  const proposedBefore = await proposed.store.readVersioned(proposed.snapshot.analysis_snapshot_id);
  await assert.rejects(proposed.review.appendSelectedBatchDecision(decisionInput(proposed, {
    revision_intent: 'REPLACE_TERMINAL'
  })), /SELECTED_REVIEW_REPLACEMENT_NOT_AVAILABLE/);
  assert.deepEqual(await proposed.store.readVersioned(proposed.snapshot.analysis_snapshot_id), proposedBefore);

  const f = await fixture(t);
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const replacementInput = decisionInput(f, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'DEFER',
    reason: 'Replace the terminal decision.'
  });
  await f.review.appendSelectedBatchDecision(replacementInput);
  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  for (const changed of [
    { reason: 'Changed replacement body.' },
    { revision_intent: undefined },
    { expected_overlay_head_id: `review-overlay:${'f'.repeat(64)}` },
    { expected_displayed_value_id: `ordinary-draft-value:${'f'.repeat(64)}` }
  ]) {
    const input = { ...structuredClone(replacementInput), ...changed };
    if (input.revision_intent === undefined) delete input.revision_intent;
    await assert.rejects(f.review.appendSelectedBatchDecision(input),
      /SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT/);
    assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), before);
  }
});

test('a failed replacement CAS preserves the terminal decision and a lost reply recovers the exact pair', async t => {
  const refused = await fixture(t);
  const accepted = await refused.review.appendSelectedBatchDecision(decisionInput(refused));
  const before = await refused.store.readVersioned(refused.snapshot.analysis_snapshot_id);
  const input = decisionInput(refused, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'DEFER',
    reason: 'Replace the terminal decision.'
  });
  const failing = createReviewWorkflow({ store: {
    ...refused.store,
    async compareAndSwap() { throw new Error('SIMULATED_NOT_COMMITTED'); }
  }, clock: () => '2026-09-06T14:31:00.000Z' });
  await assert.rejects(failing.appendSelectedBatchDecision(input), /SIMULATED_NOT_COMMITTED/);
  assert.deepEqual(await refused.store.readVersioned(refused.snapshot.analysis_snapshot_id), before);

  const recovered = await fixture(t);
  const recoveredAccepted = await recovered.review.appendSelectedBatchDecision(decisionInput(recovered));
  const recoveredInput = decisionInput(recovered, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: recoveredAccepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', recoveredAccepted.reviewed_value),
    expected_overlay_head_id: recoveredAccepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'DEFER',
    reason: 'Replace the terminal decision.'
  });
  let loseReply = true;
  const uncertain = createReviewWorkflow({ store: {
    ...recovered.store,
    async compareAndSwap(...args) {
      const result = await recovered.store.compareAndSwap(...args);
      if (loseReply) {
        loseReply = false;
        throw new Error('SIMULATED_REPLY_LOSS');
      }
      return result;
    }
  }, clock: () => '2026-09-06T14:31:00.000Z' });
  const result = await uncertain.appendSelectedBatchDecision(recoveredInput);
  assert.deepEqual(await uncertain.appendSelectedBatchDecision(recoveredInput), result);
  assert.equal((await recovered.store.read(recovered.snapshot.analysis_snapshot_id)).review_overlays.length, 3);
});

test('selected batch read returns only the owned original selections and current lawyer state', async t => {
  const f = await fixture(t, { selectedCount: 1, clarificationSubjects: ['Later model value'] });
  let read = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  });
  assert.deepEqual(Object.keys(read).sort(),
    ['batch', 'items', 'overlay_head_id', 'replay_issues', 'store_version']);
  assert.deepEqual(read.replay_issues, []);
  assert.equal(read.items.length, 1);
  assert.equal(read.items[0].candidate_id, f.batch.items[0].candidate_id);
  assert.equal(read.items[0].original_selected_revision_id, f.batch.items[0].selected_revision_id);
  assert.equal(read.items[0].current_displayed_revision_id, f.batch.items[0].selected_revision_id);
  assert.equal(read.items[0].current_review_state, 'PROPOSED');
  assert.equal(read.items[0].current_decision, null);
  assert.equal(JSON.stringify(read).includes('publication_summary'), false);
  await assert.rejects(f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: 'other-lawyer'
  }), /SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH/);

  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  read = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  });
  assert.equal(read.overlay_head_id, accepted.review_overlay_id);
  assert.equal(read.items[0].current_displayed_revision_id, accepted.reviewed_revision_id);
  assert.equal(read.items[0].current_review_state, 'ACCEPTED');
  assert.deepEqual(read.items[0].current_decision, {
    review_overlay_id: accepted.review_overlay_id,
    decision: 'ACCEPT',
    reason: 'Checked against the selected exact evidence.',
    reviewed_at: accepted.reviewed_at
  });
});

test('selected batch read does not label an unrelated current overlay as its decision', async t => {
  const f = await fixture(t);
  await f.review.appendReviewDecision({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    candidate_id: f.batch.items[0].candidate_id,
    decision: 'DEFER',
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Separate non-selected review decision.'
  });
  const read = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  });
  assert.equal(read.items[0].current_review_state, 'DEFERRED');
  assert.equal(read.items[0].current_decision, null);
});

test('an exact retry returns its original overlay after a lost reply or a later head', async t => {
  const f = await fixture(t, { selectedCount: 2 });
  let loseReply = true;
  const uncertainStore = {
    ...f.store,
    async compareAndSwap(...args) {
      const result = await f.store.compareAndSwap(...args);
      if (loseReply) {
        loseReply = false;
        throw new Error('SIMULATED_REPLY_LOSS');
      }
      return result;
    }
  };
  const review = createReviewWorkflow({ store: uncertainStore,
    clock: () => '2026-09-06T14:30:00.000Z' });
  const firstInput = decisionInput(f);
  const first = await review.appendSelectedBatchDecision(firstInput);
  assert.equal((await f.store.read(f.snapshot.analysis_snapshot_id)).review_overlays.length, 1);
  const secondItem = f.batch.items[1];
  const second = await review.appendSelectedBatchDecision({
    ...decisionInput(f),
    candidate_id: secondItem.candidate_id,
    expected_displayed_revision_id: secondItem.selected_revision_id,
    expected_displayed_value_id: secondItem.selected_value_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: first.review_overlay_id,
    decision: 'DEFER'
  });
  const retried = await review.appendSelectedBatchDecision(firstInput);
  assert.deepEqual(retried, first);
  assert.notEqual(second.review_overlay_id, first.review_overlay_id);
  assert.equal((await f.store.read(f.snapshot.analysis_snapshot_id)).review_overlays.length, 2);
});

test('a transport failure before commit records no operation and does not resubmit', async t => {
  const f = await fixture(t);
  let attempts = 0;
  const failingStore = {
    ...f.store,
    async compareAndSwap() {
      attempts++;
      throw new Error('SIMULATED_NOT_COMMITTED');
    }
  };
  const review = createReviewWorkflow({ store: failingStore,
    clock: () => '2026-09-06T14:30:00.000Z' });
  await assert.rejects(review.appendSelectedBatchDecision(decisionInput(f)), /SIMULATED_NOT_COMMITTED/);
  assert.equal(attempts, 1);
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.equal(Object.hasOwn(state, 'selected_review_decision_operations'), false);
  assert.deepEqual(state.review_overlays, []);
});

test('concurrent exact retries converge and changed intent under one request id conflicts', async t => {
  const same = await fixture(t);
  const exact = decisionInput(same, { decision: 'DEFER' });
  const exactResults = await Promise.all([
    same.review.appendSelectedBatchDecision(structuredClone(exact)),
    same.review.appendSelectedBatchDecision(structuredClone(exact))
  ]);
  assert.equal(exactResults[0].review_overlay_id, exactResults[1].review_overlay_id);
  assert.equal((await same.store.read(same.snapshot.analysis_snapshot_id)).review_overlays.length, 1);

  const changed = await fixture(t);
  const edit = decisionInput(changed, { decision: 'EDIT',
    edited_value: { ...changed.snapshot.candidates[0].value, subject: 'First corrected value.' } });
  const competing = { ...structuredClone(edit),
    edited_value: { ...edit.edited_value, subject: 'Different corrected value.' } };
  const results = await Promise.allSettled([
    changed.review.appendSelectedBatchDecision(edit),
    changed.review.appendSelectedBatchDecision(competing)
  ]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.match(results.find(row => row.status === 'rejected').reason.message,
    /SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT/);
  assert.equal((await changed.store.read(changed.snapshot.analysis_snapshot_id)).review_overlays.length, 1);
});

test('a changed retry, invented operation or wrong pointer is refused without another overlay', async t => {
  const f = await fixture(t);
  const edited = decisionInput(f, { decision: 'EDIT',
    edited_value: { ...f.snapshot.candidates[0].value, subject: 'Saved edit.' } });
  await f.review.appendSelectedBatchDecision(edited);
  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.appendSelectedBatchDecision({ ...structuredClone(edited),
    edited_value: { ...edited.edited_value, subject: 'Changed retry.' } }),
  /SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), before);

  for (const variant of ['mismatched-id', 'invented', 'wrong-pointer']) {
    const state = structuredClone(before.state);
    const operation = state.selected_review_decision_operations[edited.decision_request_id];
    if (variant === 'mismatched-id') {
      operation.operation_id = `ordinary-selected-review-decision-operation:${'f'.repeat(64)}`;
    } else if (variant === 'invented') {
      const inventedId = '77777777-7777-4777-8777-777777777777';
      const invented = { ...operation, decision_request_id: inventedId,
        review_overlay_id: `review-overlay:${'e'.repeat(64)}` };
      delete invented.operation_id;
      invented.operation_id = contentId('ordinary-selected-review-decision-operation', invented);
      state.selected_review_decision_operations[inventedId] = invented;
    } else {
      operation.review_overlay_id = `review-overlay:${'f'.repeat(64)}`;
      delete operation.operation_id;
      operation.operation_id = contentId('ordinary-selected-review-decision-operation', operation);
    }
    await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id,
      (await f.store.readVersioned(f.snapshot.analysis_snapshot_id)).version, state);
    await assert.rejects(f.review.getSelectedReviewBatch({
      analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
      selected_review_batch_id: f.batch.selected_review_batch_id,
      reviewer_id: f.batch.reviewer_id
    }), /SELECTED_REVIEW_DECISION_OPERATION_INVALID/);
    const restore = structuredClone(before.state);
    await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id,
      (await f.store.readVersioned(f.snapshot.analysis_snapshot_id)).version, restore);
  }
});

test('selected reads refuse a saved decision whose unhashed review state was changed', async t => {
  const f = await fixture(t);
  const input = decisionInput(f, { decision: 'DEFER' });
  await f.review.appendSelectedBatchDecision(input);
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.review_overlays[0].review_state = 'ACCEPTED';
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
  await assert.rejects(f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  }), /SELECTED_REVIEW_DECISION_OPERATION_INVALID/);
});

test('exact retries refuse re-signed selected overlays with altered derived or request bindings', async t => {
  for (const field of ['reviewed_revision_id', 'evidence_span_id', 'admission_set_id', 'replay_key', 'reason']) {
    await t.test(field, async () => {
      const f = await fixture(t);
      const input = decisionInput(f, { decision: 'DEFER' });
      await f.review.appendSelectedBatchDecision(input);
      const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
      const state = structuredClone(entry.state);
      const overlay = state.review_overlays[0];
      if (field === 'replay_key') {
        overlay.replay_key = { ...overlay.replay_key,
          evidence_span_id: `evidence-span:${'f'.repeat(64)}` };
      } else if (field === 'reason') {
        overlay.reason = 'A changed saved reason.';
      } else {
        overlay[field] = `${field === 'reviewed_revision_id' ? 'reviewed-revision'
          : field === 'evidence_span_id' ? 'evidence-span' : 'admission-set'}:${'f'.repeat(64)}`;
      }
      resignSelectedDecision(state, input.decision_request_id);
      await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
      await assert.rejects(f.review.appendSelectedBatchDecision(input),
        /SELECTED_REVIEW_DECISION_OPERATION_INVALID/);
    });
  }
});

test('selected decision input is closed and copied before the first store await', async t => {
  const f = await fixture(t);
  let releaseRead;
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  let started;
  const readStarted = new Promise(resolve => { started = resolve; });
  const delayedStore = {
    ...f.store,
    async readVersioned(...args) {
      started();
      await readGate;
      return f.store.readVersioned(...args);
    }
  };
  const review = createReviewWorkflow({ store: delayedStore,
    clock: () => '2026-09-06T14:30:00.000Z' });
  const input = decisionInput(f, { decision: 'DEFER' });
  const pending = review.appendSelectedBatchDecision(input);
  await readStarted;
  input.candidate_id = f.snapshot.candidates[1].candidate_id;
  input.reason = 'Mutated after call.';
  input.decision = 'ACCEPT';
  releaseRead();
  const overlay = await pending;
  assert.equal(overlay.candidate_id, f.batch.items[0].candidate_id);
  assert.equal(overlay.reason, 'Checked against the selected exact evidence.');
  assert.equal(overlay.decision, 'DEFER');
  await assert.rejects(review.appendSelectedBatchDecision({ ...decisionInput(f), extra: true }),
    /SELECTED_REVIEW_DECISION_INPUT_INVALID/);
  await assert.rejects(review.appendSelectedBatchDecision({ ...decisionInput(f),
    decision_request_id: 'not-a-uuid' }), /SELECTED_REVIEW_DECISION_INPUT_INVALID/);
});

test('failed selected validation never writes a decision operation', async t => {
  const f = await fixture(t);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    expected_displayed_value_id: `ordinary-draft-value:${'f'.repeat(64)}`
  })), /SELECTED_REVIEW_DISPLAY_MISMATCH/);
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.equal(Object.hasOwn(state, 'selected_review_decision_operations'), false);
  assert.deepEqual(state.review_overlays, []);
});

test('legacy appendReviewDecision keeps its established leaf-selection behaviour', async t => {
  const f = await fixture(t, { clarificationSubjects: ['Unique later clarification'] });
  const later = f.snapshot.revisions.at(-1);
  const overlay = await f.review.appendReviewDecision({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    candidate_id: f.batch.items[0].candidate_id,
    decision: 'DEFER',
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Legacy regression.'
  });
  assert.equal(overlay.prior_revision_id, later.revision_id);
});

test('the public publication method rejects mixed and non-data selected inputs before store access', async () => {
  let reads = 0;
  const review = createReviewWorkflow({ store: {
    async readVersioned() { reads += 1; throw new Error('UNEXPECTED_READ'); },
    async compareAndSwap() { throw new Error('UNEXPECTED_WRITE'); }
  } });
  const mixed = { analysis_snapshot_id: `analysis-snapshot:${'a'.repeat(64)}`,
    selected_review_batch_id: `ordinary-selected-review-batch:${'b'.repeat(64)}`,
    reviewed_snapshot_id: 'legacy-reviewed-snapshot' };
  const accessor = { analysis_snapshot_id: mixed.analysis_snapshot_id };
  Object.defineProperty(accessor, 'selected_review_batch_id', {
    enumerable: true, get() { throw new Error('UNEXPECTED_GETTER'); }
  });
  const inherited = Object.assign(Object.create({
    selected_review_batch_id: mixed.selected_review_batch_id
  }), { analysis_snapshot_id: mixed.analysis_snapshot_id });
  for (const input of [mixed, accessor, inherited]) {
    await assert.rejects(review.publishReviewedStoryline(input), /INPUT_INVALID/);
  }
  assert.equal(reads, 0);
});

test('a selected review publishes only its accepted scope and records every unseen proposal', async t => {
  const f = await fixture(t, { selectedCount: 2 });
  const first = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const secondItem = f.batch.items[1];
  await f.review.appendSelectedBatchDecision(decisionInput(f, {
    candidate_id: secondItem.candidate_id,
    expected_displayed_revision_id: secondItem.selected_revision_id,
    expected_displayed_value_id: secondItem.selected_value_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: first.review_overlay_id,
    decision: 'DEFER', reason: 'Not included in this reviewed version.'
  }));
  const summary = await getSelectedPublicationSummary(f);
  assert.equal(summary.status, 'READY');
  assert.equal(summary.review_scope, 'SELECTED_REVIEW_BATCH');
  assert.equal(summary.coverage_state, 'PARTIAL');
  assert.equal(summary.qualification_effect, 'NONE');
  assert.equal(summary.legal_coverage_confirmation, 'NONE');
  assert.equal(summary.absence_confirmation, 'NONE');
  assert.deepEqual(summary.included_revisions.map(row => row.candidate_id),
    [f.batch.items[0].candidate_id]);
  assert.deepEqual(summary.selected_exclusions.map(row => row.candidate_id),
    [secondItem.candidate_id]);
  assert.equal(summary.unselected_candidates.length,
    f.snapshot.candidates.length - f.batch.items.length);
  assert.deepEqual(summary.source_gaps, f.snapshot.execution_coverage.source_gaps);
  assert.deepEqual(summary.failed_source_unit_ids,
    f.snapshot.execution_coverage.failed_source_unit_ids);

  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const published = await f.review.publishReviewedStoryline(
    selectedPublicationInput(f, summary));
  const after = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.state.release_pointer.active_release_id, published.storyline_release_id);
  assert.equal(after.state.release_pointer.former_release_id, null);
  assert.deepEqual(after.state.reviewed_snapshots[published.reviewed_snapshot_id]
    .accepted_revisions.map(row => row.candidate_id), [f.batch.items[0].candidate_id]);
  const trust = after.state.trust_envelopes[published.trust_envelope_id];
  assert.deepEqual(trust.coverage_confirmation_ids, []);
  assert.deepEqual(trust.confirmed_coverage, []);
  assert.equal(trust.human_review_scope.coverage_state, 'PARTIAL');
  assert.equal(trust.human_review_scope.legal_coverage_confirmed, false);
  assert.equal(trust.human_review_scope.absence_confirmed, false);
  assert.equal(trust.excluded_items.length, f.snapshot.candidates.length - 1);
  const releaseView = await createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store }).read({ storyline_release_id: published.storyline_release_id });
  assert.equal(releaseView.schema, 'storylines-read-scope/1.0.0');
  assert.equal(Object.hasOwn(releaseView, 'lawyer_authored_facts'), false);
  assert.deepEqual(releaseView.facts.map(row => row.candidate_id),
    [f.batch.items[0].candidate_id]);
  assert.equal(releaseView.trust.human_review_scope.coverage_state, 'PARTIAL');
  assert.deepEqual(releaseView.proposals, []);
  assert.deepEqual(await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, summary)), published);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), after);
});

test('selected publication blocks incomplete scope, stale confirmation and failed atomic writes', async t => {
  const empty = await fixture(t);
  await empty.review.appendSelectedBatchDecision(decisionInput(empty, { decision: 'REJECT' }));
  const emptySummary = await getSelectedPublicationSummary(empty);
  assert.equal(emptySummary.status, 'BLOCKED');
  assert.ok(emptySummary.blockers.includes('NO_ACCEPTED_SELECTED_REVISIONS'));

  const f = await fixture(t, { selectedCount: 2 });
  let summary = await getSelectedPublicationSummary(f);
  assert.equal(summary.status, 'BLOCKED');
  assert.ok(summary.blockers.includes('SELECTED_REVIEW_DECISIONS_INCOMPLETE'));
  await assert.rejects(f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, summary)), /SELECTED_PUBLICATION_NOT_AVAILABLE/);
  const first = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const secondItem = f.batch.items[1];
  await f.review.appendSelectedBatchDecision(decisionInput(f, {
    candidate_id: secondItem.candidate_id,
    expected_displayed_revision_id: secondItem.selected_revision_id,
    expected_displayed_value_id: secondItem.selected_value_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: first.review_overlay_id,
    decision: 'REJECT'
  }));
  summary = await getSelectedPublicationSummary(f);
  const input = selectedPublicationInput(f, summary);
  const before = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.publishSelectedReviewedVersion({ ...input,
    publication_confirmation_id: `selected-publication-confirmation:${'f'.repeat(64)}` }),
  /SELECTED_PUBLICATION_CONFIRMATION_MISMATCH/);
  await assert.rejects(f.review.publishSelectedReviewedVersion({ ...input,
    expected_overlay_head_id: null }), /STALE_OVERLAY_HEAD/);
  await assert.rejects(f.review.publishSelectedReviewedVersion({ ...input,
    expected_store_version: input.expected_store_version - 1 }), /PHASE1B_STORE_STALE_VERSION/);
  await assert.rejects(f.review.publishSelectedReviewedVersion({ ...input,
    expected_active_release_id: `storyline-release:${'f'.repeat(64)}` }), /STALE_ACTIVE_RELEASE/);
  const failing = createReviewWorkflow({ store: { ...f.store,
    async compareAndSwap() { throw new Error('SIMULATED_CAS_FAILURE'); } },
  clock: () => '2026-09-06T14:30:00.000Z' });
  await assert.rejects(failing.publishReviewedStoryline(input), /SIMULATED_CAS_FAILURE/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), before);
});

test('a current selected release remains blocked when decision provenance is missing', async t => {
  const f = await fixture(t);
  await f.review.appendSelectedBatchDecision(decisionInput(f));
  const summary = await getSelectedPublicationSummary(f);
  await f.review.publishSelectedReviewedVersion(selectedPublicationInput(f, summary));
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_decision_operations = {};
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);

  const blocked = await getSelectedPublicationSummary(f);
  assert.ok(blocked.blockers.includes('SELECTED_REVIEW_DECISION_PROVENANCE_MISSING'));
  assert.equal(blocked.status, 'BLOCKED');
});

test('a selected publication retry refuses a re-signed operation with a false saved result', async t => {
  const f = await fixture(t);
  await f.review.appendSelectedBatchDecision(decisionInput(f));
  const summary = await getSelectedPublicationSummary(f);
  const input = selectedPublicationInput(f, summary);
  await f.review.publishSelectedReviewedVersion(input);
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  const operation = state.publication_operations[input.publication_confirmation_id];
  operation.result.trust_envelope_id = `trust-envelope:${'f'.repeat(64)}`;
  delete operation.operation_id;
  operation.operation_id = contentId('selected-publication-operation', operation);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
  await assert.rejects(f.review.publishSelectedReviewedVersion(input),
    /SELECTED_PUBLICATION_IDEMPOTENCY_CONFLICT/);
});

test('selected publication input is closed and copied before the first store read', async t => {
  const f = await fixture(t);
  await f.review.appendSelectedBatchDecision(decisionInput(f));
  const summary = await getSelectedPublicationSummary(f);
  let releaseRead;
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  let started;
  const readStarted = new Promise(resolve => { started = resolve; });
  const review = createReviewWorkflow({ store: { ...f.store,
    async readVersioned(...args) {
      started();
      await readGate;
      return f.store.readVersioned(...args);
    }
  }, clock: () => '2026-09-06T14:30:00.000Z' });
  const input = selectedPublicationInput(f, summary);
  const pending = review.publishSelectedReviewedVersion(input);
  await readStarted;
  input.reviewer_id = 'mutated-lawyer';
  input.publication_confirmation_id = `selected-publication-confirmation:${'f'.repeat(64)}`;
  releaseRead();
  const result = await pending;
  assert.equal(result.publication_confirmation_id, summary.publication_confirmation_id);
  await assert.rejects(f.review.publishSelectedReviewedVersion({
    ...selectedPublicationInput(f, await getSelectedPublicationSummary(f)), extra: true
  }), /SELECTED_PUBLICATION_INPUT_INVALID/);
});

test('a successor removes a stale accepted fact after a current selected replacement', async t => {
  const f = await fixture(t, { selectedCount: 2 });
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const secondItem = f.batch.items[1];
  const deferred = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    candidate_id: secondItem.candidate_id,
    expected_displayed_revision_id: secondItem.selected_revision_id,
    expected_displayed_value_id: secondItem.selected_value_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: accepted.review_overlay_id,
    decision: 'DEFER'
  }));
  let summary = await getSelectedPublicationSummary(f);
  const firstRelease = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, summary));
  const rejected = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '77777777-7777-4777-8777-777777777777',
    expected_displayed_revision_id: accepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: deferred.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL', decision: 'REJECT',
    reason: 'The prior accepted fact is no longer included.'
  }));
  await f.review.appendSelectedBatchDecision(decisionInput(f, {
    candidate_id: secondItem.candidate_id,
    decision_request_id: '88888888-8888-4888-8888-888888888888',
    expected_displayed_revision_id: deferred.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', deferred.reviewed_value),
    expected_overlay_head_id: rejected.overlay.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL', decision: 'ACCEPT',
    reason: 'Include the second checked fact.'
  }));
  summary = await getSelectedPublicationSummary(f);
  assert.equal(summary.status, 'READY');
  assert.deepEqual(summary.included_revisions.map(row => row.candidate_id),
    [secondItem.candidate_id]);
  assert.deepEqual(summary.prior_version.outcomes.map(row => row.outcome),
    ['EXCLUDED_BY_CURRENT_DECISION']);
  const successor = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, summary));
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.equal(successor.parent_release_id, firstRelease.storyline_release_id);
  assert.equal(successor.former_release_id, firstRelease.storyline_release_id);
  assert.deepEqual(state.reviewed_snapshots[successor.reviewed_snapshot_id]
    .accepted_revisions.map(row => row.candidate_id), [secondItem.candidate_id]);
  assert.equal(Object.keys(state.releases).length, 2);
});

test('a successor refuses a re-signed parent whose saved review scope is invalid', async t => {
  const f = await fixture(t);
  const first = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const published = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, await getSelectedPublicationSummary(f)));
  const secondBatch = prepareSelectedReviewBatch({ snapshot: f.snapshot, job: f.job,
    receipt: f.receipt, audit: f.audit, draft: f.draft, mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT', selected_candidate_ids: [f.snapshot.candidates[1].candidate_id],
    request_id: '33333333-3333-4333-8333-333333333333', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:01:00.000Z' });
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  function resign(prefix, key, record) {
    const body = structuredClone(record);
    delete body[key];
    return { [key]: contentId(prefix, body), ...body };
  }
  const trustBody = structuredClone(state.trust_envelopes[published.trust_envelope_id]);
  trustBody.human_review_scope.included_revision_ids = [];
  const trust = resign('trust-envelope', 'trust_envelope_id', trustBody);
  const reviewed = resign('reviewed-snapshot', 'reviewed_snapshot_id', {
    ...state.reviewed_snapshots[published.reviewed_snapshot_id],
    trust_envelope_id: trust.trust_envelope_id
  });
  const release = resign('storyline-release', 'storyline_release_id', {
    ...state.releases[published.storyline_release_id],
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id
  });
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  state.release_pointer.active_release_id = release.storyline_release_id;
  state.selected_review_batches.push(secondBatch);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, state);
  const reader = createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store });
  await assert.rejects(reader.read({ storyline_release_id: release.storyline_release_id }),
    /READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID/);
  const secondFixture = { ...f, batch: secondBatch };
  await f.review.appendSelectedBatchDecision(decisionInput(secondFixture, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: first.review_overlay_id
  }));
  const summary = await getSelectedPublicationSummary(f, secondBatch);
  assert.equal(summary.status, 'BLOCKED');
  assert.ok(summary.blockers.includes('SELECTED_PUBLICATION_PARENT_INVALID'));
  assert.equal(summary.included_revisions.some(row =>
    row.candidate_id === f.batch.items[0].candidate_id), false);
  const beforeAttempt = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  await assert.rejects(f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(secondFixture, summary)), /SELECTED_PUBLICATION_NOT_AVAILABLE/);
  assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), beforeAttempt);
});

test('a later selected group carries only a predecessor fact whose current revision still matches', async t => {
  const f = await fixture(t);
  const firstAccepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  let summary = await getSelectedPublicationSummary(f);
  const firstPublicationInput = selectedPublicationInput(f, summary);
  const firstRelease = await f.review.publishSelectedReviewedVersion(
    firstPublicationInput);
  const secondBatch = prepareSelectedReviewBatch({ snapshot: f.snapshot, job: f.job,
    receipt: f.receipt, audit: f.audit, draft: f.draft, mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [f.snapshot.candidates[1].candidate_id],
    request_id: '33333333-3333-4333-8333-333333333333', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:01:00.000Z' });
  let entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const withSecondBatch = structuredClone(entry.state);
  withSecondBatch.selected_review_batches.push(secondBatch);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, withSecondBatch);
  const secondFixture = { ...f, batch: secondBatch };
  const secondAccepted = await f.review.appendSelectedBatchDecision(decisionInput(secondFixture, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: firstAccepted.review_overlay_id,
    reason: 'Accept the second selected finding.'
  }));
  summary = await getSelectedPublicationSummary(f, secondBatch);
  assert.deepEqual(summary.included_revisions.map(row => row.candidate_id),
    [f.batch.items[0].candidate_id, secondBatch.items[0].candidate_id]);
  assert.deepEqual(summary.prior_version.outcomes.map(row => row.outcome),
    ['CARRIED_CURRENT_ACCEPTED_REVISION']);
  const carriedRelease = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(secondFixture, summary));
  assert.equal(carriedRelease.parent_release_id, firstRelease.storyline_release_id);
  entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const carriedTrust = entry.state.trust_envelopes[carriedRelease.trust_envelope_id];
  assert.deepEqual(carriedTrust.human_review_scope.carried_candidate_ids,
    [f.batch.items[0].candidate_id]);
  assert.equal(carriedTrust.human_review_scope.unselected_candidate_ids
    .includes(f.batch.items[0].candidate_id), false);
  const carriedView = await createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store }).read({ storyline_release_id: carriedRelease.storyline_release_id });
  assert.deepEqual(carriedView.facts.map(row => row.candidate_id),
    [f.batch.items[0].candidate_id, secondBatch.items[0].candidate_id]);

  const removed = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '77777777-7777-4777-8777-777777777777',
    expected_displayed_revision_id: firstAccepted.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', firstAccepted.reviewed_value),
    expected_overlay_head_id: secondAccepted.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL', decision: 'DEFER',
    reason: 'Remove the old accepted finding from the next release.'
  }));
  const secondRead = await f.review.getSelectedReviewBatch({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: secondBatch.selected_review_batch_id,
    reviewer_id: secondBatch.reviewer_id
  });
  summary = await getSelectedPublicationSummary(f, secondBatch);
  assert.equal(summary.status, 'READY');
  assert.deepEqual(summary.included_revisions.map(row => row.candidate_id),
    [secondBatch.items[0].candidate_id]);
  assert.deepEqual(summary.prior_version.outcomes.map(row => row.outcome),
    ['EXCLUDED_BY_CURRENT_DECISION', 'RECONFIRMED_BY_CURRENT_SELECTION']);
  assert.equal(secondRead.overlay_head_id, removed.overlay.review_overlay_id);
  const corrected = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(secondFixture, summary));
  entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(corrected.parent_release_id, carriedRelease.storyline_release_id);
  assert.deepEqual(entry.state.reviewed_snapshots[corrected.reviewed_snapshot_id]
    .accepted_revisions.map(row => row.candidate_id), [secondBatch.items[0].candidate_id]);
  assert.deepEqual(await f.review.publishSelectedReviewedVersion(firstPublicationInput), firstRelease);
});

function authoredInput(f, overrides = {}) {
  const evidence = f.snapshot.candidates[0].evidence;
  return { analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    authoring_request_id: '88888888-8888-4888-8888-888888888888',
    effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: evidence.evidence_span_id,
      evidence_span_ids: [evidence.evidence_span_id] },
    expected_overlay_head_id: null, expected_lawyer_fact_head_id: null,
    reviewer_id: f.batch.reviewer_id, reason: 'Add and accept a source-backed missing fact.',
    ...overrides };
}

function resignOnlyLawyerFact(state, change) {
  const oldFact = state.lawyer_authored_facts[0];
  const fact = structuredClone(oldFact);
  change(fact);
  const primary = fact.evidence_records.find(row =>
    row.evidence_span_id === fact.primary_evidence_span_id) || fact.evidence_records[0];
  fact.occurrence_id = createOccurrenceId({ concept_id: fact.concept_id, value: fact.value,
    document_id: primary.document_id, source_unit_id: primary.source_unit_id,
    evidence: { ...primary, verification_state: 'EXACT_UNIQUE_MATCH' } },
  state.analysis_snapshot.extraction_profile.occurrence_identity_version,
  state.analysis_snapshot.extraction_profile);
  const revisionBody = { occurrence_id: fact.occurrence_id,
    prior_authored_revision_id: fact.prior_authored_revision_id, value: fact.value,
    primary_evidence_span_id: fact.primary_evidence_span_id,
    evidence_span_ids: fact.evidence_span_ids, reviewer_id: fact.reviewer_id,
    reviewed_at: fact.reviewed_at, reason: fact.reason };
  fact.authored_revision_id = contentId('lawyer-authored-revision', revisionBody);
  const { lawyer_fact_id: omitted, ...factBody } = fact;
  void omitted;
  fact.lawyer_fact_id = contentId('lawyer-authored-fact', factBody);
  state.lawyer_authored_facts = [fact];
  state.lawyer_fact_head_id = fact.lawyer_fact_id;
  const [requestId, oldOperation] = Object.entries(state.lawyer_fact_operations)[0];
  const operation = { ...oldOperation, lawyer_fact_id: fact.lawyer_fact_id,
    saved_result: structuredClone(fact) };
  const { lawyer_fact_operation_id: omittedOperation, ...operationBody } = operation;
  void omittedOperation;
  operation.lawyer_fact_operation_id = contentId('lawyer-authored-fact-operation', operationBody);
  state.lawyer_fact_operations = { [requestId]: operation };
}

function resignReleaseForOnlyLawyerFact(state, releaseId) {
  const fact = state.lawyer_authored_facts[0];
  const oldRelease = state.releases[releaseId];
  const oldReviewed = state.reviewed_snapshots[oldRelease.reviewed_snapshot_id];
  const oldTrust = state.trust_envelopes[oldReviewed.trust_envelope_id];
  const trustBody = structuredClone(oldTrust);
  delete trustBody.trust_envelope_id;
  trustBody.human_review_scope.included_lawyer_fact_ids = [fact.lawyer_fact_id];
  const trust = { trust_envelope_id: contentId('trust-envelope', trustBody), ...trustBody };
  const reviewedBody = structuredClone(oldReviewed);
  delete reviewedBody.reviewed_snapshot_id;
  reviewedBody.trust_envelope_id = trust.trust_envelope_id;
  reviewedBody.accepted_lawyer_facts = [structuredClone(fact)];
  reviewedBody.lawyer_fact_provenance.lawyer_fact_head_id = fact.lawyer_fact_id;
  reviewedBody.lawyer_fact_provenance.items = [{ lawyer_fact_id: fact.lawyer_fact_id,
    authored_revision_id: fact.authored_revision_id,
    selected_review_batch_id: fact.selected_review_batch_id }];
  const reviewed = { reviewed_snapshot_id: contentId('reviewed-snapshot', reviewedBody),
    ...reviewedBody };
  const releaseBody = structuredClone(oldRelease);
  delete releaseBody.storyline_release_id;
  releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
  const release = { storyline_release_id: contentId('storyline-release', releaseBody),
    ...releaseBody };
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  return release;
}

test('lawyer authoring rejects accessors before cloning, reading or writing', async () => {
  let getterCalls = 0;
  let reads = 0;
  const review = createReviewWorkflow({ store: {
    async readVersioned() { reads += 1; throw new Error('UNEXPECTED_READ'); },
    async compareAndSwap() { throw new Error('UNEXPECTED_WRITE'); }
  } });
  const input = { analysis_snapshot_id: `analysis-snapshot:${'a'.repeat(64)}` };
  Object.defineProperty(input, 'selected_review_batch_id', { enumerable: true,
    get() { getterCalls += 1; return `ordinary-selected-review-batch:${'b'.repeat(64)}`; } });
  await assert.rejects(review.appendLawyerAuthoredFact(input), /LAWYER_FACT_INPUT_INVALID/);
  assert.equal(getterCalls, 0);
  assert.equal(reads, 0);
});

test('re-signed saved lawyer facts fail before workspace, summary or publication writes', async t => {
  const variants = [
    ['evidence bytes', fact => {
      const record = fact.evidence_records[0];
      record.quotation = `${record.quotation} forged`;
      record.quotation_sha256 = sha256(Buffer.from(record.quotation, 'utf8'));
      const { evidence_span_id: omitted, ...body } = record;
      void omitted;
      record.evidence_span_id = contentId('evidence-span', body);
      fact.primary_evidence_span_id = record.evidence_span_id;
      fact.evidence_span_ids = [record.evidence_span_id];
    }],
    ['reclassification binding', fact => {
      fact.effect = 'RECLASSIFY_FINDING';
      fact.reclassified_source = { candidate_id: `candidate:${'f'.repeat(64)}`,
        revision_id: `revision:${'e'.repeat(64)}`,
        value_id: `ordinary-draft-value:${'d'.repeat(64)}`, concept_id: 'contact.event' };
    }],
    ['impossible timestamp', fact => { fact.reviewed_at = '2026-99-99T99:99:99.999Z'; }],
    ['missing operation', () => {}, state => { state.lawyer_fact_operations = {}; }]
  ];
  for (const [label, change, changeState = () => {}] of variants) await t.test(label, async t => {
    const f = await fixture(t);
    const decision = await f.review.appendSelectedBatchDecision(decisionInput(f));
    await f.review.appendLawyerAuthoredFact(authoredInput(f, {
      expected_overlay_head_id: decision.review_overlay_id
    }));
    const validSummary = await getSelectedPublicationSummary(f);
    const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
    const changed = structuredClone(entry.state);
    resignOnlyLawyerFact(changed, change);
    changeState(changed);
    await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, changed);
    const tampered = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
    const calls = [
      () => f.review.getLawyerFactAuthoringWorkspace({
        analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
        selected_review_batch_id: f.batch.selected_review_batch_id,
        reviewer_id: f.batch.reviewer_id }),
      () => getSelectedPublicationSummary(f),
      () => f.review.publishSelectedReviewedVersion({
        ...selectedPublicationInput(f, validSummary), expected_store_version: tampered.version })
    ];
    for (const call of calls) await assert.rejects(call(), /LAWYER_FACT_STATE_INVALID/);
    assert.deepEqual(await f.store.readVersioned(f.snapshot.analysis_snapshot_id), tampered);
  });
});

test('lawyer-authored facts append outside the immutable extraction snapshot and retry exactly', async t => {
  const f = await fixture(t);
  const before = structuredClone(f.snapshot);
  const emptyState = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.equal(Object.hasOwn(emptyState, 'lawyer_authored_facts'), false);
  assert.equal(Object.hasOwn(emptyState, 'lawyer_fact_operations'), false);
  assert.equal(Object.hasOwn(emptyState, 'lawyer_fact_head_id'), false);
  const workspaceInput = { analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id };
  const emptyWorkspace = await f.review.getLawyerFactAuthoringWorkspace(workspaceInput);
  assert.equal(emptyWorkspace.lawyer_fact_head_id, null);
  assert.deepEqual(emptyWorkspace.lawyer_authored_facts, []);
  const input = authoredInput(f);
  const fact = await f.review.appendLawyerAuthoredFact(input);
  assert.equal(fact.effect, 'ADD_MISSING_FACT');
  assert.equal(fact.review_state, 'ACCEPTED');
  assert.equal(fact.concept_id, 'entity.alias');
  assert.deepEqual(await f.review.appendLawyerAuthoredFact(input), fact);
  await assert.rejects(f.review.appendLawyerAuthoredFact({ ...input,
    reason: 'Changed request under the same identity.' }), /LAWYER_FACT_REQUEST_CONFLICT/);
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(state.analysis_snapshot, before);
  assert.deepEqual(state.lawyer_authored_facts, [fact]);
  assert.equal(state.lawyer_fact_head_id, fact.lawyer_fact_id);
  assert.match(state.lawyer_fact_operations[input.authoring_request_id]
    .lawyer_fact_operation_id, /^lawyer-authored-fact-operation:[a-f0-9]{64}$/);
  assert.deepEqual(['lawyer_authored_facts', 'lawyer_fact_operations', 'lawyer_fact_head_id']
    .map(field => Object.hasOwn(state, field)), [true, true, true]);
  const workspace = await f.review.getLawyerFactAuthoringWorkspace(workspaceInput);
  assert.equal(workspace.lawyer_fact_head_id, fact.lawyer_fact_id);
  assert.deepEqual(workspace.lawyer_authored_facts, [fact]);
  assert.deepEqual(workspace.source_units.map(row => row.source_unit_id),
    f.snapshot.section_manifest.units.map(row => row.source_unit_id));
  await assert.rejects(f.review.appendLawyerAuthoredFact(authoredInput(f, {
    authoring_request_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', value: {},
    expected_lawyer_fact_head_id: fact.lawyer_fact_id
  })), /LAWYER_FACT_VALUE_INVALID/);
});

test('lawyer-fact stored fields are either all absent or a complete valid tuple', async t => {
  const f = await fixture(t);
  const id = f.snapshot.analysis_snapshot_id;
  const workspaceInput = { analysis_snapshot_id: id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id };
  const clean = (await f.store.readVersioned(id)).state;
  const fields = ['lawyer_authored_facts', 'lawyer_fact_operations', 'lawyer_fact_head_id'];
  const emptyValues = [[], {}, null];
  const partials = [[0], [1], [2], [0, 1], [0, 2], [1, 2]];
  const malformed = [
    [null, {}, null],
    [{}, {}, null],
    [[], null, null],
    [[], [], null],
    [[], {}, 0],
    [[], {}, 'lawyer-authored-fact:not-valid']
  ];
  async function assertStoredStateRefused(state) {
    const current = await f.store.readVersioned(id);
    const corruptVersion = await f.store.compareAndSwap(id, current.version, state);
    await assert.rejects(f.review.getLawyerFactAuthoringWorkspace(workspaceInput),
      /LAWYER_FACT_STATE_INVALID/);
    await f.store.compareAndSwap(id, corruptVersion, clean);
  }
  for (const indexes of partials) {
    const partial = structuredClone(clean);
    for (const index of indexes) partial[fields[index]] = structuredClone(emptyValues[index]);
    await assertStoredStateRefused(partial);
  }
  for (const values of malformed) {
    const invalid = structuredClone(clean);
    fields.forEach((field, index) => { invalid[field] = values[index]; });
    await assertStoredStateRefused(invalid);
  }
  const undefinedState = structuredClone(clean);
  fields.forEach(field => { undefinedState[field] = undefined; });
  const undefinedReview = createReviewWorkflow({ store: {
    readVersioned: async () => ({ version: 1, state: undefinedState }),
    compareAndSwap: async () => { throw new Error('WRITE_NOT_EXPECTED'); }
  } });
  await assert.rejects(undefinedReview.getLawyerFactAuthoringWorkspace(workspaceInput),
    /LAWYER_FACT_STATE_INVALID/);
  const explicitEmpty = structuredClone(clean);
  fields.forEach((field, index) => { explicitEmpty[field] = structuredClone(emptyValues[index]); });
  const current = await f.store.readVersioned(id);
  await f.store.compareAndSwap(id, current.version, explicitEmpty);
  const workspace = await f.review.getLawyerFactAuthoringWorkspace(workspaceInput);
  assert.equal(workspace.lawyer_fact_head_id, null);
  assert.deepEqual(workspace.lawyer_authored_facts, []);
});

test('lawyer-authored source ranges are derived from exact governed UTF-8 bytes', async t => {
  const f = await fixture(t);
  const unit = f.snapshot.source_units[0];
  const selected = Buffer.from('On 3 September, Café', 'utf8');
  const end = unit.start_byte + selected.length;
  const input = authoredInput(f, { authoring_request_id: '99999999-9999-4999-8999-999999999999',
    evidence_selection: { kind: 'SOURCE_RANGE', document_id: unit.document_id,
      source_unit_id: unit.source_unit_id, start_byte: unit.start_byte, end_byte: end } });
  const fact = await f.review.appendLawyerAuthoredFact(input);
  assert.equal(fact.evidence_records[0].quotation, selected.toString('utf8'));
  assert.equal(fact.evidence_records[0].verification_state, 'EXACT_LAWYER_SELECTED_RANGE');
  await f.review.appendSelectedBatchDecision(decisionInput(f));
  const summary = await getSelectedPublicationSummary(f);
  const release = await f.review.publishSelectedReviewedVersion(selectedPublicationInput(f, summary));
  const evidence = await createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store }).readEvidence({ storyline_release_id: release.storyline_release_id },
  fact.primary_evidence_span_id);
  assert.equal(evidence.quotation, selected.toString('utf8'));
  const bad = await fixture(t);
  const badUnit = bad.snapshot.source_units[0];
  await assert.rejects(bad.review.appendLawyerAuthoredFact(authoredInput(bad, {
    evidence_selection: { kind: 'SOURCE_RANGE', document_id: badUnit.document_id,
      source_unit_id: badUnit.source_unit_id, start_byte: badUnit.start_byte - 1,
      end_byte: badUnit.start_byte + 10 }
  })), /LAWYER_FACT_EVIDENCE_INVALID/);
});

test('context-only evidence cannot support a lawyer-authored fact', async t => {
  const f = await fixture(t, { mutateSnapshot(snapshot) {
    const evidence = structuredClone(snapshot.candidates[0].evidence);
    snapshot.unresolved_references.push({ evidence_role: 'CONTEXT_ONLY',
      evidence_span_id: evidence.evidence_span_id, source_unit_id: evidence.source_unit_id,
      evidence });
  } });
  await assert.rejects(f.review.appendLawyerAuthoredFact(authoredInput(f)),
    /LAWYER_FACT_EVIDENCE_INVALID/);
});

test('an authored fact cannot promote evidence outside selected structural ranges', async t => {
  const f = await fixture(t, { mutateSnapshot(snapshot) {
    const unit = snapshot.source_units[0];
    const range = { range_id: 'range:selected', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
      start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256 };
    snapshot.section_manifest.ranges = [structuredClone(range)];
    snapshot.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
      whole_filing_complete: false, document_id: unit.document_id,
      selected_source_unit_ids: [unit.source_unit_id], selected_ranges: [range],
      excluded_ranges: [] };
  } });
  const outside = f.snapshot.candidates[1].evidence;
  await assert.rejects(f.review.appendLawyerAuthoredFact(authoredInput(f, {
    evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: outside.evidence_span_id,
      evidence_span_ids: [outside.evidence_span_id] }
  })), /LAWYER_FACT_EVIDENCE_INVALID/);
});

test('a reclassified source finding is superseded but an exact old decision retry remains stable', async t => {
  const f = await fixture(t);
  const decisionRequest = decisionInput(f);
  const accepted = await f.review.appendSelectedBatchDecision(decisionRequest);
  const item = f.batch.items[0];
  const fact = await f.review.appendLawyerAuthoredFact(authoredInput(f, {
    effect: 'RECLASSIFY_FINDING', source_candidate_id: item.candidate_id,
    expected_source_revision_id: accepted.reviewed_revision_id,
    expected_source_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id
  }));
  assert.equal(fact.reclassified_source.candidate_id, item.candidate_id);
  assert.deepEqual(await f.review.appendSelectedBatchDecision(decisionRequest), accepted);
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision_request_id: '99999999-9999-4999-8999-999999999999',
    expected_overlay_head_id: accepted.review_overlay_id
  })), /CANDIDATE_RECLASSIFIED_BY_LAWYER_FACT/);
  const summary = await getSelectedPublicationSummary(f);
  assert.deepEqual(summary.included_revisions, []);
  assert.deepEqual(summary.included_lawyer_facts, [fact]);
  assert.equal(summary.status, 'READY');
});

test('a proposed source finding can be reclassified and published without a dead-end decision', async t => {
  const f = await fixture(t);
  const item = f.batch.items[0];
  const fact = await f.review.appendLawyerAuthoredFact(authoredInput(f, {
    effect: 'RECLASSIFY_FINDING', source_candidate_id: item.candidate_id,
    expected_source_revision_id: item.selected_revision_id,
    expected_source_value_id: item.selected_value_id
  }));
  const summary = await getSelectedPublicationSummary(f);
  assert.equal(summary.status, 'READY');
  assert.deepEqual(summary.included_revisions, []);
  assert.deepEqual(summary.included_lawyer_facts, [fact]);
  const release = await f.review.publishSelectedReviewedVersion(selectedPublicationInput(f, summary));
  const view = await createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store }).read({ storyline_release_id: release.storyline_release_id });
  assert.deepEqual(view.facts, []);
  assert.equal(view.lawyer_authored_facts[0].lawyer_fact_id, fact.lawyer_fact_id);
  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  for (const change of [
    row => { row.reviewer_id = 'forged-reviewer'; },
    row => { row.reclassified_source.revision_id = `revision:${'e'.repeat(64)}`;
      row.reclassified_source.value_id = `ordinary-draft-value:${'d'.repeat(64)}`; }
  ]) {
    const state = structuredClone(entry.state);
    resignOnlyLawyerFact(state, change);
    const alteredRelease = resignReleaseForOnlyLawyerFact(state, release.storyline_release_id);
    const reader = createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
      reviewStore: { readByStorylineReleaseId: async () => ({
        analysis_snapshot_id: f.snapshot.analysis_snapshot_id, version: entry.version, state }) } });
    await assert.rejects(reader.read({ storyline_release_id: alteredRelease.storyline_release_id }),
      /READ_SCOPE_LAWYER_FACT_INVALID/);
  }
});

test('legacy reconsider and reopen paths cannot mutate a reclassified source finding', async t => {
  const deferredFixture = await fixture(t);
  const deferred = await deferredFixture.review.appendSelectedBatchDecision(
    decisionInput(deferredFixture, { decision: 'DEFER' }));
  await deferredFixture.review.appendLawyerAuthoredFact(authoredInput(deferredFixture, {
    effect: 'RECLASSIFY_FINDING',
    source_candidate_id: deferredFixture.batch.items[0].candidate_id,
    expected_source_revision_id: deferred.reviewed_revision_id,
    expected_source_value_id: contentId('ordinary-draft-value', deferred.reviewed_value),
    expected_overlay_head_id: deferred.review_overlay_id
  }));
  const beforeReconsider = await deferredFixture.store.readVersioned(
    deferredFixture.snapshot.analysis_snapshot_id);
  await assert.rejects(deferredFixture.review.reconsiderReviewDecision({
    analysis_snapshot_id: deferredFixture.snapshot.analysis_snapshot_id,
    candidate_id: deferredFixture.batch.items[0].candidate_id,
    expected_overlay_head_id: deferred.review_overlay_id,
    reviewer_id: deferredFixture.batch.reviewer_id, reason: 'Try to revive the predecessor.'
  }), /CANDIDATE_RECLASSIFIED_BY_LAWYER_FACT/);
  assert.deepEqual(await deferredFixture.store.readVersioned(
    deferredFixture.snapshot.analysis_snapshot_id), beforeReconsider);

  const acceptedFixture = await fixture(t);
  const accepted = await acceptedFixture.review.appendSelectedBatchDecision(
    decisionInput(acceptedFixture));
  let summary = await getSelectedPublicationSummary(acceptedFixture);
  const release = await acceptedFixture.review.publishSelectedReviewedVersion(
    selectedPublicationInput(acceptedFixture, summary));
  await acceptedFixture.review.appendLawyerAuthoredFact(authoredInput(acceptedFixture, {
    effect: 'RECLASSIFY_FINDING',
    source_candidate_id: acceptedFixture.batch.items[0].candidate_id,
    expected_source_revision_id: accepted.reviewed_revision_id,
    expected_source_value_id: contentId('ordinary-draft-value', accepted.reviewed_value),
    expected_overlay_head_id: accepted.review_overlay_id
  }));
  const beforeReopen = await acceptedFixture.store.readVersioned(
    acceptedFixture.snapshot.analysis_snapshot_id);
  await assert.rejects(acceptedFixture.review.reopenStorylineRelease({
    analysis_snapshot_id: acceptedFixture.snapshot.analysis_snapshot_id,
    storyline_release_id: release.storyline_release_id,
    candidate_id: acceptedFixture.batch.items[0].candidate_id,
    expected_overlay_head_id: accepted.review_overlay_id,
    reviewer_id: acceptedFixture.batch.reviewer_id, reason: 'Try to reopen the predecessor.'
  }), /CANDIDATE_RECLASSIFIED_BY_LAWYER_FACT/);
  assert.deepEqual(await acceptedFixture.store.readVersioned(
    acceptedFixture.snapshot.analysis_snapshot_id), beforeReopen);
});

test('a reconsidered source finding can be reclassified and read at its exact current binding', async t => {
  const f = await fixture(t);
  const deferred = await f.review.appendSelectedBatchDecision(decisionInput(f, {
    decision: 'DEFER' }));
  const reconsidered = await f.review.reconsiderReviewDecision({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    candidate_id: f.batch.items[0].candidate_id,
    expected_overlay_head_id: deferred.review_overlay_id,
    reviewer_id: f.batch.reviewer_id, reason: 'Reconsider for exact reclassification.'
  });
  const fact = await f.review.appendLawyerAuthoredFact(authoredInput(f, {
    effect: 'RECLASSIFY_FINDING', source_candidate_id: f.batch.items[0].candidate_id,
    expected_source_revision_id: reconsidered.reviewed_revision_id,
    expected_source_value_id: contentId('ordinary-draft-value', reconsidered.reviewed_value),
    expected_overlay_head_id: reconsidered.review_overlay_id
  }));
  const summary = await getSelectedPublicationSummary(f);
  const release = await f.review.publishSelectedReviewedVersion(selectedPublicationInput(f, summary));
  const view = await createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store }).read({ storyline_release_id: release.storyline_release_id });
  assert.equal(view.lawyer_authored_facts[0].lawyer_fact_id, fact.lawyer_fact_id);
});

test('an authored fact can be reclassified by an append-only current-leaf successor', async t => {
  const f = await fixture(t);
  const first = await f.review.appendLawyerAuthoredFact(authoredInput(f));
  const revised = await f.review.appendLawyerAuthoredFact(authoredInput(f, {
    authoring_request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    effect: 'REVISE_AUTHORED_FACT', previous_lawyer_fact_id: first.lawyer_fact_id,
    expected_authored_revision_id: first.authored_revision_id,
    expected_authored_value_id: contentId('ordinary-draft-value', first.value),
    concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: 'Board meeting' },
    expected_lawyer_fact_head_id: first.lawyer_fact_id,
    reason: 'Correct and accept the authored category.'
  }));
  assert.equal(revised.prior_lawyer_fact_id, first.lawyer_fact_id);
  assert.equal(revised.prior_authored_revision_id, first.authored_revision_id);
  assert.notEqual(revised.occurrence_id, first.occurrence_id);
  const state = await f.store.read(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(state.lawyer_authored_facts.map(row => row.lawyer_fact_id),
    [first.lawyer_fact_id, revised.lawyer_fact_id]);

  const entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const branched = structuredClone(entry.state);
  const forged = structuredClone(revised);
  forged.value = { meeting_date: null, meeting_label: 'Second branch' };
  forged.reason = 'Forged competing successor.';
  forged.previous_lawyer_fact_head_id = revised.lawyer_fact_id;
  const primary = forged.evidence_records[0];
  forged.occurrence_id = createOccurrenceId({ concept_id: forged.concept_id, value: forged.value,
    document_id: primary.document_id, source_unit_id: primary.source_unit_id,
    evidence: { ...primary, verification_state: 'EXACT_UNIQUE_MATCH' } },
  f.snapshot.extraction_profile.occurrence_identity_version, f.snapshot.extraction_profile);
  const revisionBody = { occurrence_id: forged.occurrence_id,
    prior_authored_revision_id: forged.prior_authored_revision_id, value: forged.value,
    primary_evidence_span_id: forged.primary_evidence_span_id,
    evidence_span_ids: forged.evidence_span_ids, reviewer_id: forged.reviewer_id,
    reviewed_at: forged.reviewed_at, reason: forged.reason };
  forged.authored_revision_id = contentId('lawyer-authored-revision', revisionBody);
  const { lawyer_fact_id: omittedFact, ...factBody } = forged;
  void omittedFact;
  forged.lawyer_fact_id = contentId('lawyer-authored-fact', factBody);
  branched.lawyer_authored_facts.push(forged);
  branched.lawyer_fact_head_id = forged.lawyer_fact_id;
  const requestId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const operationBody = { schema: 'storylines-lawyer-authored-fact-operation/1.0.0',
    authoring_request_id: requestId,
    request_fingerprint: contentId('lawyer-authored-fact-request', { forged: true }),
    lawyer_fact_id: forged.lawyer_fact_id, saved_result: structuredClone(forged) };
  branched.lawyer_fact_operations[requestId] = {
    lawyer_fact_operation_id: contentId('lawyer-authored-fact-operation', operationBody),
    ...operationBody };
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, branched);
  await assert.rejects(f.review.getLawyerFactAuthoringWorkspace({
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    selected_review_batch_id: f.batch.selected_review_batch_id,
    reviewer_id: f.batch.reviewer_id
  }), /LAWYER_FACT_STATE_INVALID/);
});

test('selected releases carry authored facts and preserve each historical authored leaf', async t => {
  const f = await fixture(t);
  const firstDecision = await f.review.appendSelectedBatchDecision(decisionInput(f));
  const firstFact = await f.review.appendLawyerAuthoredFact(authoredInput(f, {
    expected_overlay_head_id: firstDecision.review_overlay_id
  }));
  let summary = await getSelectedPublicationSummary(f);
  assert.equal(summary.schema, 'storylines-selected-review-publication-summary/2.0.0');
  const firstRelease = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(f, summary));

  const secondBatch = prepareSelectedReviewBatch({ snapshot: f.snapshot, job: f.job,
    receipt: f.receipt, audit: f.audit, draft: f.draft, mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [f.snapshot.candidates[1].candidate_id],
    request_id: '33333333-3333-4333-8333-333333333333', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:01:00.000Z' });
  let entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  const withSecondBatch = structuredClone(entry.state);
  withSecondBatch.selected_review_batches.push(secondBatch);
  await f.store.compareAndSwap(f.snapshot.analysis_snapshot_id, entry.version, withSecondBatch);
  const secondFixture = { ...f, batch: secondBatch };
  const secondDecision = await f.review.appendSelectedBatchDecision(decisionInput(secondFixture, {
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_overlay_head_id: firstDecision.review_overlay_id
  }));
  summary = await getSelectedPublicationSummary(f, secondBatch);
  const carriedRelease = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(secondFixture, summary));
  entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(entry.state.reviewed_snapshots[carriedRelease.reviewed_snapshot_id]
    .accepted_lawyer_facts, [firstFact]);

  const revisedFact = await f.review.appendLawyerAuthoredFact(authoredInput(secondFixture, {
    authoring_request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    effect: 'REVISE_AUTHORED_FACT', previous_lawyer_fact_id: firstFact.lawyer_fact_id,
    expected_authored_revision_id: firstFact.authored_revision_id,
    expected_authored_value_id: contentId('ordinary-draft-value', firstFact.value),
    concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: 'Board meeting' },
    expected_overlay_head_id: secondDecision.review_overlay_id,
    expected_lawyer_fact_head_id: firstFact.lawyer_fact_id,
    reason: 'Correct and accept the authored category.'
  }));
  summary = await getSelectedPublicationSummary(f, secondBatch);
  const revisedRelease = await f.review.publishSelectedReviewedVersion(
    selectedPublicationInput(secondFixture, summary));
  const reader = createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
    reviewStore: f.store });
  const oldView = await reader.read({ storyline_release_id: firstRelease.storyline_release_id });
  const carriedView = await reader.read({ storyline_release_id: carriedRelease.storyline_release_id });
  const revisedView = await reader.read({ storyline_release_id: revisedRelease.storyline_release_id });
  assert.equal(oldView.schema, 'storylines-read-scope/2.0.0');
  assert.deepEqual(oldView.lawyer_authored_facts.map(row => row.lawyer_fact_id),
    [firstFact.lawyer_fact_id]);
  assert.deepEqual(carriedView.lawyer_authored_facts.map(row => row.lawyer_fact_id),
    [firstFact.lawyer_fact_id]);
  assert.deepEqual(revisedView.lawyer_authored_facts.map(row => row.lawyer_fact_id),
    [revisedFact.lawyer_fact_id]);
  assert.equal(Object.hasOwn(oldView.lawyer_authored_facts[0], 'reviewer_id'), false);
  assert.equal(Object.hasOwn(oldView.lawyer_authored_facts[0], 'admission_set_id'), false);
  assert.equal(Object.hasOwn(oldView.lawyer_authored_facts[0], 'evidence_records'), false);

  entry = await f.store.readVersioned(f.snapshot.analysis_snapshot_id);
  function substituteHistoricalLeaf(releaseId, replacement) {
    const state = structuredClone(entry.state);
    const oldRelease = state.releases[releaseId];
    const oldReviewed = state.reviewed_snapshots[oldRelease.reviewed_snapshot_id];
    const oldTrust = state.trust_envelopes[oldReviewed.trust_envelope_id];
    const trustBody = structuredClone(oldTrust);
    delete trustBody.trust_envelope_id;
    trustBody.human_review_scope.included_lawyer_fact_ids = [replacement.lawyer_fact_id];
    const trust = { trust_envelope_id: contentId('trust-envelope', trustBody), ...trustBody };
    const reviewedBody = structuredClone(oldReviewed);
    delete reviewedBody.reviewed_snapshot_id;
    reviewedBody.trust_envelope_id = trust.trust_envelope_id;
    reviewedBody.accepted_lawyer_facts = [structuredClone(replacement)];
    reviewedBody.lawyer_fact_provenance.items = [{ lawyer_fact_id: replacement.lawyer_fact_id,
      authored_revision_id: replacement.authored_revision_id,
      selected_review_batch_id: replacement.selected_review_batch_id }];
    const reviewed = { reviewed_snapshot_id: contentId('reviewed-snapshot', reviewedBody),
      ...reviewedBody };
    const releaseBody = structuredClone(oldRelease);
    delete releaseBody.storyline_release_id;
    releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
    const release = { storyline_release_id: contentId('storyline-release', releaseBody),
      ...releaseBody };
    state.trust_envelopes[trust.trust_envelope_id] = trust;
    state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
    state.releases[release.storyline_release_id] = release;
    return { state, release };
  }
  for (const altered of [
    substituteHistoricalLeaf(firstRelease.storyline_release_id, revisedFact),
    substituteHistoricalLeaf(revisedRelease.storyline_release_id, firstFact)
  ]) {
    const alteredReader = createSavedStorylineReadScopeReader({ directory: f.sourceDirectory,
      reviewStore: { readByStorylineReleaseId: async () => ({
        analysis_snapshot_id: f.snapshot.analysis_snapshot_id, version: entry.version,
        state: altered.state }) } });
    await assert.rejects(alteredReader.read({
      storyline_release_id: altered.release.storyline_release_id
    }), /READ_SCOPE_LAWYER_FACT_STRUCTURE_INVALID/);
  }
});
