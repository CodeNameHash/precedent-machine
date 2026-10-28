'use strict';

const assert = require('node:assert/strict');
const { contentId } = require('./phase0-analysis');
const engine = require('./phase1a-analysis');
const { EXPANDED_CONTEXT_PROCESS_PROFILE: PROFILE } = require('./phase2-expanded-context-profile');
const VERSION = 'source-capacity-recovery-verification/2';
const REPAIRED_VERSION = 'source-capacity-recovery-verification/3';
const proofContexts = new WeakMap();

function deterministicRun(run) {
  const result = structuredClone(run);
  delete result.analysis_processing_started_at_ms;
  delete result.metrics;
  return result;
}

async function verifyCapacityRecovery(input) {
  return verifyRecovery(input, false);
}

async function verifyRepairedCapacityRecovery(input) {
  return verifyRecovery(input, true);
}

async function verifyRecovery({ originalRun, originalModelRuns, run, snapshot, modelRuns,
  sourceCore, boundary, preparationReceipt, repairParentRun, repairParentModelRuns }, repaired) {
  ({ originalRun, originalModelRuns, run, snapshot, modelRuns, preparationReceipt } = structuredClone({
    originalRun, originalModelRuns, run, snapshot, modelRuns, preparationReceipt
  }));
  assert.deepEqual(run.extraction_profile, PROFILE, 'CAPACITY_VERIFICATION_PROFILE_CHANGED');
  assert.equal(run.status, 'ready', 'CAPACITY_VERIFICATION_COMPLETE_RUN_REQUIRED');
  assert.equal(snapshot.status, 'completed', 'CAPACITY_VERIFICATION_COMPLETE_SNAPSHOT_REQUIRED');
  assert.equal(snapshot.analysis_run_id, run.analysis_run_id, 'CAPACITY_VERIFICATION_SNAPSHOT_RUN_CHANGED');
  assert.equal(snapshot.analysis_snapshot_id, run.analysis_snapshot_id, 'CAPACITY_VERIFICATION_SNAPSHOT_CHANGED');
  assert(Array.isArray(modelRuns), 'CAPACITY_VERIFICATION_MODEL_INVENTORY_REQUIRED');
  const ids = run.section_manifest.units.map(unit => unit.source_unit_id);
  assert.deepEqual(run.completed_source_unit_ids, ids, 'CAPACITY_VERIFICATION_SOURCE_INVENTORY_CHANGED');
  assert.deepEqual(run.failed_source_unit_ids, [], 'CAPACITY_VERIFICATION_FAILED_SOURCE');
  assert.deepEqual(Object.keys(run.unit_results).sort(), [...ids].sort(), 'CAPACITY_VERIFICATION_RESULT_INVENTORY_CHANGED');
  assert.equal(new Set(modelRuns.map(record => record.model_run_id)).size, modelRuns.length,
    'CAPACITY_VERIFICATION_DUPLICATE_MODEL');
  let repairOriginal;
  if (repaired) {
    repairParentRun = structuredClone(repairParentRun);
    repairParentModelRuns = structuredClone(repairParentModelRuns);
    assert.equal(run.extraction_response_repairs?.length, 1, 'CAPACITY_REPAIR_SINGLE_SELECTION_REQUIRED');
    assert.equal(repairParentRun.extraction_response_repairs, undefined, 'CAPACITY_REPAIR_PARENT_ALREADY_REPAIRED');
    assert.equal(repairParentRun.analysis_run_id, run.analysis_run_id, 'CAPACITY_REPAIR_PARENT_RUN_CHANGED');
    assert.equal(repairParentRun.status, 'partial', 'CAPACITY_REPAIR_FAILED_PARENT_REQUIRED');
    assert.equal(repairParentRun.failure?.message, 'CLARIFIED_PROCESS_VALUE_INVALID:adviser.advice',
      'CAPACITY_REPAIR_PARENT_FAILURE_CHANGED');
    assert.deepEqual(modelRuns.slice(0, repairParentModelRuns.length), repairParentModelRuns,
      'CAPACITY_REPAIR_PARENT_HISTORY_CHANGED');
    const selection = run.extraction_response_repairs[0];
    repairOriginal = repairParentModelRuns.find(record => record.model_run_id === selection.original_model_run_id);
    assert(repairOriginal?.status === 'COMPLETED' && repairOriginal.purpose === 'source-unit-extraction',
      'CAPACITY_REPAIR_ORIGINAL_REQUIRED');
    assert.equal(repairOriginal.request.sequence_index, repairParentRun.completed_source_unit_ids.length,
      'CAPACITY_REPAIR_BOUNDARY_CHANGED');
    assert(repairOriginal.request.sequence_index >= boundary, 'CAPACITY_REPAIR_INSIDE_PREFIX');
    const selected = require('./extraction-response-repair').selectRepairedExtractionModelRun({
      records: modelRuns, request: repairOriginal.request, selections: run.extraction_response_repairs
    });
    assert.equal(selected?.response.parameters.schema, 'joint-attribution-repair-derivation/1',
      'CAPACITY_REPAIR_KIND_CHANGED');
    assert.deepEqual(modelRuns.filter(record => record.response?.provider === 'EXTRACTION_REPAIR_DERIVED')
      .map(record => record.model_run_id), [selected.model_run_id], 'CAPACITY_REPAIR_UNSELECTED_DERIVATION');
  }
  for (const record of modelRuns) {
    assert.equal(record.analysis_run_id, run.analysis_run_id, 'CAPACITY_VERIFICATION_FOREIGN_MODEL');
    assert(['COMPLETED', 'FAILED'].includes(record.status), 'CAPACITY_VERIFICATION_MODEL_STATE');
    if (record.status === 'COMPLETED') {
      assert(['source-unit-extraction', 'section-reconciliation'].includes(record.purpose),
        'CAPACITY_VERIFICATION_MODEL_PURPOSE');
      assert.deepEqual(record, engine.createCompletedModelRunRecord(record), 'CAPACITY_VERIFICATION_MODEL_CHANGED');
      assert.equal(record.purpose, record.request.purpose, 'CAPACITY_VERIFICATION_MODEL_PURPOSE');
      assert.equal(record.extraction_profile_version, PROFILE.version, 'CAPACITY_VERIFICATION_MODEL_PROFILE');
      assert.equal(record.prompt_template_digest, record.request.prompt_template.digest,
        'CAPACITY_VERIFICATION_MODEL_PROMPT');
      if (record.purpose === 'source-unit-extraction') {
        assert.equal(record.source_unit_digest, record.request.source_unit.text_sha256,
          'CAPACITY_VERIFICATION_MODEL_SOURCE');
        assert.equal(record.request.source_unit.source_unit_id, ids[record.request.sequence_index],
          'CAPACITY_VERIFICATION_MODEL_SEQUENCE');
      } else {
        assert.equal(record.source_unit_digest, contentId('section-reconciliation-source', {
          section_manifest_id: record.request.section_manifest_id,
          reconciliation_batch_id: record.request.reconciliation_batch_id,
          evidence_span_ids: record.request.evidence_index.map(row => row.evidence_span_id)
        }), 'CAPACITY_VERIFICATION_MODEL_SOURCE');
      }
      if (record.purpose !== 'source-unit-extraction' || record.request.sequence_index >= boundary) {
        assert(record.response.provider !== 'REPLAY_DERIVED' && record.response.model !== 'recorded-source-prefix'
          && record.response.parameters.kind !== 'REPLAY_DERIVED'
          && !/^source-(?:prefix-replay|capacity-recovery)\//.test(record.response.parameters.schema || ''),
        'CAPACITY_VERIFICATION_REPLAY_AFTER_BOUNDARY');
      }
    }
  }
  const completed = modelRuns.filter(record => record.status === 'COMPLETED'
    && (!repaired || record.model_run_id !== repairOriginal.model_run_id));
  for (const [index, record] of modelRuns.entries()) if (record.status === 'FAILED') {
    const matches = (repaired ? modelRuns.filter(row => row.status === 'COMPLETED'
      && row.response.provider !== 'EXTRACTION_REPAIR_DERIVED') : completed)
      .filter(row => row.request_digest === record.request_digest);
    assert.equal(matches.length, 1, 'CAPACITY_VERIFICATION_FAILED_REQUEST_UNRESOLVED');
    const successful = matches[0];
    assert(modelRuns.indexOf(successful) > index, 'CAPACITY_VERIFICATION_FAILED_REQUEST_ORDER');
    assert.equal(record.error, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL', 'CAPACITY_VERIFICATION_UNEXPECTED_FAILURE');
    assert.equal(record.attempt, index + 1, 'CAPACITY_VERIFICATION_FAILURE_ATTEMPT');
    if (record.purpose === 'source-unit-extraction') assert(record.request.sequence_index >= boundary,
      'CAPACITY_VERIFICATION_FAILURE_INSIDE_PREFIX');
    for (const key of ['purpose', 'request_digest', 'prompt_template_digest',
      'extraction_profile_version', 'source_unit_digest', 'request']) {
      assert.deepEqual(record[key], successful[key], 'CAPACITY_VERIFICATION_FAILED_REQUEST_CHANGED');
    }
    assert(Number.isFinite(record.started_at_ms) && Number.isFinite(record.completed_at_ms)
      && record.completed_at_ms >= record.started_at_ms, 'CAPACITY_VERIFICATION_FAILURE_TIMING');
    const stable = Object.fromEntries(['analysis_run_id', 'purpose', 'request_digest', 'prompt_template_digest',
      'extraction_profile_version', 'source_unit_digest', 'status', 'error', 'attempt'].map(key => [key, record[key]]));
    assert.deepEqual(record, { model_run_id: contentId('model-run', stable), ...stable,
      request: successful.request, provider: 'REPLAY_DERIVED', model: 'recorded-source-prefix',
      parameters: { schema: 'source-capacity-recovery/2' }, started_at_ms: record.started_at_ms,
      completed_at_ms: record.completed_at_ms, elapsed_ms: record.completed_at_ms - record.started_at_ms,
      cost_usd: 0 }, 'CAPACITY_VERIFICATION_FAILED_RECORD_CHANGED');
  }
  assert.deepEqual(completed.filter(record => record.purpose === 'source-unit-extraction')
    .map(record => record.request.source_unit.source_unit_id).sort(), [...ids].sort(),
  'CAPACITY_VERIFICATION_EXTRACTION_INVENTORY_CHANGED');
  assert.deepEqual(completed.filter(record => record.purpose === 'section-reconciliation')
    .map(record => record.request.reconciliation_batch_id).sort(),
  run.reconciliation_batches.map(batch => batch.reconciliation_batch_id).sort(),
  'CAPACITY_VERIFICATION_RECONCILIATION_INVENTORY_CHANGED');

  let forbiddenCalls = 0;
  const controller = await require('./source-capacity-recovery-controller').createCapacityRecoveryController({
    originalRun, originalModelRuns, sourceCore, boundary, targetProfile: PROFILE,
    continuationProvider: { complete() {
      forbiddenCalls++;
      throw Error('CAPACITY_VERIFICATION_TRANSPORT_FORBIDDEN');
    } }
  });
  assert.deepEqual(preparationReceipt, controller.preparation, 'CAPACITY_VERIFICATION_PREPARATION_CHANGED');
  assert.deepEqual(run.extraction_prompt_start_input, controller.startInput, 'CAPACITY_VERIFICATION_START_CHANGED');
  if (repaired) {
    const parentStore = engine.createMemoryPhase1AStore();
    const parentAnalysis = engine.createPhase1AAnalysis({ sourceCore, store: parentStore,
      provider: controller.provider, extractionProfile: PROFILE });
    const parentStart = await parentAnalysis.startStorylineAnalysis(controller.startInput);
    repairParentModelRuns.forEach(record => parentStore.putModelRun(structuredClone(record)));
    await parentAnalysis.resumeStorylineAnalysis(parentStart.analysis_run_id);
    assert.deepEqual(deterministicRun(repairParentRun), deterministicRun(parentStore.getRun(parentStart.analysis_run_id)),
      'CAPACITY_REPAIR_PARENT_RECONSTRUCTION_CHANGED');
    assert.deepEqual(repairParentModelRuns, parentStore.listModelRuns(parentStart.analysis_run_id),
      'CAPACITY_REPAIR_PARENT_MODEL_HISTORY_CHANGED');
  }
  const store = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider: controller.provider,
    extractionProfile: PROFILE });
  const start = await analysis.startStorylineAnalysis(controller.startInput);
  assert.equal(start.analysis_run_id, run.analysis_run_id, 'CAPACITY_VERIFICATION_RUN_ID_CHANGED');
  modelRuns.forEach(record => store.putModelRun(structuredClone(record)));
  if (repaired) store.updateRun(start.analysis_run_id, store.getRun(start.analysis_run_id).status,
    { extraction_response_repairs: structuredClone(run.extraction_response_repairs) });
  const result = await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(forbiddenCalls, 0, 'CAPACITY_VERIFICATION_TRANSPORT_ATTEMPTED');
  assert.equal(controller.provider.replayCallCount, 0, 'CAPACITY_VERIFICATION_MISSING_SAVED_REPLAY');
  assert.equal(controller.provider.liveCallCount, 0, 'CAPACITY_VERIFICATION_MISSING_SAVED_RESPONSE');
  assert.equal(result.status, 'ready', 'CAPACITY_VERIFICATION_RECONSTRUCTION_FAILED');
  const rebuiltRun = store.getRun(start.analysis_run_id);
  assert.deepEqual(deterministicRun(run), deterministicRun(rebuiltRun), 'CAPACITY_VERIFICATION_COMPLETE_RUN_CHANGED');
  assert.deepEqual(modelRuns, store.listModelRuns(start.analysis_run_id), 'CAPACITY_VERIFICATION_MODEL_HISTORY_CHANGED');
  assert.deepEqual(snapshot, store.getSnapshot(result.analysis_snapshot_id), 'CAPACITY_VERIFICATION_COMPLETE_SNAPSHOT_CHANGED');
  const decisions = snapshot.candidate_proof_decisions || [];
  const holds = decisions.filter(row => row.decision.state === 'PROOF_REVIEW_REQUIRED').map(row => ({
    candidate_id: row.decision.candidate.candidate_id, code: row.decision.candidate.disposition_reason,
    state: 'UNRESOLVED', independent_of_semantic_audit: true
  }));
  const version = repaired ? REPAIRED_VERSION : VERSION;
  const body = { schema: version, preparation_id: controller.preparation.recovery_preparation_id,
    original_run_id: originalRun.analysis_run_id, analysis_run_id: run.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, boundary,
    model_history_digest: contentId('capacity-verified-model-history', modelRuns),
    source_unit_count: ids.length, provider_calls: 0, semantic_field_audit: 'REQUIRED',
    human_acceptance: false, publication: false };
  if (repaired) Object.assign(body, {
    repair_parent_digest: contentId('capacity-repair-parent', { run: repairParentRun, modelRuns: repairParentModelRuns }),
    repair_selection_digest: contentId('capacity-repair-selection', run.extraction_response_repairs)
  });
  return { receipt: { verification_id: contentId(version, body), ...body },
    decisions: structuredClone(decisions), holds };
}

async function prepareCapacityRecoveryProofContext(input) {
  return prepareProofContext(input, verifyCapacityRecovery);
}

async function prepareRepairedCapacityRecoveryProofContext(input) {
  return prepareProofContext(input, verifyRepairedCapacityRecovery);
}

async function prepareProofContext(input, verify) {
  const snapshot = structuredClone(input.snapshot);
  const verification = await verify({ ...input, snapshot });
  assert(snapshot.candidate_proof_processing !== undefined, 'CAPACITY_PROOF_PROCESSING_REQUIRED');
  const token = Object.freeze({ kind: 'VERIFIED_CAPACITY_RECOVERY_PROOF_CONTEXT' });
  proofContexts.set(token, {
    snapshot_digest: contentId('capacity-proof-context-snapshot', snapshot),
    holds: structuredClone(verification.holds)
  });
  return { verification, context: { snapshot, capacity_recovery_verification: token } };
}

function readCapacityRecoveryProofHolds({ snapshot, context }) {
  assert(context && Object.keys(context).sort().join(',') === 'capacity_recovery_verification,snapshot',
    'CAPACITY_PROOF_CONTEXT_INVALID');
  const checked = proofContexts.get(context.capacity_recovery_verification);
  assert(checked, 'CAPACITY_PROOF_CONTEXT_UNVERIFIED');
  assert.deepEqual(context.snapshot, snapshot, 'CAPACITY_PROOF_CONTEXT_SNAPSHOT_CHANGED');
  assert.equal(contentId('capacity-proof-context-snapshot', snapshot), checked.snapshot_digest,
    'CAPACITY_PROOF_CONTEXT_SNAPSHOT_CHANGED');
  return structuredClone(checked.holds);
}

module.exports = { VERSION, REPAIRED_VERSION, verifyCapacityRecovery, verifyRepairedCapacityRecovery,
  prepareCapacityRecoveryProofContext, prepareRepairedCapacityRecoveryProofContext, readCapacityRecoveryProofHolds };
