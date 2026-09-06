'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { contentId } = require('../lib/storylines/phase0-analysis');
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
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: fixture.batch.reviewer_id,
    reason: 'Checked against the selected exact evidence.',
    ...overrides
  };
}

async function fixture(t, { clarificationSubjects = [], selectedCount = 1 } = {}) {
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
    rebindSnapshot(snapshot, [batch]);
  }
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_batches = [structuredClone(batch)];
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T14:30:00.000Z' });
  return { snapshot, batch, store, review };
}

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

test('terminal selected decisions and a batch bound to another snapshot cannot be reused', async t => {
  const f = await fixture(t);
  const accepted = await f.review.appendSelectedBatchDecision(decisionInput(f));
  await assert.rejects(f.review.appendSelectedBatchDecision(decisionInput(f, {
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
