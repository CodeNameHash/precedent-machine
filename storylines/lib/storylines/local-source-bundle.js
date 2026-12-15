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
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore }
  = require('./released-shared-source-core');

const BUNDLE_SCHEMA = 'storylines-local-source-bundle/1.0.0';
const BUNDLE_SCHEMA_V1_1 = 'storylines-local-source-bundle/1.1.0';
const BUNDLE_FILENAME = 'local-source-bundle.json';
const COMBINED_BUNDLE_FILENAME = 'combined-source-bundle.json';
const COMBINED_BUNDLE_SCHEMA = 'storylines-combined-local-source-bundle/1.0.0';
const PRIOR_SOURCE_EVIDENCE_VERSION = 'storylines-phase1a-prior-source-context/1.0.0';
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const MAX_PRIOR_SOURCE_BUNDLES = 8;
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
    return buildBackgroundSection({ document, canonicalBytes, rawBytes,
      locatorVersion: value.ordered_section.structural_provenance?.locator_version });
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

function readExactFile(file, errorCode) {
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail(errorCode); }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_BUNDLE_BYTES) {
    fail(errorCode);
  }
  const descriptor = fs.openSync(file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino
      || opened.size !== stat.size) fail(errorCode);
    const bytes = fs.readFileSync(descriptor);
    const completed = fs.fstatSync(descriptor);
    if (!completed.isFile() || completed.dev !== opened.dev || completed.ino !== opened.ino
      || completed.size !== opened.size || bytes.length !== opened.size) fail(errorCode);
    return bytes;
  } finally {
    fs.closeSync(descriptor);
  }
}

function combinedBody(value) {
  return Object.fromEntries(['schema', 'transaction_identity', 'transaction_id',
    'admission_set_id', 'primary_source_bundle', 'prior_source_bundles',
    'prior_source_evidence'].map(field => [field, clone(value[field])]));
}

function parseCombinedDescriptor(directory) {
  const file = path.join(directory, COMBINED_BUNDLE_FILENAME);
  let value;
  try { value = JSON.parse(readExactFile(file, 'COMBINED_SOURCE_BUNDLE_FILE_INVALID')); }
  catch (error) {
    if (error.message === 'COMBINED_SOURCE_BUNDLE_FILE_INVALID') throw error;
    fail('COMBINED_SOURCE_BUNDLE_JSON_INVALID');
  }
  if (!exactKeys(value, ['combined_source_bundle_id', ...Object.keys(combinedBody(value))])
    || value.schema !== COMBINED_BUNDLE_SCHEMA
    || value.combined_source_bundle_id !== contentId('combined-local-source-bundle', combinedBody(value))) {
    fail('COMBINED_SOURCE_BUNDLE_IDENTITY_INVALID');
  }
  assertId(value.transaction_id, 'COMBINED_SOURCE_TRANSACTION_ID_INVALID');
  assertId(value.admission_set_id, 'COMBINED_SOURCE_ADMISSION_ID_INVALID');
  const identity = value.transaction_identity;
  if (!exactKeys(identity, ['target_identity', 'transaction_anchor', 'announced_transaction_ordinal'])
    || typeof identity.target_identity !== 'string' || !identity.target_identity
    || !exactKeys(identity.transaction_anchor,
      ['issuer_cik', 'accession_number', 'document_role'])
    || Object.values(identity.transaction_anchor).some(field => typeof field !== 'string' || !field)
    || !Number.isSafeInteger(identity.announced_transaction_ordinal)
    || identity.announced_transaction_ordinal < 0) {
    fail('COMBINED_SOURCE_TRANSACTION_IDENTITY_INVALID');
  }
  const bindings = [value.primary_source_bundle, ...(value.prior_source_bundles || [])];
  if (!exactKeys(value.primary_source_bundle, ['bundle_id', 'relative_path'])
    || !Array.isArray(value.prior_source_bundles) || value.prior_source_bundles.length < 1
    || value.prior_source_bundles.length > MAX_PRIOR_SOURCE_BUNDLES
    || bindings.some(binding => !exactKeys(binding, ['bundle_id', 'relative_path'])
      || !/^local-source-bundle:[a-f0-9]{64}$/.test(binding.bundle_id || '')
      || typeof binding.relative_path !== 'string'
      || path.posix.basename(binding.relative_path) !== BUNDLE_FILENAME
      || path.isAbsolute(binding.relative_path) || binding.relative_path.includes('\\')
      || binding.relative_path.split('/').some(part => !part || part === '.' || part === '..'))
    || new Set(bindings.map(binding => binding.bundle_id)).size !== bindings.length
    || new Set(bindings.map(binding => binding.relative_path)).size !== bindings.length
    || value.primary_source_bundle.relative_path !== BUNDLE_FILENAME) {
    fail('COMBINED_SOURCE_BUNDLE_BINDING_INVALID');
  }
  const prior = value.prior_source_evidence;
  if (!exactKeys(prior, ['version', 'sources'])
    || prior.version !== PRIOR_SOURCE_EVIDENCE_VERSION
    || !Array.isArray(prior.sources) || prior.sources.length < 1
    || prior.sources.length > MAX_PRIOR_SOURCE_BUNDLES
    || prior.sources.some(source => !exactKeys(source, ['transaction_id', 'admission_set_id',
      'document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'])
      || source.transaction_id !== value.transaction_id
      || source.admission_set_id !== value.admission_set_id
      || !/^[a-f0-9]{64}$/.test(source.document_id || '')
      || !/^source-unit:[a-f0-9]{64}$/.test(source.source_unit_id || '')
      || !Number.isSafeInteger(source.start_byte) || !Number.isSafeInteger(source.end_byte)
      || source.start_byte < 0 || source.end_byte <= source.start_byte
      || !/^[a-f0-9]{64}$/.test(source.text_sha256 || ''))
    || new Set(prior.sources.map(source => source.source_unit_id)).size !== prior.sources.length) {
    fail('COMBINED_SOURCE_PRIOR_EVIDENCE_INVALID');
  }
  return deepFreeze(clone(value));
}

function boundBundleDirectory(root, relativePath) {
  const absolute = path.resolve(root, relativePath);
  const parent = path.dirname(absolute);
  let canonicalParent;
  try { canonicalParent = fs.realpathSync(parent); } catch {
    fail('COMBINED_SOURCE_BUNDLE_PATH_INVALID');
  }
  if (canonicalParent !== parent || (parent !== root && !parent.startsWith(`${root}${path.sep}`))) {
    fail('COMBINED_SOURCE_BUNDLE_PATH_INVALID');
  }
  return parent;
}

function loadCombinedLocalSourceDescriptor({ directory } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || fs.realpathSync(directory) !== directory) fail('COMBINED_SOURCE_BUNDLE_DIRECTORY_INVALID');
  const combinedSourceBundle = parseCombinedDescriptor(directory);
  const bindings = [combinedSourceBundle.primary_source_bundle,
    ...combinedSourceBundle.prior_source_bundles];
  const loadedById = new Map(bindings.map(binding => {
    const loaded = loadLocalSourceBundle({ directory:
      boundBundleDirectory(directory, binding.relative_path) });
    if (loaded.bundle.bundle_id !== binding.bundle_id
      || loaded.bundle.transaction_id !== combinedSourceBundle.transaction_id) {
      fail('COMBINED_SOURCE_BUNDLE_BINDING_MISMATCH');
    }
    return [binding.bundle_id, loaded];
  }));
  const primary = loadedById.get(combinedSourceBundle.primary_source_bundle.bundle_id);
  const prior = combinedSourceBundle.prior_source_bundles
    .map(binding => loadedById.get(binding.bundle_id));
  const transactionPayload = { schema: 'PUBLIC_MA_DEAL/V1', payload: {
    target_cik: combinedSourceBundle.transaction_identity.target_identity,
    transaction_anchor: clone(combinedSourceBundle.transaction_identity.transaction_anchor),
    announced_transaction_ordinal:
      combinedSourceBundle.transaction_identity.announced_transaction_ordinal
  } };
  const expectedTransactionId = crypto.createHash('sha256')
    .update(canonicalJson(transactionPayload)).digest('hex');
  const packageDocuments = [primary, ...prior].map(loaded => loaded.bundle.package_document);
  const componentVersions = new Set(packageDocuments.map(document => document.component_version));
  const componentDigests = new Set(packageDocuments.map(document => document.component_digest));
  const orderedDocuments = [...packageDocuments]
    .sort((left, right) => canonicalJson(left.sec_identity).localeCompare(
      canonicalJson(right.sec_identity)));
  const expectedAdmissionId = componentVersions.size === 1 && componentDigests.size === 1
    ? sharedContentId('SHARED_SOURCE_ADMISSION_SET/V1', {
      schema_version: 'SHARED_SOURCE_ADMISSION_SET/V1',
      transaction_id: combinedSourceBundle.transaction_id,
      document_ids: orderedDocuments.map(document => document.document_id),
      component_version: packageDocuments[0].component_version,
      component_digest: packageDocuments[0].component_digest
    }) : null;
  if (combinedSourceBundle.transaction_id !== expectedTransactionId) {
    fail('COMBINED_SOURCE_TRANSACTION_IDENTITY_MISMATCH');
  }
  if (combinedSourceBundle.admission_set_id !== expectedAdmissionId) {
    fail('COMBINED_SOURCE_ADMISSION_ID_MISMATCH');
  }
  const priorDocumentIds = new Set(prior.map(loaded => loaded.document.document_id));
  const projectedSources = combinedSourceBundle.prior_source_evidence.sources.map(source => {
    const loaded = prior.find(candidate => candidate.document.document_id === source.document_id);
    const unit = loaded?.bundle.source_units.find(candidate =>
      candidate.source_unit_id === source.source_unit_id);
    const expected = unit && Object.fromEntries(['document_id', 'source_unit_id', 'start_byte',
      'end_byte', 'text_sha256'].map(field => [field, unit[field]]));
    const supplied = Object.fromEntries(Object.keys(expected || {}).map(field => [field, source[field]]));
    if (!unit || JSON.stringify(expected) !== JSON.stringify(supplied)) {
      fail('COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH');
    }
    const evidenceBody = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
      start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
      quotation_sha256: unit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
    return { transaction_id: source.transaction_id, admission_set_id: source.admission_set_id,
      evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody } };
  });
  if (prior.some(loaded => !projectedSources.some(source =>
    source.evidence.document_id === loaded.document.document_id))) {
    fail('COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH');
  }
  return Object.freeze({ combinedSourceBundle, bundle: primary.bundle,
    document: primary.document, priorSourceEvidence: combinedSourceBundle.prior_source_evidence,
    projectedPriorSourceEvidence: deepFreeze({ version: PRIOR_SOURCE_EVIDENCE_VERSION,
      sources: projectedSources }),
    readRawBytes: primary.readRawBytes, readCanonicalBytes: primary.readCanonicalBytes,
    sourceBundles: Object.freeze([primary, ...prior]) });
}

async function loadCombinedLocalSourceBundle({ directory } = {}) {
  const described = loadCombinedLocalSourceDescriptor({ directory });
  const { combinedSourceBundle, bundle, document, sourceBundles } = described;
  const primary = sourceBundles[0];
  const prior = sourceBundles.slice(1);
  const documents = [primary, ...prior].map(loaded => loaded.bundle.package_document);
  const documentsByUrl = new Map(documents.map(document => [document.requested_url, document]));
  if (documentsByUrl.size !== documents.length) fail('COMBINED_SOURCE_DOCUMENT_DUPLICATE');
  let activeDocument = null;
  const sourceCore = createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    clock: () => {
      if (!activeDocument) fail('COMBINED_SOURCE_OFFLINE_REPLAY_INVALID');
      return new Date(activeDocument.response_metadata.retrieved_at);
    },
    transport: async url => {
      activeDocument = documentsByUrl.get(url);
      if (!activeDocument) fail('COMBINED_SOURCE_OFFLINE_REPLAY_INVALID');
      return new Response(Buffer.from(activeDocument.exact_response_bytes_base64, 'base64'), {
        status: activeDocument.response_metadata.status,
        headers: activeDocument.response_metadata.headers
      });
    }
  });
  const transactionId = await sourceCore.registerTransaction(
    clone(combinedSourceBundle.transaction_identity));
  if (transactionId !== combinedSourceBundle.transaction_id) {
    fail('COMBINED_SOURCE_TRANSACTION_IDENTITY_MISMATCH');
  }
  const admissionSetId = await sourceCore.admitDealSources({
    transaction_id: transactionId,
    sources: documents.map(document => ({ sec_url: document.requested_url,
      source_role: document.sec_identity.source_role }))
  });
  if (admissionSetId !== combinedSourceBundle.admission_set_id) {
    fail('COMBINED_SOURCE_ADMISSION_ID_MISMATCH');
  }
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const priorDocumentIds = new Set(prior.map(loaded => loaded.document.document_id));
  const evidenceByDocument = new Map();
  for (const source of combinedSourceBundle.prior_source_evidence.sources) {
    if (!priorDocumentIds.has(source.document_id)) fail('COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH');
    const loaded = prior.find(candidate => candidate.document.document_id === source.document_id);
    const unit = loaded.bundle.source_units.find(candidate => candidate.source_unit_id === source.source_unit_id);
    const expected = unit && Object.fromEntries(['document_id', 'source_unit_id', 'start_byte',
      'end_byte', 'text_sha256'].map(field => [field, unit[field]]));
    const supplied = Object.fromEntries(Object.keys(expected || {}).map(field => [field, source[field]]));
    if (!unit || JSON.stringify(expected) !== JSON.stringify(supplied)) {
      fail('COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH');
    }
    const rows = evidenceByDocument.get(source.document_id) || [];
    rows.push(unit);
    evidenceByDocument.set(source.document_id, rows);
  }
  if (prior.some(loaded => !evidenceByDocument.has(loaded.document.document_id))) {
    fail('COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH');
  }
  const primaryPosition = admission.documents.findIndex(document =>
    document.document_id === primary.document.document_id);
  if (primaryPosition < 1 || admission.documents.slice(primaryPosition + 1)
    .some(document => priorDocumentIds.has(document.document_id))) {
    fail('COMBINED_SOURCE_PRIOR_ORDER_INVALID');
  }
  const unitRows = admission.documents.flatMap(document => {
    if (document.document_id === primary.document.document_id) return primary.bundle.source_units;
    const loaded = prior.find(candidate => candidate.document.document_id === document.document_id);
    const wanted = new Set((evidenceByDocument.get(document.document_id) || [])
      .map(unit => unit.source_unit_id));
    return loaded.bundle.source_units.filter(unit => wanted.has(unit.source_unit_id));
  });
  sourceCore.attachSourceUnits(admissionSetId, unitRows);
  return Object.freeze({
    ...described,
    sourceCore,
    bundle,
    document
  });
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
  COMBINED_BUNDLE_FILENAME,
  COMBINED_BUNDLE_SCHEMA,
  createLocalSourceBundle,
  createVerifiedLocalSourceBundleReader,
  loadCombinedLocalSourceDescriptor,
  loadCombinedLocalSourceBundle,
  loadLocalSourceBundle,
  saveLocalSourceBundle
};
