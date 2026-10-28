'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { isDeepStrictEqual } = require('node:util');
const { prepareSavedReleaseNarrative } = require('../../lib/server/saved-release-narrative');
const { loadCompiledSavedNarrative } = require('../../lib/server/compiled-saved-narrative');
const { prepareCompiledSavedNarrative } = require('../../lib/server/prepare-compiled-saved-narrative');
const root = path.resolve(__dirname, '../..');
const destination = path.join(root, '.extract-runs/saved-narrative-private-package-20261018');
const baseRelative = 'server-data/saved-narrative';
const recovered = '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018';
const files = [
  [`${recovered}/local-source-bundle.json`, 'source/local-source-bundle.json', '9395f41fac88e2abc6e6960eeec2a696b9e4e7e09024eeed585bd0f1827d9868'],
  ['.extract-runs/phase1c-preview-parent-v9.json', 'workspace.json', 'fe5170fca373c140db3a758bcaa99db3c942ae37bcfc070eddbef981316942b3'],
  [`${recovered}/generated-proof/local-generated-revision.json`, 'generated.json', '16b9e9071d416d1a48a427c94191b8adc2f088365eb985a3095577bc3aa4f260'],
  [`${recovered}/generated-proof/edited-proof.json`, 'edit.json', '36b130e0e8e5fc6438e54c638f7ceda8a6474b8f6d477037c8a486bfea958446'],
  ['.extract-runs/metsera-narrative-support-review-execution-20261018/assessment.json', 'check.json', '1d8829042971916abb20c554ee3bd291f21619005cbc024ff6fa71f1a701334a']
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function configuration(packageRoot) {
  const base = path.join(packageRoot, baseRelative);
  const pin = name => ({ path: path.join(base, name), sha256: files.find(row => row[1] === name)[2] });
  return { release: { directory: path.join(base, 'source'), workspace_file: path.join(base, 'workspace.json'),
    scope_key: 'metsera-original-reviewed', label: 'Metsera, three reviewed facts', binding: {
      workspace_sha256: pin('workspace.json').sha256,
      source_bundle_sha256: pin('source/local-source-bundle.json').sha256,
      source_bundle_id: 'local-source-bundle:e4c501cc4256b56c47bdd87f9adad901f905dd9df097b6c8393ad91f04a7aebb',
      analysis_run_id: 'analysis-run:60b2f2b91548019c4e11ce1ae55dfdd1cf1118396650eb676f300878027de49a',
      analysis_snapshot_id: 'analysis-snapshot:a2aa67e075946bd863844d8f3756cd6bc1c6c87dc820ec99f0616e25955f60e6',
      transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
      storyline_release_id: 'storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa',
      background_section_id: 'background-section:13a112080c84c9ee0d7ea5e18a8c2e4baffc286fff7b03c7b16640b279ea16a2'
    } }, generated: pin('generated.json'), edits: [pin('edit.json')], assessments: [pin('check.json')],
  expected_head_id: 'narrative-revision:d32b5fbc99bb0f0f1573acd40df23e58116ad8fb02a5040f6abe3074fadde39c' };
}
async function prepare() {
  if (fs.existsSync(destination)) throw Error('SAVED_NARRATIVE_PACKAGE_EXISTS');
  const originals = files.map(([source, target, expected]) => {
    const file = path.join(root, source), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('SAVED_NARRATIVE_SOURCE_UNSAFE');
    const bytes = fs.readFileSync(file);
    if (sha(bytes) !== expected) throw Error('SAVED_NARRATIVE_SOURCE_CHANGED');
    return { source, target, sha256: expected, bytes };
  });
  fs.mkdirSync(destination, { mode: 0o700 });
  const base = path.join(destination, baseRelative);
  fs.mkdirSync(path.join(base, 'source'), { recursive: true, mode: 0o700 });
  for (const row of originals) fs.writeFileSync(path.join(base, row.target), row.bytes, { flag: 'wx', mode: 0o600 });
  const selected = configuration(destination);
  let start = performance.now();
  const full = await prepareSavedReleaseNarrative(selected);
  const full_ms = performance.now() - start;
  start = performance.now();
  const compiled = await prepareCompiledSavedNarrative({ rootDirectory: destination, configuration: selected });
  const prepare_ms = performance.now() - start;
  if (!isDeepStrictEqual(full, compiled.narrative)) throw Error('SAVED_NARRATIVE_FULL_MISMATCH');
  const bytes = Buffer.from(JSON.stringify(compiled) + '\n');
  fs.writeFileSync(path.join(base, 'compiled.json'), bytes, { flag: 'wx', mode: 0o600 });
  const compiled_sha256 = sha(bytes), compiled_ms = [];
  for (let i = 0; i < 3; i++) {
    start = performance.now();
    const loaded = loadCompiledSavedNarrative({ rootDirectory: destination,
      compiled: { path: `${baseRelative}/compiled.json`, sha256: compiled_sha256 } });
    compiled_ms.push(performance.now() - start);
    if (!isDeepStrictEqual(full, loaded)) throw Error('SAVED_NARRATIVE_LOADER_MISMATCH');
  }
  for (const row of originals) if (sha(fs.readFileSync(path.join(root, row.source))) !== row.sha256) {
    throw Error('SAVED_NARRATIVE_ORIGINAL_CHANGED');
  }
  const receipt = { schema: 'saved-narrative-private-package/1', package_id: compiled.package_id,
    compiled_sha256, full_ms, prepare_ms, compiled_ms,
    files: [...originals.map(row => ({ path: `${baseRelative}/${row.target}`, bytes: row.bytes.length,
      sha256: row.sha256 })), { path: `${baseRelative}/compiled.json`, bytes: bytes.length, sha256: compiled_sha256 }],
    eligible_fact_count: full.eligible_fact_count, expected_head_id: full.narrative_head_id,
    full_compiled_equal: true, originals_unchanged: true, provider_calls: 0, publication: false };
  receipt.total_bytes = receipt.files.reduce((sum, row) => sum + row.bytes, 0);
  fs.writeFileSync(path.join(destination, 'preparation.json'), JSON.stringify(receipt, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  return receipt;
}
module.exports = { prepare, configuration, destination };
if (require.main === module) prepare().then(value => console.log(JSON.stringify(value, null, 2)))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
