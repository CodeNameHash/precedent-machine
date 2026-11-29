'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');

const recordedSources = [
  ['Metsera', '.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source',
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348', 95],
  ['SecureWorks', '.extract-runs/secureworks-phase2-disclosure-2_1-board-ranges',
    'analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0', 121]
];

for (const [name, relative, snapshotId, count] of recordedSources) {
  test(`${name} final saved analysis binds the complete Background without changing source or snapshot`, async () => {
    const directory = path.resolve(__dirname, '..', relative);
    const bundleFile = path.join(directory, 'local-source-bundle.json');
    const analysisFile = path.join(directory, 'analysis', 'phase1a-analysis.json');
    const bundleBefore = fs.readFileSync(bundleFile);
    const analysisBefore = fs.readFileSync(analysisFile);
    const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
      .getSnapshot(snapshotId);
    assert.ok(snapshot);
    const result = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
    assert.equal(result.scope.analysis_snapshot_id, snapshotId);
    assert.equal(result.scope.units.length, count);
    assert.ok(snapshot.source_units.length > count);
    assert.match(result.scope.section_id, /^structural-range:/);
    assert.equal(result.scope.whole_filing_complete, false);
    assert.equal(result.scope.sec_cutoff, null);
    assert.equal(result.scope.governance_basis, 'VERIFIED_LEGACY_LOCAL_BUNDLE');
    assert.deepEqual(fs.readFileSync(bundleFile), bundleBefore);
    assert.deepEqual(fs.readFileSync(analysisFile), analysisBefore);
  });
}
