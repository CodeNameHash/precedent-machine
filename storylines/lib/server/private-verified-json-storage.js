'use strict';

const crypto = require('node:crypto');

const DIGEST = /^[a-f0-9]{64}$/;

function createPrivateVerifiedJsonStorage({ config, clientFactory, bucketName,
  bucketByteLimit, keyPolicy, failure } = {}) {
  if (typeof window !== 'undefined' || !config || typeof config.url !== 'string'
    || typeof config.serviceKey !== 'string' || typeof clientFactory !== 'function'
    || typeof bucketName !== 'string' || bucketName.length === 0
    || !Number.isSafeInteger(bucketByteLimit) || bucketByteLimit < 1
    || typeof keyPolicy !== 'function' || typeof failure !== 'function') {
    throw failure?.('CLIENT_REQUIRED') || new Error('PRIVATE_VERIFIED_JSON_STORAGE_INVALID');
  }
  function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
  function response(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result)
      || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
      || result.data === undefined || result.error === undefined) throw failure('RESPONSE_INVALID');
    return result;
  }
  function missingObject(error) {
    if (error?.code === 'NoSuchKey'
      && (error.status === 404 || error.statusCode === '404')) return true;
    if (error?.name !== 'StorageApiError' || error?.namespace !== 'storage') return false;
    return (error.status === 404 && error.statusCode === 'NoSuchKey')
      || ([400, 404].includes(error.status) && error.statusCode === '404'
        && error.message === 'Object not found');
  }
  function expectedRead({ key, sha256, byteLength, maxBytes }) {
    const policy = keyPolicy(key);
    const limit = maxBytes === undefined ? policy.limit : maxBytes;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > policy.limit
      || (sha256 !== undefined && (typeof sha256 !== 'string' || !DIGEST.test(sha256)))
      || (byteLength !== undefined && (!Number.isSafeInteger(byteLength)
        || byteLength < 1 || byteLength > limit))) throw failure('EXPECTED_BYTES_INVALID');
    if (policy.sha256 && sha256 !== undefined && sha256 !== policy.sha256) {
      throw failure('DIGEST_MISMATCH');
    }
    return { limit, sha256: sha256 || policy.sha256, byteLength };
  }
  const client = clientFactory(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  if (!client?.storage || typeof client.storage.getBucket !== 'function'
    || typeof client.storage.from !== 'function') throw failure('CLIENT_REQUIRED');
  const bucket = client.storage.from(bucketName);
  if (!bucket || typeof bucket.download !== 'function' || typeof bucket.upload !== 'function') {
    throw failure('CLIENT_REQUIRED');
  }
  async function assertPrivateBucket() {
    let result;
    try { result = response(await client.storage.getBucket(bucketName)); }
    catch { throw failure('BUCKET_UNAVAILABLE'); }
    if (result.error !== null) throw failure('BUCKET_UNAVAILABLE');
    if (result.data?.id !== bucketName || result.data?.name !== bucketName
      || result.data?.public !== false) {
      throw failure('PRIVATE_BUCKET_REQUIRED');
    }
    if (result.data.file_size_limit !== bucketByteLimit) throw failure('BUCKET_LIMIT_MISMATCH');
  }
  async function download(key, expected) {
    let result;
    try { result = response(await bucket.download(key)); }
    catch { throw failure('READ_FAILED'); }
    if (result.error !== null) {
      if (result.data === null && missingObject(result.error)) return null;
      throw failure('READ_FAILED');
    }
    const blob = result.data;
    if (!(blob instanceof Blob) || blob.size < 1 || blob.size > expected.limit
      || (expected.byteLength !== undefined && blob.size !== expected.byteLength)) {
      throw failure('BYTES_INVALID');
    }
    let bytes;
    try { bytes = Buffer.from(await blob.arrayBuffer()); }
    catch { throw failure('READ_FAILED'); }
    if (bytes.length !== blob.size || bytes.length > expected.limit
      || (expected.sha256 !== undefined && digest(bytes) !== expected.sha256)) {
      throw failure('DIGEST_MISMATCH');
    }
    return bytes;
  }
  return Object.freeze({
    async openVerifiedReadSession() {
      await assertPrivateBucket();
      return Object.freeze({ async read(input) {
        const expected = expectedRead(input || {});
        return download(input.key, expected);
      } });
    },
    async read(input) {
      const expected = expectedRead(input || {});
      await assertPrivateBucket();
      return download(input.key, expected);
    },
    async put({ key, bytes } = {}) {
      const policy = keyPolicy(key);
      if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > policy.limit) {
        throw failure('BYTES_INVALID');
      }
      const stableBytes = Buffer.from(bytes);
      const sha256 = digest(stableBytes);
      const expected = expectedRead({ key, sha256, byteLength: stableBytes.length });
      await assertPrivateBucket();
      const existing = await download(key, expected);
      if (existing !== null) return { key, sha256, byte_length: stableBytes.length };
      try {
        await bucket.upload(key, stableBytes, { upsert: false,
          contentType: 'application/json', cacheControl: '0' });
      } catch { /* Exact readback is the only success test. */ }
      const saved = await download(key, expected);
      if (saved === null) throw failure('UPLOAD_UNCONFIRMED');
      return { key, sha256, byte_length: stableBytes.length };
    }
  });
}

module.exports = { createPrivateVerifiedJsonStorage };
