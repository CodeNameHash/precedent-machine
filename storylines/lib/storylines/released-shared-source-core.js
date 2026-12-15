const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
  CANONICALISATION_PROFILE,
  COMPONENT_CODE_DIGEST,
  COMPONENT_VERSION,
  MemoryStore,
  createSharedSourceCore
} = require('@precedent-machine/shared-source-core');
const { bindSharedSourceCore } = require('./shared-source-core-adapter');

const RELEASED_SHARED_SOURCE_CORE = Object.freeze({
  package_name: '@precedent-machine/shared-source-core',
  package_version: '1.0.3',
  package_commit: '5f2ccafa277202b64231071783973135b9b0c894',
  component_version: 'SHARED_SEC_INGEST/V1.0.3',
  component_code_digest: '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4',
  canonicalisation_profile_version: 'SEC_HTML_CANONICAL_TEXT_CONVERSION/V2',
  canonicalisation_profile_digest: 'c6b6a93315fad0bc3e65be699c71e2fea4d98111ba701f72f19dfb96dfb5c85a',
  canonicalisation_config_digest: '5aa439406823ac17104228b41fcbf9f4fccbbe92623261b66147c2c680331055'
});
const OFFLINE_VERIFICATION_MODE = 'OFFLINE_INJECTED_TRANSPORT';
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
const MAX_SOURCE_MAP_BYTES = 64 * 1024 * 1024;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function contentId(domain, payload) {
  const domainBytes = Buffer.from(domain, 'utf8');
  return sha256(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'),
    Buffer.from(String(domainBytes.length), 'ascii'),
    Buffer.from(':', 'ascii'),
    domainBytes,
    Buffer.from('\0', 'utf8'),
    Buffer.from(canonicalJson(payload), 'utf8')
  ]));
}

function decodeBase64(value, maxBytes) {
  if (value.length > 4 * Math.ceil(maxBytes / 3)) {
    throw new Error('SHARED_SOURCE_DOCUMENT_CONTENT_TOO_LARGE');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length === 0 || bytes.length > maxBytes || bytes.toString('base64') !== value) {
    throw new Error('SHARED_SOURCE_DOCUMENT_BASE64_INVALID');
  }
  return bytes;
}

function assertReleasedPackage() {
  const actual = {
    component_version: COMPONENT_VERSION,
    component_code_digest: COMPONENT_CODE_DIGEST,
    canonicalisation_profile_version: CANONICALISATION_PROFILE?.version,
    canonicalisation_profile_digest: CANONICALISATION_PROFILE?.digest,
    canonicalisation_config_digest: CANONICALISATION_PROFILE?.config_digest
  };
  for (const [field, value] of Object.entries(actual)) {
    if (value !== RELEASED_SHARED_SOURCE_CORE[field]) {
      throw new Error(`SHARED_SOURCE_CORE_RELEASE_MISMATCH:${field}`);
    }
  }
}

function assertPackageDocument(document) {
  if (!document || typeof document !== 'object') throw new Error('SHARED_SOURCE_DOCUMENT_MISSING');
  const requiredStrings = [
    'document_id',
    'requested_url',
    'validated_final_url',
    'exact_response_bytes_base64',
    'raw_sha256',
    'canonical_utf8_base64',
    'canonical_sha256',
    'source_map_encoding',
    'canonical_to_raw_source_map_base64',
    'source_map_digest',
    'source_map_compressed_sha256',
    'component_version',
    'component_digest'
  ];
  for (const field of requiredStrings) {
    if (typeof document[field] !== 'string' || document[field].length === 0) {
      throw new Error(`SHARED_SOURCE_DOCUMENT_MISSING_FIELD:${field}`);
    }
  }
  if (!document.response_metadata || typeof document.response_metadata !== 'object') {
    throw new Error('SHARED_SOURCE_DOCUMENT_MISSING_FIELD:response_metadata');
  }
  if (!document.canonicalisation_profile || typeof document.canonicalisation_profile !== 'object') {
    throw new Error('SHARED_SOURCE_DOCUMENT_MISSING_FIELD:canonicalisation_profile');
  }
  if (!Number.isSafeInteger(document.canonical_byte_length) || document.canonical_byte_length < 1) {
    throw new Error('SHARED_SOURCE_DOCUMENT_MISSING_FIELD:canonical_byte_length');
  }
  if (!Number.isSafeInteger(document.raw_byte_length) || document.raw_byte_length < 1) {
    throw new Error('SHARED_SOURCE_DOCUMENT_LENGTH_INVALID');
  }
  const exactResponseBytes = decodeBase64(document.exact_response_bytes_base64, MAX_DOCUMENT_BYTES);
  const canonicalBytes = decodeBase64(document.canonical_utf8_base64, MAX_DOCUMENT_BYTES);
  const compressedSourceMap = decodeBase64(
    document.canonical_to_raw_source_map_base64, MAX_SOURCE_MAP_BYTES);
  let sourceMapBytes;
  let sourceMap;
  try {
    sourceMapBytes = zlib.inflateRawSync(compressedSourceMap,
      { maxOutputLength: MAX_SOURCE_MAP_BYTES });
    sourceMap = JSON.parse(sourceMapBytes.toString('utf8'));
  } catch (error) {
    if (error?.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new Error('SHARED_SOURCE_DOCUMENT_SOURCE_MAP_TOO_LARGE');
    }
    throw new Error('SHARED_SOURCE_DOCUMENT_SOURCE_MAP_INVALID');
  }
  if (
    sha256(exactResponseBytes) !== document.raw_sha256
    || exactResponseBytes.length !== document.raw_byte_length
    || sha256(canonicalBytes) !== document.canonical_sha256
    || canonicalBytes.length !== document.canonical_byte_length
    || sha256(compressedSourceMap) !== document.source_map_compressed_sha256
    || canonicalJson(sourceMap) !== sourceMapBytes.toString('utf8')
    || contentId('SEC_CANONICAL_TEXT_SOURCE_MAP/V2', sourceMap) !== document.source_map_digest
  ) {
    throw new Error('SHARED_SOURCE_DOCUMENT_CONTENT_MISMATCH');
  }
  if (
    document.component_version !== RELEASED_SHARED_SOURCE_CORE.component_version
    || document.component_digest !== RELEASED_SHARED_SOURCE_CORE.component_code_digest
    || document.canonicalisation_profile.version !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_version
    || document.canonicalisation_profile.digest !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_digest
    || document.canonicalisation_profile.config_digest !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_config_digest
  ) {
    throw new Error('SHARED_SOURCE_DOCUMENT_RELEASE_MISMATCH');
  }
}

function projectDocument(document) {
  assertPackageDocument(document);
  return {
    document_id: document.document_id,
    admitted_source_id: document.document_id,
    requested_sec_url: document.requested_url,
    validated_final_url: document.validated_final_url,
    retrieval_headers: clone(document.response_metadata.headers),
    retrieved_at: document.response_metadata.retrieved_at,
    raw_sha256: document.raw_sha256,
    canonical_sha256: document.canonical_sha256,
    canonical_byte_derivation: {
      profile_version: document.canonicalisation_profile.version,
      profile_digest: document.canonicalisation_profile.digest,
      profile_config_digest: document.canonicalisation_profile.config_digest,
      canonical_byte_length: document.canonical_byte_length
    },
    source_map: {
      encoding: document.source_map_encoding,
      compressed_base64: document.canonical_to_raw_source_map_base64,
      digest: document.source_map_digest,
      compressed_sha256: document.source_map_compressed_sha256
    },
    shared_component_version: document.component_version,
    component_code_digest: document.component_digest,
    canonicalisation_profile_version: document.canonicalisation_profile.version
  };
}

function createReleasedSharedSourceCore(options = {}) {
  assertReleasedPackage();
  if (options.verificationMode != null && options.verificationMode !== OFFLINE_VERIFICATION_MODE) {
    throw new Error('SHARED_SOURCE_CORE_VERIFICATION_MODE_INVALID');
  }
  const customStore = options.store;
  const requiredStoreMethods = ['getTransaction', 'getDocumentByLocator',
    'getLatestDocumentVersion', 'writeBatch', 'getDocument', 'getAdmission'];
  if (customStore !== undefined && (!customStore || typeof customStore !== 'object'
    || requiredStoreMethods.some(method => typeof customStore[method] !== 'function'))) {
    throw new Error('SHARED_SOURCE_CORE_STORE_INVALID');
  }
  const packageOptions = { ...options };
  delete packageOptions.verificationMode;
  packageOptions.store = customStore || new MemoryStore();
  const core = createSharedSourceCore(packageOptions);
  const sourceUnits = new Map();
  const admissions = new Map();
  const readStoredAdmission = customStore
    ? admissionSetId => customStore.getAdmission(admissionSetId)
    : async admissionSetId => core.store.admissions.get(admissionSetId) || null;
  const readStoredDocument = customStore
    ? documentId => customStore.getDocument(documentId)
    : async documentId => [...core.store.documents.values()]
      .find(candidate => candidate.document_id === documentId) || null;

  async function readAdmission(admissionSetId) {
    const admission = await readStoredAdmission(admissionSetId);
    if (!admission) throw new Error(`Unknown shared admission set ${admissionSetId}`);
    if (admission.admission_set_id !== admissionSetId) {
      throw new Error('SHARED_SOURCE_ADMISSION_ID_MISMATCH');
    }
    if (admission.schema_version !== 'SHARED_SOURCE_ADMISSION_SET/V1'
      || admission.component_version !== RELEASED_SHARED_SOURCE_CORE.component_version
      || admission.component_digest !== RELEASED_SHARED_SOURCE_CORE.component_code_digest) {
      throw new Error('SHARED_SOURCE_ADMISSION_RELEASE_MISMATCH');
    }
    if (!/^[a-f0-9]{64}$/.test(admission.transaction_id || '')
      || !Array.isArray(admission.document_ids) || admission.document_ids.length === 0
      || admission.document_ids.some(id => !/^[a-f0-9]{64}$/.test(id || ''))
      || new Set(admission.document_ids).size !== admission.document_ids.length) {
      throw new Error('SHARED_SOURCE_ADMISSION_INVALID');
    }
    const body = { schema_version: admission.schema_version,
      transaction_id: admission.transaction_id, document_ids: admission.document_ids,
      component_version: admission.component_version, component_digest: admission.component_digest };
    if (contentId('SHARED_SOURCE_ADMISSION_SET/V1', body) !== admissionSetId) {
      throw new Error('SHARED_SOURCE_ADMISSION_ID_MISMATCH');
    }
    return clone(admission);
  }

  async function readDocument(documentId, transactionId) {
    const document = await readStoredDocument(documentId);
    if (!document) throw new Error(`Missing shared document ${documentId}`);
    if (document.document_id !== documentId) {
      throw new Error('SHARED_SOURCE_DOCUMENT_ID_MISMATCH');
    }
    if (transactionId !== undefined && document.transaction_id !== transactionId) {
      throw new Error('SHARED_SOURCE_DOCUMENT_TRANSACTION_MISMATCH');
    }
    return document;
  }

  async function hydrateAdmission(admissionSetId) {
    const admission = await readAdmission(admissionSetId);
    const documents = await Promise.all(admission.document_ids.map(async documentId => {
      return projectDocument(await readDocument(documentId, admission.transaction_id));
    }));
    admissions.set(admissionSetId, admission);
    return { admission, documents };
  }

  function attachSourceUnits(admissionSetId, units) {
    const admission = admissions.get(admissionSetId);
    if (!admission) throw new Error(`Unknown shared admission set ${admissionSetId}`);
    if (!Array.isArray(units) || units.length === 0) throw new Error('SOURCE_UNITS_REQUIRED');
    const allowedDocumentIds = new Set(admission.document_ids);
    const unitIds = new Set();
    for (const unit of units) {
      if (!allowedDocumentIds.has(unit.document_id)) throw new Error('SOURCE_UNIT_DOCUMENT_NOT_ADMITTED');
      if (unitIds.has(unit.source_unit_id)) throw new Error('DUPLICATE_SOURCE_UNIT_ID');
      unitIds.add(unit.source_unit_id);
    }
    const next = clone(units);
    const prior = sourceUnits.get(admissionSetId);
    if (prior && JSON.stringify(prior) !== JSON.stringify(next)) {
      throw new Error('SOURCE_UNITS_IMMUTABLE');
    }
    sourceUnits.set(admissionSetId, next);
  }

  return bindSharedSourceCore({
    componentVersion: COMPONENT_VERSION,
    componentCodeDigest: COMPONENT_CODE_DIGEST,
    canonicalisationProfileVersion: CANONICALISATION_PROFILE.version,
    canonicalisationProfileDigest: CANONICALISATION_PROFILE.digest,
    canonicalisationConfigDigest: CANONICALISATION_PROFILE.config_digest,
    registerTransaction: core.registerTransaction,
    async admitDealSources(input) {
      const admissionSetId = await core.admitDealSources(input);
      await hydrateAdmission(admissionSetId);
      return admissionSetId;
    },
    attachSourceUnits,
    store: core.store,
    async getAdmissionSet(admissionSetId) {
      const { admission, documents } = await hydrateAdmission(admissionSetId);
      return {
        admission_set_id: admission.admission_set_id,
        transaction_id: admission.transaction_id,
        documents,
        source_units: clone(sourceUnits.get(admissionSetId) || []),
        source_gaps: []
      };
    },
    async readCanonicalBytes(admittedSourceId) {
      const document = await readDocument(admittedSourceId);
      assertPackageDocument(document);
      return Buffer.from(document.canonical_utf8_base64, 'base64');
    }
  });
}

module.exports = {
  OFFLINE_VERIFICATION_MODE,
  RELEASED_SHARED_SOURCE_CORE,
  assertReleasedPackage,
  createReleasedSharedSourceCore,
  projectDocument
};
