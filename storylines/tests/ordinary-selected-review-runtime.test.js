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
const { prepareSelectedReviewBatch }
  = require('../lib/storylines/ordinary-selected-review-batch');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { createOrdinarySelectedReviewRuntimeFixture: setup }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });

function createInput(f) {
  return { job_id: f.saved.job.ordinary_analysis_job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' };
}

test('authored runtime rejects browser identity, accessors and incomplete input before package access', async t => {
  const f = await setup(t);
  const before = f.opens;
  let getterCalls = 0;
  const accessor = {};
  Object.defineProperty(accessor, 'job_id', { enumerable: true,
    get() { getterCalls++; return f.saved.job.ordinary_analysis_job_id; } });
  for (const input of [accessor, {}, { job_id: f.saved.job.ordinary_analysis_job_id,
    reviewer_id: 'browser-identity' }, { action: 'append_lawyer_authored_fact' }]) {
    await assert.rejects(() => f.runtime.appendLawyerAuthoredFact(input, reviewer));
  }
  assert.equal(getterCalls, 0);
  assert.equal(f.opens, before);
});

test('authored runtime binds the saved package and reviewer, preserves source text and retries exactly', async t => {
  const f = await setup(t);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  const batchId = created.result.batch.selected_review_batch_id;
  const scope = { job_id: f.saved.job.ordinary_analysis_job_id, selected_review_batch_id: batchId };
  const before = await f.runtime.readAuthoringWorkspace(scope, reviewer);
  assert.equal(before.result.lawyer_fact_head_id, null);
  const evidence = f.snapshot.candidates[0].evidence;
  const input = { ...scope, analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    authoring_request_id: '88888888-8888-4888-8888-888888888888', effect: 'ADD_MISSING_FACT',
    source_candidate_id: null, expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null, expected_authored_value_id: null,
    concept_id: 'entity.alias', value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: evidence.evidence_span_id,
      evidence_span_ids: [evidence.evidence_span_id] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Test an explicit source-backed addition.' };
  const first = await f.runtime.appendLawyerAuthoredFact(input, reviewer);
  assert.equal(first.result.reviewer_id, reviewer.reviewer_id);
  assert.equal(first.result.analysis_snapshot_id, f.snapshot.analysis_snapshot_id);
  assert.deepEqual(await f.runtime.appendLawyerAuthoredFact(input, reviewer), first);
  const after = await f.runtime.readAuthoringWorkspace(scope, reviewer);
  assert.equal(after.result.lawyer_fact_head_id, first.result.lawyer_fact_id);
  assert.deepEqual(after.result.source_units, before.result.source_units);
  assert.equal(after.result.lawyer_authored_facts.length, 1);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(saved.state.analysis_snapshot, f.snapshot);
  await assert.rejects(() => f.runtime.appendLawyerAuthoredFact({ ...input,
    analysis_snapshot_id: `analysis-snapshot:${'f'.repeat(64)}` }, reviewer), /WORKSPACE_SNAPSHOT_MISMATCH/);
  assert.deepEqual(await f.memory.readVersioned(f.snapshot.analysis_snapshot_id), saved);
  const item = created.result.items[0];
  await f.runtime.appendDecision({ ...scope, candidate_id: item.candidate_id,
    decision_request_id: '99999999-9999-4999-8999-999999999999',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'DEFER', reason: 'Leave extraction for later review.' }, reviewer);
  const summary = await f.runtime.getPublicationSummary(scope, reviewer);
  assert.equal(summary.result.schema, 'storylines-selected-review-publication-summary/2.0.0');
  assert.equal(summary.result.status, 'READY');
  const published = await f.runtime.publishReviewedVersion({ ...scope,
    publication_confirmation_id: summary.result.publication_confirmation_id,
    expected_store_version: summary.result.expected_store_version,
    expected_overlay_head_id: summary.result.expected_overlay_head_id,
    expected_active_release_id: summary.result.expected_active_release_id }, reviewer);
  const publishedState = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  const reviewed = publishedState.state.reviewed_snapshots[published.result.reviewed_snapshot_id];
  assert.deepEqual(reviewed.accepted_lawyer_facts, [first.result]);
  assert.deepEqual(publishedState.state.analysis_snapshot, f.snapshot);
  assert.equal(f.opens, f.releases);
});

test('runtime creates, reads and decides only one selected DEVELOPMENT batch', async t => {
  const f = await setup(t);
  assert.deepEqual(Object.keys(f.runtime).sort(), ['acceptNarrative', 'appendDecision', 'appendLawyerAuthoredFact', 'createBatch',
    'editNarrative', 'getNarrativeGenerationStatus',
    'getNegativeDisclosurePublicationSummary', 'getNegativeDisclosureStatus', 'getPublicationSummary',
    'listReviewGroups', 'prepareNarrativeGeneration', 'prepareNegativeDisclosure', 'publishNegativeDisclosureReviewedVersion',
    'publishReviewedVersion', 'readAuthoringWorkspace', 'readBatch', 'readNarrative', 'readNarrativeSupport', 'readNegativeDisclosureResult',
    'readNegativeDisclosureSource', 'replayCorrection', 'retryNegativeDisclosure']);
  assert.deepEqual(await f.runtime.listReviewGroups({ job_id: f.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: null, limit: 10 }, reviewer), {
    state: 'READY', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    result: { total_group_count: 0, groups: [], next_cursor: null }
  });
  await assert.rejects(f.runtime.listReviewGroups({ job_id: f.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}`, limit: 10 }, reviewer),
  /SELECTED_REVIEW_BATCH_CURSOR_INVALID/);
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
  assert.equal(f.releases, 6);
});

test('runtime publishes one package-bound selection, a successor and an exact historical retry', async t => {
  const f = await setup(t);
  async function createAccepted(candidate, requestId, decisionRequestId, expectedHead) {
    const created = await f.runtime.createBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
      mode: 'CALIBRATION', selected_candidate_ids: [candidate.candidate_id], request_id: requestId }, reviewer);
    const item = created.result.items[0];
    const decided = await f.runtime.appendDecision({ job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: created.result.batch.selected_review_batch_id,
      candidate_id: item.candidate_id, decision_request_id: decisionRequestId,
      expected_displayed_revision_id: item.current_displayed_revision_id,
      expected_displayed_value_id: item.current_displayed_value_id,
      expected_overlay_head_id: expectedHead, decision: 'ACCEPT', reason: 'Checked against the cited source.' }, reviewer);
    return { created, decided };
  }
  const first = await createAccepted(f.snapshot.candidates[0],
    '66666666-6666-4666-8666-666666666666', '77777777-7777-4777-8777-777777777777', null);
  const firstBatchId = first.created.result.batch.selected_review_batch_id;
  const firstSummary = await f.runtime.getPublicationSummary({
    job_id: f.saved.job.ordinary_analysis_job_id, selected_review_batch_id: firstBatchId
  }, reviewer);
  assert.equal(firstSummary.result.status, 'READY');
  assert.equal(firstSummary.result.coverage_state, 'PARTIAL');
  assert.equal(firstSummary.result.legal_coverage_confirmation, 'NONE');
  const firstInput = { job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: firstBatchId,
    publication_confirmation_id: firstSummary.result.publication_confirmation_id,
    expected_store_version: firstSummary.result.expected_store_version,
    expected_overlay_head_id: firstSummary.result.expected_overlay_head_id,
    expected_active_release_id: firstSummary.result.expected_active_release_id };
  const firstPublished = await f.runtime.publishReviewedVersion(firstInput, reviewer);
  assert.equal(firstPublished.result.parent_release_id, null);

  const second = await createAccepted(f.snapshot.candidates[1],
    '88888888-8888-4888-8888-888888888888', '99999999-9999-4999-8999-999999999999',
    first.decided.result.overlay.review_overlay_id);
  const secondBatchId = second.created.result.batch.selected_review_batch_id;
  const secondSummary = await f.runtime.getPublicationSummary({
    job_id: f.saved.job.ordinary_analysis_job_id, selected_review_batch_id: secondBatchId
  }, reviewer);
  assert.equal(secondSummary.result.status, 'READY');
  assert.ok(secondSummary.result.prior_version.outcomes.some(outcome =>
    outcome.candidate_id === f.snapshot.candidates[0].candidate_id
      && outcome.outcome === 'CARRIED_CURRENT_ACCEPTED_REVISION'));
  const secondPublished = await f.runtime.publishReviewedVersion({
    job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: secondBatchId,
    publication_confirmation_id: secondSummary.result.publication_confirmation_id,
    expected_store_version: secondSummary.result.expected_store_version,
    expected_overlay_head_id: secondSummary.result.expected_overlay_head_id,
    expected_active_release_id: secondSummary.result.expected_active_release_id
  }, reviewer);
  assert.equal(secondPublished.result.parent_release_id, firstPublished.result.storyline_release_id);
  const retriedFirst = await f.runtime.publishReviewedVersion(firstInput, reviewer);
  assert.deepEqual(retriedFirst, firstPublished);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(saved.state.release_pointer.active_release_id, secondPublished.result.storyline_release_id);
  assert.equal(saved.state.release_pointer.former_release_id, firstPublished.result.storyline_release_id);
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
    () => f.runtime.appendDecision({ ...validDecision, revision_intent: 'RECONSIDER' }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, revision_intent: null }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, decision: 'EDIT',
      edited_value: { text: 'x'.repeat(131072) } }, reviewer),
    () => f.runtime.appendDecision({ ...validDecision, decision: 'EDIT', edited_value: nested }, reviewer),
    () => f.runtime.getPublicationSummary({ job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: 'not-a-batch' }, reviewer),
    () => f.runtime.publishReviewedVersion({ job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: validDecision.selected_review_batch_id,
      publication_confirmation_id: `selected-publication-confirmation:${'f'.repeat(64)}`,
      expected_store_version: 1, expected_overlay_head_id: null,
      expected_active_release_id: null, reviewer_id: 'browser-owned' }, reviewer),
    () => f.runtime.replayCorrection({
      source_job_id: f.saved.job.ordinary_analysis_job_id,
      target_job_id: f.saved.job.ordinary_analysis_job_id,
      source_selected_review_batch_id: validDecision.selected_review_batch_id,
      target_selected_review_batch_id: validDecision.selected_review_batch_id,
      source_review_overlay_id: `review-overlay:${'f'.repeat(64)}`,
      replay_request_id: '44444444-4444-4444-8444-444444444444',
      expected_source_overlay_head_id: null,
      expected_target_overlay_head_id: null
    }, reviewer)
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

test('selected 1.2 instructions permit a DEVELOPMENT review group without accepting or publishing facts', async t => {
  const f = await setup(t, { extractionPromptVersion: '1.2.0' });
  assert.equal(f.saved.job.schema, 'storylines-ordinary-analysis-job/1.4.0');
  assert.equal(f.receipt.request_binding.extraction_prompt_version, '1.2.0');
  const originalSnapshot = structuredClone(f.snapshot);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  const batch = created.result.batch;
  assert.equal(batch.assessment_partition, 'DEVELOPMENT');
  assert.equal(batch.qualification_effect, 'NONE');
  assert.equal(batch.ordinary_analysis_job_id, f.saved.job.ordinary_analysis_job_id);
  assert.equal(batch.result_package_receipt_id, f.receipt.receipt_id);
  const read = await f.createRuntime().readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: batch.selected_review_batch_id }, reviewer);
  assert.deepEqual(read, created);
  const workspace = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(workspace.state.analysis_snapshot, originalSnapshot);
  assert.deepEqual(workspace.state.review_overlays, []);
  assert.deepEqual(workspace.state.releases, {});
  assert.deepEqual(workspace.state.release_pointer, { active_release_id: null, former_release_id: null });
  assert.equal(f.opens, f.releases);
});

test('selected1.5 role-source review checks exact canonical selection and saved run without acceptance',async t=>{
 for(const sourceText of ['Jane was Chief Executive Officer.','Representatives met.']){
  const f=await setup(t,{extractionPromptVersion:'1.3.0',roleSourceSelection:true,sourceText,
   extractionProfile:require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
   sourceAuditProfile:require('../lib/server/ordinary-analysis-profile-resolver').BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE});
  assert.equal(f.saved.job.schema,'storylines-ordinary-analysis-job/1.5.0');
  const created=await f.runtime.createBatch(createInput(f),reviewer);assert.equal(created.result.batch.assessment_partition,'DEVELOPMENT');assert.equal(created.result.batch.qualification_effect,'NONE');
  assert.equal(created.result.batch.schema,'storylines-ordinary-selected-review-batch/1.1.0');
  assert.deepEqual(created.result.batch.role_source_selection,f.saved.job.request.binding.role_source_selection);
  const {assertSelectedReviewBatch}=require('../lib/storylines/ordinary-selected-review-batch');
  const exactSnapshot=createFilePhase1AStore({directory:path.join(f.saved.root,'selected-review-runtime-package','analysis')}).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  for(const change of [batch=>{batch.assessment_partition='EVALUATION';},batch=>{delete batch.role_source_selection;},batch=>{batch.schema='storylines-ordinary-selected-review-batch/1.0.0';},batch=>{batch.role_source_selection.persistent_source_evidence={version:'forged'};}]){
   const changed=structuredClone(created.result.batch);change(changed);
   assert.throws(()=>assertSelectedReviewBatch(changed,exactSnapshot));
  }
  if(exactSnapshot.audit_extraction_context){
   const changed=structuredClone(exactSnapshot);changed.audit_extraction_context.selection.sources[0].text_sha256='0'.repeat(64);
   assert.throws(()=>assertSelectedReviewBatch(created.result.batch,changed));
  }
  const workspace=await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);assert.deepEqual(workspace.state.review_overlays,[]);assert.deepEqual(workspace.state.releases,{});
  const item=created.result.items[0];
  const decided=await f.runtime.appendDecision({job_id:f.saved.job.ordinary_analysis_job_id,
   selected_review_batch_id:created.result.batch.selected_review_batch_id,candidate_id:item.candidate_id,
   decision_request_id:'22222222-2222-4222-8222-222222222222',expected_displayed_revision_id:item.current_displayed_revision_id,
   expected_displayed_value_id:item.current_displayed_value_id,expected_overlay_head_id:null,decision:'DEFER',reason:'Needs source review.'},reviewer);
  assert.equal(decided.result.overlay.review_state,'DEFERRED');
  const reopened=await f.createRuntime().readBatch({job_id:f.saved.job.ordinary_analysis_job_id,
   selected_review_batch_id:created.result.batch.selected_review_batch_id},reviewer);
  assert.equal(reopened.result.items[0].current_review_state,'DEFERRED');
  const packageStore=createFilePhase1AStore({directory:path.join(f.saved.root,'selected-review-runtime-package','analysis')});
  const run=packageStore.getRun(f.saved.job.outcome.analysis_run_id),option=f.saved.job.request.binding.role_source_selection.persistent_source_evidence;
  assert.deepEqual(run.persistent_source_evidence,option??undefined);assert.equal(Object.hasOwn(run,'persistent_source_evidence'),option!==null);
  packageStore.updateRun(run.analysis_run_id,'ready',{persistent_source_evidence:{version:'forged'}});
  await assert.rejects(f.createRuntime().readBatch({job_id:f.saved.job.ordinary_analysis_job_id,selected_review_batch_id:created.result.batch.selected_review_batch_id},reviewer),/PACKAGE_INVALID/);
  assert.equal(f.opens,f.releases);
 }
});

test('selected 1.2 EVALUATION input cannot create a development review group', async t => {
  const f = await setup(t, { assessmentPartition: 'EVALUATION', extractionPromptVersion: '1.2.0' });
  await assert.rejects(f.runtime.createBatch(createInput(f), reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_JOB_NOT_DESIGNATED/);
  assert.equal(await f.memory.readVersioned(f.snapshot.analysis_snapshot_id), null);
  assert.equal(f.opens, f.releases);
});

test('immutable job designation is required only for creating a batch', async t => {
  const f = await setup(t);
  const created = await f.runtime.createBatch(createInput(f), reviewer);
  const withoutMap = await setup(t, { assessmentPartition: 'EVALUATION' });
  await assert.rejects(withoutMap.runtime.createBatch(createInput(withoutMap), reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_JOB_NOT_DESIGNATED/);
  const reopened = f.createRuntime({ ...f.env,
    STORYLINES_SELECTED_REVIEW_JOB_DESIGNATIONS: 'hostile-ignored-value' });
  const read = await reopened.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id }, reviewer);
  assert.equal(created.result.batch.assessment_partition, 'DEVELOPMENT');
  assert.equal(read.result.batch.selected_review_batch_id, created.result.batch.selected_review_batch_id);
});

test('legacy jobs cannot create but can read and decide an existing saved group', async t => {
  const f = await setup(t, { assessmentPartition: null });
  await assert.rejects(f.runtime.createBatch(createInput(f), reviewer),
    /ORDINARY_SELECTED_REVIEW_RUNTIME_JOB_NOT_DESIGNATED/);
  const packageDirectory = path.join(f.saved.root, 'selected-review-runtime-package');
  const snapshot = createFilePhase1AStore({ directory: path.join(packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: packageDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: packageDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: f.saved.job.outcome.analysis_run_id });
  const batch = prepareSelectedReviewBatch({ snapshot, job: f.saved.job, receipt: f.receipt,
    audit, draft, mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [snapshot.candidates[0].candidate_id],
    request_id: '44444444-4444-4444-8444-444444444444', reviewer_id: reviewer.reviewer_id,
    created_at: '2026-09-06T15:00:00.000Z' });
  await f.memory.appendSelectedReviewBatch({ snapshot, batch });
  const read = await f.runtime.readBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: batch.selected_review_batch_id }, reviewer);
  const item = read.result.items[0];
  const decided = await f.runtime.appendDecision({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: batch.selected_review_batch_id, candidate_id: item.candidate_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'DEFER', reason: 'Legacy saved group.' }, reviewer);
  assert.equal(decided.result.overlay.review_state, 'DEFERRED');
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
