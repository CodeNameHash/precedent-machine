'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { DESIGNATIONS_ENV } = require('../lib/server/ordinary-selected-review-runtime');
const { createOrdinarySelectedReviewRuntimeFixture: setup }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });

function createInput(f) {
  return { job_id: f.saved.job.ordinary_analysis_job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' };
}

test('runtime creates, reads and decides only one selected DEVELOPMENT batch', async t => {
  const f = await setup(t);
  assert.deepEqual(Object.keys(f.runtime).sort(), ['appendDecision', 'createBatch', 'readBatch']);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  assert.deepEqual(Object.keys(created).sort(),
    ['analysis_snapshot_id', 'ordinary_analysis_job_id', 'result', 'state']);
  assert.equal(created.state, 'READY');
  assert.equal(created.result.batch.assessment_partition, 'DEVELOPMENT');
  assert.equal(created.result.batch.reviewer_id, reviewer.reviewer_id);
  assert.equal(created.result.items.length, 1);

  const selectedReviewBatchId = created.result.batch.selected_review_batch_id;
  const read = await f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: selectedReviewBatchId }, reviewer);
  assert.deepEqual(read, created);
  const item = read.result.items[0];
  const decided = await f.runtime.appendDecision({
    job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: selectedReviewBatchId,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    decision: 'DEFER', expected_overlay_head_id: null, reason: 'Needs further checking.'
  }, reviewer);
  assert.deepEqual(Object.keys(decided.result).sort(),
    ['candidate_id', 'decision_request_id', 'overlay', 'selected_review_batch_id']);
  assert.equal(decided.result.decision_request_id, '22222222-2222-4222-8222-222222222222');
  assert.equal(decided.result.overlay.review_state, 'DEFERRED');
  assert.equal(JSON.stringify(decided).includes('selected_review_decision_operations'), false);
  await assert.rejects(f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: selectedReviewBatchId }, { reviewer_id: 'lawyer-other' }),
  /SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH/);
  assert.equal(f.releases, 4);
});

test('public input and authenticated identity are copied before the first await', async t => {
  const f = await setup(t);
  const input = createInput(f);
  const auth = { reviewer_id: 'lawyer-ben' };
  const pending = f.runtime.createBatch(input, auth);
  input.mode = 'EXCEPTION';
  input.selected_candidate_ids[0] = `candidate:${'f'.repeat(64)}`;
  auth.reviewer_id = 'lawyer-attacker';
  const created = await pending;
  assert.equal(created.result.batch.mode, 'CALIBRATION');
  assert.equal(created.result.batch.reviewer_id, 'lawyer-ben');
  assert.equal(created.result.batch.items[0].candidate_id, f.snapshot.candidates[0].candidate_id);
});

test('reviewer identity and assessment partition cannot enter through public input', async t => {
  const f = await setup(t);
  for (const extra of [
    { reviewer_id: 'attacker' }, { assessment_partition: 'EVALUATION' },
    { analysis_snapshot_id: f.saved.job.outcome.analysis_snapshot_id }
  ]) {
    await assert.rejects(f.runtime.createBatch({ ...createInput(f), ...extra }, reviewer),
      /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  }
  await assert.rejects(f.runtime.createBatch(createInput(f), { reviewer_id: '' }),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_AUTH_INVALID/);
  assert.equal(f.opens, 0);
});

test('invalid batch and decision fields fail before opening a private result package', async t => {
  const f = await setup(t);
  const validDecision = { job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}`,
    candidate_id: `candidate:${'f'.repeat(64)}`,
    decision_request_id: '33333333-3333-4333-8333-333333333333',
    expected_displayed_revision_id: `revision:${'f'.repeat(64)}`,
    expected_displayed_value_id: `ordinary-draft-value:${'f'.repeat(64)}`,
    expected_overlay_head_id: null, decision: 'DEFER', reason: 'Invalid.' };
  let nested = {};
  for (let index = 0; index < 40; index++) nested = { nested };
  const invalidCalls = [
    () => f.runtime.createBatch({ ...createInput(f), mode: 'AUTO' }, reviewer),
    () => f.runtime.createBatch({ ...createInput(f), selected_candidate_ids: [] }, reviewer),
    () => f.runtime.createBatch({ ...createInput(f),
      selected_candidate_ids: [f.snapshot.candidates[0].candidate_id,
        f.snapshot.candidates[0].candidate_id] }, reviewer),
    () => f.runtime.createBatch({ ...createInput(f), request_id: 'not-a-request' }, reviewer),
    () => f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: 'not-a-batch' }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, decision: 'RECONSIDER' }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, decision: 'EDIT',
      edited_value: { text: 'x'.repeat(131072) } }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, decision: 'EDIT', edited_value: nested }, reviewer)
  ];
  for (const call of invalidCalls) {
    await assert.rejects(call(), /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  }
  assert.equal(f.opens, 0);
});

test('closed public and authenticated inputs reject accessors without invoking them', async t => {
  const f = await setup(t);
  let invoked = 0;
  const publicInput = createInput(f);
  Object.defineProperty(publicInput, 'mode', { enumerable: true, get() { invoked++; return 'CALIBRATION'; } });
  await assert.rejects(f.runtime.createBatch(publicInput, reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  const auth = {};
  Object.defineProperty(auth, 'reviewer_id', { enumerable: true, get() { invoked++; return 'lawyer-ben'; } });
  await assert.rejects(f.runtime.createBatch(createInput(f), auth),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_AUTH_INVALID/);
  const decision = { job_id: f.saved.job.ordinary_analysis_job_id };
  Object.defineProperty(decision, 'decision', { enumerable: true, get() { invoked++; return 'EDIT'; } });
  await assert.rejects(f.runtime.appendDecision(decision, reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  const sparse = createInput(f);
  sparse.selected_candidate_ids.length = 2;
  await assert.rejects(f.runtime.createBatch(sparse, reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  const inherited = Object.assign(Object.create({ toJSON() {
    invoked++;
    return createInput(f);
  } }), createInput(f));
  await assert.rejects(f.runtime.createBatch(inherited, reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  assert.equal(invoked, 0);
  assert.equal(f.opens, 0);
});

test('designation map is closed, bounded and required only for creating a batch', async t => {
  const f = await setup(t);
  f.env[DESIGNATIONS_ENV] = JSON.stringify([{ job_id: f.saved.job.ordinary_analysis_job_id,
    assessment_partition: 'EVALUATION' }]);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  const withoutMap = await setup(t, { designations: false });
  await assert.rejects(withoutMap.runtime.createBatch(createInput(withoutMap), reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_DESIGNATIONS_INVALID/);
  const changedEnv = { ...f.env };
  delete changedEnv[DESIGNATIONS_ENV];
  const reopened = f.createRuntime(changedEnv);
  const read = await reopened.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id }, reviewer);
  assert.equal(created.result.batch.assessment_partition, 'DEVELOPMENT');
  assert.equal(read.result.batch.selected_review_batch_id, created.result.batch.selected_review_batch_id);

  for (const designation of [
    'not-json',
    JSON.stringify([{ job_id: f.saved.job.ordinary_analysis_job_id,
      assessment_partition: 'EVALUATION' }]),
    JSON.stringify([
      { job_id: f.saved.job.ordinary_analysis_job_id, assessment_partition: 'DEVELOPMENT' },
      { job_id: f.saved.job.ordinary_analysis_job_id, assessment_partition: 'DEVELOPMENT' }
    ])
  ]) {
    const invalid = f.createRuntime({ ...f.env, [DESIGNATIONS_ENV]: designation });
    await assert.rejects(invalid.createBatch(createInput(f), reviewer),
      /ORDINARY_SELECTED_REVIEW_RUNTIME_DESIGNATIONS_INVALID/);
  }
});

test('wrong delivered identity and changed stored snapshot are refused and released', async t => {
  const wrongPackage = await setup(t);
  wrongPackage.openedSourceBundleId = `local-source-bundle:${'f'.repeat(64)}`;
  await assert.rejects(wrongPackage.runtime.createBatch(createInput(wrongPackage), reviewer),
    /ORDINARY_ANALYSIS_VERIFIED_PACKAGE_DELIVERY_INVALID/);
  assert.equal(wrongPackage.releases, 1);

  const changed = await setup(t);
  const created = await changed.runtime.createBatch(createInput(changed), reviewer);
  const entry = await changed.memory.readVersioned(changed.saved.job.outcome.analysis_snapshot_id);
  entry.state.analysis_snapshot.transaction_id = 'transaction:changed';
  await changed.memory.compareAndSwap(changed.saved.job.outcome.analysis_snapshot_id,
    entry.version, entry.state);
  await assert.rejects(changed.runtime.readBatch({ job_id: changed.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id }, reviewer),
  /ORDINARY_SELECTED_REVIEW_RUNTIME_WORKSPACE_SNAPSHOT_MISMATCH/);
  assert.equal(changed.releases, 2);
});

test('another verified job cannot borrow a selected batch that shares its snapshot', async t => {
  const f = await setup(t);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  const secondJob = structuredClone(f.saved.job);
  secondJob.request.public.selection_key = 'second-job-same-snapshot';
  secondJob.ordinary_analysis_job_id = contentId('ordinary-analysis-job', secondJob.request);
  const secondDirectory = path.join(f.saved.root, 'second-selected-review-runtime-package');
  const secondReceipt = await prepareOrdinaryAnalysisResultPackage({ job: secondJob,
    sourceDirectory: f.saved.sourceDirectory, outputDirectory: secondDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  f.currentJob = secondJob;
  f.openedReceipt = secondReceipt;
  f.openedDirectory = secondDirectory;
  await assert.rejects(f.runtime.readBatch({ job_id: secondJob.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id }, reviewer),
  /ORDINARY_SELECTED_REVIEW_RUNTIME_BATCH_PACKAGE_MISMATCH/);
  const item = created.result.items[0];
  await assert.rejects(f.runtime.appendDecision({ job_id: secondJob.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '33333333-3333-4333-8333-333333333333',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    decision: 'DEFER', expected_overlay_head_id: null, reason: 'Must not write.'
  }, reviewer), /ORDINARY_SELECTED_REVIEW_RUNTIME_BATCH_PACKAGE_MISMATCH/);
  const state = await f.memory.read(f.saved.job.outcome.analysis_snapshot_id);
  assert.deepEqual(state.review_overlays, []);
  assert.equal(Object.hasOwn(state, 'selected_review_decision_operations'), false);
  assert.equal(f.releases, 3);
});

test('runtime returns unchanged not-found and pending states without review writes', async t => {
  const f = await setup(t);
  f.currentJob = null;
  assert.deepEqual(await f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}` }, reviewer),
  { state: 'NOT_FOUND' });
  f.currentJob = { ...f.saved.job, status: 'PAUSED', outcome: {
    code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
    total_source_units: f.saved.job.outcome.total_source_units } };
  assert.deepEqual(await f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}` }, reviewer), {
    state: 'PENDING', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_status: 'PAUSED', reason: 'ANALYSIS_NOT_READY'
  });
  assert.equal(f.opens, 0);
});
