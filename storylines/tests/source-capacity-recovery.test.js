const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../lib/storylines/phase1a-analysis');
const recovery = require('../lib/storylines/source-capacity-recovery');
const oldProfile = require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const newProfile = require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;

test('capacity contract permits only the explicit capacity-only pair', () => {
  recovery.assertCapacityProfilePair(oldProfile, newProfile);
  for (const mutate of [p => p.limits.max_context_bytes++, p => p.version = '2.10.0',
    p => p.limits.max_extraction_request_bytes--]) {
    const changed = structuredClone(newProfile); mutate(changed);
    assert.throws(() => recovery.assertCapacityProfilePair(oldProfile, changed));
  }
});

test('portable historical prefix is rebuilt without transport and refuses altered evidence', async () => {
  const h = require('./helpers/phase1c-ordered-section-fixture');
  const f = h.createOrderedSectionFixture(), unit = f.source_units[0];
  const sourceCore = h.createOrderedSectionSourceCore(f), store = engine.createMemoryPhase1AStore();
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({ provider: 'SYNTHETIC', model: 'NO_NETWORK',
    complete: async () => ({ candidates: [], unresolved_references: Array.from({ length: 28 }, (_, i) => ({
      reference_text: `${i} ${'unresolved '.repeat(300)}`, quotation: unit.text })),
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) });
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: oldProfile });
  const start = await analysis.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    extraction_profile_id: oldProfile.profile_id, idempotency_key: 'synthetic-capacity-prefix', ordered_section: f.orderedSection,
    extraction_prompt_version: '1.4.0', persistent_source_evidence: { version: 'storylines-persistent-source-evidence/1.0.0',
      sources: [{ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
        ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, unit[k]])) }] } });
  await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  const originalRun = structuredClone(store.getRun(start.analysis_run_id));
  // Reproduce the old save ordering: the received response exists but its unit result was not committed.
  originalRun.completed_source_unit_ids = []; originalRun.unit_results = {};
  const originalModelRuns = store.listModelRuns(start.analysis_run_id);
  const input = { originalRun, originalModelRuns, sourceCore, boundary: 1 };
  const before = JSON.stringify({ originalRun, originalModelRuns });
  const result = await recovery.prepareCapacityRecoveryPrefix(input);
  assert.equal(result.receipt.provider_calls, 0);
  assert.equal(result.historicalPrefix.completed_source_unit_ids.length, 1);
  assert.equal(JSON.stringify({ originalRun, originalModelRuns }), before);
  for (const mutate of [x => x.originalModelRuns.push(x.originalModelRuns[0]),
    x => x.originalModelRuns[0].response.output.unresolved_references.pop(),
    x => x.originalModelRuns[0].request.source_unit.text = 'changed',
    x => x.originalRun.extraction_prompt_start_input.idempotency_key = 'changed',
    x => x.originalRun.unit_results.foreign = { candidates: [] },
    x => x.originalRun.transaction_id = 'foreign',
    x => x.originalRun.context_checkpoints[0].prior_result_count++,
    x => x.boundary = 2]) {
    const changed = { ...structuredClone({ originalRun, originalModelRuns, boundary: 1 }), sourceCore };
    mutate(changed); await assert.rejects(recovery.prepareCapacityRecoveryPrefix(changed));
  }
  for (const key of ['extraction_profile_version', 'source_unit_digest', 'prompt_template_digest']) {
    const changed = { ...structuredClone({ originalRun, originalModelRuns, boundary: 1 }), sourceCore };
    const row = changed.originalModelRuns[0]; row[key] = 'resealed-wrong-metadata';
    changed.originalModelRuns[0] = engine.createCompletedModelRunRecord(row);
    await assert.rejects(recovery.prepareCapacityRecoveryPrefix(changed), /CAPACITY_RECOVERY_MODEL_/);
  }
  const { createCapacityRecoveryController } = require('../lib/storylines/source-capacity-recovery-controller');
  const controller = await createCapacityRecoveryController(input), replayStore = engine.createMemoryPhase1AStore();
  assert(Object.isFrozen(controller.provider));
  assert.throws(() => engine.createPhase1AAnalysis({ sourceCore, store: replayStore, extractionProfile: newProfile,
    provider: { ...controller.provider, complete() { throw Error('FAKE_PROVIDER'); } } }), /CAPACITY_RECOVERY_PROVIDER_REQUIRED/);
  const replayAnalysis = engine.createPhase1AAnalysis({ sourceCore, store: replayStore,
    extractionProfile: newProfile, provider: controller.provider });
  const replayStart = await replayAnalysis.startStorylineAnalysis(controller.startInput);
  await replayAnalysis.resumeStorylineAnalysis(replayStart.analysis_run_id);
  const replayRun = replayStore.getRun(replayStart.analysis_run_id);
  assert.equal(replayRun.completed_source_unit_ids.length, 1, JSON.stringify(replayRun.failure));
  assert.equal(controller.provider.replayCallCount, 1);
  assert.equal(controller.provider.liveCallCount, 0);
  const cached = replayStore.listModelRuns(replayStart.analysis_run_id).find(r => r.status === 'COMPLETED');
  const { deriveCapacityRecoveryResponse } = require('../lib/storylines/source-capacity-recovery-controller');
  const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
  for (const mutate of [r => r.section_context.unresolved_references.push({ reference_text: 'extra' }),
    r => r.prompt_template.text += ' changed', r => r.source_unit.text += ' changed',
    r => r.section_context.delivery_summary.omitted_item_count++,
    r => r.section_context.delivery_summary.omitted_item_digest = 'forged',
    r => r.preceding_context_checkpoint.included_item_digest = 'forged']) {
    const changed = structuredClone(cached.request); mutate(changed); changed.request_digest = modelRequestDigest(changed);
    assert.throws(() => deriveCapacityRecoveryResponse({ provider: controller.provider, request: changed }));
  }
  const response = structuredClone(cached.response);
  response.parameters.recipe.historical_context_digest = 'forged';
  const forged = engine.createCompletedModelRunRecord({ analysis_run_id: cached.analysis_run_id,
    purpose: cached.purpose, request: cached.request, response, prompt_template_digest: cached.prompt_template_digest,
    extraction_profile_version: cached.extraction_profile_version, source_unit_digest: cached.source_unit_digest,
    started_at_ms: cached.started_at_ms, completed_at_ms: cached.completed_at_ms });
  const cold = await createCapacityRecoveryController(input), coldStore = engine.createMemoryPhase1AStore();
  const coldAnalysis = engine.createPhase1AAnalysis({ sourceCore, store: coldStore,
    extractionProfile: newProfile, provider: cold.provider });
  await coldAnalysis.startStorylineAnalysis(cold.startInput); coldStore.putModelRun(forged);
  await coldAnalysis.resumeStorylineAnalysis(replayStart.analysis_run_id);
  assert.equal(coldStore.getRun(replayStart.analysis_run_id).completed_source_unit_ids.length, 0);
  assert.match(coldStore.getRun(replayStart.analysis_run_id).failure.message, /CAPACITY_RECOVERY_SAVED_RESPONSE_CHANGED/);
  assert.equal(cold.provider.replayCallCount, 0); assert.equal(cold.provider.liveCallCount, 0);
});

test('actual source63 derives from exact saved records without changing the frozen run', async t => {
  const directory = path.resolve(__dirname, '../.extract-runs/qts-normal-profile210-prompt14-proof-processing-20261019-v1/work');
  if (!fs.existsSync(directory)) return t.skip('Private original run absent');
  const store = engine.createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const originalRun = store.listRuns()[0], originalModelRuns = store.listModelRuns(originalRun.analysis_run_id)
    .filter(record => record.status === 'COMPLETED');
  const sourceCore = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory }).sourceCore;
  const result = await recovery.prepareCapacityRecoveryPrefix({ originalRun, originalModelRuns, sourceCore, boundary: 64 });
  assert.equal(result.historicalPrefix.completed_source_unit_ids.length, 64);
  assert.equal(result.historicalPrefix.unit_results[originalRun.section_manifest.units[63].source_unit_id].candidates.length, 10);
  assert.deepEqual(store.getRun(originalRun.analysis_run_id), originalRun);
  const { createCapacityRecoveryController } = require('../lib/storylines/source-capacity-recovery-controller');
  const controller = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore, boundary: 64 });
  const freshStore = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store: freshStore,
    extractionProfile: newProfile, provider: controller.provider });
  const started = await analysis.startStorylineAnalysis(controller.startInput);
  await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const replayed = freshStore.getRun(started.analysis_run_id);
  assert.equal(replayed.completed_source_unit_ids.length, 64, JSON.stringify(replayed.failure));
  assert.equal(replayed.failure.message, 'CAPACITY_RECOVERY_BOUNDARY_PAUSE');
  assert.equal(replayed.failure.source_unit_id, originalRun.section_manifest.units[64].source_unit_id);
  assert.equal(controller.provider.replayCallCount, 64);
  assert.equal(controller.provider.liveCallCount, 0);
  const boundaryRequest = freshStore.listModelRuns(started.analysis_run_id)
    .find(record => record.request?.sequence_index === 64).request;
  assert.equal(boundaryRequest.section_context.unresolved_references.length, 28);
  assert.equal(boundaryRequest.section_context.delivery_summary.mandatory_items_omitted, 0);
  assert(Buffer.byteLength(JSON.stringify(boundaryRequest)) <= 131072);
  const ordered = freshStore.listModelRuns(started.analysis_run_id).find(record => record.status === 'COMPLETED'
    && record.request.section_context.candidates.length > 1);
  assert(ordered);
  const reordered = structuredClone(ordered.request);
  reordered.section_context.candidates.reverse();
  reordered.request_digest = require('../lib/storylines/phase1a-model-provider').modelRequestDigest(reordered);
  assert.throws(() => require('../lib/storylines/source-capacity-recovery-controller')
    .deriveCapacityRecoveryResponse({ provider: controller.provider, request: reordered }), /PLANNED_REQUEST_CHANGED/);
  const cold = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore, boundary: 64 });
  const coldStore = engine.createMemoryPhase1AStore();
  const coldAnalysis = engine.createPhase1AAnalysis({ sourceCore, store: coldStore,
    extractionProfile: newProfile, provider: cold.provider });
  await coldAnalysis.startStorylineAnalysis(cold.startInput);
  for (const record of freshStore.listModelRuns(started.analysis_run_id).filter(r => r.status === 'COMPLETED')) coldStore.putModelRun(record);
  await coldAnalysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(cold.provider.replayCallCount, 0);
  assert.equal(cold.provider.liveCallCount, 0);
  assert.deepEqual(coldStore.getRun(started.analysis_run_id).unit_results, replayed.unit_results);
});
