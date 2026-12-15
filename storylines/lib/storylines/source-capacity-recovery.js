'use strict';

const assert = require('node:assert/strict');
const { contentId } = require('./phase0-analysis');
const engine = require('./phase1a-analysis');
const { REPORTED_OCCURRENCE_PROCESS_PROFILE: ORIGINAL } = require('./phase2-reported-occurrence-profile');
const { EXPANDED_CONTEXT_PROCESS_PROFILE: EXPANDED } = require('./phase2-expanded-context-profile');

const VERSION = 'source-capacity-recovery/2';

function assertCapacityProfilePair(original, expanded) {
  assert.deepEqual(original, ORIGINAL, 'CAPACITY_RECOVERY_ORIGINAL_PROFILE_CHANGED');
  assert.deepEqual(expanded, EXPANDED, 'CAPACITY_RECOVERY_TARGET_PROFILE_CHANGED');
  const comparable = structuredClone(expanded);
  comparable.version = original.version;
  comparable.process_contract_version = original.process_contract_version;
  comparable.limits.max_extraction_request_bytes = original.limits.max_extraction_request_bytes;
  assert.deepEqual(comparable, original, 'CAPACITY_RECOVERY_NOT_CAPACITY_ONLY');
}

async function prepareCapacityRecoveryPrefix({ originalRun, originalModelRuns, sourceCore,
  targetProfile = EXPANDED, boundary }) {
  assertCapacityProfilePair(originalRun.extraction_profile, targetProfile);
  assert.equal(originalRun.extraction_prompt_version, '1.4.0', 'CAPACITY_RECOVERY_PROMPT_CHANGED');
  const expectedStart = Object.fromEntries(['transaction_id', 'admission_set_id', 'extraction_profile_id',
    'idempotency_key', 'extraction_prompt_version', 'source_bundle_id', 'combined_source_bundle_id',
    'prior_source_evidence', 'persistent_source_evidence', 'ordered_section', 'governed_source_descriptor',
    'candidate_proof_processing'].filter(key => Object.hasOwn(originalRun, key)).map(key => [key, originalRun[key]]));
  assert.deepEqual(originalRun.extraction_prompt_start_input, expectedStart, 'CAPACITY_RECOVERY_START_FIELDS_CHANGED');
  assert(Number.isSafeInteger(boundary) && boundary > 0
    && boundary < originalRun.section_manifest.units.length, 'CAPACITY_RECOVERY_BOUNDARY_INVALID');
  const units = originalRun.section_manifest.units;
  const completed = originalRun.completed_source_unit_ids;
  assert(completed.length === boundary - 1, 'CAPACITY_RECOVERY_PREFIX_COUNT_INVALID');
  assert.deepEqual(completed, units.slice(0, boundary - 1).map(u => u.source_unit_id),
    'CAPACITY_RECOVERY_PREFIX_NOT_CONTIGUOUS');
  assert.deepEqual(Object.keys(originalRun.unit_results || {}).sort(), [...completed].sort(),
    'CAPACITY_RECOVERY_RESULT_INVENTORY_CHANGED');
  assert.deepEqual(Object.keys(originalRun.context_checkpoints || {}).sort((a, b) => Number(a) - Number(b)),
    Array.from({ length: boundary }, (_, i) => String(i)), 'CAPACITY_RECOVERY_CHECKPOINT_INVENTORY_CHANGED');
  assert.equal(originalModelRuns.length, boundary, 'CAPACITY_RECOVERY_MODEL_INVENTORY_INVALID');
  const seen = new Set();
  for (const record of originalModelRuns) {
    assert.equal(record.analysis_run_id, originalRun.analysis_run_id, 'CAPACITY_RECOVERY_FOREIGN_RUN');
    assert.equal(record.status, 'COMPLETED', 'CAPACITY_RECOVERY_MODEL_NOT_COMPLETED');
    assert.equal(record.purpose, 'source-unit-extraction', 'CAPACITY_RECOVERY_MODEL_PURPOSE_INVALID');
    assert.equal(record.request.purpose, record.purpose, 'CAPACITY_RECOVERY_MODEL_PURPOSE_CHANGED');
    assert.deepEqual(record.request.extraction_profile, ORIGINAL, 'CAPACITY_RECOVERY_MODEL_PROFILE_CHANGED');
    assert.equal(record.extraction_profile_version, ORIGINAL.version, 'CAPACITY_RECOVERY_MODEL_PROFILE_CHANGED');
    assert.equal(record.source_unit_digest, record.request.source_unit.text_sha256, 'CAPACITY_RECOVERY_MODEL_SOURCE_CHANGED');
    assert.equal(record.prompt_template_digest, record.request.prompt_template.digest, 'CAPACITY_RECOVERY_MODEL_PROMPT_CHANGED');
    const index = record.request.sequence_index;
    assert(Number.isSafeInteger(index) && index >= 0 && index < boundary && !seen.has(index),
      'CAPACITY_RECOVERY_MODEL_SEQUENCE_INVALID');
    seen.add(index);
    const rebuilt = engine.createCompletedModelRunRecord({
      analysis_run_id: record.analysis_run_id, purpose: record.purpose, request: record.request,
      response: record.response, prompt_template_digest: record.prompt_template_digest,
      extraction_profile_version: record.extraction_profile_version, source_unit_digest: record.source_unit_digest,
      started_at_ms: record.started_at_ms, completed_at_ms: record.completed_at_ms
    });
    assert.deepEqual(rebuilt, record, 'CAPACITY_RECOVERY_MODEL_CHANGED');
  }
  const store = engine.createMemoryPhase1AStore();
  let attemptedCalls = 0;
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, extractionProfile: ORIGINAL,
    provider: { complete() { attemptedCalls++; throw Error('CAPACITY_RECOVERY_PROVIDER_FORBIDDEN'); } } });
  const start = await analysis.startStorylineAnalysis(structuredClone(originalRun.extraction_prompt_start_input));
  assert.equal(start.analysis_run_id, originalRun.analysis_run_id, 'CAPACITY_RECOVERY_START_CHANGED');
  originalModelRuns.forEach(record => store.putModelRun(structuredClone(record)));
  await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(attemptedCalls, 0, 'CAPACITY_RECOVERY_PROVIDER_ATTEMPTED');
  const derived = store.getRun(start.analysis_run_id);
  assert.deepEqual(derived.section_manifest, originalRun.section_manifest, 'CAPACITY_RECOVERY_MANIFEST_CHANGED');
  for (const [index, checkpoint] of Object.entries(originalRun.context_checkpoints || {})) {
    assert.deepEqual(derived.context_checkpoints[index], checkpoint, 'CAPACITY_RECOVERY_CHECKPOINT_CHANGED');
  }
  assert.equal(derived.status, 'partial', 'CAPACITY_RECOVERY_EXPECTED_BOUNDARY_REFUSAL');
  assert.deepEqual(derived.completed_source_unit_ids, units.slice(0, boundary).map(u => u.source_unit_id),
    'CAPACITY_RECOVERY_VALID_PREFIX_NOT_DERIVED');
  assert.equal(derived.failure?.source_unit_id, units[boundary].source_unit_id,
    'CAPACITY_RECOVERY_FAILURE_BOUNDARY_CHANGED');
  assert.equal(derived.failure?.message, 'PERSISTENT_SOURCE_EVIDENCE_MANDATORY_CONTEXT_BOUND_EXCEEDED',
    'CAPACITY_RECOVERY_FAILURE_REASON_CHANGED');
  for (const id of completed) assert.deepEqual(derived.unit_results[id], originalRun.unit_results[id],
    'CAPACITY_RECOVERY_SAVED_RESULT_CHANGED');
  assert.deepEqual(store.listModelRuns(start.analysis_run_id), originalModelRuns,
    'CAPACITY_RECOVERY_MODEL_INVENTORY_CHANGED');
  const body = { schema: VERSION, kind: 'VERIFIED_HISTORICAL_PREFIX', boundary,
    original_run_id: originalRun.analysis_run_id,
    original_run_digest: contentId('capacity-recovery-original-run', originalRun),
    original_profile: structuredClone(ORIGINAL), target_profile: structuredClone(targetProfile),
    original_model_runs_digest: contentId('capacity-recovery-original-models', originalModelRuns),
    verified_unit_results_digest: contentId('capacity-recovery-prefix-results', derived.unit_results),
    completed_source_unit_ids: [...derived.completed_source_unit_ids],
    provider_calls: 0, human_acceptance: false, publication: false };
  return { receipt: { ...body, recovery_preparation_id: contentId(VERSION, body) },
    historicalPrefix: structuredClone(derived) };
}

module.exports = { VERSION, assertCapacityProfilePair, prepareCapacityRecoveryPrefix };
