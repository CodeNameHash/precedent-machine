const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { buildBackgroundSection } = require('./background-section-source');
const { buildOrderedStructuralRangeCollection } = require('./ordered-structural-range-source');
const { contentId } = require('./phase0-analysis');
const { STRUCTURAL_RANGE_COLLECTION_VERSION, STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('./process-structural-range-profiles');
const { openOrdinarySourceStructuralDocument }
  = require('./ordinary-source-structural-profile');
const { createVerifiedRehydratingSourceCore } = require('./phase1b-source-context');
const { assertOrdinaryGovernedSourceDescriptor }
  = require('./ordinary-governed-source-descriptor');

const BUNDLE_SCHEMA = 'storylines-local-source-bundle/1.0.0';
const BUNDLE_SCHEMA_V1_1 = 'storylines-local-source-bundle/1.1.0';
const BUNDLE_FILENAME = 'local-source-bundle.json';
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const BODY_FIELDS = Object.freeze([
  'schema', 'transaction_id', 'admission_set_id', 'package_document', 'source_units',
  'ordered_section', 'source_gaps'
]);
const BODY_FIELDS_V1_1 = Object.freeze([...BODY_FIELDS, 'governed_source_descriptor']);

function fail(code) {
  throw new Error(code);
}

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertId(value, code) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) fail(code);
}

function bodyOf(bundle) {
  const fields = bundle.schema === BUNDLE_SCHEMA_V1_1 ? BODY_FIELDS_V1_1 : BODY_FIELDS;
  return Object.fromEntries(fields.map((field) => [field, clone(bundle[field])]));
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sharedContentId(domainName, payload) {
  const domain = Buffer.from(domainName, 'utf8');
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'), Buffer.from(String(domain.length), 'ascii'),
    Buffer.from(':', 'ascii'), domain, Buffer.from('\0', 'utf8'),
    Buffer.from(canonicalJson(payload), 'utf8')
  ])).digest('hex');
}

function decodePackageDocument(packageDocument) {
  const structuralDocument = openOrdinarySourceStructuralDocument(packageDocument);
  const rawBytes = Buffer.from(packageDocument.exact_response_bytes_base64, 'base64');
  const canonicalBytes = Buffer.from(packageDocument.canonical_utf8_base64, 'base64');
  return { document: structuralDocument.document, rawBytes, canonicalBytes,
    resolveStructuralProfile: structuralDocument.resolve };
}

function rebuildBundleSource({ value, document, rawBytes, canonicalBytes,
  resolveStructuralProfile }) {
  const collectionVersion = value.ordered_section.collection_version;
  if (collectionVersion == null) {
    return buildBackgroundSection({ document, canonicalBytes, rawBytes });
  }
  if (![STRUCTURAL_RANGE_COLLECTION_VERSION, STRUCTURAL_RANGE_COLLECTION_VERSION_V2]
    .includes(collectionVersion)) {
    fail('LOCAL_SOURCE_BUNDLE_COLLECTION_VERSION_UNSUPPORTED');
  }
  return buildOrderedStructuralRangeCollection({ document, canonicalBytes, rawBytes,
    selectionProfile: resolveStructuralProfile({
      profile_id: value.ordered_section.selection_profile_id,
      version: value.ordered_section.selection_profile_version,
      profile_digest: value.ordered_section.selection_profile_digest
    }), collectionVersion });
}

function verifyBundle(value) {
  const fields = value?.schema === BUNDLE_SCHEMA_V1_1 ? BODY_FIELDS_V1_1 : BODY_FIELDS;
  if (!exactKeys(value, ['bundle_id', ...fields])
    || ![BUNDLE_SCHEMA, BUNDLE_SCHEMA_V1_1].includes(value.schema)) {
    fail('LOCAL_SOURCE_BUNDLE_SCHEMA_INVALID');
  }
  assertId(value.transaction_id, 'LOCAL_SOURCE_BUNDLE_TRANSACTION_ID_INVALID');
  assertId(value.admission_set_id, 'LOCAL_SOURCE_BUNDLE_ADMISSION_ID_INVALID');
  if (!Array.isArray(value.source_units) || value.source_units.length === 0
    || !value.ordered_section || typeof value.ordered_section !== 'object'
    || !Array.isArray(value.source_gaps)) fail('LOCAL_SOURCE_BUNDLE_SCOPE_INVALID');
  const expectedBundleId = contentId('local-source-bundle', bodyOf(value));
  if (value.bundle_id !== expectedBundleId) fail('LOCAL_SOURCE_BUNDLE_ID_MISMATCH');

  let decoded;
  try {
    decoded = decodePackageDocument(value.package_document);
  } catch (error) {
    throw new Error(`LOCAL_SOURCE_BUNDLE_PACKAGE_INVALID:${error.message}`);
  }
  const { document, rawBytes, canonicalBytes, resolveStructuralProfile } = decoded;
  const expectedAdmissionId = sharedContentId('SHARED_SOURCE_ADMISSION_SET/V1', {
    schema_version: 'SHARED_SOURCE_ADMISSION_SET/V1',
    transaction_id: value.transaction_id,
    document_ids: [document.document_id],
    component_version: value.package_document.component_version,
    component_digest: value.package_document.component_digest
  });
  if (value.package_document.transaction_id !== value.transaction_id
    || value.admission_set_id !== expectedAdmissionId
    || value.ordered_section.document_id !== document.document_id
    || value.source_units.some((unit) => unit.document_id !== document.document_id)) {
    fail('LOCAL_SOURCE_BUNDLE_SCOPE_MISMATCH');
  }
  let rebuilt;
  try {
    rebuilt = rebuildBundleSource({ value, document, rawBytes, canonicalBytes,
      resolveStructuralProfile });
  } catch (error) {
    throw new Error(`LOCAL_SOURCE_BUNDLE_BACKGROUND_INVALID:${error.message}`);
  }
  if (contentId('local-source-bundle-units', rebuilt.source_units)
    !== contentId('local-source-bundle-units', value.source_units)) {
    fail('LOCAL_SOURCE_BUNDLE_UNITS_MISMATCH');
  }
  if (contentId('local-source-bundle-section', rebuilt.ordered_section)
    !== contentId('local-source-bundle-section', value.ordered_section)) {
    fail('LOCAL_SOURCE_BUNDLE_SECTION_MISMATCH');
  }
  if (value.schema === BUNDLE_SCHEMA_V1_1) {
    try {
      assertOrdinaryGovernedSourceDescriptor(value.governed_source_descriptor, {
        transactionId: value.transaction_id,
        admissionSetId: value.admission_set_id,
        sourceGaps: value.source_gaps,
        packageDocument: value.package_document,
        sourceUnits: value.source_units,
        orderedSection: value.ordered_section
      });
    } catch (error) {
      throw new Error(`LOCAL_SOURCE_BUNDLE_GOVERNED_SOURCE_INVALID:${error.message}`);
    }
  }
  return { document, rawBytes, canonicalBytes };
}

function createLocalSourceBundle({ transactionId, admissionSetId, packageDocument, sourceUnits,
  orderedSection, sourceGaps = [], governedSourceDescriptor } = {}) {
  const body = {
    schema: governedSourceDescriptor === undefined ? BUNDLE_SCHEMA : BUNDLE_SCHEMA_V1_1,
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    package_document: clone(packageDocument),
    source_units: clone(sourceUnits),
    ordered_section: clone(orderedSection),
    source_gaps: clone(sourceGaps),
    ...(governedSourceDescriptor === undefined ? {}
      : { governed_source_descriptor: clone(governedSourceDescriptor) })
  };
  const bundle = { bundle_id: contentId('local-source-bundle', body), ...body };
  verifyBundle(bundle);
  return deepFreeze(bundle);
}

function bundlePath(directory) {
  if (typeof directory !== 'string' || directory.length === 0 || directory.includes('\0')) {
    fail('LOCAL_SOURCE_BUNDLE_DIRECTORY_INVALID');
  }
  return path.join(path.resolve(directory), BUNDLE_FILENAME);
}

function saveLocalSourceBundle({ directory, bundle } = {}) {
  verifyBundle(bundle);
  const file = bundlePath(directory);
  const parent = path.dirname(file);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const bytes = Buffer.from(`${JSON.stringify(bundle)}\n`, 'utf8');
  if (bytes.length > MAX_BUNDLE_BYTES) fail('LOCAL_SOURCE_BUNDLE_SIZE_INVALID');
  const temporary = path.join(parent, `.local-source-bundle.${process.pid}.${crypto.randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written <= 0) fail('LOCAL_SOURCE_BUNDLE_WRITE_INCOMPLETE');
      offset += written;
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.linkSync(temporary, file);
    const directoryDescriptor = fs.openSync(parent, 'r');
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (error.code === 'EEXIST') fail('LOCAL_SOURCE_BUNDLE_ALREADY_EXISTS');
    throw error;
  } finally {
    if (descriptor != null) fs.closeSync(descriptor);
    try {
      fs.unlinkSync(temporary);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return file;
}

function readLocalSourceBundleBytes({ directory } = {}) {
  const file = bundlePath(directory);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_BUNDLE_BYTES) {
    fail('LOCAL_SOURCE_BUNDLE_SIZE_INVALID');
  }
  const descriptor = fs.openSync(file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino
      || opened.size !== stat.size) fail('LOCAL_SOURCE_BUNDLE_READ_CHANGED');
    const bytes = fs.readFileSync(descriptor);
    const completed = fs.fstatSync(descriptor);
    if (!completed.isFile() || completed.dev !== opened.dev || completed.ino !== opened.ino
      || completed.size !== opened.size || bytes.length !== opened.size) {
      fail('LOCAL_SOURCE_BUNDLE_READ_CHANGED');
    }
    return bytes;
  } finally {
    fs.closeSync(descriptor);
  }
}

function loadVerifiedBytes(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length <= 0 || bytes.length > MAX_BUNDLE_BYTES) {
    fail('LOCAL_SOURCE_BUNDLE_SIZE_INVALID');
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('LOCAL_SOURCE_BUNDLE_JSON_INVALID');
  }
  const { document, rawBytes, canonicalBytes } = verifyBundle(parsed);
  const bundle = deepFreeze(clone(parsed));
  const sourceSnapshot = {
    transaction_id: bundle.transaction_id,
    admission_set_id: bundle.admission_set_id,
    documents: [clone(document)],
    source_units: clone(bundle.source_units),
    candidates: [],
    execution_coverage: { source_gaps: clone(bundle.source_gaps) }
  };
  const sourceCore = createVerifiedRehydratingSourceCore({
    snapshot: sourceSnapshot,
    loadSource: async () => ({
      transactionId: bundle.transaction_id,
      document: clone(document),
      canonicalBytes: Buffer.from(canonicalBytes)
    })
  });
  return Object.freeze({
    bundle,
    document: deepFreeze(clone(document)),
    sourceCore,
    readRawBytes: () => Buffer.from(rawBytes),
    readCanonicalBytes: () => Buffer.from(canonicalBytes)
  });
}

function loadLocalSourceBundle({ directory } = {}) {
  return loadVerifiedBytes(readLocalSourceBundleBytes({ directory }));
}

function createVerifiedLocalSourceBundleReader({ directory } = {}) {
  bundlePath(directory);
  let cached = null;
  return Object.freeze({
    load() {
      const bytes = readLocalSourceBundleBytes({ directory });
      const fileDigest = crypto.createHash('sha256').update(bytes).digest('hex');
      if (cached?.file_digest === fileDigest) return cached.loaded;
      const loaded = loadVerifiedBytes(bytes);
      cached = { file_digest: fileDigest, loaded };
      return loaded;
    }
  });
}

module.exports = {
  BUNDLE_FILENAME,
  BUNDLE_SCHEMA,
  BUNDLE_SCHEMA_V1_1,
  createLocalSourceBundle,
  createVerifiedLocalSourceBundleReader,
  loadLocalSourceBundle,
  saveLocalSourceBundle
};
