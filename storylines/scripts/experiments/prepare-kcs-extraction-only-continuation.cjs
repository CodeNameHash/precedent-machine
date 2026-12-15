'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const source = path.join(root, '.extract-runs/kcs-corrected-background-instruction13-20261019');
const destination = path.join(root, '.extract-runs/kcs-extraction-only-continuation-20261019');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function files(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name); if (e.isDirectory()) return files(p); assert(e.isFile()); return [p];
}); }
function modes(p) { const d = fs.statSync(p).isDirectory(); fs.chmodSync(p, d ? 0o700 : 0o600);
  if (d) for (const n of fs.readdirSync(p)) modes(path.join(p, n)); }
function save(p, value) { fs.writeFileSync(p, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 }); }
assert(!fs.existsSync(destination));
require(path.join(source, 'runtime/scripts/experiments/run-released-pilot-first-pass.cjs')).verify(source);
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const runs = createFilePhase1AStore({ directory: path.join(source, 'analysis'), readOnly: true }).listRuns();
assert.equal(runs.length, 1);
const run = runs[0];
assert.notEqual(run.status, 'running', 'Cannot copy an active run');
assert.equal(run.completed_source_unit_ids.length, 95);
assert.equal(run.section_manifest.units.length, 99);
assert.equal(JSON.parse(fs.readFileSync(path.join(source, 'local-source-bundle.json'))).source_units.length, 99);
assert.equal(run.failure?.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL', 'Only the expected bounded pause can continue');
assert.equal(Object.keys(run.unit_results).length, 95, 'Freeze only at the reviewed 95-unit boundary');
const names = ['analysis', 'cli-responses', 'local-source-bundle.json', 'profile.json'];
const originalFiles = Object.fromEntries(names.flatMap(n => {
  const p = path.join(source, n); return fs.statSync(p).isDirectory() ? files(p) : [p];
}).map(p => [path.relative(source, p), hash(fs.readFileSync(p))]));
fs.mkdirSync(destination, { mode: 0o700 });
for (const n of names) fs.cpSync(path.join(source, n), path.join(destination, n), { recursive: true, errorOnExist: true, force: false });
modes(destination);
const runtime = path.join(destination, 'runtime'); fs.mkdirSync(runtime, { mode: 0o700 });
for (const n of ['lib', 'scripts']) fs.cpSync(path.join(root, n), path.join(runtime, n), { recursive: true, errorOnExist: true, force: false });
const sharedCore = path.dirname(require.resolve('@precedent-machine/shared-source-core'));
fs.cpSync(sharedCore, path.join(runtime, 'node_modules/@precedent-machine/shared-source-core'), { recursive: true, errorOnExist: true, force: false });
const dependencies = Object.fromEntries(['lib', 'scripts', 'node_modules'].flatMap(n => files(path.join(runtime, n))).sort()
  .map(p => [path.relative(runtime, p), hash(fs.readFileSync(p))]));
const old = JSON.parse(fs.readFileSync(path.join(source, 'prepared.json')));
save(path.join(destination, 'prepared.json'), { ...old, source: path.join(source, 'local-source-bundle.json'), dependencies,
  stop_before_source_audit: true, execution_driver: 'scripts/experiments/run-kcs-extraction-only-continuation.cjs' });
save(path.join(destination, 'continuation-proof.json'), { schema: 'kcs-extraction-only-continuation/1', source,
  original_files: originalFiles, completed_source_units: 95, total_source_units: 99,
  next_sequence_index: 95, model_identity_changed: false, historical_records_changed: false,
  provider_calls_during_preparation: 0, source_audit_calls_authorised_by_this_driver: 0, human_acceptance: false });
for (const [p, h] of Object.entries(originalFiles)) {
  assert.equal(hash(fs.readFileSync(path.join(source, p))), h);
  assert.equal(hash(fs.readFileSync(path.join(destination, p))), h);
}
require(path.join(runtime, 'scripts/experiments/run-kcs-extraction-only-continuation.cjs')).verify(destination);
console.log(JSON.stringify({ destination, completed_source_units: 95, provider_calls: 0 }));
