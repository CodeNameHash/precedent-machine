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
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');

function decision(fixture, index, overrides = {}) {
  const item = fixture.batch.items[index];
  return {
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fixture.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    expected_displayed_revision_id: item.selected_revision_id,
    expected_displayed_value_id: item.selected_value_id,
    decision_request_id: index === 0
      ? '55555555-5555-4555-8555-555555555555'
      : '66666666-6666-4666-8666-666666666666',
    decision: index === 0 ? 'ACCEPT' : 'DEFER',
    expected_overlay_head_id: null,
    reviewer_id: fixture.batch.reviewer_id,
    reason: 'Checked against the selected exact evidence.',
    ...overrides
  };
}

async function publicationSummary(fixture) {
  return fixture.review.getSelectedPublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fixture.batch.selected_review_batch_id,
    reviewer_id: fixture.batch.reviewer_id
  });
}

function publicationInput(fixture, summary) {
  return {
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fixture.batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: fixture.batch.reviewer_id
  };
}

async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const receipt = await prepareOrdinaryAnalysisResultPackage({
    job: saved.job,
    sourceDirectory: saved.sourceDirectory,
    outputDirectory: path.join(saved.root, 'excluded-trust-regression-package'),
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
  });
  const snapshot = createFilePhase1AStore({
    directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true
  }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({
    directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null }
  }).read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const batch = prepareSelectedReviewBatch({ snapshot, job: saved.job, receipt, audit, draft,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: snapshot.candidates.slice(0, 2).map(row => row.candidate_id),
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:00:00.000Z' });
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_batches = [structuredClone(batch)];
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T14:30:00.000Z' });
  return { snapshot, batch, store, review, sourceDirectory: saved.sourceDirectory };
}

async function publishInitial(fixtureValue) {
  const accepted = await fixtureValue.review.appendSelectedBatchDecision(decision(fixtureValue, 0));
  const deferred = await fixtureValue.review.appendSelectedBatchDecision(decision(fixtureValue, 1, {
    expected_overlay_head_id: accepted.review_overlay_id
  }));
  const summary = await publicationSummary(fixtureValue);
  const release = await fixtureValue.review.publishReviewedStoryline(
    publicationInput(fixtureValue, summary));
  return { accepted, deferred, release };
}

function reSignAlteredRelease(entry, releaseId, change) {
  const state = structuredClone(entry.state);
  const priorRelease = state.releases[releaseId];
  const priorReviewed = state.reviewed_snapshots[priorRelease.reviewed_snapshot_id];
  const priorTrust = state.trust_envelopes[priorReviewed.trust_envelope_id];
  const trustBody = structuredClone(priorTrust);
  delete trustBody.trust_envelope_id;
  change(trustBody.excluded_items[0]);
  const trust = { trust_envelope_id: contentId('trust-envelope', trustBody), ...trustBody };
  const reviewedBody = structuredClone(priorReviewed);
  delete reviewedBody.reviewed_snapshot_id;
  reviewedBody.trust_envelope_id = trust.trust_envelope_id;
  const reviewed = { reviewed_snapshot_id: contentId('reviewed-snapshot', reviewedBody), ...reviewedBody };
  const releaseBody = structuredClone(priorRelease);
  delete releaseBody.storyline_release_id;
  releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
  const release = { storyline_release_id: contentId('storyline-release', releaseBody), ...releaseBody };
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  return { state, release };
}

test('selected release refuses re-signed excluded outcome drift', async t => {
  const prepared = await fixture(t);
  const { release } = await publishInitial(prepared);
  const entry = await prepared.store.readVersioned(prepared.snapshot.analysis_snapshot_id);
  for (const change of [
    row => { row.review_state = 'PROPOSED'; },
    row => { row.disposition = row.disposition === 'open_world' ? 'resolved' : 'open_world'; }
  ]) {
    const altered = reSignAlteredRelease(entry, release.storyline_release_id, change);
    const reader = createSavedStorylineReadScopeReader({ directory: prepared.sourceDirectory,
      reviewStore: { readByStorylineReleaseId: async id => id === altered.release.storyline_release_id
        ? { analysis_snapshot_id: prepared.snapshot.analysis_snapshot_id,
          version: entry.version, state: altered.state }
        : null } });
    await assert.rejects(reader.read({ storyline_release_id: altered.release.storyline_release_id }),
      /READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID/);
  }
});

test('historical excluded outcome remains readable after a later decision', async t => {
  const prepared = await fixture(t);
  const first = await publishInitial(prepared);
  await prepared.review.appendSelectedBatchDecision(decision(prepared, 1, {
    decision_request_id: '77777777-7777-4777-8777-777777777777',
    decision: 'REJECT', revision_intent: 'REPLACE_TERMINAL',
    expected_displayed_revision_id: first.deferred.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', first.deferred.reviewed_value),
    expected_overlay_head_id: first.deferred.review_overlay_id,
    reason: 'The later decision rejects the same proposal.'
  }));
  const summary = await publicationSummary(prepared);
  await prepared.review.publishReviewedStoryline(publicationInput(prepared, summary));
  const historical = await createSavedStorylineReadScopeReader({
    directory: prepared.sourceDirectory, reviewStore: prepared.store
  }).read({ storyline_release_id: first.release.storyline_release_id });
  const oldOutcome = historical.trust.excluded_items.find(row =>
    row.candidate_id === prepared.batch.items[1].candidate_id);
  assert.equal(oldOutcome.review_state, 'DEFERRED');
});
