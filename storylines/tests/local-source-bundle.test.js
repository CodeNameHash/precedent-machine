const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { spawn } = require('node:child_process');

const { buildBackgroundSection, createStructuralGroupId, createStructuralRangeProjector }
  = require('../lib/storylines/background-section-source');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { createMemoryPhase1AStore, createPhase1AAnalysis }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { getProcessStructuralRangeProfile, STRUCTURAL_RANGE_COLLECTION_VERSION,
  STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
const {
  BUNDLE_FILENAME,
  createLocalSourceBundle,
  loadLocalSourceBundle,
  saveLocalSourceBundle
} = require('../lib/storylines/local-source-bundle');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createBackgroundSourceFixture, defaultHtml }
  = require('./helpers/background-section-structure-fixture');
const { SECTION_PROFILE } = require('./helpers/phase1c-ordered-section-fixture');

const BODY_FIELDS = [
  'schema', 'transaction_id', 'admission_set_id', 'package_document', 'source_units',
  'ordered_section', 'source_gaps'
];

function resign(bundle) {
  const fields = bundle.schema === 'storylines-local-source-bundle/1.1.0'
    ? [...BODY_FIELDS, 'governed_source_descriptor'] : BODY_FIELDS;
  const body = Object.fromEntries(fields.map((field) => [field, structuredClone(bundle[field])]));
  bundle.bundle_id = contentId('local-source-bundle', body);
}

function governedBundle({ fixture, packageDocument, section }) {
  const role = packageDocument.sec_identity.source_role;
  const descriptor = createOrdinaryGovernedSourceDescriptor({ scope: {
    ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
    request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
    expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
    status: 'SOURCE_SCOPE_SATISFIED'
  }, packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section });
  return createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument, sourceUnits: section.source_units,
    orderedSection: section.ordered_section, sourceGaps: [],
    governedSourceDescriptor: descriptor });
}

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const packageDocument = structuredClone([...fixture.core.store.documents.values()][0]);
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({
    transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument,
    sourceUnits: section.source_units,
    orderedSection: section.ordered_section,
    sourceGaps: [{ code: 'SYNTHETIC_VISIBLE_GAP' }]
  });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-source-bundle-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { fixture, packageDocument, section, bundle, directory };
}

function overwrite(directory, value) {
  fs.writeFileSync(path.join(directory, BUNDLE_FILENAME), `${JSON.stringify(value)}\n`);
}

function loadBundleModuleWithSyntheticProfile(selectionProfile) {
  const localBundlePath = require.resolve('../lib/storylines/local-source-bundle');
  const structuralProfilePath = require.resolve('../lib/storylines/ordinary-source-structural-profile');
  const realProfileModule = require(structuralProfilePath);
  delete require.cache[localBundlePath];
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (resolved !== structuralProfilePath) return originalLoad.call(this, request, parent, isMain);
    return { ...realProfileModule, openOrdinarySourceStructuralDocument(packageDocument) {
      const opened = realProfileModule.openOrdinarySourceStructuralDocument(packageDocument);
      return Object.freeze({ ...opened, resolve(binding) {
        assert.deepEqual(binding, { profile_id: selectionProfile.profile_id,
          version: selectionProfile.version, profile_digest: selectionProfile.profile_digest });
        return selectionProfile;
      } });
    } };
  };
  try {
    return require(localBundlePath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[localBundlePath];
  }
}

async function v2BundleSetup(t) {
  const html = defaultHtml().replace('The board met and discussed several paths.',
    '<table><tr><td>•</td><td><p>A complete bidder proposal row.</p></td></tr></table>');
  const fixture = await createBackgroundSourceFixture({ html });
  const projector = createStructuralRangeProjector(fixture);
  const located = projector.locateBackground();
  const profileBody = { schema: 'storylines-structural-range-selection/1.1.0',
    profile_id: 'synthetic-local-bundle-structural-groups', version: '1.0.0',
    document_id: fixture.document.document_id, ranges: [{ range_key: 'BACKGROUND',
      scope_role: 'BACKGROUND', start_byte: located.startLine.start, end_byte: located.endLine.start,
      text_sha256: sha256(fixture.canonicalBytes.subarray(located.startLine.start, located.endLine.start)),
      start_boundary: projector.rangeBoundaryAt(located.startLine.start),
      end_boundary: projector.rangeBoundaryAt(located.endLine.start) }], exclusions: [] };
  const selectionProfile = { ...profileBody,
    profile_digest: contentId('structural-range-selection-profile', profileBody) };
  const bundleModule = loadBundleModuleWithSyntheticProfile(selectionProfile);
  const input = { document: fixture.document, canonicalBytes: fixture.canonicalBytes,
    rawBytes: fixture.rawBytes, selectionProfile };
  const v2 = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  const packageDocument = structuredClone([...fixture.core.store.documents.values()][0]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-v2-bundle-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bundle = bundleModule.createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument, sourceUnits: v2.source_units,
    orderedSection: v2.ordered_section });
  return { bundleModule, fixture, input, v2, bundle, directory };
}

function refreshV2BundleIdentities(bundle, oldGroupId) {
  const group = bundle.ordered_section.structural_groups.find(candidate =>
    candidate.structural_group_id === oldGroupId);
  const groupBody = Object.fromEntries(Object.entries(group)
    .filter(([key]) => key !== 'structural_group_id'));
  group.structural_group_id = createStructuralGroupId(groupBody);
  for (const range of bundle.ordered_section.ranges) {
    if (!range.structural_group_ids.includes(oldGroupId)) continue;
    range.structural_group_ids = range.structural_group_ids
      .map(id => id === oldGroupId ? group.structural_group_id : id);
    const oldRangeId = range.range_id;
    const rangeBody = Object.fromEntries(Object.entries(range).filter(([key]) => key !== 'range_id'));
    range.range_id = contentId('structural-range', rangeBody);
    bundle.ordered_section.unit_provenance.forEach(row => {
      if (row.range_ref.range_id === oldRangeId) row.range_ref.range_id = range.range_id;
    });
  }
  bundle.ordered_section.unit_provenance.forEach(row => {
    if (row.structural_group_ref.structural_group_id !== oldGroupId) return;
    row.structural_group_ref.structural_group_id = group.structural_group_id;
    const member = group.members.find(candidate => candidate.source_unit_id === row.source_unit_id);
    row.structural_group_ref.group_member_index = member.group_member_index;
    row.structural_group_ref.group_member_count = member.group_member_count;
  });
  const sectionBody = Object.fromEntries(Object.entries(bundle.ordered_section)
    .filter(([key]) => key !== 'section_id'));
  bundle.ordered_section.section_id = contentId('ordered-structural-range-collection', sectionBody);
  resign(bundle);
}

test('round trips one immutable released source without network access on reopen', async (t) => {
  const { fixture, bundle, directory } = await setup(t);
  const file = saveLocalSourceBundle({ directory, bundle });
  assert.equal(file, path.join(directory, BUNDLE_FILENAME));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const opened = loadLocalSourceBundle({ directory });
  assert.deepEqual(opened.bundle, bundle);
  assert.equal(Object.isFrozen(opened.bundle), true);
  assert.equal(opened.readRawBytes().equals(fixture.rawBytes), true);
  assert.equal(opened.readCanonicalBytes().equals(fixture.canonicalBytes), true);
  const admission = await opened.sourceCore.getAdmissionSet(fixture.admissionSetId);
  assert.equal(admission.transaction_id, fixture.transactionId);
  assert.deepEqual(admission.source_units, bundle.source_units);
  assert.deepEqual(admission.source_gaps, bundle.source_gaps);
  assert.equal((await opened.sourceCore.readCanonicalBytes(opened.document.document_id))
    .equals(fixture.canonicalBytes), true);

  const changed = opened.readCanonicalBytes();
  changed[0] ^= 1;
  assert.equal(opened.readCanonicalBytes().equals(fixture.canonicalBytes), true);
});

test('keeps legacy bundles byte-compatible and verifies descriptor-bearing bundle 1.1', async (t) => {
  const { fixture, packageDocument, section, bundle: legacy, directory } = await setup(t);
  assert.equal(legacy.schema, 'storylines-local-source-bundle/1.0.0');
  assert.equal(Object.hasOwn(legacy, 'governed_source_descriptor'), false);
  const governed = governedBundle({ fixture, packageDocument, section });
  assert.equal(governed.schema, 'storylines-local-source-bundle/1.1.0');
  saveLocalSourceBundle({ directory, bundle: governed });
  assert.deepEqual(loadLocalSourceBundle({ directory }).bundle, governed);
});

test('rejects a re-signed bundle when its descriptor no longer matches exact source limits',
  async (t) => {
    const { fixture, packageDocument, section, directory } = await setup(t);
    const governed = structuredClone(governedBundle({ fixture, packageDocument, section }));
    governed.governed_source_descriptor.governed_source_unit_ids.reverse();
    const descriptorBody = structuredClone(governed.governed_source_descriptor);
    delete descriptorBody.ordinary_governed_source_descriptor_id;
    governed.governed_source_descriptor.ordinary_governed_source_descriptor_id
      = contentId('ordinary-governed-source-descriptor', descriptorBody);
    resign(governed);
    overwrite(directory, governed);
    assert.throws(() => loadLocalSourceBundle({ directory }),
      /LOCAL_SOURCE_BUNDLE_GOVERNED_SOURCE_INVALID/);
  });

test('rejects re-signed bundle gaps that contradict its governed descriptor', async (t) => {
  const { fixture, packageDocument, section, directory } = await setup(t);
  const governed = structuredClone(governedBundle({ fixture, packageDocument, section }));
  governed.source_gaps.push({ code: 'CONTRADICTORY_GAP' });
  resign(governed);
  overwrite(directory, governed);
  assert.throws(() => loadLocalSourceBundle({ directory }),
    /LOCAL_SOURCE_BUNDLE_GOVERNED_SOURCE_INVALID/);
});

test('exclusive save refuses an accidental overwrite and keeps the first bytes', async (t) => {
  const { bundle, directory } = await setup(t);
  const file = saveLocalSourceBundle({ directory, bundle });
  const first = fs.readFileSync(file);
  assert.throws(() => saveLocalSourceBundle({ directory, bundle }), /LOCAL_SOURCE_BUNDLE_ALREADY_EXISTS/);
  assert.equal(fs.readFileSync(file).equals(first), true);
  assert.throws(() => saveLocalSourceBundle({ directory: '', bundle }), /LOCAL_SOURCE_BUNDLE_DIRECTORY_INVALID/);

  const linkedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-source-link-'));
  t.after(() => fs.rmSync(linkedDirectory, { recursive: true, force: true }));
  fs.symlinkSync(file, path.join(linkedDirectory, BUNDLE_FILENAME));
  assert.throws(() => loadLocalSourceBundle({ directory: linkedDirectory }), /LOCAL_SOURCE_BUNDLE_SIZE_INVALID/);
});

test('an interrupted temporary write leaves no final file and a retry succeeds', async (t) => {
  const { bundle, directory } = await setup(t);
  const originalWrite = fs.writeSync;
  let first = true;
  fs.writeSync = (descriptor, bytes, offset, length) => {
    if (!first) return originalWrite(descriptor, bytes, offset, length);
    first = false;
    originalWrite(descriptor, bytes, offset, Math.min(16, length));
    const error = new Error('simulated interrupted write');
    error.code = 'EIO';
    throw error;
  };
  try {
    assert.throws(() => saveLocalSourceBundle({ directory, bundle }), /simulated interrupted write/);
  } finally {
    fs.writeSync = originalWrite;
  }
  assert.equal(fs.existsSync(path.join(directory, BUNDLE_FILENAME)), false);
  assert.deepEqual(fs.readdirSync(directory).filter((name) => name.endsWith('.tmp')), []);
  saveLocalSourceBundle({ directory, bundle });
  assert.deepEqual(loadLocalSourceBundle({ directory }).bundle, bundle);
});

test('two writer processes install one complete bundle and one loses without replacement', async (t) => {
  const { bundle, directory } = await setup(t);
  const input = path.join(directory, 'writer-input.json');
  fs.writeFileSync(input, JSON.stringify(bundle));
  const modulePath = path.join(__dirname, '..', 'lib/storylines/local-source-bundle.js');
  const script = `const fs=require('node:fs');const {saveLocalSourceBundle}=require(process.argv[1]);`
    + `const bundle=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));try{saveLocalSourceBundle({directory:process.argv[2],bundle})}`
    + `catch(error){if(error.message==='LOCAL_SOURCE_BUNDLE_ALREADY_EXISTS')process.exitCode=2;else{console.error(error.message);process.exitCode=3}}`;
  const runWriter = () => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', script, modulePath, directory, input], { stdio: 'ignore' });
    child.on('exit', (code) => resolve(code));
  });
  const codes = await Promise.all([runWriter(), runWriter()]);
  assert.deepEqual(codes.sort(), [0, 2]);
  assert.deepEqual(loadLocalSourceBundle({ directory }).bundle, bundle);
  assert.deepEqual(fs.readdirSync(directory).filter((name) => name.endsWith('.tmp')), []);
});

test('refuses a changed bundle ID and unexpected top-level paths', async (t) => {
  const { bundle, directory } = await setup(t);
  saveLocalSourceBundle({ directory, bundle });
  const changedId = structuredClone(bundle);
  changedId.bundle_id = `local-source-bundle:${'0'.repeat(64)}`;
  overwrite(directory, changedId);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_ID_MISMATCH/);

  const extraPath = structuredClone(bundle);
  extraPath.filename = '../other.json';
  resign(extraPath);
  overwrite(directory, extraPath);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_SCHEMA_INVALID/);
});

test('refuses re-signed tampering with exact raw bytes or the released source map', async (t) => {
  const { bundle, directory } = await setup(t);
  saveLocalSourceBundle({ directory, bundle });
  const raw = structuredClone(bundle);
  raw.package_document.exact_response_bytes_base64 = Buffer.from('changed raw').toString('base64');
  resign(raw);
  overwrite(directory, raw);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_PACKAGE_INVALID/);

  const map = structuredClone(bundle);
  map.package_document.canonical_to_raw_source_map_base64 = Buffer.from('changed map').toString('base64');
  resign(map);
  overwrite(directory, map);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_PACKAGE_INVALID/);
});

test('refuses re-signed source-unit or ordered-section tampering', async (t) => {
  const { bundle, directory } = await setup(t);
  saveLocalSourceBundle({ directory, bundle });
  const unit = structuredClone(bundle);
  unit.source_units[0].text = 'changed unit';
  resign(unit);
  overwrite(directory, unit);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_UNITS_MISMATCH/);

  const section = structuredClone(bundle);
  section.ordered_section.section_id = `background-section:${'0'.repeat(64)}`;
  resign(section);
  overwrite(directory, section);
  assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_SECTION_MISMATCH/);
});

test('refuses wrong transaction, admission, document and multi-document scope', async (t) => {
  const { bundle, packageDocument, section } = await setup(t);
  assert.throws(() => createLocalSourceBundle({
    transactionId: '0'.repeat(64), admissionSetId: bundle.admission_set_id,
    packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section
  }), /LOCAL_SOURCE_BUNDLE_SCOPE_MISMATCH/);
  assert.throws(() => createLocalSourceBundle({
    transactionId: bundle.transaction_id, admissionSetId: 'not-an-admission',
    packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section
  }), /LOCAL_SOURCE_BUNDLE_ADMISSION_ID_INVALID/);
  assert.throws(() => createLocalSourceBundle({
    transactionId: bundle.transaction_id, admissionSetId: '0'.repeat(64),
    packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section
  }), /LOCAL_SOURCE_BUNDLE_SCOPE_MISMATCH/);
  assert.throws(() => createLocalSourceBundle({
    transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
    packageDocument, sourceUnits: section.source_units.map((unit, index) => index === 0
      ? { ...unit, document_id: 'other-document' } : unit), orderedSection: section.ordered_section
  }), /LOCAL_SOURCE_BUNDLE_SCOPE_MISMATCH/);
  assert.throws(() => createLocalSourceBundle({
    transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
    packageDocument: [packageDocument, packageDocument], sourceUnits: section.source_units,
    orderedSection: section.ordered_section
  }), /LOCAL_SOURCE_BUNDLE_PACKAGE_INVALID/);
});

test('V2 round trips by reconstructing exact structural groups from verified source bytes', async (t) => {
  const { bundleModule, fixture, input, v2, bundle, directory } = await v2BundleSetup(t);
  bundleModule.saveLocalSourceBundle({ directory, bundle });
  const loaded = bundleModule.loadLocalSourceBundle({ directory });
  assert.deepEqual(loaded.bundle, bundle);
  assert.equal(loaded.readRawBytes().equals(fixture.rawBytes), true);
  assert.equal(loaded.readCanonicalBytes().equals(fixture.canonicalBytes), true);
  assert.deepEqual(loaded.bundle.source_units, v2.source_units);
  assert.equal(loaded.bundle.ordered_section.collection_version,
    STRUCTURAL_RANGE_COLLECTION_VERSION_V2);
  assert.deepEqual(loaded.bundle.ordered_section.structural_groups, v2.ordered_section.structural_groups);

  const historical = buildOrderedStructuralRangeCollection(input);
  const explicitHistorical = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION });
  assert.deepEqual(explicitHistorical, historical);
  const packageDocument = structuredClone([...fixture.core.store.documents.values()][0]);
  const implicitBundle = bundleModule.createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument, sourceUnits: historical.source_units,
    orderedSection: historical.ordered_section });
  const explicitBundle = bundleModule.createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument,
    sourceUnits: explicitHistorical.source_units, orderedSection: explicitHistorical.ordered_section });
  assert.deepEqual(explicitBundle, implicitBundle);
  assert.equal(explicitBundle.bundle_id, implicitBundle.bundle_id);
});

test('V2 load rejects re-signed structural groups that do not match verified source bytes', async (t) => {
  const cases = [
    ['raw bound', group => { group.group_raw_start_byte += 1; }],
    ['signature', group => { group.group_structural_signature += ';changed'; }],
    ['members', group => {
      group.members.reverse();
      group.members.forEach((member, index) => { member.group_member_index = index; });
    }]
  ];
  for (const [label, mutate] of cases) {
    const { bundleModule, bundle, directory } = await v2BundleSetup(t);
    bundleModule.saveLocalSourceBundle({ directory, bundle });
    const changed = structuredClone(bundle);
    const group = changed.ordered_section.structural_groups.find(candidate => candidate.members.length > 1);
    assert.ok(group, label);
    const oldGroupId = group.structural_group_id;
    mutate(group);
    refreshV2BundleIdentities(changed, oldGroupId);
    overwrite(directory, changed);
    assert.throws(() => bundleModule.loadLocalSourceBundle({ directory }),
      /LOCAL_SOURCE_BUNDLE_SECTION_MISMATCH/, label);
  }
});

test('bundle loading refuses an unknown explicit collection version instead of using legacy projection',
  async (t) => {
    const { bundleModule, bundle, directory } = await v2BundleSetup(t);
    bundleModule.saveLocalSourceBundle({ directory, bundle });
    const changed = structuredClone(bundle);
    changed.ordered_section.collection_version = 'storylines-ordered-structural-range-collection/9.0.0';
    const sectionBody = Object.fromEntries(Object.entries(changed.ordered_section)
      .filter(([key]) => key !== 'section_id'));
    changed.ordered_section.section_id = contentId('ordered-structural-range-collection', sectionBody);
    resign(changed);
    overwrite(directory, changed);
    assert.throws(() => bundleModule.loadLocalSourceBundle({ directory }),
      /LOCAL_SOURCE_BUNDLE_BACKGROUND_INVALID:LOCAL_SOURCE_BUNDLE_COLLECTION_VERSION_UNSUPPORTED/);
  });

test('a loaded V2 bundle remains inactive at the full Phase1A entrypoint', async (t) => {
  const { bundleModule, bundle, directory } = await v2BundleSetup(t);
  bundleModule.saveLocalSourceBundle({ directory, bundle });
  const loaded = bundleModule.loadLocalSourceBundle({ directory });
  let providerCalls = 0;
  const provider = createModelProvider({ provider: 'synthetic-recorded-provider',
    model: 'inactive-loaded-v2-test', parameters: { live_call: false },
    complete: async () => { providerCalls += 1; return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }; },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, store,
    extractionProfile: structuredClone(SECTION_PROFILE) });
  await assert.rejects(() => analysis.startStorylineAnalysis({
    transaction_id: loaded.bundle.transaction_id,
    admission_set_id: loaded.bundle.admission_set_id,
    extraction_profile_id: SECTION_PROFILE.profile_id,
    idempotency_key: 'inactive-loaded-v2', ordered_section: loaded.bundle.ordered_section
  }), /ORDERED_SECTION_COLLECTION_VERSION_NOT_ACTIVE/);
  assert.equal(providerCalls, 0);
  assert.deepEqual(store.listRuns(), []);
});

test('round trips a pinned structural-range collection without changing the saved Background bundle',
  { skip: !fs.existsSync(path.resolve(__dirname,
    '../.extract-runs/metsera-phase1c-process/local-source-bundle.json')) }, (t) => {
    const sourceDirectory = path.resolve(__dirname, '../.extract-runs/metsera-phase1c-process');
    const originalBytes = fs.readFileSync(path.join(sourceDirectory, BUNDLE_FILENAME));
    const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
    const section = buildOrderedStructuralRangeCollection({ document: loaded.document,
      canonicalBytes: loaded.readCanonicalBytes(), rawBytes: loaded.readRawBytes(),
      selectionProfile: getProcessStructuralRangeProfile(loaded.document.document_id) });
    const bundle = createLocalSourceBundle({ transactionId: loaded.bundle.transaction_id,
      admissionSetId: loaded.bundle.admission_set_id, packageDocument: loaded.bundle.package_document,
      sourceUnits: section.source_units, orderedSection: section.ordered_section,
      sourceGaps: loaded.bundle.source_gaps });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-bundle-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    saveLocalSourceBundle({ directory, bundle });
    assert.deepEqual(loadLocalSourceBundle({ directory }).bundle, bundle);
    assert.equal(fs.readFileSync(path.join(sourceDirectory, BUNDLE_FILENAME)).equals(originalBytes), true);

    const changed = structuredClone(bundle);
    changed.ordered_section.exclusions[0].classification = 'furniture';
    resign(changed);
    overwrite(directory, changed);
    assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_SECTION_MISMATCH/);
  });

test('round trips an explicit 1.2 structural-range collection and binds its saved profile',
  { skip: !fs.existsSync(path.resolve(__dirname,
    '../.extract-runs/metsera-phase1c-process/local-source-bundle.json')) }, (t) => {
    const sourceDirectory = path.resolve(__dirname, '../.extract-runs/metsera-phase1c-process');
    const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
    const section = buildOrderedStructuralRangeCollection({ document: loaded.document,
      canonicalBytes: loaded.readCanonicalBytes(), rawBytes: loaded.readRawBytes(),
      selectionProfile: getProcessStructuralRangeProfile(loaded.document.document_id, '1.2.0') });
    const bundle = createLocalSourceBundle({ transactionId: loaded.bundle.transaction_id,
      admissionSetId: loaded.bundle.admission_set_id, packageDocument: loaded.bundle.package_document,
      sourceUnits: section.source_units, orderedSection: section.ordered_section,
      sourceGaps: loaded.bundle.source_gaps });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-v1-2-bundle-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    saveLocalSourceBundle({ directory, bundle });
    assert.deepEqual(loadLocalSourceBundle({ directory }).bundle, bundle);

    const changed = structuredClone(bundle);
    changed.ordered_section.selection_profile_version = '1.1.0';
    resign(changed);
    overwrite(directory, changed);
    assert.throws(() => loadLocalSourceBundle({ directory }), /LOCAL_SOURCE_BUNDLE_BACKGROUND_INVALID/);
  });
