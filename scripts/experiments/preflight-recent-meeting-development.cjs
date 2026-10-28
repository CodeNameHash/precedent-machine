'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { deriveOrdinaryRoleSourceSelection } = require('../../lib/storylines/ordinary-role-source-selection');
const { RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-recent-meeting-occurrence-profile');
const processing = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const promptVersion = '1.5.0';
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const byteSize = value => Buffer.byteLength(JSON.stringify(value));

async function measure({ sourceDirectory, sourceSequenceIndex } = {}) {
  const directory = fs.realpathSync(sourceDirectory);
  const capture = sourceSequenceIndex !== undefined;
  if (capture) assert(Number.isSafeInteger(sourceSequenceIndex) && sourceSequenceIndex >= 0);
  const file = path.join(directory, 'local-source-bundle.json'), hash = sha(fs.readFileSync(file));
  const loaded = loadLocalSourceBundle({ directory }), { bundle } = loaded;
  const result = { mode: capture ? 'SOURCE_ONLY_SYNTHETIC_EMPTY_PREFIX_DIAGNOSTIC' : 'SYNTHETIC_EMPTY_PREFIX_LOWER_BOUND', source_bundle_id: bundle.bundle_id, source_file: file, source_sha256: hash,
    status: 'REFUSED', extraction_profile_version: profile.version, extraction_prompt_version: promptVersion,
    context_selector: profile.context_selector_version, role_selection: null,
    native_model_calls: 0, frozen_execution_authority: false, imported_responses: 0,
    limitation: 'Earlier extraction results are synthetic empty responses. This cannot test populated candidate context, ownership or completeness. Real prefix and reconciliation may exceed either limit.',
    canonical_sha256: sha(loaded.readCanonicalBytes()), total_source_units: bundle.ordered_section.source_unit_ids.length,
    planned_requests: 0, simulated_empty_responses: 0, selected_role_source_units: 0,
    full_earlier_unit_deliveries_checked: 0, future_exclusion_checks: 0,
    maximum_request_json_bytes: 0, maximum_encoded_request_bytes: 0,
    maximum_context_bytes: 0, maximum_required_role_sources: 0, first_refusal: null };
  assert.deepEqual(bundle.source_gaps, []);
  if (capture) assert(sourceSequenceIndex < bundle.ordered_section.source_unit_ids.length);
  let capturedRequest;
  let selection;
  try {
    selection = deriveOrdinaryRoleSourceSelection({ directory, extractionProfile: profile,
      extractionPromptVersion: promptVersion, assessmentPartition: 'DEVELOPMENT',
      selectionVersion: 'ordinary-role-source-selection/2' });
  } catch (error) {
    result.first_refusal = { stage: 'AUTOMATIC_SELECTION', reason: error.message };
    assert.equal(sha(fs.readFileSync(file)), hash);
    return result;
  }
  result.selection_id = selection.binding.selection_id;
  const selected = selection.binding.persistent_source_evidence?.sources || [];
  result.selected_role_source_units = selected.length;
  const positions = new Map(bundle.ordered_section.source_unit_ids.map((id, index) => [id, index]));
  const units = new Map(bundle.source_units.map(unit => [unit.source_unit_id, unit]));
  let encodedBytes;
  const renderer = createCodexCliModelProvider({ binaryPath: process.execPath,
    model: 'gpt-6-astra', reasoningEffort: 'medium',
    responseParser: require('../../lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2,
    parserVersion: require('../../lib/storylines/codex-cli-model-provider').RESPONSE_PARSER_VERSION_V1_2, maxInputBytes: 256 * 1024,
    transport: async invocation => { encodedBytes = Buffer.byteLength(invocation.stdin); throw Error('OFFLINE_RENDER_ONLY'); } });
  const provider = createModelProvider({ provider: 'SYNTHETIC_PREFIX_SIZE_CHECK', model: 'NO_MODEL', complete: async request => {
    assert.equal(request.purpose, 'source-unit-extraction');
    assert.equal(request.prompt_template.version, promptVersion);
    assert.deepEqual(request.extraction_profile, profile);
    assert(result.planned_requests < result.total_source_units);
    const current = positions.get(request.source_unit.source_unit_id);
    assert.equal(current, result.planned_requests);
    result.planned_requests++;
    const expected = selected.filter(unit => positions.get(unit.source_unit_id) < current);
    const delivered = request.section_context.prior_source_evidence?.sources || [];
    assert.deepEqual(delivered.map(row => row.evidence.source_unit_id), expected.map(unit => unit.source_unit_id));
    for (const row of delivered) {
      const unit = units.get(row.evidence.source_unit_id);
      assert.equal(row.evidence.quotation, unit.text);
      for (const key of ['document_id', 'start_byte', 'end_byte']) assert.equal(row.evidence[key], unit[key]);
      result.full_earlier_unit_deliveries_checked++;
    }
    result.future_exclusion_checks++;
    assert.equal(request.section_context.candidates.length, 0);
    result.maximum_request_json_bytes = Math.max(result.maximum_request_json_bytes, byteSize(request));
    assert(byteSize(request) <= profile.limits.max_extraction_request_bytes);
    result.maximum_context_bytes = Math.max(result.maximum_context_bytes, byteSize(request.section_context));
    result.maximum_required_role_sources = Math.max(result.maximum_required_role_sources, delivered.length);
    encodedBytes = null;
    await assert.rejects(renderer.complete(request), /OFFLINE_RENDER_ONLY/);
    assert(Number.isSafeInteger(encodedBytes));
    result.maximum_encoded_request_bytes = Math.max(result.maximum_encoded_request_bytes, encodedBytes);
    if (capture && current === sourceSequenceIndex) { capturedRequest = request; throw Error('SOURCE_REQUEST_CAPTURE_ONLY'); }
    result.simulated_empty_responses++;
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
  try {
    const start = await engine.startStorylineAnalysis({ transaction_id: bundle.transaction_id,
      admission_set_id: bundle.admission_set_id, extraction_profile_id: profile.profile_id,
      source_bundle_id: bundle.bundle_id, ordered_section: bundle.ordered_section,
      extraction_prompt_version: promptVersion, candidate_proof_processing: processing, idempotency_key: 'SYNTHETIC_PREFIX_SIZE_CHECK_ONLY',
      ...(selection.binding.persistent_source_evidence === null ? {}
        : { persistent_source_evidence: selection.binding.persistent_source_evidence }) });
    await engine.resumeStorylineAnalysis(start.analysis_run_id);
    const run = engine.store.getRun(start.analysis_run_id);
    if (capture && capturedRequest) assert.equal(run.failure?.message, 'SOURCE_REQUEST_CAPTURE_ONLY');
    else if (run.failure) result.first_refusal = { stage: run.failure.stage,
      source_sequence_index: positions.get(run.failure.source_unit_id) ?? null, reason: run.failure.message };
    else assert.equal(result.simulated_empty_responses, result.total_source_units);
  } catch (error) {
    result.first_refusal = { stage: 'OFFLINE_PLANNING', reason: error.message };
  }
  assert.equal(sha(fs.readFileSync(file)), hash);
  return { ...result, status: result.first_refusal ? 'REFUSED' : capturedRequest ? 'REQUEST_CAPTURED' : 'LOWER_BOUND_MEASURED',
    role_selection: selection.binding,
    ...(capturedRequest ? { request: capturedRequest, request_sha256: sha(JSON.stringify(capturedRequest)),
      source_sequence_index: sourceSequenceIndex, synthetic_empty_prefix_units: sourceSequenceIndex } : {}) };
}

async function preflight({ sourceDirectory, sourceSequenceIndex, destination } = {}) {
  const result = await measure({ sourceDirectory, sourceSequenceIndex });
  if (destination) {
    saveExclusive(path.resolve(destination), result);
    return { destination: path.resolve(destination), sha256: sha(fs.readFileSync(path.resolve(destination))),
      status: result.status, mode: result.mode, first_refusal: result.first_refusal,
      planned_requests: result.planned_requests, total_source_units: result.total_source_units,
      native_model_calls: result.native_model_calls, frozen_execution_authority: false,
      limitation: result.limitation };
  }
  return result;
}
module.exports = { measure, preflight };
if (require.main === module) {
  const [action, configFile] = process.argv.slice(2); assert(['measure','capture'].includes(action));
  const config = JSON.parse(fs.readFileSync(path.resolve(configFile)));
  assert.equal(Object.hasOwn(config,'sourceSequenceIndex'), action === 'capture');
  preflight(config).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
