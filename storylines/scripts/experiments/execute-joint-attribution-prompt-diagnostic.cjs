'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const sha = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
const root = path.resolve(__dirname, '../..');
const { saveExclusive, buildArgs } = require('./run-metsera-output-pilot.cjs');
const { createCodexCliModelProvider, createCodexCliTransport, parseCodexJsonLinesV1_2, RESPONSE_PARSER_VERSION_V1_2 } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const engine = require('../../lib/storylines/phase1a-analysis');
function verify(directory, frozenHash) {
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name)));
  assert.equal(sha(fs.readFileSync(path.join(directory, 'frozen.json'))), frozenHash);
  const frozen = read('frozen.json');
  assert.equal(frozen.diagnostic_kind, 'joint-attribution-prompt/1.5.0');
  assertControls(frozen);
  for (const [file, digest] of Object.entries(frozen.dependencies)) assert.equal(sha(fs.readFileSync(path.join(root, file))), digest);
  for (const [file, digest] of Object.entries(frozen.original_files)) assert.equal(sha(fs.readFileSync(file)), digest);
  for (const [file, digest] of Object.entries(frozen.files)) assert.equal(sha(fs.readFileSync(path.join(directory, file))), digest);
  assert.equal(fs.realpathSync(frozen.binary), frozen.binary); assert.equal(sha(fs.readFileSync(frozen.binary)), frozen.binary_sha256);
  const reconstruction = read('reconstruction-input.json'), request = read('request.json');
  const context = require('../../lib/storylines/phase1a-section-context').reconstructSectionContext(reconstruction);
  assert.deepEqual(context.packet, request.section_context); assert.deepEqual(context.checkpoint, request.preceding_context_checkpoint);
  const bundles = Object.keys(frozen.original_files).filter(file => path.basename(file) === 'local-source-bundle.json');
  assert.equal(bundles.length, 1);
  const loaded = require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.dirname(bundles[0]) });
  const validation = read('validation-input.json');
  assert.deepEqual(loaded.bundle.source_units, validation.source_units);
  const parents = engine.createFilePhase1AStore({ directory: path.join(path.dirname(bundles[0]), 'analysis'), readOnly: true }).listRuns();
  assert.equal(parents.length, 1);
  assert.deepEqual(validation.candidate_proof_processing, parents[0].candidate_proof_processing);
  assert.deepEqual(validation.original_candidates, parents[0].section_manifest.units.filter(row => row.sequence_index < reconstruction.nextSequenceIndex)
    .flatMap(row => parents[0].unit_results[row.source_unit_id].candidates));
  const original = read('original-request.json');
  assert.deepEqual(request.source_unit, original.source_unit); assert.deepEqual(request.extraction_profile, original.extraction_profile);
  const revised = require('../../lib/storylines/phase1a-joint-attribution-prompt').reviseSectionJointAttributionRequest(original);
  assert.deepEqual(request, revised.request); assert.deepEqual(read('revision-receipt.json'), revised.receipt);
  const originals = parents[0].section_manifest.units[72];
  assert.equal(originals.source_unit_id, request.source_unit.source_unit_id);
  assert.equal(request.sequence_index, 72); assert.equal(reconstruction.nextSequenceIndex, 72);
  const model = read('original-model-run.json');
  assert.deepEqual(model.request, original);
  const stored = engine.createFilePhase1AStore({ directory: path.join(path.dirname(bundles[0]), 'analysis'), readOnly: true });
  assert.deepEqual(stored.listModelRuns(parents[0].analysis_run_id).find(row => row.model_run_id === model.model_run_id), model);
  return { frozen, request, reconstruction, validation, loaded };
}
function validateResponse({ request, reconstruction, validation, loaded }, response, modelRunId) {
  const unit = request.source_unit;
  const units = reconstruction.manifest.units.map(row => loaded.bundle.source_units.find(u => u.source_unit_id === row.source_unit_id))
    .filter(row => row.document_id === unit.document_id)
    .map(({ source_unit_id, start_byte, end_byte, text_sha256 }) => ({ source_unit_id, start_byte, end_byte, text_sha256 }));
  const canonicalBytes = loaded.readCanonicalBytes();
  return engine.validateRecordedExtractionOutput({ request, response, model_run_id: modelRunId,
    original_candidates: validation.original_candidates, source_units: loaded.bundle.source_units,
    candidate_proof_processing: validation.candidate_proof_processing,
    reported_calculation_source: { canonical_bytes: canonicalBytes, expected_source: {
      document_id: unit.document_id, source_unit_id: unit.source_unit_id, canonical_sha256: sha(canonicalBytes),
      selected_background: { start_byte: Math.min(...units.map(u => u.start_byte)), end_byte: Math.max(...units.map(u => u.end_byte)), units } } } });
}
async function execute(directory, frozenHash) {
  directory = fs.realpathSync(directory); const input = verify(directory, frozenHash), { frozen: f, request } = input;
  assert.equal(fs.realpathSync(__filename), fs.realpathSync(path.join(directory, 'runtime/scripts/experiments/execute-joint-attribution-prompt-diagnostic.cjs')));
  const save = (name, value) => saveExclusive(path.join(directory, name), value);
  assert(!fs.existsSync(path.join(directory, 'reservation.json')), 'DIAGNOSTIC_ALREADY_RESERVED');
  const transport = createCodexCliTransport(); let calls = 0;
  const provider = createCodexCliModelProvider({ ...f.settings, binaryPath: f.binary, responseParser: parseCodexJsonLinesV1_2, parserVersion: RESPONSE_PARSER_VERSION_V1_2,
    journal: createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal'), maxResponseBytes: f.settings.maxStdoutBytes }),
    transport: async invocation => {
      verify(directory, frozenHash); assert.equal(calls++, 0);
      const final = invocation.args[invocation.args.indexOf('--output-last-message') + 1], args = buildArgs(invocation.cwd, final);
      assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
      assert(args.includes(f.settings.model)); assert(args.includes(`model_reasoning_effort="${f.settings.reasoningEffort}"`));
      assert.equal(sha(invocation.stdin), JSON.parse(fs.readFileSync(path.join(directory, 'encoded-request-check.json'))).stdin_sha256);
      save('invocation.json', { args, stdin_sha256: sha(invocation.stdin) });
      try { const result = await transport({ ...invocation, args }); save('transport.json', result); return result; }
      finally { if (fs.existsSync(final)) save('native-final.txt', fs.readFileSync(final, 'utf8')); }
    } });
  assert.deepEqual(provider.describeRequestIdentity(request), f.request_identity);
  save('reservation.json', { frozen_sha256: frozenHash, maximum_calls: 1, retries: 0, started_at: new Date().toISOString() });
  const started = Date.now();
  try {
    const response = await provider.complete(request), completed = Date.now(); save('response.json', response);
    const modelRun = engine.createCompletedModelRunRecord({ analysis_run_id: `source72-prompt15-diagnostic:${sha(JSON.stringify(request))}`,
      purpose: request.purpose, request, response, prompt_template_digest: request.prompt_template.digest,
      extraction_profile_version: request.extraction_profile.version, source_unit_digest: request.source_unit.text_sha256,
      started_at_ms: started, completed_at_ms: completed });
    save('model-run.json', modelRun); verify(directory, frozenHash);
    save('checked.json', validateResponse(input, response, modelRun.model_run_id));
    const result = { calls, diagnostic_only: true, source_review_required: true, selected_candidates: 0, acceptance: false, publication: false };
    save('result.json', result); return result;
  } catch (error) { save('failure.json', { message: error.message, calls }); throw error; }
}
function assertControls(frozen) {
  assert.equal(frozen.diagnostic_kind, 'joint-attribution-prompt/1.5.0');
  assert.equal(frozen.maximum_calls, 1); assert.equal(frozen.retries, 0);
  assert.equal(frozen.response_parser, RESPONSE_PARSER_VERSION_V1_2);
  assert.equal(frozen.acceptance, false); assert.equal(frozen.publication, false);
}
module.exports = { execute, verify, validateResponse, assertControls };
if (require.main === module) execute(process.argv[2], process.argv[3]).then(value => console.log(JSON.stringify(value)))
  .catch(error => { console.error(error.stack); process.exitCode = 1; });
