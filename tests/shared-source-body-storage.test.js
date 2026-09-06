'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { SHARED_SOURCE_BODY_BUCKET, MAX_SHARED_SOURCE_BODY_BYTES,
  createSupabaseSharedSourceBodyStorage }
  = require('../lib/server/shared-source-body-storage');

const env = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-preview-key' };
const bytes = Buffer.from('{"canonical":"source"}');
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const key = `objects/${sha256}.json`;

function fixture(overrides = {}) {
  const files = new Map();
  const calls = { getBucket: 0, download: 0, upload: 0 };
  const bucket = {
    async download(name) {
      calls.download += 1;
      if (overrides.download) return overrides.download(name, files);
      return files.has(name) ? { data: new Blob([files.get(name)]), error: null }
        : { data: null, error: { code: 'NoSuchKey', statusCode: '404' } };
    },
    async upload(name, value, options) {
      calls.upload += 1;
      assert.deepEqual(options,
        { upsert: false, contentType: 'application/json', cacheControl: '0' });
      if (overrides.upload) return overrides.upload(name, value, files);
      if (files.has(name)) return { data: null, error: { code: 'Duplicate' } };
      files.set(name, Buffer.from(value));
      return { data: { path: name }, error: null };
    }
  };
  const client = { storage: {
    async getBucket(name) {
      calls.getBucket += 1;
      assert.equal(name, SHARED_SOURCE_BODY_BUCKET);
      return overrides.bucket || { data: { id: name, name, public: false,
        file_size_limit: MAX_SHARED_SOURCE_BODY_BYTES }, error: null };
    },
    from(name) { assert.equal(name, SHARED_SOURCE_BODY_BUCKET); return bucket; }
  } };
  return { files, calls, store: createSupabaseSharedSourceBodyStorage({ env,
    clientFactory(url, credential, options) {
      assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
      assert.equal(credential, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
      assert.deepEqual(options, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });
      return client;
    } }) };
}

test('shared source body saves exact bytes once and reads them with verified identity', async () => {
  const f = fixture();
  assert.equal(await f.store.read({ key }), null);
  assert.deepEqual(await f.store.put({ key, bytes }), { key, sha256, byte_length: bytes.length });
  assert.deepEqual(await f.store.read({ key, sha256, byteLength: bytes.length }), bytes);
  await f.store.put({ key, bytes });
  assert.equal(f.calls.upload, 1);
});

test('shared source body preserves a saved object after a lost upload reply', async () => {
  const f = fixture({ upload(name, value, files) {
    files.set(name, Buffer.from(value)); throw new Error('transport-secret');
  } });
  await f.store.put({ key, bytes });
  assert.equal(f.calls.upload, 1);
  assert.equal(f.calls.download, 2);
});

test('shared source body accepts a concurrent exact write and refuses a conflict', async () => {
  for (const same of [true, false]) {
    const f = fixture({ upload(name, value, files) {
      files.set(name, same ? Buffer.from(value) : Buffer.from('changed'));
      return { data: null, error: { code: 'Duplicate' } };
    } });
    if (same) await f.store.put({ key, bytes });
    else await assert.rejects(f.store.put({ key, bytes }), /BYTES_INVALID|DIGEST_MISMATCH/);
    assert.equal(f.calls.upload, 1);
  }
});

test('shared source body permits only its content-addressed object key', async () => {
  const f = fixture();
  for (const invalid of ['../secret', `jobs/${sha256}/1.json`, `objects/${sha256}.json/x`,
    `objects/${'A'.repeat(64)}.json`, null, [key]]) {
    await assert.rejects(f.store.read({ key: invalid }), /KEY_INVALID/);
  }
  await assert.rejects(f.store.put({ key, bytes: Buffer.from('different') }), /DIGEST_MISMATCH/);
  assert.equal(f.calls.getBucket, 0);
});

test('shared source body refuses public, wrong-limit and malformed bucket responses', async () => {
  for (const bucket of [
    { data: { id: SHARED_SOURCE_BODY_BUCKET, name: SHARED_SOURCE_BODY_BUCKET,
      public: true, file_size_limit: MAX_SHARED_SOURCE_BODY_BYTES }, error: null },
    { data: { id: SHARED_SOURCE_BODY_BUCKET, name: SHARED_SOURCE_BODY_BUCKET,
      public: false, file_size_limit: MAX_SHARED_SOURCE_BODY_BYTES - 1 }, error: null },
    { data: null, error: { message: 'secret' } },
    { data: null }
  ]) {
    const f = fixture({ bucket });
    await assert.rejects(f.store.read({ key }), /BUCKET/);
    assert.equal(f.calls.download, 0);
  }
});

test('shared source body refuses malformed reads, wrong hashes and bounded oversize data', async () => {
  for (const result of [undefined, {}, { data: null, error: null },
    { data: new Blob([bytes]), error: { code: 'AccessDenied', message: 'secret' } }]) {
    const f = fixture({ download: () => result });
    await assert.rejects(f.store.read({ key }), error => /SHARED_SOURCE_BODY_STORAGE/.test(error.message)
      && !error.message.includes('secret'));
  }
  const f = fixture();
  f.files.set(key, Buffer.from('x'.repeat(bytes.length)));
  await assert.rejects(f.store.read({ key }), /DIGEST_MISMATCH/);
  f.files.set(key, bytes);
  await assert.rejects(f.store.read({ key, maxBytes: bytes.length - 1 }), /BYTES_INVALID/);
  await assert.rejects(f.store.read({ key, maxBytes: MAX_SHARED_SOURCE_BODY_BYTES + 1 }),
    /EXPECTED_BYTES_INVALID/);
});

test('shared source body keeps the existing Preview-only configuration guard', () => {
  for (const changed of [{ VERCEL_ENV: 'production' },
    { STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ngbhshfsnghfwsoemshf.supabase.co' }]) {
    assert.throws(() => createSupabaseSharedSourceBodyStorage({ env: { ...env, ...changed },
      clientFactory() { assert.fail('client must not be constructed'); } }),
    /PRODUCTION_FORBIDDEN|PROJECT_REF_INVALID/);
  }
});
