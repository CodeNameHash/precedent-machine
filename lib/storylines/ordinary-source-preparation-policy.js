'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { RELEASED_SHARED_SOURCE_CORE } = require('./released-shared-source-core');
const { resolveOrdinarySourceStructuralProfile,
  resolveOrdinarySourceStructuralProfileVersion }
  = require('./ordinary-source-structural-profile');

const POLICY_ID = 'ordinary-source-preparation';
const POLICY_VERSION = '1.0.0';
const POLICY_SCHEMA = 'storylines-ordinary-source-preparation-policy/1.0.0';
const SELECTED_STRUCTURAL_PROFILE_VERSION = '1.2.0';

function failure(code) {
  return new Error(`ORDINARY_SOURCE_PREPARATION_POLICY_${code}`);
}

function clone(value) {
  return structuredClone(value);
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function exactIdentity(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === 3
    && ['policy_id', 'version', 'digest'].every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    })
    && typeof value.policy_id === 'string'
    && /^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(value.policy_id)
    && typeof value.version === 'string'
    && /^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(value.version)
    && typeof value.digest === 'string' && /^[a-f0-9]{64}$/.test(value.digest);
}

function createOrdinarySourcePreparationPolicy() {
  const body = {
    schema: POLICY_SCHEMA,
    policy_id: POLICY_ID,
    version: POLICY_VERSION,
    implemented_source_selection: {
      selected_structural_profile_version: SELECTED_STRUCTURAL_PROFILE_VERSION,
      unknown_source_fallback: 'GUARDED_BACKGROUND_SECTION',
      recognised_source_verification_mismatch: 'REFUSE',
      selected_profile_unavailable: 'REFUSE'
    },
    source_ownership: { released_shared_source_core: clone(RELEASED_SHARED_SOURCE_CORE) },
    exact_byte_requirements: {
      exact_response_bytes: 'REQUIRED',
      canonical_utf8_bytes: 'REQUIRED',
      canonical_source_map: 'REQUIRED'
    },
    coverage_claim: 'NONE'
  };
  return freeze({ ...body, identity: { policy_id: POLICY_ID, version: POLICY_VERSION,
    digest: contentId('ordinary-source-preparation-policy', body).split(':')[1] } });
}

const ORDINARY_SOURCE_PREPARATION_POLICY = createOrdinarySourcePreparationPolicy();

function decision(kind, selectionProfile = null) {
  return freeze({ kind, selection_profile: selectionProfile === null
    ? null : clone(selectionProfile) });
}

function resolveOrdinarySourcePreparation({ package_document: packageDocument,
  source_policy: sourcePolicy } = {}) {
  if (!exactIdentity(sourcePolicy)) throw failure('IDENTITY_INVALID');
  const identity = clone(sourcePolicy);
  if (identity.policy_id !== POLICY_ID) {
    if (identity.digest === ORDINARY_SOURCE_PREPARATION_POLICY.identity.digest) {
      throw failure('IDENTITY_UNSUPPORTED');
    }
    try {
      return decision('STRUCTURAL_PROFILE',
        resolveOrdinarySourceStructuralProfile(packageDocument));
    } catch (error) {
      if (error?.message === 'STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE') {
        return decision('GUARDED_BACKGROUND_SECTION');
      }
      throw error;
    }
  }
  if (!isDeepStrictEqual(identity, ORDINARY_SOURCE_PREPARATION_POLICY.identity)) {
    throw failure('IDENTITY_UNSUPPORTED');
  }
  try {
    return decision('STRUCTURAL_PROFILE', resolveOrdinarySourceStructuralProfileVersion(
      packageDocument, SELECTED_STRUCTURAL_PROFILE_VERSION));
  } catch (error) {
    if (error?.message === 'STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE') {
      return decision('GUARDED_BACKGROUND_SECTION');
    }
    if (error?.message === 'STRUCTURAL_RANGE_PROFILE_VERSION_NOT_AVAILABLE') {
      throw failure('SELECTED_PROFILE_UNAVAILABLE');
    }
    if (error?.message === 'STRUCTURAL_RANGE_PROFILE_SOURCE_VERIFICATION_FAILED') {
      throw failure('SOURCE_VERIFICATION_FAILED');
    }
    throw error;
  }
}

module.exports = { ORDINARY_SOURCE_PREPARATION_POLICY,
  createOrdinarySourcePreparationPolicy, resolveOrdinarySourcePreparation };
