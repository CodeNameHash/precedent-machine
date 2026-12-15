const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createFilePhase1AStore,
  createMemoryPhase1AStore,
  createPhase1AAnalysis
} = require('../lib/storylines/phase1a-analysis');
const {
  createOrderedSectionFixture,
  createOrderedSectionProvider,
  createOrderedSectionSourceCore
} = require('./helpers/phase1c-ordered-section-fixture');

const selectorVersion = 'ordered-section-context/2.0.0';
const idempotencyKey = 'recent-context-cold-reopen';

function createAnalysis(fixture, provider, store) {
  return createPhase1AAnalysis({
    sourceCore: createOrderedSectionSourceCore(fixture),
    provider,
    store,
    extractionProfile: fixture.profile
  });
}

async function startAndResume(analysis, fixture) {
  const started = await analysis.startStorylineAnalysis({
    transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: idempotencyKey,
    ordered_section: fixture.orderedSection
  });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { started, result };
}

test('V2 cold reopen preserves the next request, candidates and final snapshot identity', async (t) => {
  const fixture = createOrderedSectionFixture();
  fixture.profile.context_selector_version = selectorVersion;
  fixture.profile.limits.max_context_items = 2;

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phase1a-recent-context-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const interruptedProvider = createOrderedSectionProvider({ failOnceOn: 'synthetic-unit:2' });
  const interruptedAnalysis = createAnalysis(fixture, interruptedProvider,
    createFilePhase1AStore({ directory }));
  const interrupted = await startAndResume(interruptedAnalysis, fixture);
  assert.equal(interrupted.result.status, 'partial');

  const reopenedProvider = createOrderedSectionProvider();
  const reopenedAnalysis = createAnalysis(fixture, reopenedProvider,
    createFilePhase1AStore({ directory }));
  const resumed = await reopenedAnalysis.resumeStorylineAnalysis(interrupted.started.analysis_run_id);

  const uninterruptedProvider = createOrderedSectionProvider();
  const uninterruptedAnalysis = createAnalysis(fixture, uninterruptedProvider,
    createMemoryPhase1AStore());
  const uninterrupted = await startAndResume(uninterruptedAnalysis, fixture);

  const nextRequest = request => request.source_unit?.source_unit_id === 'synthetic-unit:2';
  assert.deepEqual(reopenedProvider.requests.find(nextRequest),
    uninterruptedProvider.requests.find(nextRequest));

  const resumedSnapshot = reopenedAnalysis.store.getSnapshot(resumed.analysis_snapshot_id);
  const uninterruptedSnapshot = uninterruptedAnalysis.store.getSnapshot(
    uninterrupted.result.analysis_snapshot_id);
  assert.deepEqual(resumedSnapshot.candidates.map(candidate => candidate.candidate_id),
    uninterruptedSnapshot.candidates.map(candidate => candidate.candidate_id));
  assert.equal(resumed.analysis_snapshot_id, uninterrupted.result.analysis_snapshot_id);
  assert.deepEqual(resumedSnapshot, uninterruptedSnapshot);
  assert.equal(reopenedProvider.parameters.live_call, false);
  assert.equal(uninterruptedProvider.parameters.live_call, false);
});
