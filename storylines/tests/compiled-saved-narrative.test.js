'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { prepareSavedReleaseNarrative } = require('../lib/server/saved-release-narrative');
const { loadCompiledSavedNarrative } = require('../lib/server/compiled-saved-narrative');
const { prepareCompiledSavedNarrative } = require('../lib/server/prepare-compiled-saved-narrative');
const repository = path.resolve(__dirname, '..');
const saved = path.join(repository, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = file => ({ path: file, sha256: hash(fs.readFileSync(file)) });

test('serving loader does not import offline narrative or extraction verifiers', () => {
  const { execFileSync } = require('node:child_process');
  const result = execFileSync(process.execPath, ['-e', `
    require('./lib/server/compiled-saved-narrative');
    const names = Object.keys(require.cache);
    if (names.some(name => /(?:saved-release-narrative|prepare-compiled-saved-narrative|phase1a-analysis|codex-cli-model-provider)\\.js$/.test(name))) process.exit(1);
  `], { cwd: repository, encoding: 'utf8' });
  assert.equal(result, '');
});

test('compiled real narrative equals full verification and rejects changed inputs after warm reads', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compiled-narrative-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'source'); fs.mkdirSync(directory);
  const copies = [
    [path.join(saved, 'local-source-bundle.json'), path.join(directory, 'local-source-bundle.json')],
    [path.join(repository, '.extract-runs/phase1c-preview-parent-v9.json'), path.join(root, 'workspace.json')],
    [path.join(saved, 'generated-proof/local-generated-revision.json'), path.join(root, 'generated.json')],
    [path.join(saved, 'generated-proof/edited-proof.json'), path.join(root, 'edit.json')],
    [path.join(repository, '.extract-runs/metsera-narrative-support-review-execution-20261018/assessment.json'), path.join(root, 'check.json')]
  ];
  for (const [source, target] of copies) fs.copyFileSync(source, target);
  const workspace = JSON.parse(fs.readFileSync(path.join(root, 'workspace.json')));
  const bundle = JSON.parse(fs.readFileSync(path.join(directory, 'local-source-bundle.json')));
  const generated = JSON.parse(fs.readFileSync(path.join(root, 'generated.json')));
  const edit = JSON.parse(fs.readFileSync(path.join(root, 'edit.json')));
  const configuration = { release: { directory, workspace_file: path.join(root, 'workspace.json'),
    scope_key: 'metsera-original-reviewed', label: 'Metsera, three reviewed facts', binding: {
      workspace_sha256: pin(path.join(root, 'workspace.json')).sha256,
      source_bundle_sha256: pin(path.join(directory, 'local-source-bundle.json')).sha256,
      source_bundle_id: bundle.bundle_id, analysis_run_id: workspace.state.analysis_snapshot.analysis_run_id,
      analysis_snapshot_id: workspace.analysis_snapshot_id, transaction_id: bundle.transaction_id,
      storyline_release_id: generated.narrative_input.storyline_release_id,
      background_section_id: bundle.ordered_section.section_id
    } }, generated: pin(path.join(root, 'generated.json')), edits: [pin(path.join(root, 'edit.json'))],
  assessments: [pin(path.join(root, 'check.json'))], expected_head_id: edit.revision.narrative_revision_id };
  const full = await prepareSavedReleaseNarrative(configuration);
  const prepared = await prepareCompiledSavedNarrative({ rootDirectory: root, configuration });
  assert.deepEqual(prepared.narrative, full);
  assert.deepEqual(prepared.inputs.map(row => row.path).sort(),
    ['check.json', 'edit.json', 'generated.json', 'source/local-source-bundle.json', 'workspace.json']);
  assert.deepEqual(prepared.analysis, { path: 'source/analysis', files: null });
  const file = path.join(root, 'compiled.json'); fs.writeFileSync(file, JSON.stringify(prepared));
  const compiled = { path: 'compiled.json', sha256: pin(file).sha256 };
  const load = () => loadCompiledSavedNarrative({ rootDirectory: root, compiled });
  assert.deepEqual(load(), full);
  assert.deepEqual(load(), full);
  assert(Object.isFrozen(load().revisions[0].assertions));
  assert.doesNotMatch(JSON.stringify(load()), /workspace_file|generation_provenance|provider|request_digest|actor_id|\/tmp\//);
  for (const [, target] of copies) {
    const before = fs.readFileSync(target);
    fs.appendFileSync(target, '\n');
    assert.throws(load, /INPUT_CHANGED/);
    fs.writeFileSync(target, before);
  }
  fs.mkdirSync(path.join(directory, 'analysis'));
  assert.throws(load, /INPUT_CHANGED/);
  fs.rmdirSync(path.join(directory, 'analysis'));
  fs.writeFileSync(path.join(directory, 'combined-source-bundle.json'), '{}');
  assert.throws(load, /INPUT_CHANGED/);
  fs.unlinkSync(path.join(directory, 'combined-source-bundle.json'));
  const original = fs.readFileSync(file); fs.appendFileSync(file, '\n');
  assert.throws(load, /PACKAGE_CHANGED/);
  fs.writeFileSync(file, original);
  fs.symlinkSync(file, path.join(root, 'link.json'));
  assert.throws(() => loadCompiledSavedNarrative({ rootDirectory: root,
    compiled: { ...compiled, path: 'link.json' } }), /SYMLINK_REFUSED/);
  assert.throws(() => loadCompiledSavedNarrative({ rootDirectory: root,
    compiled: { ...compiled, path: '../compiled.json' } }), /PATH_INVALID/);
});
