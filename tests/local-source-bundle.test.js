const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { getProcessStructuralRangeProfile }
  = require('../lib/storylines/process-structural-range-profiles');
const {
  BUNDLE_FILENAME,
  createLocalSourceBundle,
  loadLocalSourceBundle,
  saveLocalSourceBundle
} = require('../lib/storylines/local-source-bundle');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

const BODY_FIELDS = [
  'schema', 'transaction_id', 'admission_set_id', 'package_document', 'source_units',
  'ordered_section', 'source_gaps'
];

function resign(bundle) {
  const body = Object.fromEntries(BODY_FIELDS.map((field) => [field, structuredClone(bundle[field])]));
  bundle.bundle_id = contentId('local-source-bundle', body);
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
