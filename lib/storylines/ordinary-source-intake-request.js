'use strict';

const { contentId } = require('./phase0-analysis');

const ORDINARY_SOURCE_INTAKE_REQUEST_SCHEMA = 'storylines-ordinary-source-intake-request/1.0.0';
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const CIK = /^\d{10}$/;
const ACCESSION = /^\d{10}-\d{2}-\d{6}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const DIGEST = /^[a-f0-9]{64}$/;
const ARCHIVE_PATH = /^\/Archives\/edgar\/data\/\d{1,10}\/\d{18}\/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;

function fail(code) {
  throw new Error(`ORDINARY_SOURCE_INTAKE_${code}`);
}

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value, keys) {
  if (!plainObject(value)) return false;
  const actual = Reflect.ownKeys(value);
  return actual.length === keys.length && keys.every(key => ownData(value, key));
}

function ownData(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function clone(value) {
  return structuredClone(value);
}

function validateUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048
    || /[\s\u0000-\u001f\u007f]/u.test(value)) fail('REQUEST_URL_INVALID');
  let parsed;
  try { parsed = new URL(value); } catch { fail('REQUEST_URL_INVALID'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.sec.gov'
    || parsed.username !== '' || parsed.password !== '' || parsed.port !== ''
    || parsed.search !== '' || parsed.hash !== '' || !ARCHIVE_PATH.test(parsed.pathname)
    || `https://www.sec.gov${parsed.pathname}` !== value) fail('REQUEST_URL_INVALID');
  return value;
}

function validatePublic(request) {
  if (!exactKeys(request, ['source_selection_key', 'source_url', 'request_nonce'])
    || typeof request.source_selection_key !== 'string'
    || !SAFE_NAME.test(request.source_selection_key)
    || typeof request.request_nonce !== 'string' || !UUID.test(request.request_nonce)) {
    fail('REQUEST_INVALID');
  }
  validateUrl(request.source_url);
  return request;
}

function validatePolicy(value) {
  return exactKeys(value, ['policy_id', 'version', 'digest'])
    && typeof value.policy_id === 'string' && SAFE_NAME.test(value.policy_id)
    && typeof value.version === 'string' && SAFE_NAME.test(value.version)
    && typeof value.digest === 'string' && DIGEST.test(value.digest);
}

function closedArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!ownData(value, index)) return false;
  }
  return true;
}

function validateBinding(binding) {
  if (!exactKeys(binding, ['transaction_input', 'source_role', 'expected_source_roles',
    'source_policy', 'execution_policy'])
    || !exactKeys(binding.transaction_input,
      ['target_identity', 'transaction_anchor', 'announced_transaction_ordinal'])
    || !exactKeys(binding.transaction_input.transaction_anchor,
      ['issuer_cik', 'accession_number', 'document_role'])
    || typeof binding.transaction_input.target_identity !== 'string'
    || !CIK.test(binding.transaction_input.target_identity)
    || typeof binding.transaction_input.transaction_anchor.issuer_cik !== 'string'
    || !CIK.test(binding.transaction_input.transaction_anchor.issuer_cik)
    || typeof binding.transaction_input.transaction_anchor.accession_number !== 'string'
    || !ACCESSION.test(binding.transaction_input.transaction_anchor.accession_number)
    || typeof binding.transaction_input.transaction_anchor.document_role !== 'string'
    || !ROLE.test(binding.transaction_input.transaction_anchor.document_role)
    || !Number.isSafeInteger(binding.transaction_input.announced_transaction_ordinal)
    || binding.transaction_input.announced_transaction_ordinal < 0
    || typeof binding.source_role !== 'string' || !ROLE.test(binding.source_role)
    || !closedArray(binding.expected_source_roles)
    || binding.expected_source_roles.length === 0 || binding.expected_source_roles.length > 100
    || binding.expected_source_roles.some(role => typeof role !== 'string' || !ROLE.test(role))
    || new Set(binding.expected_source_roles).size !== binding.expected_source_roles.length
    || !binding.expected_source_roles.includes(binding.source_role)
    || !validatePolicy(binding.source_policy) || !validatePolicy(binding.execution_policy)) {
    fail('BINDING_INVALID');
  }
  return binding;
}

function requestDigest(publicRequest, binding) {
  return contentId('ordinary-source-intake-request', {
    public: publicRequest,
    binding
  }).split(':')[1];
}

function assertOrdinarySourceIntakeRequest(value) {
  if (!exactKeys(value, ['schema', 'ordinary_source_intake_id', 'public', 'binding',
    'request_digest']) || value.schema !== ORDINARY_SOURCE_INTAKE_REQUEST_SCHEMA) {
    fail('RECORD_INVALID');
  }
  validatePublic(value.public);
  validateBinding(value.binding);
  const expectedId = contentId('ordinary-source-intake', {
    request_nonce: value.public.request_nonce
  });
  if (value.ordinary_source_intake_id !== expectedId) fail('ID_INVALID');
  if (typeof value.request_digest !== 'string' || !DIGEST.test(value.request_digest)
    || value.request_digest !== requestDigest(value.public, value.binding)) fail('DIGEST_INVALID');
  return value;
}

function createOrdinarySourceIntakeRequest({ request, catalogue } = {}) {
  validatePublic(request);
  if (!catalogue || typeof catalogue.resolve !== 'function') fail('CATALOGUE_REQUIRED');
  const publicRequest = clone(request);
  let selected;
  try { selected = catalogue.resolve(publicRequest.source_selection_key); }
  catch { fail('SELECTION_UNAVAILABLE'); }
  if (selected == null) fail('SELECTION_UNKNOWN');
  if (!plainObject(selected)) fail('BINDING_INVALID');
  validateBinding(selected);
  const binding = clone(selected);
  validateBinding(binding);
  const record = {
    schema: ORDINARY_SOURCE_INTAKE_REQUEST_SCHEMA,
    ordinary_source_intake_id: contentId('ordinary-source-intake', {
      request_nonce: publicRequest.request_nonce
    }),
    public: publicRequest,
    binding,
    request_digest: requestDigest(publicRequest, binding)
  };
  assertOrdinarySourceIntakeRequest(record);
  return deepFreeze(record);
}

module.exports = { ORDINARY_SOURCE_INTAKE_REQUEST_SCHEMA,
  assertOrdinarySourceIntakePublicRequest: validatePublic,
  assertOrdinarySourceIntakeRequest, createOrdinarySourceIntakeRequest };
