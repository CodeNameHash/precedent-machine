'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { selectRoleSourceEvidence } = require('../../lib/storylines/role-source-evidence-selection');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-proposal-origin-profile');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function prepare() {
  const destination = path.join(root, '.extract-runs/inphi-automatic-role-delivery-diagnostic-20261019');
  assert(!fs.existsSync(destination), 'DESTINATION_EXISTS');
  const selectionDirectory = path.join(root, '.extract-runs/inphi-role-source-evidence-preparation-20261019');
  const sourceDirectory = path.join(root, '.extract-runs/inphi-selected-audit-source-package-20261019');
  const originalDirectory = path.join(root, '.extract-runs/inphi-proposal-origin-development-20261019');
  const inputFiles = [path.join(sourceDirectory, 'local-source-bundle.json'),
    ...['preparation.json', 'selection.json', 'retrieval.json'].map(n => path.join(selectionDirectory, n)),
    ...['request.json', 'comparison-limit.json', 'frozen.json'].map(n => path.join(originalDirectory, n))];
  const inputHashes = Object.fromEntries(inputFiles.map(file => [file, sha(fs.readFileSync(file))]));
  const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
  const { bundle } = loaded;
  const sourceInput = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_prompt_version: '1.3.0', ordered_section: bundle.ordered_section };
  const retrieval = selectRoleSourceEvidence({ input: sourceInput, profile, admission: {
    sourceUnits: bundle.source_units, documentBytes: new Map([[bundle.ordered_section.document_id, loaded.readCanonicalBytes()]]) } });
  assert.deepEqual(retrieval, JSON.parse(fs.readFileSync(path.join(selectionDirectory, 'retrieval.json'))));
  assert.equal(retrieval.state, 'EVIDENCE_SELECTED');
  const input = { ...sourceInput, extraction_profile_id: profile.profile_id,
    source_bundle_id: bundle.bundle_id, idempotency_key: 'DIAGNOSTIC_EMPTY_PREFIX_AUTOMATIC_ROLE_DELIVERY',
    persistent_source_evidence: retrieval.persistent_source_evidence };
  let request; let simulatedEmptyPrefixUnits = 0;
  const provider = createModelProvider({ provider: 'OFFLINE_DIAGNOSTIC_STUB', model: 'NO_MODEL', complete: async current => {
    assert.equal(current.purpose, 'source-unit-extraction');
    if (current.sequence_index === 33) { request = current; throw new Error('PREPARATION_CAPTURE_ONLY'); }
    assert(current.sequence_index < 33);
    simulatedEmptyPrefixUnits++;
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
  const start = await engine.startStorylineAnalysis(input);
  await engine.resumeStorylineAnalysis(start.analysis_run_id);
  assert(request); assert.equal(simulatedEmptyPrefixUnits, 33);
  assert.equal(request.section_context.candidates.length, 0);
  const delivered = request.section_context.prior_source_evidence.sources.map(row => ({
    sequence_index: bundle.ordered_section.source_unit_ids.indexOf(row.evidence.source_unit_id), evidence: row.evidence }));
  assert.deepEqual(delivered.map(row => row.sequence_index), [2, 17, 19, 31]);
  for (const row of delivered) assert.equal(row.evidence.quotation,
    bundle.source_units.find(unit => unit.source_unit_id === row.evidence.source_unit_id).text);
  const baseline = JSON.parse(fs.readFileSync(path.join(originalDirectory, 'frozen.json')));
  let encoded;
  const renderer = createCodexCliModelProvider({ ...baseline.settings, binaryPath: baseline.binary,
    transport: async invocation => { encoded = invocation.stdin; throw new Error('OFFLINE_RENDER_ONLY'); } });
  await assert.rejects(renderer.complete(request), /OFFLINE_RENDER_ONLY/);
  for (const [file, hash] of Object.entries(inputHashes)) assert.equal(sha(fs.readFileSync(file)), hash);
  fs.mkdirSync(destination, { mode: 0o700 });
  const save = (name, value) => saveExclusive(path.join(destination, name), value);
  save('request.json', request);
  save('input.json', input);
  save('source-review-input.json', { source_bundle_id: bundle.bundle_id,
    canonical_sha256: sha(loaded.readCanonicalBytes()),
    current: bundle.source_units.find(unit => unit.source_unit_id === request.source_unit.source_unit_id), delivered });
  save('prepared.json', { schema: 'automatic-role-delivery-diagnostic/1', state: 'PREPARED_NOT_DISPATCHED',
    input_hashes: inputHashes, files: Object.fromEntries(['request.json', 'input.json', 'source-review-input.json']
      .map(name => [name, sha(fs.readFileSync(path.join(destination, name)))])),
    retrieval_selection_id: retrieval.selection_id, delivered_sequence_indices: delivered.map(row => row.sequence_index),
    encoded_request_bytes: Buffer.byteLength(encoded), encoded_request_sha256: sha(encoded),
    request_identity: renderer.describeRequestIdentity(request), settings: baseline.settings,
    simulated_empty_prefix_units: simulatedEmptyPrefixUnits, simulated_history_persisted: false,
    native_provider_calls: 0, candidates_selected: 0, acceptance: false, publication: false,
    limits: ['Only source33 is prepared for possible diagnostic extraction. No transport is authorised by this receipt.',
      'The 33 prior results are empty offline stubs. They are not historical 2.9 results or a full-deal rerun.',
      'This proves ordinary automatic raw-evidence delivery, not realistic prior-candidate ranking or complete role coverage.',
      'Compared with the earlier manual source2-only test, this supplies four automatically retrieved earlier passages. It is not a controlled instruction A/B.'] });
  return { destination, request_sha256: sha(fs.readFileSync(path.join(destination, 'request.json'))),
    prepared_sha256: sha(fs.readFileSync(path.join(destination, 'prepared.json'))),
    encoded_request_bytes: Buffer.byteLength(encoded), delivered_sequence_indices: delivered.map(row => row.sequence_index), native_provider_calls: 0 };
}
module.exports = { prepare };
if (require.main === module) prepare().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
