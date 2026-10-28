'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
require('./execute-inphi-proposal-origin-development.cjs');
require('../../lib/storylines/ordinary-role-source-selection');
const root = path.resolve(__dirname, '../..');
const sha = value => createHash('sha256').update(value).digest('hex');

async function main() {
  const name = process.argv[2] || 'proposal-origin-ordinary-requests-20261019-v2';
  const cases = {
    'proposal-origin-ordinary-requests-20261019-v2-profile210-qts-01': ['qts-01', '2.10.0', '1.3.0'],
    'proposal-origin-ordinary-requests-20261019-v2-profile210-qts-01-prompt14': ['qts-01', '2.10.0', '1.4.0'],
    'proposal-origin-ordinary-requests-20261019-v2-tiffany-02-prompt14': ['tiffany-02', '2.9.0', '1.4.0']
  };
  assert(name === 'proposal-origin-ordinary-requests-20261019-v2' || Object.hasOwn(cases, name));
  const directory = path.join(root, '.extract-runs', name);
  const receiptPath = path.join(directory, 'receipt.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath));
  assert.equal(receipt.results.length, cases[name] ? 1 : 8);
  if (cases[name]) {
    assert.equal(receipt.extraction_profile_version || '2.9.0', cases[name][1]);
    assert.equal(receipt.extraction_prompt_version || '1.3.0', cases[name][2]);
    assert.equal(receipt.results[0].case_key, cases[name][0]);
  }
  assert.equal(receipt.provider_calls, 0);
  const baseline = JSON.parse(fs.readFileSync(path.join(root,
    '.extract-runs/inphi-automatic-role-delivery-diagnostic-20261019/frozen.json')));
  const results = [];
  for (const item of receipt.results) {
    const caseDirectory = path.join(directory, item.case_key);
    const request = JSON.parse(fs.readFileSync(path.join(caseDirectory, 'request.json')));
    assert.equal(sha(fs.readFileSync(path.join(caseDirectory, 'request.json'))), item.request_sha256);
    assert(!fs.existsSync(path.join(caseDirectory, 'frozen.json')), 'ALREADY_FROZEN');
    const sourceDirectory = path.join(root, `.extract-runs/${item.case_key.split('-')[0]}-selected-audit-source-package-20261019`);
    const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
    assert.equal(loaded.bundle.bundle_id, item.source_bundle_id);
    const source = JSON.parse(fs.readFileSync(path.join(caseDirectory, 'source-review-input.json')));
    assert.deepEqual(source.current, loaded.bundle.source_units.find(unit => unit.source_unit_id === request.source_unit.source_unit_id));
    assert.equal(sha(loaded.readCanonicalBytes()), source.canonical_sha256);
    let encoded;
    const renderer = createCodexCliModelProvider({ ...baseline.settings, binaryPath: baseline.binary,
      transport: async invocation => { encoded = invocation.stdin; throw new Error('RENDER_ONLY'); } });
    await assert.rejects(renderer.complete(request), /RENDER_ONLY/);
    assert.equal(sha(encoded), item.encoded_request_sha256);
    const dependencies = Object.fromEntries(Object.keys(require.cache)
      .filter(file => file.startsWith(root + path.sep) && !file.includes(path.sep + 'node_modules' + path.sep))
      .map(file => [path.relative(root, file), sha(fs.readFileSync(file))]));
    dependencies[path.relative(root, __filename)] = sha(fs.readFileSync(__filename));
    const frozen = { schema: 'proposal-origin-ordinary-diagnostic-freeze/1',
      scope: 'One current-passage development extraction; no retry, selection, acceptance or publication.',
      maximum_calls: 1, retries: 0, settings: baseline.settings,
      binary: baseline.binary, binary_sha256: sha(fs.readFileSync(baseline.binary)),
      original_files: Object.fromEntries([receiptPath, path.join(sourceDirectory, 'local-source-bundle.json')]
        .map(file => [file, sha(fs.readFileSync(file))])),
      request_identity: renderer.describeRequestIdentity(request), dependencies,
      files: Object.fromEntries(['request.json', 'input.json', 'source-review-input.json', 'encoded-request-check.json']
        .map(name => [name, sha(fs.readFileSync(path.join(caseDirectory, name)))])) };
    saveExclusive(path.join(caseDirectory, 'frozen.json'), frozen);
    results.push({ case_key: item.case_key, directory: caseDirectory,
      frozen_sha256: sha(fs.readFileSync(path.join(caseDirectory, 'frozen.json'))),
      dependency_count: Object.keys(dependencies).length });
  }
  saveExclusive(path.join(directory, 'execution-queue.json'), {
    maximum_calls: results.length, retries: 0, selected_records: 0, publication: false, results });
  console.log(JSON.stringify(results));
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
