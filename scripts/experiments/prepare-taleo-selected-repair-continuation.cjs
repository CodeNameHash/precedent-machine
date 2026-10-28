'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const pilot = require('./run-released-pilot-first-pass.cjs');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { createCompletedModelRunRecord } = require('../../lib/storylines/phase1a-analysis');
const { applyJointAttributionRepair } = require('../../lib/storylines/joint-attribution-response-repair');
const { selectRepairedExtractionModelRun } = require('../../lib/storylines/extraction-response-repair');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const prior = path.join(root, '.extract-runs/taleo-first-pass-instruction13-boundfix-20261019');
const correction = path.join(root, '.extract-runs/taleo-joint-attribution-correction-20261019');
const directory = path.join(root, '.extract-runs/taleo-selected-repair-continuation-20261019');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
function inventory(dir) { return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const file = path.join(dir, e.name); assert(!e.isSymbolicLink());
  return e.isDirectory() ? Object.entries(inventory(file)).map(([key, hash]) => [e.name + '/' + key, hash]) : [[e.name, digest(file)]];
})); }
function modes(dir) { fs.chmodSync(dir, 0o700); for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
  const file = path.join(dir, e.name); assert(!e.isSymbolicLink()); if (e.isDirectory()) modes(file); else fs.chmodSync(file, 0o600);
} }
function prepare() {
  const hashes = { analysis: inventory(path.join(prior, 'analysis')), journal: inventory(path.join(prior, 'cli-responses')), correction: inventory(correction) };
  pilot.prepare('taleo', directory);
  for (const name of ['local-source-bundle.json', 'profile.json']) assert.equal(digest(path.join(prior, name)), digest(path.join(directory, name)));
  for (const [name, key] of [['analysis', 'analysis'], ['cli-responses', 'journal']]) {
    const target = path.join(directory, name); fs.cpSync(path.join(prior, name), target, { recursive: true, force: false, errorOnExist: true });
    modes(target); assert.deepEqual(inventory(target), hashes[key]);
  }
  const original = read(path.join(correction, 'original-model-run.json'));
  const applied = applyJointAttributionRepair({ original_model_run: original, request: read(path.join(correction, 'request.json')),
    correction_response: read(path.join(correction, 'correction-response.json')) });
  assert.deepEqual(applied, read(path.join(correction, 'derived.json')));
  const started = Date.parse(read(path.join(correction, 'reservation.json')).started_at);
  const derived = createCompletedModelRunRecord({ ...original, response: applied.response, started_at_ms: started,
    completed_at_ms: started + read(path.join(correction, 'result.json')).elapsed_ms });
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  const run = store.getRun(original.analysis_run_id), records = store.listModelRuns(run.analysis_run_id);
  assert.equal(run.completed_source_unit_ids.length, 35); assert.equal(run.section_manifest.units.length, 40);
  assert.deepEqual(records.find(m => m.model_run_id === original.model_run_id), original);
  store.putModelRun(derived);
  const selections = [{ original_model_run_id: original.model_run_id, derived_model_run_id: derived.model_run_id }];
  store.updateRun(run.analysis_run_id, run.status, { extraction_response_repairs: selections });
  assert.deepEqual(store.getRun(run.analysis_run_id).unit_results, run.unit_results);
  for (const old of records) assert.deepEqual(store.listModelRuns(run.analysis_run_id).find(m => m.model_run_id === old.model_run_id), old);
  assert.deepEqual(selectRepairedExtractionModelRun({ records: store.listModelRuns(run.analysis_run_id), request: original.request, selections }), derived);
  saveExclusive(path.join(directory, 'continuation.json'), { schema: 'selected-response-repair-continuation/1', prior, correction, hashes,
    original_model_run_id: original.model_run_id, derived_model_run_id: derived.model_run_id,
    prior_units_unchanged: 35, prior_records_unchanged: records.length, first_new_sequence: 36,
    maximum_new_extraction_calls: 4, source_audit_authorised_by_this_packet: false, original_preserved: true,
    correction_usage_counted_once: true, acceptance: false, publication: false });
  return { directory, selections, first_new_sequence: 36, maximum_new_extraction_calls: 4, provider_calls: 0 };
}
function verify() {
  pilot.verify(directory); const receipt = read(path.join(directory, 'continuation.json'));
  assert.deepEqual(inventory(path.join(prior, 'analysis')), receipt.hashes.analysis);
  assert.deepEqual(inventory(path.join(prior, 'cli-responses')), receipt.hashes.journal);
  assert.deepEqual(inventory(correction), receipt.hashes.correction);
  return receipt;
}
module.exports = { prepare, verify, directory };
if (require.main === module) Promise.resolve().then(async () => {
  assert(['--prepare', '--verify', '--execute'].includes(process.argv[2]));
  if (process.argv[2] === '--prepare') prepare();
  verify();
  if (process.argv[2] === '--execute') {
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
    assert.equal(store.listRuns()[0].completed_source_unit_ids.length, 35, 'FINAL_EXTRACTION_BATCH_ALREADY_STARTED');
    await pilot.execute(directory); verify();
  }
  console.log(JSON.stringify({ directory, action: process.argv[2] }));
}).catch(error => { console.error(error.stack); process.exitCode = 1; });
