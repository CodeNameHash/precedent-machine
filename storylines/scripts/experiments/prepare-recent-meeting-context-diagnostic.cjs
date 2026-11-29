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
  const destination = path.join(root, '.extract-runs/qts-source68-selector32-diagnostic-20261019-v2');
  assert(!fs.existsSync(destination), 'DESTINATION_EXISTS');
  const originalFile = path.join(originalDirectory, 'batches/2/3ae7bb349f33e6efd89b74e1880343bcfcfd4d85ffe5d293239ebd1d1102fbf1.request.json');
  const original = JSON.parse(fs.readFileSync(originalFile));
  const parentPins = Object.fromEntries([originalFile, path.join(originalDirectory, 'frozen.json'),
    path.join(originalDirectory, 'work/local-source-bundle.json'), ...files(path.join(originalDirectory, 'work/analysis'))]
    .map(file => [file, sha(fs.readFileSync(file))]));
  const { bundle } = require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.join(originalDirectory, 'work') });
  const run = require('../../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: path.join(originalDirectory, 'work/analysis'), readOnly: true }).listRuns()[0];
  const input = { manifest: { ...run.section_manifest, prior_source_evidence: original.section_context.prior_source_evidence },
    unitResults: Object.fromEntries(Object.entries(run.unit_results).filter(([id]) => run.section_manifest.units.find(u => u.source_unit_id === id).sequence_index < 68)
      .map(([id, value]) => [id, { ...value, candidates: value.candidates.filter(c => !c.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')) }])),
    nextSequenceIndex: 68, currentUnit: original.source_unit, limits: run.extraction_profile.limits };
  const contextModule = require('../../lib/storylines/phase1a-section-context');
  const old = contextModule.reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/2.0.0' });
  assert.deepEqual(old.packet, original.section_context); assert.deepEqual(old.checkpoint, original.preceding_context_checkpoint);
  const next = contextModule.reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/3.2.0', sourceUnits: bundle.source_units });
  const request = { ...original, preceding_context_checkpoint: next.checkpoint, section_context: next.packet };
  request.request_digest = require('../../lib/storylines/phase1a-model-provider').modelRequestDigest(request);
  const allowed = ['preceding_context_checkpoint', 'section_context', 'request_digest'];
  const changed = Object.keys(original).filter(key => !require('node:util').isDeepStrictEqual(original[key], request[key]));
  assert.deepEqual(changed.sort(), allowed.sort());
  const owner = next.packet.candidates.find(c => c.candidate_id === 'candidate:9d70e828a97992a850ea73b4873a31a8ff9ac3fef668093e37bbae793d404907');
  assert(owner); assert.equal(next.packet.delivery_summary.mandatory_items_omitted, 0);
  const baseline = JSON.parse(fs.readFileSync(path.join(originalDirectory, 'frozen.json')));
  let encoded; const provider = require('../../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
    ...baseline.settings, binaryPath: baseline.binary, transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_RENDER_ONLY'); } });
  await assert.rejects(provider.complete(request), /OFFLINE_RENDER_ONLY/);
  assert(Buffer.byteLength(JSON.stringify(request)) <= 131072);
  fs.mkdirSync(destination, { mode: 0o700 }); const runtime = path.join(destination, 'runtime');
  for (const name of ['lib', 'scripts']) fs.cpSync(path.join(root, name), path.join(runtime, name), { recursive: true });
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),
    path.join(runtime, 'node_modules/@precedent-machine/shared-source-core'), { recursive: true });
  const dependencies = Object.fromEntries(files(runtime).map(file => [path.relative(runtime, file), sha(fs.readFileSync(file))]));
  for (const [name, digest] of Object.entries(dependencies)) if (!name.startsWith('node_modules/')) assert.equal(sha(fs.readFileSync(path.join(root, name))), digest);
  const values = { 'request.json': request, 'input.json': { diagnostic_only: true, selector_version: 'ordered-section-context/3.2.0', original_request_sha256: sha(JSON.stringify(original)) },
    'reconstruction-input.json': { ...input, sourceUnits: bundle.source_units, selectorVersion: 'ordered-section-context/3.2.0' },
    'validation-input.json': { candidate_proof_processing: run.candidate_proof_processing,
      original_candidates: run.section_manifest.units.filter(row => row.sequence_index < 68)
        .flatMap(row => run.unit_results[row.source_unit_id].candidates) },
    'original-request.json': original,
    'source-review-input.json': { current: bundle.source_units[68], canonical_sha256: bundle.package_document.canonical_sha256 },
    'encoded-request-check.json': { stdin_sha256: sha(encoded), stdin_bytes: Buffer.byteLength(encoded) },
    'comparison.json': { changed_top_level_fields: changed, original_request_sha256: sha(JSON.stringify(original)), new_request_sha256: sha(JSON.stringify(request)),
      original_request_bytes: Buffer.byteLength(JSON.stringify(original)), new_request_bytes: Buffer.byteLength(JSON.stringify(request)), owner, mandatory_items_omitted: 0 },
    'evaluator-only-checks.json': { evaluator_only: true, provider_input: false, fixed_before_output: true, checks: [
      'Use the supplied June6 Board meeting owner only where the source supports continuation. Do not invent a distinct executive-session owner or delivery timestamp.',
      'Keep exact Maryland internal-affairs and US federal Securities Act forum scopes and proposed status.',
      'Retain prior adviser letters,90% retention and cash remainder, conditional election and pro-rata post-merger distribution.',
      'Keep separate oral opinions later confirmed in written June6 opinions, full qualifications and Parent/affiliate exclusion.',
      'Retain unanimous Board approval and recommendation, not stockholder approval. Do not change facts merely because context differs.' ] } };
  for (const [name, value] of Object.entries(values)) saveExclusive(path.join(destination, name), value);
  const frozen = { schema: 'proposal-origin-ordinary-diagnostic-freeze/1', diagnostic_kind: 'recent-meeting-context/3.2.0',
    scope: 'One isolated source68 context diagnostic. Not an ordinary run or continuation. No retry, selection, acceptance or publication.',
    maximum_calls: 1, retries: 0, settings: baseline.settings, binary: baseline.binary, binary_sha256: sha(fs.readFileSync(baseline.binary)),
    original_files: parentPins,
    request_identity: provider.describeRequestIdentity(request), dependencies,
    files: Object.fromEntries(Object.keys(values).map(name => [name, sha(fs.readFileSync(path.join(destination, name)))])) };
  saveExclusive(path.join(destination, 'frozen.json'), frozen);
  for (const [file, digest] of Object.entries(parentPins)) assert.equal(sha(fs.readFileSync(file)), digest, 'PARENT_CHANGED_DURING_PREPARATION');
  const rebuilt = require(path.join(runtime, 'lib/storylines/phase1a-section-context')).reconstructSectionContext(
    JSON.parse(fs.readFileSync(path.join(destination, 'reconstruction-input.json'))));
  assert.deepEqual(rebuilt.packet, request.section_context); assert.deepEqual(rebuilt.checkpoint, request.preceding_context_checkpoint);
  return { destination, frozen_sha256: sha(fs.readFileSync(path.join(destination, 'frozen.json'))), request_sha256: sha(JSON.stringify(request)),
    request_bytes: Buffer.byteLength(JSON.stringify(request)), encoded_bytes: Buffer.byteLength(encoded), runtime_files: Object.keys(dependencies).length, provider_calls: 0 };
}
module.exports = { prepare };
if (require.main === module) prepare().then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
