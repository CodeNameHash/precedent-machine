'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { createHash } = require('node:crypto');
const { types } = require('node:util');
const sessions = new AsyncLocalStorage();
const MAX_BYTES = 64 * 1024 * 1024;

function safeData(value, ancestors = new Set()) {
  if (value === null || value === undefined) return true;
  if (['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || types.isProxy(value) || ancestors.has(value)) return false;
  if (Buffer.isBuffer(value)) return Object.getPrototypeOf(value) === Buffer.prototype
    && Reflect.ownKeys(value).every(key => typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)
      && Number(key) < value.length);
  const array = Array.isArray(value);
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) return false;
  const keys = Reflect.ownKeys(value);
  if (array && (keys.length !== value.length + 1
    || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)))) return false;
  ancestors.add(value);
  try {
    return keys.every(key => {
      if (array && key === 'length') return true;
      if (typeof key !== 'string' || key === 'toJSON') return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor.enumerable && Object.hasOwn(descriptor, 'value') && safeData(descriptor.value, ancestors);
    });
  } finally { ancestors.delete(value); }
}

// Proof verification depends on saved field values, not in-memory reference sharing.
function typedData(value) {
  if (value === null) return ['null'];
  if (value === undefined) return ['undefined'];
  if (typeof value === 'number') return ['number', Object.is(value, -0) ? '-0' : String(value)];
  if (typeof value === 'string' || typeof value === 'boolean') return [typeof value, value];
  if (Buffer.isBuffer(value)) return ['buffer', value.toString('base64')];
  if (Array.isArray(value)) return ['array', value.map(typedData)];
  return ['object', Object.keys(value).map(key => [key, typedData(value[key])])];
}

function encode(input) {
  try {
    if (!safeData(input)) return null;
    const bytes = Buffer.from(JSON.stringify(typedData(input)));
    return bytes.length <= MAX_BYTES ? bytes : null;
  } catch { return null; }
}

function verifyInCandidateProofSession(input, verify) {
  const session = sessions.getStore();
  if (!session?.active) return verify(input);
  const bytes = encode(input);
  if (!bytes) return verify(input);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const previous = session.entry;
  if (previous?.verify === verify && previous.hash === hash && previous.bytes.equals(bytes)) {
    return structuredClone(previous.result);
  }
  const result = verify(input);
  const after = encode(input);
  if (after?.equals(bytes) && session.active) {
    session.entry = { verify, hash, bytes, result: structuredClone(result) };
  }
  return result;
}

async function withCandidateProofVerificationSession(work) {
  const session = { active: true, entry: null };
  try { return await sessions.run(session, work); }
  finally { session.active = false; session.entry = null; }
}

module.exports = { withCandidateProofVerificationSession, verifyInCandidateProofSession };
