'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { deriveOrdinaryRoleSourceSelection } = require('../../lib/storylines/ordinary-role-source-selection');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE } = require('../../lib/storylines/phase2-proposal-origin-profile');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const byteSize = value => Buffer.byteLength(JSON.stringify(value));

async function measure(deal, selectionVersion, { promptVersion = '1.3.0', profileVersion = '2.9.0' } = {}) {
  assert(['1.3.0', '1.4.0'].includes(promptVersion));
  assert(['2.9.0', '2.10.0'].includes(profileVersion));
  const profile = profileVersion === '2.9.0' ? PROPOSAL_ORIGIN_PROCESS_PROFILE
    : require('../../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const directory = path.join(root, '.extract-runs', `${deal}-selected-audit-source-package-20261019`);
  const file = path.join(directory, 'local-source-bundle.json'), hash = sha(fs.readFileSync(file));
  const loaded = loadLocalSourceBundle({ directory }), { bundle } = loaded;
  const result = { deal, source_bundle_id: bundle.bundle_id, source_file: file, source_sha256: hash,
    canonical_sha256: sha(loaded.readCanonicalBytes()), total_source_units: bundle.ordered_section.source_unit_ids.length,
    planned_requests: 0, simulated_empty_responses: 0, selected_role_source_units: 0,
    full_earlier_unit_deliveries_checked: 0, future_exclusion_checks: 0,
    maximum_request_json_bytes: 0, maximum_encoded_request_bytes: 0,
    maximum_context_bytes: 0, maximum_required_role_sources: 0, first_refusal: null };
  let selection;
  try {
    selection = deriveOrdinaryRoleSourceSelection({ directory, extractionProfile: PROPOSAL_ORIGIN_PROCESS_PROFILE,
      extractionPromptVersion: '1.3.0', assessmentPartition: 'DEVELOPMENT',
      ...(selectionVersion ? { selectionVersion } : {}) });
  } catch (error) { result.first_refusal = { stage: 'AUTOMATIC_SELECTION', reason: error.message }; return result; }
  result.selection_id = selection.binding.selection_id;
  const selected = selection.binding.persistent_source_evidence?.sources || [];
  result.selected_role_source_units = selected.length;
  const positions = new Map(bundle.ordered_section.source_unit_ids.map((id, index) => [id, index]));
  const units = new Map(bundle.source_units.map(unit => [unit.source_unit_id, unit]));
  let encodedBytes;
  const renderer = createCodexCliModelProvider({ binaryPath: process.execPath,
    model: 'gpt-5.4', reasoningEffort: 'high', maxInputBytes: 256 * 1024,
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
    result.simulated_empty_responses++;
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
  try {
    const start = await engine.startStorylineAnalysis({ transaction_id: bundle.transaction_id,
      admission_set_id: bundle.admission_set_id, extraction_profile_id: profile.profile_id,
      source_bundle_id: bundle.bundle_id, ordered_section: bundle.ordered_section,
      extraction_prompt_version: promptVersion, idempotency_key: 'SYNTHETIC_PREFIX_SIZE_CHECK_ONLY',
      ...(selection.binding.persistent_source_evidence === null ? {}
        : { persistent_source_evidence: selection.binding.persistent_source_evidence }) });
    await engine.resumeStorylineAnalysis(start.analysis_run_id);
    const run = engine.store.getRun(start.analysis_run_id);
    if (run.failure) result.first_refusal = { stage: run.failure.stage,
      source_sequence_index: positions.get(run.failure.source_unit_id) ?? null, reason: run.failure.message };
    else assert.equal(result.simulated_empty_responses, result.total_source_units);
  } catch (error) {
    result.first_refusal = { stage: 'OFFLINE_PLANNING', reason: error.message };
  }
  assert.equal(sha(fs.readFileSync(file)), hash);
  return result;
}

async function preflight({ selectionVersion, destination: selectedDestination, promptVersion, profileVersion } = {}) {
  const codeFiles = [__filename, 'lib/storylines/phase1a-analysis.js', 'lib/storylines/ordinary-role-source-selection.js',
    'lib/storylines/role-source-evidence-selection.js', 'lib/storylines/persistent-source-evidence.js',
    'lib/storylines/codex-cli-model-provider.js', 'lib/storylines/phase1a-relationship-support-prompt.js',
    'lib/storylines/phase1a-currency-support-prompt.js', 'lib/storylines/phase1a-field-support-prompt.js',
    'lib/storylines/phase2-proposal-origin-profile.js', 'lib/storylines/phase2-reported-occurrence-profile.js']
    .map(file => path.resolve(root, file));
  const hashes = Object.fromEntries(codeFiles.map(file => [file, sha(fs.readFileSync(file))]));
  const pilots = [];
  for (const deal of ['kcs', 'qts', 'tiffany', 'inphi', 'taleo']) {
    pilots.push(await measure(deal, selectionVersion, { promptVersion, profileVersion }));
    console.log(JSON.stringify(pilots.at(-1)));
  }
  for (const [file, hash] of Object.entries(hashes)) assert.equal(sha(fs.readFileSync(file)), hash);
  const receipt = { schema: 'automatic-role-context-size-preflight/1',
    ...(promptVersion || profileVersion ? { extraction_prompt_version: promptVersion || '1.3.0',
      extraction_profile_version: profileVersion || '2.9.0',
      role_selection_derivation: { extraction_profile_version: '2.9.0', extraction_prompt_version: '1.3.0',
        unchanged_descriptor_delivery_to_selected_engine: true }, ordinary_policy_compatibility: 'NOT_CLAIMED' } : {}),
    ...(selectionVersion ? { ordinary_role_selection_version: selectionVersion } : {}),
    mode: 'SYNTHETIC_EMPTY_PREFIX_LOWER_BOUND', code_hashes: hashes,
    native_model_calls: 0, saved_simulated_analysis: false, saved_full_requests: 0,
    selected_candidates: 0, server_profile_activated: false,
    limits: ['Empty test responses advance the ordinary engine in memory only. They are not factual model outputs or historical runs.',
      'This measures complete canonical source delivery and request size, not quality or complete actor-role coverage.',
      'Real prior candidates, unresolved references and reconciliation can increase size or cause refusal. Those still require integration tests.'],
    encoded_request_limit_bytes: 256 * 1024, pilots };
  const destination = selectedDestination || path.join(root, '.extract-runs/automatic-role-context-size-preflight-20261019.json');
  saveExclusive(destination, receipt);
  return { destination, sha256: sha(fs.readFileSync(destination)), native_model_calls: 0 };
}
module.exports = { measure, preflight };
if (require.main === module) preflight().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
