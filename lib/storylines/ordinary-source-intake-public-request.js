'use strict';

const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ARCHIVE_PATH = /^\/Archives\/edgar\/data\/\d{1,10}\/\d{18}\/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;
const SELECTION_REVISION = /^ordinary-source-selection-revision:[a-f0-9]{64}$/;

function fail(code) { throw new Error(`ORDINARY_SOURCE_INTAKE_${code}`); }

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
  const legacy = exactKeys(request, ['source_selection_key', 'source_url', 'request_nonce']);
  const revised = exactKeys(request,
    ['source_selection_key', 'source_url', 'request_nonce', 'selection_revision']);
  if ((!legacy && !revised)
    || typeof request.source_selection_key !== 'string'
    || !SAFE_NAME.test(request.source_selection_key)
    || typeof request.request_nonce !== 'string' || !UUID.test(request.request_nonce)
    || (revised && (typeof request.selection_revision !== 'string'
      || !SELECTION_REVISION.test(request.selection_revision)))) {
    fail('REQUEST_INVALID');
  }
  validateUrl(request.source_url);
  return request;
}

module.exports = { assertOrdinarySourceIntakePublicRequest: validatePublic };
