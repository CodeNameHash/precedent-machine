'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { classifyVerifiedOrderedBackground: classify } = require('../lib/server/ordered-background-record-scope');
const { readSavedCombinedFactAccount } = require('../lib/server/saved-combined-fact-account');

test('verified ordered Background enters grouping without rewriting saved identities or accepting facts', async t => {
  const fixture = await createOrdinaryAnalysisResultFixture(t);
  const directory = fixture.sourceDirectory;
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
    .getSnapshot(fixture.job.outcome.analysis_snapshot_id);
  const before = JSON.stringify(snapshot);
  const bytes = loadLocalSourceBundle({ directory }).readCanonicalBytes();
  const scope = classify({ snapshot, directory, canonical_bytes: bytes });
  assert.equal(scope.provenance.basis, 'VERIFIED_ORDERED_BACKGROUND_SECTION');
  assert.equal(scope.background_range.range_id, snapshot.section_manifest.section_id);
  assert.equal(scope.whole_filing_complete, false);
  const account = await readSavedCombinedFactAccount({ directory,
    read_scope: { analysis_run_id: snapshot.analysis_run_id },
    reviewStore: { readByStorylineReleaseId: async () => null } });
  assert.equal(account.source_binding.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.ok(account.records.length > 0);
  assert.ok(account.records.every(row => row.record.record_kind === 'DRAFT_PROPOSAL'
    && row.checks.human.state === 'NOT_REVIEWED'));
  assert.equal(JSON.stringify(snapshot), before);
  const changedBytes = Buffer.from(bytes); changedBytes[0] ^= 1;
  assert.throws(() => classify({ snapshot, directory, canonical_bytes: changedBytes }), /BINDING_INVALID/);
  for (const mutate of [
    s => { s.transaction_id = 'foreign'; },
    s => { s.source_units[0].text += ' altered'; },
    s => { s.section_manifest.end_byte--; },
    s => { s.source_scope = {}; }
  ]) {
    const changed = structuredClone(snapshot); mutate(changed);
    const { analysis_snapshot_id, ...body } = changed;
    changed.analysis_snapshot_id = contentId('analysis-snapshot', body);
    assert.throws(() => classify({ snapshot: changed, directory, canonical_bytes: bytes }), /BINDING_INVALID/);
  }
  const filename = path.join(directory, 'local-source-bundle.json'), original = fs.readFileSync(filename);
  for (const mutate of [
    bundle => { bundle.ordered_section.end_byte--; },
    bundle => { bundle.ordered_section.section_id = 'background-section:' + 'a'.repeat(64); },
    bundle => { bundle.transaction_id = 'b'.repeat(64); },
    bundle => { bundle.source_units[0].text += ' changed'; }
  ]) {
    const changedBundle = JSON.parse(original); mutate(changedBundle);
    const { bundle_id, ...body } = changedBundle;
    changedBundle.bundle_id = contentId('local-source-bundle', body);
    fs.writeFileSync(filename, JSON.stringify(changedBundle));
    try {
      assert.throws(() => classify({ snapshot, directory, canonical_bytes: bytes }), /LOCAL_SOURCE_BUNDLE_/);
    } finally { fs.writeFileSync(filename, original); }
  }
});

const taleo = path.resolve(__dirname, '../.extract-runs/taleo-reconciliation-only-20261019');
const taleoSnapshot = path.resolve(__dirname, '../.extract-runs/taleo-candidate-review-20261019-v3/snapshot.json');
test('actual Taleo grouping preserves all154 proposal identities and holds ambiguous primary evidence',
  { skip: !fs.existsSync(taleoSnapshot) || !fs.existsSync(path.join(taleo, 'local-source-bundle.json')) }, async () => {
    const snapshotBytes = fs.readFileSync(taleoSnapshot), snapshot = JSON.parse(snapshotBytes);
    const account = await readSavedCombinedFactAccount({ directory: taleo,
      read_scope: { analysis_run_id: snapshot.analysis_run_id },
      reviewStore: { readByStorylineReleaseId: async () => null } });
    assert.equal(account.coverage.input_record_count, 154);
    assert.equal(account.records.length + account.held_records.length, 154);
    assert.equal(account.source_binding.analysis_snapshot_id, snapshot.analysis_snapshot_id);
    assert.equal(account.source_binding.background_provenance.basis, 'VERIFIED_ORDERED_BACKGROUND_SECTION');
    assert.ok(account.held_records.some(row => row.record_ref.record_id ===
      'candidate:795e0af2090401752d43b49641d92d1e6c43fc6fd42d5a97fa67793c62ad45de'));
    assert.ok(account.records.every(row => row.record.record_kind === 'DRAFT_PROPOSAL'));
    assert.deepEqual(fs.readFileSync(taleoSnapshot), snapshotBytes);
  });
