'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const sha = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
const root = path.resolve(__dirname, '../..');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink()); const file = path.join(directory, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
async function prepare() {
  const originalDirectory = path.join(root, '.extract-runs/qts-capacity-profile211-prompt14-proof-processing-20261019-v1');
  const destination = path.join(root, '.extract-runs/qts-source72-prompt15-diagnostic-20261019-v2');
  assert(!fs.existsSync(destination), 'DESTINATION_EXISTS');
  const originalFile = path.join(root, '.extract-runs/qts-capacity-joint-attribution-correction-20261019/original-model-run.json');
  const originalModel = JSON.parse(fs.readFileSync(originalFile));
  const original = originalModel.request;
  const parentPins = Object.fromEntries([originalFile, path.join(originalDirectory, 'frozen.json'),
    path.join(originalDirectory, 'work/local-source-bundle.json'), ...files(path.join(originalDirectory, 'work'))]
    .map(file => [file, sha(fs.readFileSync(file))]));
  const { bundle } = require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.join(originalDirectory, 'work') });
  const run = require('../../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: path.join(originalDirectory, 'work/analysis'), readOnly: true }).listRuns()[0];
  const input = { manifest: { ...run.section_manifest, prior_source_evidence: original.section_context.prior_source_evidence },
    unitResults: Object.fromEntries(Object.entries(run.unit_results).filter(([id]) => run.section_manifest.units.find(u => u.source_unit_id === id).sequence_index < 72)
      .map(([id, value]) => [id, { ...value, candidates: value.candidates.filter(c => !c.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')) }])),
    nextSequenceIndex: 72, currentUnit: original.source_unit, limits: run.extraction_profile.limits };
  const contextModule = require('../../lib/storylines/phase1a-section-context');
  const old = contextModule.reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/2.0.0' });
  assert.deepEqual(old.packet, original.section_context); assert.deepEqual(old.checkpoint, original.preceding_context_checkpoint);
  const { request, receipt } = require('../../lib/storylines/phase1a-joint-attribution-prompt').reviseSectionJointAttributionRequest(original);
  const changed = Object.keys(original).filter(key => !require('node:util').isDeepStrictEqual(original[key], request[key]));
  assert.deepEqual(changed.sort(), ['prompt_template', 'request_digest'].sort());
  const baseline = JSON.parse(fs.readFileSync(path.join(originalDirectory, 'frozen.json')));
  let encoded; const provider = require('../../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
    ...baseline.settings, binaryPath: baseline.binary,
    responseParser: require('../../lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2,
    parserVersion: require('../../lib/storylines/codex-cli-model-provider').RESPONSE_PARSER_VERSION_V1_2, transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_RENDER_ONLY'); } });
  await assert.rejects(provider.complete(request), /OFFLINE_RENDER_ONLY/);
  assert(Buffer.byteLength(JSON.stringify(request)) <= 131072);
  fs.mkdirSync(destination, { mode: 0o700 }); const runtime = path.join(destination, 'runtime');
  for (const name of ['lib', 'scripts']) fs.cpSync(path.join(root, name), path.join(runtime, name), { recursive: true });
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),
    path.join(runtime, 'node_modules/@precedent-machine/shared-source-core'), { recursive: true });
  const dependencies = Object.fromEntries(files(runtime).map(file => [path.relative(runtime, file), sha(fs.readFileSync(file))]));
  for (const [name, digest] of Object.entries(dependencies)) if (!name.startsWith('node_modules/')) assert.equal(sha(fs.readFileSync(path.join(root, name))), digest);
  const values = { 'request.json': request, 'input.json': { diagnostic_only: true, prompt_version: '1.5.0', original_request_sha256: sha(JSON.stringify(original)) },
    'reconstruction-input.json': { ...input, selectorVersion: 'ordered-section-context/2.0.0' },
    'validation-input.json': { candidate_proof_processing: run.candidate_proof_processing, source_units: bundle.source_units,
      original_candidates: run.section_manifest.units.filter(row => row.sequence_index < 72)
        .flatMap(row => run.unit_results[row.source_unit_id].candidates) },
    'original-request.json': original,
    'original-model-run.json': originalModel, 'revision-receipt.json': receipt,
    'source-review-input.json': { current: bundle.source_units[72], canonical_sha256: bundle.package_document.canonical_sha256 },
    'encoded-request-check.json': { stdin_sha256: sha(encoded), stdin_bytes: Buffer.byteLength(encoded) },
    'comparison.json': { changed_top_level_fields: changed, original_request_sha256: sha(JSON.stringify(original)), new_request_sha256: sha(JSON.stringify(request)),
      original_request_bytes: Buffer.byteLength(JSON.stringify(original)), new_request_bytes: Buffer.byteLength(JSON.stringify(request)), source_and_context: 'UNCHANGED' },
    'evaluator-only-checks.json': { evaluator_only: true, provider_input: false, fixed_before_output: true, checks: [
      'Represent the one jointly stated regular go-shop update with both Morgan Stanley and Jefferies. Do not include the named adviser in its own joint_attributors and do not duplicate the joint activity.',
      'Retain the seven prospective acquirers contacted, the one inbound expression of interest and the one non-disclosure agreement.',
      'Retain that the agreement had no standstill and that the counterparty received non-public due diligence information.',
      'Retain that no acquisition proposal was received during the go-shop period. Do not treat preliminary interest as an offer.',
      'Preserve separately stated advice or opinions if the source distinguishes them. Do not infer aliases, speaker identities, dates or ownership.',
      'This is an isolated prompt diagnostic with the exact original prefix, not a fresh complete run, accepted result or qualification.' ] } };
  for (const [name, value] of Object.entries(values)) saveExclusive(path.join(destination, name), value);
  const frozen = { schema: 'proposal-origin-ordinary-diagnostic-freeze/1', diagnostic_kind: 'joint-attribution-prompt/1.5.0',
    scope: 'One isolated source72 prompt diagnostic. Not an ordinary run or continuation. No retry, selection, acceptance or publication.',
    maximum_calls: 1, retries: 0, acceptance: false, publication: false,
    response_parser: 'storylines-codex-cli-jsonl/1.2.0', settings: baseline.settings, binary: baseline.binary, binary_sha256: sha(fs.readFileSync(baseline.binary)),
    original_files: parentPins,
    request_identity: provider.describeRequestIdentity(request), dependencies,
    files: Object.fromEntries(Object.keys(values).map(name => [name, sha(fs.readFileSync(path.join(destination, name)))])) };
  saveExclusive(path.join(destination, 'frozen.json'), frozen);
  for (const [file, digest] of Object.entries(parentPins)) assert.equal(sha(fs.readFileSync(file)), digest, 'PARENT_CHANGED_DURING_PREPARATION');
  const rebuilt = require(path.join(runtime, 'lib/storylines/phase1a-section-context')).reconstructSectionContext(
    JSON.parse(fs.readFileSync(path.join(destination, 'reconstruction-input.json'))));
  assert.deepEqual(rebuilt.packet, request.section_context); assert.deepEqual(rebuilt.checkpoint, request.preceding_context_checkpoint);
  require(path.join(runtime, 'scripts/experiments/execute-joint-attribution-prompt-diagnostic.cjs')).verify(destination,
    sha(fs.readFileSync(path.join(destination, 'frozen.json'))));
  return { destination, frozen_sha256: sha(fs.readFileSync(path.join(destination, 'frozen.json'))), request_sha256: sha(JSON.stringify(request)),
    request_bytes: Buffer.byteLength(JSON.stringify(request)), encoded_bytes: Buffer.byteLength(encoded), runtime_files: Object.keys(dependencies).length, provider_calls: 0 };
}
module.exports = { prepare };
if (require.main === module) prepare().then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
