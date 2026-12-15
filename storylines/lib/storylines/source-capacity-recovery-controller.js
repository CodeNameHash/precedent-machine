'use strict';

const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { derivePrefixCandidateMap } = require('./source-prefix-replay');
const { prepareCapacityRecoveryPrefix, assertCapacityProfilePair, VERSION } = require('./source-capacity-recovery');
const { EXPANDED_CONTEXT_PROCESS_PROFILE: PROFILE } = require('./phase2-expanded-context-profile');
const controllers = new WeakMap();

function mapped(value, candidates, unresolved = new Map()) {
  if (Array.isArray(value)) return value.map(x => mapped(x, candidates, unresolved));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    const map = key === 'unresolved_reference_id' ? unresolved
      : ['candidate_id', 'related_candidate_id'].includes(key) ? candidates : null;
    if (map && typeof child === 'string') {
      assert(map.has(child), 'CAPACITY_RECOVERY_UNMAPPED_REFERENCE');
      return [key, map.get(child)];
    }
    return [key, mapped(child, candidates, unresolved)];
  }));
}

function unresolvedMap(originalResults, currentResults, units, index, candidates) {
  const map = new Map();
  for (const unit of units.slice(0, index)) {
    const before = originalResults[unit.source_unit_id].unresolved_references || [];
    const after = currentResults[unit.source_unit_id].unresolved_references || [];
    assert.equal(before.length, after.length, 'CAPACITY_RECOVERY_UNRESOLVED_COUNT_CHANGED');
    const used = new Set();
    for (const row of before) {
      const { unresolved_reference_id: oldId, ...body } = row;
      const expected = mapped(body, candidates);
      const matches = after.filter(({ unresolved_reference_id, ...rest }) => !used.has(unresolved_reference_id)
        && isDeepStrictEqual(rest, expected));
      assert.equal(matches.length, 1, 'CAPACITY_RECOVERY_UNRESOLVED_CHANGED');
      assert(!map.has(oldId), 'CAPACITY_RECOVERY_UNRESOLVED_DUPLICATE');
      map.set(oldId, matches[0].unresolved_reference_id); used.add(matches[0].unresolved_reference_id);
    }
  }
  return map;
}

async function createCapacityRecoveryController(input) {
  const prepared = await prepareCapacityRecoveryPrefix(input);
  const data = { prepared, originalRun: structuredClone(input.originalRun),
    models: structuredClone(input.originalModelRuns), pending: new Map(), replays: 0, liveCalls: 0 };
  const startInput = { ...structuredClone(input.originalRun.extraction_prompt_start_input),
    idempotency_key: `capacity-recovery:${prepared.receipt.recovery_preparation_id}` };
  data.startInput = startInput;
  const token = Object.freeze({ kind: 'SOURCE_CAPACITY_RECOVERY' });
  controllers.set(token, data);
  const provider = { provider: 'REPLAY_DERIVED', model: 'recorded-source-prefix',
    parameters: { schema: VERSION }, sourceCapacityRecovery: token,
    get replayCallCount() { return data.replays; }, get liveCallCount() { return data.liveCalls; },
    async complete(request) {
      if (request.purpose !== 'source-unit-extraction' || request.sequence_index >= prepared.receipt.boundary) {
        assert(input.continuationProvider && typeof input.continuationProvider.complete === 'function',
          'CAPACITY_RECOVERY_BOUNDARY_PAUSE');
        data.liveCalls++;
        return input.continuationProvider.complete(request);
      }
      data.replays++;
      return deriveCapacityRecoveryResponse({ provider, request });
    } };
  data.provider = provider;
  Object.freeze(provider);
  return { provider, startInput: structuredClone(startInput), preparation: structuredClone(prepared.receipt) };
}

function deriveCapacityRecoveryResponse({ provider, request }) {
  assertCapacityRecoveryProvider(provider);
  const data = controllers.get(provider.sourceCapacityRecovery);
  assert(data && request.purpose === 'source-unit-extraction'
    && request.sequence_index < data.prepared.receipt.boundary, 'CAPACITY_RECOVERY_PREFIX_REQUEST_REQUIRED');
  const plan = data.pending.get(request.sequence_index);
  assert(plan, 'CAPACITY_RECOVERY_PLAN_REQUIRED');
  assert.deepEqual(request, plan.request, 'CAPACITY_RECOVERY_PLANNED_REQUEST_CHANGED');
  const original = data.models.find(m => m.request.sequence_index === request.sequence_index);
  return { provider: 'REPLAY_DERIVED', model: 'recorded-source-prefix',
        parameters: { schema: VERSION, kind: 'REPLAY_DERIVED', preparation_id: data.prepared.receipt.recovery_preparation_id,
          recipe: structuredClone(plan.recipe), original_model_run_id: original.model_run_id,
          original_request_digest: original.request_digest, original_response_digest: original.response_digest,
          original_usage: structuredClone(original.response.usage), new_model_calls: 0, human_acceptance: false },
        output: mapped(original.response.output, plan.candidates),
        usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, diagnostics: [] };
}

function verifyCapacityRecoveryModelRecord({ provider, request, record }) {
  assertCapacityRecoveryProvider(provider);
  const data = controllers.get(provider.sourceCapacityRecovery);
  if (!data) return;
  if (request.purpose !== 'source-unit-extraction' || request.sequence_index >= data.prepared.receipt.boundary) {
    assert(record.response?.provider !== 'REPLAY_DERIVED', 'CAPACITY_RECOVERY_REPLAY_OUTSIDE_PREFIX');
    return;
  }
  assert.deepEqual(record.request, request, 'CAPACITY_RECOVERY_SAVED_REQUEST_CHANGED');
  assert.equal(record.purpose, request.purpose, 'CAPACITY_RECOVERY_SAVED_PURPOSE_CHANGED');
  assert.equal(record.extraction_profile_version, request.extraction_profile.version, 'CAPACITY_RECOVERY_SAVED_PROFILE_CHANGED');
  assert.equal(record.source_unit_digest, request.source_unit.text_sha256, 'CAPACITY_RECOVERY_SAVED_SOURCE_CHANGED');
  assert.equal(record.prompt_template_digest, request.prompt_template.digest, 'CAPACITY_RECOVERY_SAVED_PROMPT_CHANGED');
  assert.deepEqual(record.response, deriveCapacityRecoveryResponse({ provider, request }),
    'CAPACITY_RECOVERY_SAVED_RESPONSE_CHANGED');
  const rebuilt = require('./phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: record.analysis_run_id, purpose: record.purpose, request: record.request, response: record.response,
    prompt_template_digest: record.prompt_template_digest, extraction_profile_version: record.extraction_profile_version,
    source_unit_digest: record.source_unit_digest, started_at_ms: record.started_at_ms, completed_at_ms: record.completed_at_ms });
  assert.deepEqual(rebuilt, record, 'CAPACITY_RECOVERY_SAVED_MODEL_CHANGED');
}

function assertCapacityRecoveryProvider(provider) {
  if (provider.sourceCapacityRecovery === undefined) return;
  assert(provider.provider === 'REPLAY_DERIVED' && provider.model === 'recorded-source-prefix'
    && controllers.get(provider.sourceCapacityRecovery)?.provider === provider, 'CAPACITY_RECOVERY_PROVIDER_REQUIRED');
}

function planCapacityRecoveryPrefix({ provider, run, manifest, unitResults, currentUnit }) {
  assertCapacityRecoveryProvider(provider);
  if (provider.sourceCapacityRecovery === undefined) return null;
  const data = controllers.get(provider.sourceCapacityRecovery), index = manifest.units
    .findIndex(unit => unit.source_unit_id === currentUnit.source_unit_id);
  assertCapacityProfilePair(data.originalRun.extraction_profile, run.extraction_profile);
  assert.deepEqual(run.extraction_prompt_start_input, data.startInput, 'CAPACITY_RECOVERY_START_CHANGED');
  assert.deepEqual(manifest.units, data.originalRun.section_manifest.units, 'CAPACITY_RECOVERY_SOURCES_CHANGED');
  assert(index >= 0, 'CAPACITY_RECOVERY_SOURCE_UNKNOWN');
  if (index >= data.prepared.receipt.boundary) return null;
  const historical = data.models.find(m => m.request.sequence_index === index);
  const { paragraph_ref, ...source } = historical.request.source_unit;
  assert.deepEqual(currentUnit, source, 'CAPACITY_RECOVERY_SOURCE_CHANGED');
  const candidates = derivePrefixCandidateMap({ originalUnits: manifest.units, currentUnits: manifest.units,
    originalResults: data.prepared.historicalPrefix.unit_results, currentResults: unitResults, nextSequenceIndex: index });
  const unresolved = unresolvedMap(data.prepared.historicalPrefix.unit_results, unitResults, manifest.units, index, candidates);
  const recipeBody = { schema: 'capacity-prefix-request-recipe/2', preparation_id: data.prepared.receipt.recovery_preparation_id,
    original_model_run_id: historical.model_run_id, original_request_digest: historical.request_digest,
    sequence_index: index, candidate_id_map: Object.fromEntries(candidates), unresolved_id_map: Object.fromEntries(unresolved),
    historical_checkpoint: structuredClone(historical.request.preceding_context_checkpoint),
    historical_context_digest: contentId('capacity-historical-context', historical.request.section_context),
    target_manifest_id: manifest.section_manifest_id,
    current_prefix_digest: contentId('capacity-current-prefix', unitResults) };
  const recipe = { ...recipeBody, recipe_id: contentId('capacity-prefix-request-recipe', recipeBody) };
  const request = mapped(historical.request, candidates, unresolved);
  request.extraction_profile = structuredClone(PROFILE);
  request.section_manifest_id = manifest.section_manifest_id;
  const checkpointBody = { ...request.preceding_context_checkpoint, section_manifest_id: manifest.section_manifest_id,
    capacity_recovery: { schema: VERSION, recipe_id: recipe.recipe_id,
      historical_checkpoint_id: historical.request.preceding_context_checkpoint.context_checkpoint_id } };
  delete checkpointBody.context_checkpoint_id;
  const checkpoint = { ...checkpointBody, context_checkpoint_id: contentId('capacity-recovery-checkpoint', checkpointBody) };
  request.preceding_context_checkpoint = checkpoint;
  request.section_context.context_checkpoint_id = checkpoint.context_checkpoint_id;
  request.request_digest = modelRequestDigest(request);
  const context = { checkpoint, packet: request.section_context, overflow: [] };
  const plan = { request, context, recipe, candidates };
  data.pending.set(index, plan);
  const bareRequest = structuredClone(request); delete bareRequest.prompt_template; delete bareRequest.request_digest;
  return { request: bareRequest, context, recipe: structuredClone(recipe) };
}

module.exports = { createCapacityRecoveryController, assertCapacityRecoveryProvider, planCapacityRecoveryPrefix,
  deriveCapacityRecoveryResponse, verifyCapacityRecoveryModelRecord };
