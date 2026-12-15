const REQUIRED_METHODS = Object.freeze([
  'registerTransaction',
  'admitDealSources',
  'getAdmissionSet',
  'readCanonicalBytes'
]);

const ADMITTED_SOURCE_PROVENANCE_FIELDS = Object.freeze([
  'requested_sec_url',
  'validated_final_url',
  'retrieval_headers',
  'retrieved_at',
  'raw_sha256',
  'canonical_sha256',
  'canonical_byte_derivation',
  'source_map',
  'canonicalisation_profile_version'
]);

function assertSha256(value, field) {
  if (!/^[0-9a-f]{64}$/.test(value || '')) {
    throw new Error(`ADMISSION_PROVENANCE_INVALID_FIELD:${field}`);
  }
}

function assertHttpsUrl(value, field) {
  try {
    if (new URL(value).protocol !== 'https:') throw new Error();
  } catch {
    throw new Error(`ADMISSION_PROVENANCE_INVALID_FIELD:${field}`);
  }
}

function assertAdmittedSourceProvenance(admitted, sourceCore) {
  for (const field of ADMITTED_SOURCE_PROVENANCE_FIELDS) {
    if (admitted?.[field] == null || admitted[field] === '') {
      throw new Error(`ADMISSION_PROVENANCE_MISSING_FIELD:${field}`);
    }
  }

  assertHttpsUrl(admitted.requested_sec_url, 'requested_sec_url');
  assertHttpsUrl(admitted.validated_final_url, 'validated_final_url');
  if (
    typeof admitted.retrieval_headers !== 'object'
    || Array.isArray(admitted.retrieval_headers)
    || Object.keys(admitted.retrieval_headers).length === 0
  ) {
    throw new Error('ADMISSION_PROVENANCE_INVALID_FIELD:retrieval_headers');
  }
  if (typeof admitted.retrieved_at !== 'string' || !Number.isFinite(Date.parse(admitted.retrieved_at))) {
    throw new Error('ADMISSION_PROVENANCE_INVALID_FIELD:retrieved_at');
  }
  assertSha256(admitted.raw_sha256, 'raw_sha256');
  assertSha256(admitted.canonical_sha256, 'canonical_sha256');
  const derivation = admitted.canonical_byte_derivation;
  if (
    (typeof derivation !== 'string' || derivation.length === 0)
    && (
      !derivation
      || typeof derivation !== 'object'
      || Array.isArray(derivation)
      || Object.keys(derivation).length === 0
    )
  ) {
    throw new Error('ADMISSION_PROVENANCE_INVALID_FIELD:canonical_byte_derivation');
  }
  if (
    typeof admitted.source_map !== 'object'
    || (
      Array.isArray(admitted.source_map)
        ? admitted.source_map.length === 0
        : Object.keys(admitted.source_map).length === 0
    )
  ) {
    throw new Error('ADMISSION_PROVENANCE_INVALID_FIELD:source_map');
  }
  if (admitted.canonicalisation_profile_version !== sourceCore.canonicalisationProfileVersion) {
    throw new Error('ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH');
  }
  if (
    typeof derivation === 'object'
    && (
      derivation.profile_version !== sourceCore.canonicalisationProfileVersion
      || (
        sourceCore.canonicalisationProfileDigest
        && derivation.profile_digest !== sourceCore.canonicalisationProfileDigest
      )
      || (
        sourceCore.canonicalisationConfigDigest
        && derivation.profile_config_digest !== sourceCore.canonicalisationConfigDigest
      )
    )
  ) {
    throw new Error('ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH');
  }
}

function unavailableSharedSourceCore(reason = 'NO_RELEASED_SHARED_SOURCE_CORE') {
  return Object.freeze({
    state: 'UNAVAILABLE',
    reason,
    componentVersion: null,
    componentCodeDigest: null,
    canonicalisationProfileVersion: null
  });
}

function bindSharedSourceCore(component) {
  if (!component) return unavailableSharedSourceCore();
  for (const method of REQUIRED_METHODS) {
    if (typeof component[method] !== 'function') {
      throw new TypeError(`Shared Source Core is missing ${method}()`);
    }
  }
  if (typeof component.componentVersion !== 'string' || !component.componentVersion) {
    throw new TypeError('Shared Source Core is missing componentVersion');
  }
  if (!/^[0-9a-f]{64}$/.test(component.componentCodeDigest || '')) {
    throw new TypeError('Shared Source Core componentCodeDigest must be a SHA-256 digest');
  }
  if (typeof component.canonicalisationProfileVersion !== 'string' || !component.canonicalisationProfileVersion) {
    throw new TypeError('Shared Source Core is missing canonicalisationProfileVersion');
  }
  return Object.freeze({ ...component, state: 'READY' });
}

module.exports = {
  ADMITTED_SOURCE_PROVENANCE_FIELDS,
  REQUIRED_METHODS,
  assertAdmittedSourceProvenance,
  bindSharedSourceCore,
  unavailableSharedSourceCore
};
