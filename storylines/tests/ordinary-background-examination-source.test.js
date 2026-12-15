'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createLocalSourceBundle, saveLocalSourceBundle, loadLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');

function resign(snapshot) {
  const { analysis_snapshot_id: omitted, ...body } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  return snapshot;
}

function snapshotFor(loaded) {
  const { bundle, document } = loaded;
  const canonicalBytes = loaded.readCanonicalBytes();
  return resign({
    analysis_run_id: contentId('analysis-run', { source_bundle_id: bundle.bundle_id, fixture: true }),
    status: 'ready', transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    documents: [document],
    source_units: bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
    candidates: [],
    section_manifest: buildOrderedSectionManifest({
      admission: { documents: [document], sourceUnits: bundle.source_units,
        documentBytes: new Map([[document.document_id, canonicalBytes]]) },
      admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section
    }),
    execution_coverage: { status: 'COMPLETE', source_gaps: [], failed_source_unit_ids: [],
      processed_source_unit_ids: bundle.source_units.map(unit => unit.source_unit_id) },
    ...(bundle.governed_source_descriptor ? { governed_source_descriptor: bundle.governed_source_descriptor } : {})
  });
}

async function setup(t, { governed = false } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const packageDocument = [...fixture.core.store.documents.values()][0];
  const role = packageDocument.sec_identity.source_role;
  const descriptor = governed ? createOrdinaryGovernedSourceDescriptor({
    scope: { status: 'SOURCE_SCOPE_SATISFIED',
      ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
      request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
      admission_set_id: fixture.admissionSetId,
      source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
      expected_source_roles: [role], present_source_roles: [role], source_gaps: [] },
    packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section
  }) : undefined;
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument, sourceUnits: section.source_units,
    orderedSection: section.ordered_section,
    ...(descriptor ? { governedSourceDescriptor: descriptor } : {}) });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ds-background-examination-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const loaded = loadLocalSourceBundle({ directory });
  return { directory, bundle, snapshot: snapshotFor(loaded) };
}

test('legacy Background examination describes exact source without rewriting or inferring legal coverage', async t => {
  const { directory, bundle, snapshot } = await setup(t);
  const file = path.join(directory, 'local-source-bundle.json');
  const before = fs.readFileSync(file);
  const snapshotBefore = JSON.stringify(snapshot);
  const result = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  assert.equal(result.scope.governance_basis, 'VERIFIED_LEGACY_LOCAL_BUNDLE');
  assert.equal(result.scope.governed_source_descriptor_id, null);
  assert.equal(result.scope.whole_background_section_complete, true);
  assert.equal(result.scope.whole_filing_complete, false);
  assert.equal(result.scope.sec_cutoff, null);
  assert.equal(result.scope.source_bundle_id, bundle.bundle_id);
  assert.match(result.scope.structural_segments_digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.scope.units, snapshot.source_units.map(unit => ({
    source_unit_id: unit.source_unit_id, text_sha256: unit.text_sha256
  })));
  assert.deepEqual(result.source_units, snapshot.source_units);
  assert.equal(Object.isFrozen(result.source_units[0]), true);
  assert.equal(JSON.stringify(result.scope).includes('Café'), false);
  assert.equal(JSON.stringify(snapshot), snapshotBefore);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(await readOrdinaryBackgroundExaminationSource({ snapshot, directory }), result);
});

test('new governed bundles retain their descriptor while the examination remains section-limited', async t => {
  const { directory, snapshot } = await setup(t, { governed: true });
  const { scope } = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  assert.equal(scope.governance_basis, 'GOVERNED_DESCRIPTOR');
  assert.equal(scope.governed_source_descriptor_id,
    snapshot.governed_source_descriptor.ordinary_governed_source_descriptor_id);
  const removed = structuredClone(snapshot);
  delete removed.governed_source_descriptor;
  await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot: resign(removed), directory }),
    /SNAPSHOT_SOURCE_MISMATCH/);
});

test('changed snapshot bytes, manifest, unit order and source identity cannot acquire an examination scope', async t => {
  const { directory, snapshot } = await setup(t);
  for (const mutate of [
    copy => { copy.source_units[0].text += ' changed'; },
    copy => { copy.source_units.reverse(); },
    copy => { copy.section_manifest.end_byte -= 1; },
    copy => { copy.documents[0].canonical_sha256 = 'f'.repeat(64); },
    copy => { copy.admission_set_id = 'f'.repeat(64); }
  ]) {
    const copy = structuredClone(snapshot);
    mutate(copy);
    await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot: resign(copy), directory }),
      /SNAPSHOT_SOURCE_MISMATCH/);
  }
  const copy = structuredClone(snapshot);
  copy.status = 'completed';
  await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot: copy, directory }), /SNAPSHOT_INVALID/);
});

test('missing, duplicate, failed or gapped processing cannot be described as a fully examined section', async t => {
  const { directory, snapshot } = await setup(t);
  for (const mutate of [
    execution => execution.processed_source_unit_ids.pop(),
    execution => execution.processed_source_unit_ids.push(execution.processed_source_unit_ids[0]),
    execution => execution.failed_source_unit_ids.push(snapshot.source_units[0].source_unit_id),
    execution => execution.source_gaps.push({ code: 'MISSING_SOURCE' }),
    execution => { execution.status = 'PARTIAL'; }
  ]) {
    const copy = structuredClone(snapshot);
    mutate(copy.execution_coverage);
    await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot: resign(copy), directory }),
      /EXECUTION_INCOMPLETE/);
  }
});

test('hostile accessors are refused without execution before saved-source access', async () => {
  let calls = 0;
  await assert.rejects(readOrdinaryBackgroundExaminationSource(null), /INPUT_INVALID/);
  await assert.rejects(readOrdinaryBackgroundExaminationSource(), /INPUT_INVALID/);
  const snapshot = {};
  Object.defineProperty(snapshot, 'analysis_snapshot_id', { enumerable: true,
    get() { calls++; return 'unexpected'; } });
  await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot, directory: '/not-opened' }), /INPUT_INVALID/);
  await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot: {}, directory: '/not-opened', extra: true }), /INPUT_INVALID/);
  assert.equal(calls, 0);
});
