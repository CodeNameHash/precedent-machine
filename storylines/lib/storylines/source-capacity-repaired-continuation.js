'use strict';
const assert = require('node:assert/strict');
const engine = require('./phase1a-analysis');
const { createCapacityRecoveryController } = require('./source-capacity-recovery-controller');
const { selectRepairedExtractionModelRun } = require('./extraction-response-repair');
const { EXPANDED_CONTEXT_PROCESS_PROFILE: profile } = require('./phase2-expanded-context-profile');
const { contentId } = require('./phase0-analysis');
const VERSION = 'source-capacity-repaired-continuation/1';
function stable(run) {
  const value = structuredClone(run);
  delete value.metrics; delete value.analysis_processing_started_at_ms;
  return value;
}
async function prepareRepairedCapacityContinuation({ originalRun, originalModelRuns, sourceCore,
  boundary, preparationReceipt, repairParentRun, repairParentModelRuns, derivedModelRun }) {
  ({ originalRun, originalModelRuns, preparationReceipt, repairParentRun, repairParentModelRuns, derivedModelRun }
    = structuredClone({ originalRun, originalModelRuns, preparationReceipt, repairParentRun, repairParentModelRuns, derivedModelRun }));
  assert.equal(repairParentRun.status, 'partial', 'CAPACITY_REPAIR_FAILED_PARENT_REQUIRED');
  assert.equal(repairParentRun.failure?.message, 'CLARIFIED_PROCESS_VALUE_INVALID:adviser.advice',
    'CAPACITY_REPAIR_PARENT_FAILURE_CHANGED');
  assert.equal(repairParentRun.extraction_response_repairs, undefined, 'CAPACITY_REPAIR_PARENT_ALREADY_REPAIRED');
  assert.equal(new Set(repairParentModelRuns.map(row => row.model_run_id)).size, repairParentModelRuns.length,
    'CAPACITY_REPAIR_DUPLICATE_PARENT_MODEL');
  const completed = repairParentModelRuns.filter(row => row.status === 'COMPLETED');
  for (const [position, row] of repairParentModelRuns.entries()) {
    assert.equal(row.analysis_run_id, repairParentRun.analysis_run_id);
    assert.equal(row.purpose, 'source-unit-extraction');
    assert.equal(row.extraction_profile_version, profile.version);
    assert.equal(row.prompt_template_digest, row.request.prompt_template.digest);
    assert.equal(row.source_unit_digest, row.request.source_unit.text_sha256);
    if (row.status === 'COMPLETED') assert.deepEqual(row, engine.createCompletedModelRunRecord(row));
    else {
      const matches = completed.filter(other => other.request_digest === row.request_digest);
      assert.equal(matches.length, 1, 'CAPACITY_REPAIR_FAILED_REQUEST_UNRESOLVED');
      assert(repairParentModelRuns.indexOf(matches[0]) > position);
      assert.equal(row.status, 'FAILED');
      assert.equal(row.error, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
      assert.equal(row.attempt, position + 1);
      assert(row.request.sequence_index >= boundary);
      for (const key of ['purpose', 'request_digest', 'prompt_template_digest', 'extraction_profile_version',
        'source_unit_digest', 'request']) assert.deepEqual(row[key], matches[0][key]);
      assert(Number.isFinite(row.started_at_ms) && Number.isFinite(row.completed_at_ms)
        && row.completed_at_ms >= row.started_at_ms);
      const fields = Object.fromEntries(['analysis_run_id', 'purpose', 'request_digest', 'prompt_template_digest',
        'extraction_profile_version', 'source_unit_digest', 'status', 'error', 'attempt'].map(key => [key, row[key]]));
      assert.deepEqual(row, { model_run_id: contentId('model-run', fields), ...fields, request: matches[0].request,
        provider: 'REPLAY_DERIVED', model: 'recorded-source-prefix', parameters: { schema: 'source-capacity-recovery/2' },
        started_at_ms: row.started_at_ms, completed_at_ms: row.completed_at_ms,
        elapsed_ms: row.completed_at_ms - row.started_at_ms, cost_usd: 0 });
    }
  }
  const selection = { original_model_run_id: derivedModelRun.response.parameters.original_model_run_id,
    derived_model_run_id: derivedModelRun.model_run_id };
  const original = repairParentModelRuns.find(row => row.model_run_id === selection.original_model_run_id);
  assert(original?.status === 'COMPLETED', 'CAPACITY_REPAIR_ORIGINAL_REQUIRED');
  const index = repairParentRun.completed_source_unit_ids.length;
  assert.deepEqual(completed.map(row => row.request.sequence_index).sort((a, b) => a - b),
    Array.from({ length: index + 1 }, (_, i) => i), 'CAPACITY_REPAIR_PARENT_EXTRACTION_INVENTORY_CHANGED');
  assert.equal(original.request.sequence_index, index, 'CAPACITY_REPAIR_BOUNDARY_CHANGED');
  assert(index >= boundary, 'CAPACITY_REPAIR_INSIDE_PREFIX');
  assert.equal(derivedModelRun.response.parameters.schema, 'joint-attribution-repair-derivation/1');
  assert(!repairParentModelRuns.some(row => row.response?.provider === 'EXTRACTION_REPAIR_DERIVED'),
    'CAPACITY_REPAIR_UNSELECTED_DERIVATION');
  assert.equal(repairParentModelRuns.filter(row => row.status === 'COMPLETED'
    && row.request_digest === original.request_digest).length, 1, 'CAPACITY_REPAIR_AMBIGUOUS_ORIGINAL');
  selectRepairedExtractionModelRun({ records: [...repairParentModelRuns, derivedModelRun],
    request: original.request, selections: [selection] });
  let captured, transport = 0;
  const controller = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore, boundary,
    continuationProvider: { complete(request) {
      transport++; assert.equal(captured, undefined); captured = structuredClone(request);
      throw Error('CAPACITY_REPAIR_CAPTURE_ONLY');
    } } });
  assert.deepEqual(controller.preparation, preparationReceipt, 'CAPACITY_REPAIR_PREPARATION_CHANGED');
  assert.deepEqual(controller.startInput, repairParentRun.extraction_prompt_start_input, 'CAPACITY_REPAIR_START_CHANGED');
  const store = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider: controller.provider, extractionProfile: profile });
  const start = await analysis.startStorylineAnalysis(controller.startInput);
  repairParentModelRuns.forEach(row => store.putModelRun(structuredClone(row)));
  await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(transport, 0, 'CAPACITY_REPAIR_PARENT_MISSING_RESPONSE');
  assert.equal(controller.provider.replayCallCount, 0, 'CAPACITY_REPAIR_PARENT_MISSING_PREFIX');
  assert.deepEqual(stable(store.getRun(start.analysis_run_id)), stable(repairParentRun),
    'CAPACITY_REPAIR_PARENT_RECONSTRUCTION_CHANGED');
  assert.deepEqual(store.listModelRuns(start.analysis_run_id), repairParentModelRuns,
    'CAPACITY_REPAIR_PARENT_HISTORY_CHANGED');
  store.putModelRun(structuredClone(derivedModelRun));
  store.updateRun(start.analysis_run_id, repairParentRun.status, { extraction_response_repairs: [selection] });
  await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  const next = store.getRun(start.analysis_run_id);
  assert.equal(transport, 1, 'CAPACITY_REPAIR_NEXT_REQUEST_REQUIRED');
  assert.equal(captured.purpose, 'source-unit-extraction');
  assert.equal(captured.sequence_index, index + 1, 'CAPACITY_REPAIR_NEXT_SOURCE_CHANGED');
  assert.equal(next.completed_source_unit_ids.length, index + 1);
  assert.equal(next.failure?.message, 'CAPACITY_REPAIR_CAPTURE_ONLY');
  for (const id of repairParentRun.completed_source_unit_ids) assert.deepEqual(next.unit_results[id],
    repairParentRun.unit_results[id], 'CAPACITY_REPAIR_PRIOR_RESULT_CHANGED');
  const body = { schema: VERSION, parent_run_digest: contentId('capacity-repair-parent-run', repairParentRun),
    parent_models_digest: contentId('capacity-repair-parent-models', repairParentModelRuns), selection,
    completed_parent_sources: index, first_new_sequence_index: index + 1,
    first_request_digest: captured.request_digest, provider_calls: 0, human_acceptance: false, publication: false };
  return { receipt: { preparation_id: contentId(VERSION, body), ...body }, firstRequest: captured,
    startInput: controller.startInput, selection };
}
module.exports = { VERSION, prepareRepairedCapacityContinuation };
