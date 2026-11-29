'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const audit = require('../../lib/storylines/phase1c-candidate-source-audit');
const runner = require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const { modelRequestDigest } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function prepare() {
  const source = path.join(root, '.extract-runs/inphi-automatic-role-delivery-diagnostic-20261019');
  const destination = path.join(root, '.extract-runs/inphi-automatic-role-source-audit-20261019');
  assert(!fs.existsSync(destination), 'DESTINATION_EXISTS');
  const read = name => JSON.parse(fs.readFileSync(path.join(source, name)));
  const names = ['request.json', 'response.json', 'checked.json', 'source-review.json', 'source-review-input.json', 'prepared.json', 'frozen.json', 'result.json'];
  const inputs = Object.fromEntries(names.map(name => [path.join(source, name), sha(fs.readFileSync(path.join(source, name)))]));
  const frozen = read('frozen.json'), checked = read('checked.json'), originalRequest = read('request.json');
  const packageFiles = Object.keys(frozen.original_files).filter(file => path.basename(file) === 'local-source-bundle.json');
  assert.equal(packageFiles.length, 1);
  const loaded = loadLocalSourceBundle({ directory: path.dirname(packageFiles[0]) });
  const ids = [...originalRequest.section_context.prior_source_evidence.sources.map(row => row.evidence.source_unit_id), originalRequest.source_unit.source_unit_id];
  const units = ids.map(id => loaded.bundle.source_units.find(unit => unit.source_unit_id === id));
  assert.equal(units.length, 5); assert.equal(checked.candidates.length, 4);
  for (const row of originalRequest.section_context.prior_source_evidence.sources) {
    assert.equal(row.evidence.quotation, units.find(u => u.source_unit_id === row.evidence.source_unit_id).text);
  }
  assert.equal(originalRequest.source_unit.text, units.at(-1).text);
  const manifest = { schema: 'diagnostic-source-audit-inventory/1',
    units: units.map((unit, sequence_index) => ({ ...unit, sequence_index })),
    scope: 'Four fresh source33 diagnostic records only. Four earlier passages are supporting evidence, not additional extracted coverage.' };
  manifest.section_manifest_id = contentId('diagnostic-source-audit-inventory', manifest);
  const body = { status: 'DIAGNOSTIC_ONLY', extraction_profile: originalRequest.extraction_profile,
    section_manifest: manifest, source_units: units, candidates: checked.candidates,
    unresolved_references: checked.unresolved_references, whole_background_complete: false, selected_candidates: 0 };
  const snapshot = { ...body, analysis_snapshot_id: contentId('analysis-snapshot', body) };
  const profile = { ...audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    limits: { ...audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits, preceding_source_units: 4 } };
  const batches = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile,
    target_candidate_ids: checked.candidates.map(c => c.candidate_id),
    rendered_prompt_byte_count: batch => runner.candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch }) });
  assert.equal(batches.length, 1); const batch = batches[0];
  assert.deepEqual(new Set(batch.source_units.map(unit => unit.source_unit_id)), new Set(ids));
  assert.deepEqual(new Set(batch.candidates.map(c => c.candidate_id)), new Set(checked.candidates.map(c => c.candidate_id)));
  for (const candidate of batch.candidates) assert.deepEqual(candidate.value, checked.candidates.find(c => c.candidate_id === candidate.candidate_id).value);
  const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: profile, prompt: runner.SOURCE_AUDIT_PROMPT,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id, target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', ...batch };
  request.request_digest = modelRequestDigest(request);
  let encoded;
  const provider = createCodexCliModelProvider({ ...frozen.settings, binaryPath: frozen.binary,
    transport: async invocation => { encoded = invocation.stdin; throw new Error('OFFLINE_CAPTURE'); } });
  await assert.rejects(provider.complete(request), /OFFLINE_CAPTURE/);
  for (const unit of units) assert(encoded.includes(unit.text));
  for (const [file, hash] of Object.entries(inputs)) assert.equal(sha(fs.readFileSync(file)), hash);
  fs.mkdirSync(destination, { mode: 0o700 });
  saveExclusive(path.join(destination, 'snapshot.json'), snapshot);
  saveExclusive(path.join(destination, 'request.json'), request);
  saveExclusive(path.join(destination, 'prepared.json'), { schema: 'origin-source-audit-preparation/1',
    scope: 'Four new automatic-context source33 diagnostic candidates; full current and four earlier supplied passages. Empty simulated extraction prefix retained. No whole-deal qualification.',
    audit_context_selection: 'Explicit existing preceding_source_units=4 on the five-passage diagnostic inventory; default audit selection is unchanged.',
    input_hashes: inputs, files: Object.fromEntries(['snapshot.json', 'request.json'].map(name => [name, sha(fs.readFileSync(path.join(destination, name)))])),
    request_identity: provider.describeRequestIdentity(request), encoded_request_sha256: sha(encoded), encoded_request_bytes: Buffer.byteLength(encoded),
    settings: frozen.settings, binary: frozen.binary, binary_sha256: frozen.binary_sha256,
    maximum_calls: 1, retries: 0, provider_calls: 0, selection: false, acceptance: false, publication: false });
  return { destination, request_sha256: sha(fs.readFileSync(path.join(destination, 'request.json'))), encoded_bytes: Buffer.byteLength(encoded), candidates: 4, full_source_passages: 5 };
}
module.exports = { prepare };
if (require.main === module) prepare().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
