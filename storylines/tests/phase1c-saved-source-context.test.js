const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createSavedProcessSourceContextReader } = require('../lib/server/phase1c-saved-source-context');
const { createPhase1BReviewRuntime, METSERA_PHASE1C_WORKSPACE_KEY } = require('../lib/server/phase1b-review-store');
const { createFilePhase1BStore } = require('../lib/storylines/phase1b-store');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

function resign(snapshot) {
  const { analysis_snapshot_id: omitted, ...body } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  return snapshot;
}

async function setup(t, { governed = false } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const packageDocument = [...fixture.core.store.documents.values()][0];
  const role = packageDocument.sec_identity.source_role;
  const descriptor = governed ? createOrdinaryGovernedSourceDescriptor({ scope: {
    ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
    request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
    expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
    status: 'SOURCE_SCOPE_SATISFIED'
  }, packageDocument, sourceUnits: section.source_units,
  orderedSection: section.ordered_section }) : undefined;
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section,
    ...(governed ? { governedSourceDescriptor: descriptor } : {}) });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-saved-context-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const manifest = buildOrderedSectionManifest({ admission: { documents: [fixture.document],
    sourceUnits: bundle.source_units, documentBytes: new Map([[fixture.document.document_id, fixture.canonicalBytes]]) },
  admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section });
  const snapshot = resign({ transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    documents: [fixture.document], source_units: bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
    section_manifest: manifest, candidates: [], execution_coverage: { source_gaps: [] },
    ...(governed ? { governed_source_descriptor: descriptor } : {}) });
  return { directory, bundle, snapshot };
}

test('saved source context preserves and requires the governed descriptor', async t => {
  const { directory, bundle, snapshot } = await setup(t, { governed: true });
  const context = await createSavedProcessSourceContextReader({ directory, snapshot })();
  assert.equal(context.source_bundle_id, bundle.bundle_id);
  const omitted = structuredClone(snapshot);
  delete omitted.governed_source_descriptor;
  resign(omitted);
  await assert.rejects(createSavedProcessSourceContextReader({ directory,
    snapshot: omitted })(), /PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH/);
});

test('process context reopens exact saved source with no network and returns detached passages', async t => {
  const { directory, bundle, snapshot } = await setup(t);
  const file = path.join(directory, 'local-source-bundle.json');
  const bytes = fs.readFileSync(file);
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('NETWORK_MUST_NOT_RUN'); };
  t.after(() => { global.fetch = originalFetch; });
  const read = createSavedProcessSourceContextReader({ directory, snapshot });
  const first = await read();
  assert.equal(first.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(first.source_bundle_id, bundle.bundle_id);
  assert.equal(first.source_origin, 'IMMUTABLE_SAVED_BUNDLE');
  assert.equal(first.verification_state, 'MATCHES_SAVED_SOURCE');
  assert.equal(first.passages.length, snapshot.source_units.length);
  for (const passage of first.passages) {
    const source = snapshot.source_units.find(row => row.source_unit_id === passage.source_unit_id);
    assert.ok(passage.text.startsWith(source.text));
    assert.equal(passage.saved_passage_end_byte, source.end_byte);
  }
  first.passages[0].text = 'changed';
  assert.notEqual((await read()).passages[0].text, 'changed');
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test('missing, changed and wrong-scope saved sources fail without replacement or refetch', async t => {
  const { directory, snapshot } = await setup(t);
  await assert.rejects(createSavedProcessSourceContextReader({ snapshot })(), /PROCESS_DRAFT_SAVED_SOURCE_NOT_AVAILABLE/);
  const tampered = structuredClone(snapshot);
  tampered.source_units[0].text = 'changed';
  assert.throws(() => createSavedProcessSourceContextReader({ directory, snapshot: tampered }), /PROCESS_SOURCE_SNAPSHOT_ID_MISMATCH/);
  for (const patch of [{ transaction_id: 'other' }, { admission_set_id: 'other' },
    { source_units: snapshot.source_units.slice(1) },
    { section_manifest: { ...snapshot.section_manifest, section_id: 'other' } }]) {
    const changed = resign({ ...structuredClone(snapshot), ...patch });
    await assert.rejects(createSavedProcessSourceContextReader({ directory, snapshot: changed })(), /PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH/);
  }
  for (const change of [
    value => { value.package_document.response_metadata.retrieved_at = '2026-09-06T00:00:00.000Z'; },
    value => { value.package_document.response_metadata.headers['x-source-test'] = 'changed'; },
    value => { value.source_gaps = [{ code: 'ADDITIONAL_GAP' }]; }
  ]) {
    const file = path.join(directory, 'local-source-bundle.json');
    const original = fs.readFileSync(file);
    const changed = JSON.parse(original);
    change(changed);
    const { bundle_id: omitted, ...body } = changed;
    changed.bundle_id = contentId('local-source-bundle', body);
    fs.writeFileSync(file, JSON.stringify(changed));
    await assert.rejects(createSavedProcessSourceContextReader({ directory, snapshot })(), /PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH/);
    fs.writeFileSync(file, original);
  }
  const file = path.join(directory, 'local-source-bundle.json');
  const before = fs.readFileSync(file);
  const altered = JSON.parse(before);
  altered.package_document.canonical_utf8_base64 = Buffer.from('altered source').toString('base64');
  fs.writeFileSync(file, JSON.stringify(altered));
  await assert.rejects(createSavedProcessSourceContextReader({ directory, snapshot })(), /LOCAL_SOURCE_BUNDLE_ID_MISMATCH/);
  fs.writeFileSync(file, before);
  fs.renameSync(file, path.join(directory, 'retained.json'));
  await assert.rejects(createSavedProcessSourceContextReader({ directory, snapshot })(), /ENOENT/);
  assert.equal(fs.existsSync(file), false);
});

test('installed process runtime uses only the configured saved bundle and leaves review state unchanged', async t => {
  const { directory, snapshot } = await setup(t);
  const store = createFilePhase1BStore({ directory });
  await store.ensureWorkspace(snapshot, METSERA_PHASE1C_WORKSPACE_KEY);
  const before = await store.readByWorkspaceKey(METSERA_PHASE1C_WORKSPACE_KEY);
  let legacyCalls = 0;
  const runtime = await createPhase1BReviewRuntime({
    env: { NODE_ENV: 'development', STORYLINES_REVIEW_STORE_ENV: 'local',
      STORYLINES_REVIEW_FILE_STORE_DIR: directory, STORYLINES_PROCESS_SOURCE_BUNDLE_DIR: directory },
    workspaceKey: METSERA_PHASE1C_WORKSPACE_KEY,
    sourceLoader: async () => { legacyCalls += 1; throw new Error('LEGACY_FETCH_MUST_NOT_RUN'); }
  });
  const context = await runtime.readSourceContext();
  assert.equal(context.source_origin, 'IMMUTABLE_SAVED_BUNDLE');
  assert.equal(context.passages.length, snapshot.source_units.length);
  assert.equal(legacyCalls, 0);
  assert.deepEqual(await store.readByWorkspaceKey(METSERA_PHASE1C_WORKSPACE_KEY), before);
});
