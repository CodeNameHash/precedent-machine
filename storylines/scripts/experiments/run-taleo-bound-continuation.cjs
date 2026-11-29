'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const pilot = require('./run-released-pilot-first-pass.cjs');
const root = path.resolve(__dirname, '../..');
const prior = path.join(root, '.extract-runs/taleo-first-pass-instruction13-20261019-v2');
const directory = path.join(root, '.extract-runs/taleo-first-pass-instruction13-boundfix-20261019');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    assert(!entry.isSymbolicLink());
    return entry.isDirectory() ? Object.entries(inventory(file)).map(([key, hash]) => [`${entry.name}/${key}`, hash])
      : [[entry.name, digest(file)]];
  }).sort(([a], [b]) => a.localeCompare(b)));
}
function privateModes(dir) {
  fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name); assert(!entry.isSymbolicLink());
    if (entry.isDirectory()) privateModes(file); else fs.chmodSync(file, 0o600);
  }
}
function prepare() {
  pilot.verify(prior);
  const hashes = { analysis: inventory(path.join(prior, 'analysis')), journal: inventory(path.join(prior, 'cli-responses')) };
  pilot.prepare('taleo', directory);
  assert.equal(digest(path.join(prior, 'local-source-bundle.json')), digest(path.join(directory, 'local-source-bundle.json')));
  assert.equal(digest(path.join(prior, 'profile.json')), digest(path.join(directory, 'profile.json')));
  for (const [name, key] of [['analysis', 'analysis'], ['cli-responses', 'journal']]) {
    const target = path.join(directory, name);
    fs.cpSync(path.join(prior, name), target, { recursive: true, errorOnExist: true, force: false });
    privateModes(target); assert.deepEqual(inventory(target), hashes[key]);
  }
  fs.writeFileSync(path.join(directory, 'continuation.json'), JSON.stringify({
    schema: 'saved-response-bound-recovery/1', prior, hashes, source_sha256: digest(path.join(prior, 'local-source-bundle.json')),
    prior_prepared_sha256: digest(path.join(prior, 'prepared.json')), expected_first_new_sequence: 6,
    prompt_changed: false, provider_responses_changed: false, human_acceptance: false
  }, null, 2), { flag: 'wx', mode: 0o600 });
}
function verify() {
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'continuation.json')));
  const prepared = pilot.verify(directory);
  assert.equal(digest(__filename), prepared.dependencies['scripts/experiments/run-taleo-bound-continuation.cjs']);
  assert.equal(digest(path.join(prior, 'prepared.json')), receipt.prior_prepared_sha256);
  assert.equal(digest(path.join(prior, 'local-source-bundle.json')), receipt.source_sha256);
  assert.deepEqual(inventory(path.join(prior, 'analysis')), receipt.hashes.analysis);
  assert.deepEqual(inventory(path.join(prior, 'cli-responses')), receipt.hashes.journal);
}
const action = process.argv[2]; assert(['--prepare', '--execute', '--verify'].includes(action));
Promise.resolve().then(async () => {
  if (action === '--prepare') prepare();
  verify();
  if (action === '--execute') await pilot.execute(directory);
  verify();
  console.log(JSON.stringify({ action, original_preserved: true, directory }));
}).catch(error => { console.error(error.message); process.exitCode = 1; });
