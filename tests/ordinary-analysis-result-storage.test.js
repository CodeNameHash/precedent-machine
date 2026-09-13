const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { RESULT_BUCKET, MAX_OBJECT_BYTES, MAX_RECEIPT_BYTES,
  createSupabaseOrdinaryAnalysisResultStorage }
  = require('../lib/server/ordinary-analysis-result-storage');

const env = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-preview-key' };
const bytes = Buffer.from('{"saved":"source"}');
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const key = `objects/${sha256}.json`;
const receiptKey = `jobs/${'b'.repeat(64)}/4.json`;

function fixture(overrides = {}) {
  const files = new Map();
  const calls = { getBucket: 0, download: 0, upload: 0 };
  const bucket = {
    async download(name) {
      calls.download++;
      if (overrides.download) return overrides.download(name, files);
      return files.has(name) ? { data: new Blob([files.get(name)]), error: null }
        : { data: null, error: { code: 'NoSuchKey', statusCode: '404' } };
    },
    async upload(name, value, options) {
      calls.upload++;
      assert.deepEqual(options, { upsert: false, contentType: 'application/json', cacheControl: '0' });
      if (overrides.upload) return overrides.upload(name, value, files);
      if (files.has(name)) return { data: null, error: { code: 'Duplicate' } };
      files.set(name, Buffer.from(value));
      return { data: { path: name }, error: null };
    }
  };
  const client = { storage: {
    async getBucket(name) {
      calls.getBucket++;
      assert.equal(name, RESULT_BUCKET);
      return (typeof overrides.bucket === 'function' ? overrides.bucket(name, calls)
        : overrides.bucket) || { data: { id: name, name, public: false,
        file_size_limit: MAX_OBJECT_BYTES }, error: null };
    },
    from(name) { assert.equal(name, RESULT_BUCKET); return bucket; }
  } };
  return { files, calls, store: createSupabaseOrdinaryAnalysisResultStorage({
    clientFactory(url, keyValue, options) {
      assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
      assert.equal(keyValue, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
      assert.deepEqual(options, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });
      return client;
    }, env }) };
}

test('private result bytes upload once, read back exactly and reuse without replacement', async () => {
  const f = fixture();
  assert.equal(await f.store.read({ key }), null);
  assert.deepEqual(await f.store.put({ key, bytes }), { key, sha256, byte_length: bytes.length });
  assert.deepEqual(await f.store.read({ key, sha256, byteLength: bytes.length }), bytes);
  await f.store.put({ key, bytes });
  assert.equal(f.calls.upload, 1);
  assert.equal(f.calls.getBucket, 4);
});

test('one verified read session checks bucket privacy once and keeps every object verification', async () => {
  const f = fixture();
  f.files.set(key, bytes);
  const session = await f.store.openVerifiedReadSession();
  assert.deepEqual(await session.read({ key, sha256, byteLength: bytes.length }), bytes);
  assert.deepEqual(await session.read({ key, sha256, byteLength: bytes.length }), bytes);
  assert.equal(f.calls.getBucket, 1);
  assert.equal(f.calls.download, 2);
  f.files.set(key, Buffer.from('x'.repeat(bytes.length)));
  await assert.rejects(session.read({ key, sha256, byteLength: bytes.length }), /DIGEST_MISMATCH/);
  assert.equal(f.calls.getBucket, 1);
});

test('a new verified read session rechecks privacy and refuses revocation before download', async () => {
  let available = true;
  const f = fixture({ bucket: name => ({ data: { id: name, name,
    public: !available, file_size_limit: MAX_OBJECT_BYTES }, error: null }) });
  f.files.set(key, bytes);
  const first = await f.store.openVerifiedReadSession();
  assert.deepEqual(await first.read({ key, sha256, byteLength: bytes.length }), bytes);
  available = false;
  await assert.rejects(f.store.openVerifiedReadSession(), /PRIVATE_BUCKET_REQUIRED/);
  assert.equal(f.calls.getBucket, 2);
  assert.equal(f.calls.download, 1);
});

test('bucket transport failure is unavailable, not evidence that a private bucket became public', async () => {
  const f = fixture({ bucket: { data: null, error: { status: 502, message: 'upstream' } } });
  await assert.rejects(f.store.openVerifiedReadSession(), error =>
    /BUCKET_UNAVAILABLE/.test(error.message) && !/PRIVATE_BUCKET_REQUIRED/.test(error.message));
  await assert.rejects(f.store.read({ key }), error =>
    /BUCKET_UNAVAILABLE/.test(error.message) && !/PRIVATE_BUCKET_REQUIRED/.test(error.message));
  assert.equal(f.calls.download, 0);
});

test('receipt paths allow one immutable value and reject conflicting saved bytes', async () => {
  const f = fixture();
  await f.store.put({ key: receiptKey, bytes });
  await assert.rejects(f.store.put({ key: receiptKey, bytes: Buffer.from('other') }), /BYTES_INVALID|DIGEST_MISMATCH/);
  assert.equal(f.calls.upload, 1);
  assert.deepEqual(f.files.get(receiptKey), bytes);
});

test('lost upload reply is recovered by one exact readback with no second upload', async () => {
  const f = fixture({ upload(name, value, files) {
    files.set(name, Buffer.from(value)); throw new Error('transport-secret');
  } });
  await f.store.put({ key, bytes });
  assert.equal(f.calls.upload, 1);
  assert.equal(f.calls.download, 2);
});

test('failed or malformed upload acknowledgement is not success without saved exact bytes', async () => {
  for (const reply of [undefined, {}, { data: { path: key }, error: null }]) {
    const f = fixture({ upload: () => reply });
    await assert.rejects(f.store.put({ key, bytes }), /UPLOAD_UNCONFIRMED/);
    assert.equal(f.calls.upload, 1);
  }
});

test('a concurrent writer is accepted only when the exact bytes match', async () => {
  for (const same of [true, false]) {
    const f = fixture({ upload(name, value, files) {
      files.set(name, same ? Buffer.from(value) : Buffer.from('malicious'));
      return { data: null, error: { code: 'Duplicate' } };
    } });
    if (same) await f.store.put({ key, bytes });
    else await assert.rejects(f.store.put({ key, bytes }), /BYTES_INVALID|DIGEST_MISMATCH/);
    assert.equal(f.calls.upload, 1);
  }
});

test('production and wrong project configuration fail before accessing storage', () => {
  for (const extra of [{ VERCEL_ENV: 'production' },
    { STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ngbhshfsnghfwsoemshf.supabase.co' }]) {
    assert.throws(() => createSupabaseOrdinaryAnalysisResultStorage({ env: { ...env, ...extra },
      clientFactory: () => { assert.fail('must not construct a client'); } }),
      /PRODUCTION_FORBIDDEN|PROJECT_REF_INVALID/);
  }
});

test('public, mismatched or malformed bucket metadata refuses reads and writes', async () => {
  for (const result of [{ data: { id: RESULT_BUCKET, name: RESULT_BUCKET, public: true }, error: null },
    { data: { id: RESULT_BUCKET, name: RESULT_BUCKET, public: false,
      file_size_limit: MAX_OBJECT_BYTES + 1 }, error: null },
    { data: { id: 'other', name: RESULT_BUCKET, public: false }, error: null },
    { data: null, error: { message: 'secret' } }, { data: null }]) {
    const f = fixture({ bucket: result });
    await assert.rejects(f.store.read({ key }), /BUCKET/);
    await assert.rejects(f.store.put({ key, bytes }), /BUCKET/);
    assert.equal(f.calls.download + f.calls.upload, 0);
  }
});

test('path traversal, URLs, extra path segments and excessive versions are rejected locally', async () => {
  const f = fixture();
  for (const invalid of ['../secret', 'https://example.com/a', '/'+key,
    `objects/${sha256}.json/extra`, `jobs/${'b'.repeat(64)}/01.json`,
    `jobs/${'b'.repeat(64)}/9007199254740992.json`, null, [key]]) {
    await assert.rejects(f.store.read({ key: invalid }), /KEY_INVALID/);
  }
  assert.equal(f.calls.getBucket, 0);
});

test('invalid expected length, size limits and content-address mismatch fail before storage', async () => {
  const f = fixture();
  for (const request of [{ key, maxBytes: MAX_OBJECT_BYTES + 1 }, { key, byteLength: 0 },
    { key, sha256: 'c'.repeat(64) }, { key: receiptKey, maxBytes: MAX_RECEIPT_BYTES + 1 }]) {
    await assert.rejects(f.store.read(request), /EXPECTED_BYTES_INVALID|DIGEST_MISMATCH/);
  }
  await assert.rejects(f.store.put({ key, bytes: Buffer.from('wrong') }), /DIGEST_MISMATCH/);
  await assert.rejects(f.store.put({ key, bytes: '' }), /BYTES_INVALID/);
  assert.equal(f.calls.getBucket, 0);
});

test('only explicit missing-object response returns null, other remote failures are redacted', async () => {
  for (const result of [undefined, {}, { data: null, error: null },
    { data: null, error: { statusCode: '404', message: 'secret' } },
    { data: null, error: { code: 'NoSuchKey', status: 403 } },
    { data: null, error: { code: 'AccessDenied', message: 'secret' } },
    { data: new Blob([bytes]), error: { code: 'NoSuchKey' } }]) {
    const f = fixture({ download: () => result });
    await assert.rejects(f.store.read({ key }), error => /RESULT_STORAGE/.test(error.message)
      && !error.message.includes('secret') && error.cause === undefined);
    assert.equal(f.calls.upload, 0);
  }
});

test('wrong digest, wrong length and oversized data are refused', async () => {
  const f = fixture();
  f.files.set(key, Buffer.from('x'.repeat(bytes.length)));
  await assert.rejects(f.store.read({ key }), /DIGEST_MISMATCH/);
  f.files.set(key, bytes);
  await assert.rejects(f.store.read({ key, byteLength: bytes.length + 1 }), /BYTES_INVALID/);
  await assert.rejects(f.store.read({ key, maxBytes: bytes.length - 1 }), /BYTES_INVALID/);
});

test('installed Supabase SDK preserves recognised missing-object semantics without network', async () => {
  const { createClient } = require('@supabase/supabase-js');
  for (const missing of [{ status: 404, body: { code: 'NoSuchKey', message: 'missing' } },
    { status: 400, body: { statusCode: '404', error: 'not_found', message: 'Object not found' } }]) {
    const saved = new Map();
    let uploads = 0;
    const client = createClient(env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL,
      env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: async (url, options) => {
          const request = new URL(url);
          assert.equal(request.origin, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
          if (request.pathname === `/storage/v1/bucket/${RESULT_BUCKET}`) {
            return Response.json({ id: RESULT_BUCKET, name: RESULT_BUCKET, public: false,
              file_size_limit: MAX_OBJECT_BYTES });
          }
          if (options.method === 'POST') {
            uploads++;
            assert.equal(new Headers(options.headers).get('x-upsert'), 'false');
            saved.set(key, Buffer.from(options.body));
            return Response.json({ Key: `${RESULT_BUCKET}/${key}`, Id: 'test-object' });
          }
          if (saved.has(key)) return new Response(saved.get(key));
          return Response.json(missing.body, { status: missing.status });
        } }
      });
    const store = createSupabaseOrdinaryAnalysisResultStorage({
      clientFactory: (url, credential) => {
        assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
        assert.equal(credential, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
        return client;
      }, env });
    assert.equal(await store.read({ key }), null);
    await store.put({ key, bytes });
    assert.equal(uploads, 1);
    assert.deepEqual(await store.read({ key }), bytes);
  }
});
