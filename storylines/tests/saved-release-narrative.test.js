'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepareSavedReleaseNarrative } = require('../lib/server/saved-release-narrative');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = file => ({ path: file, sha256: hash(fs.readFileSync(file)) });
function config() {
  return { release: { directory, workspace_file: path.join(root, '.extract-runs/phase1c-preview-parent-v9.json'),
    scope_key: 'metsera-original-reviewed', label: 'Metsera, three reviewed facts', binding: {
      workspace_sha256: 'fe5170fca373c140db3a758bcaa99db3c942ae37bcfc070eddbef981316942b3',
      source_bundle_sha256: '9395f41fac88e2abc6e6960eeec2a696b9e4e7e09024eeed585bd0f1827d9868',
      source_bundle_id: 'local-source-bundle:e4c501cc4256b56c47bdd87f9adad901f905dd9df097b6c8393ad91f04a7aebb',
      analysis_run_id: 'analysis-run:60b2f2b91548019c4e11ce1ae55dfdd1cf1118396650eb676f300878027de49a',
      analysis_snapshot_id: 'analysis-snapshot:a2aa67e075946bd863844d8f3756cd6bc1c6c87dc820ec99f0616e25955f60e6',
      transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
      storyline_release_id: 'storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa',
      background_section_id: 'background-section:13a112080c84c9ee0d7ea5e18a8c2e4baffc286fff7b03c7b16640b279ea16a2'
    } },
    generated: pin(path.join(directory, 'generated-proof/local-generated-revision.json')),
    edits: [pin(path.join(directory, 'generated-proof/edited-proof.json'))],
    assessments: [pin(path.join(root, '.extract-runs/metsera-narrative-support-review-execution-20261018/assessment.json'))],
    expected_head_id: 'narrative-revision:d32b5fbc99bb0f0f1573acd40df23e58116ad8fb02a5040f6abe3074fadde39c' };
}
function altered(t, original, change) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-narrative-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const value = JSON.parse(fs.readFileSync(original.path)); change(value);
  const file = path.join(directory, 'changed.json');
  fs.writeFileSync(file, JSON.stringify(value));
  return pin(file);
}

test('real generated, edited and checked wording reopens read-only with exact sources and no approval', async (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  const selected = config(), before = structuredClone(selected);
  const result = await prepareSavedReleaseNarrative(selected);
  assert.equal(result.eligible_fact_count, 3);
  assert.equal(result.narrative_head_id, selected.expected_head_id);
  assert.deepEqual(result.revisions.map(row => row.revision_kind), ['GENERATED', 'EDITED']);
  assert(result.revisions.every(row => row.support_status === 'DRAFT'));
  assert.equal(result.support[0].assessments.length, 0);
  assert.equal(result.support[1].assessments[0].outcome, 'SUPPORTED_WITHIN_ELIGIBLE_INPUT');
  assert.equal(result.support[1].is_current_head, true);
  assert.equal(result.whole_filing_complete, false);
  assert.equal(result.publication, false);
  assert.equal(result.acceptance_changed, false);
  assert.equal(result.evidence.length, 3);
  assert.doesNotMatch(JSON.stringify(result), /generation_provenance|provider|raw_output|model_run|request_digest|ordinary_analysis_job_id|actor_id/);
  assert(Object.isFrozen(result.revisions[0].assertions));
  assert.deepEqual(selected, before);
});

test('changed bytes, wrong head, wrong source and missing history refuse', async (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  const selected = config();
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected,
    generated: { ...selected.generated, sha256: '0'.repeat(64) } }), /FILE_CHANGED/);
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected,
    expected_head_id: `narrative-revision:${'0'.repeat(64)}` }), /HEAD_MISMATCH/);
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected, edits: [] }), /HEAD_MISMATCH/);
  selected.release.binding.source_bundle_id = `local-source-bundle:${'0'.repeat(64)}`;
  await assert.rejects(prepareSavedReleaseNarrative(selected), /BINDING_MISMATCH/);
});

test('resealed changed text, source references and assessment target cannot become valid history', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  for (const change of [value => { value.assertions[0].text = 'Unsupported wording'; },
    value => { value.narrative_input.evidence[0].text = 'changed source'; }]) {
    const selected = config(); selected.generated = altered(t, selected.generated, change);
    await assert.rejects(prepareSavedReleaseNarrative(selected));
  }
  const selected = config();
  selected.assessments = [altered(t, selected.assessments[0], value => {
    value.request.narrative_revision_id = `narrative-revision:${'f'.repeat(64)}`;
  })];
  await assert.rejects(prepareSavedReleaseNarrative(selected));
});

test('file links and extra configuration are refused without invoking getters', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018 |')) return;
  const selected = config();
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected, job_id: 'fake' }), /CONFIG_INVALID/);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-narrative-link-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const linked = path.join(temporary, 'linked.json'); fs.symlinkSync(selected.generated.path, linked);
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected,
    generated: { ...selected.generated, path: linked } }));
  const malicious = { ...selected.generated };
  Object.defineProperty(malicious, 'path', { enumerable: true, get() { assert.fail('getter ran'); } });
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected, generated: malicious }), /CONFIG_INVALID/);
  const release = { ...selected.release };
  Object.defineProperty(release, 'workspace_file', { enumerable: true,
    get() { assert.fail('release getter ran'); } });
  await assert.rejects(prepareSavedReleaseNarrative({ ...selected, release }), /CONFIG_INVALID/);
});
