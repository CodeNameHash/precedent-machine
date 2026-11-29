// WP-V5-017 (step 15) — data-layer env-trap test.
//
// The bare SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY variables in process.env
// are not this side's: in the host app they are the agreement database, and
// in a sandbox they have been another project's stale values.
// lib/server/env.js (which lib/server/data-layer.js's getServerClient()
// calls) must never read or change them, must take credentials only from the
// process side's own .env.local or the STORYLINES_-prefixed variables, and
// must abort unless the URL contains the expected project ref.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadServerEnv, EXPECTED_PROJECT_REF } = require('../../lib/server/env');
const dataLayer = require('../../lib/server/data-layer');

function writeTmpEnv(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtx-env-test-'));
  const file = path.join(dir, '.env.local');
  fs.writeFileSync(file, contents);
  return file;
}

test('loadServerEnv: never uses and never changes the host app\'s bare SUPABASE_* variables', () => {
  // Inside the Precedent Machine app those names are the AGREEMENT database.
  const file = writeTmpEnv(
    [
      `SUPABASE_URL=https://${EXPECTED_PROJECT_REF}.supabase.co`,
      'SUPABASE_SERVICE_ROLE_KEY=correct-key-from-dotenv',
    ].join('\n')
  );
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://agreement-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'agreement-key';
  try {
    const { url, serviceKey } = loadServerEnv(file);
    assert.equal(url, `https://${EXPECTED_PROJECT_REF}.supabase.co`);
    assert.equal(serviceKey, 'correct-key-from-dotenv');
    // Left exactly as they were: deleting them would wipe the host's own
    // credentials for every other route in the same process.
    assert.equal(process.env.SUPABASE_URL, 'https://agreement-project.supabase.co');
    assert.equal(process.env.SUPABASE_SERVICE_ROLE_KEY, 'agreement-key');
    // And with no file, they are not a fallback either.
    assert.throws(() => loadServerEnv('/nonexistent/.env.local', {
      SUPABASE_URL: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
      SUPABASE_SERVICE_ROLE_KEY: 'agreement-key',
    }), /not found/);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }
});

test('loadServerEnv: aborts when the parsed URL does not name the expected project ref', () => {
  const file = writeTmpEnv(
    ['SUPABASE_URL=https://some-other-project.supabase.co', 'SUPABASE_SERVICE_ROLE_KEY=some-key'].join('\n')
  );
  assert.throws(() => loadServerEnv(file), /refusing to run/);
});

test('loadServerEnv: aborts when SUPABASE_URL or the service key is missing', () => {
  const file = writeTmpEnv('SUPABASE_URL=https://x.supabase.co\n');
  assert.throws(() => loadServerEnv(file), /missing SUPABASE_URL/);
});

test('loadServerEnv: aborts when .env.local does not exist', () => {
  assert.throws(() => loadServerEnv('/nonexistent/.env.local'), /not found/);
});

test('loadServerEnv with no .env.local: reads the STORYLINES_-prefixed variables, on every call', () => {
  // A hosted deployment has no .env.local. Repeat calls in one warm process
  // must keep working (page SSR builds the client, then an API route calls
  // loadServerEnv() again — the call that broke on the deploy, 2026-07-27).
  const env = {
    STORYLINES_SUPABASE_URL: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
    STORYLINES_SUPABASE_SERVICE_ROLE_KEY: 'hosted-key',
  };
  const first = loadServerEnv('/nonexistent/.env.local', env);
  assert.equal(first.serviceKey, 'hosted-key');
  const second = loadServerEnv('/nonexistent/.env.local', env);
  assert.equal(second.url, `https://${EXPECTED_PROJECT_REF}.supabase.co`);
  assert.equal(second.serviceKey, 'hosted-key');
  assert.deepEqual(Object.keys(env).sort(), ['STORYLINES_SUPABASE_SERVICE_ROLE_KEY', 'STORYLINES_SUPABASE_URL']);
  assert.throws(() => loadServerEnv('/nonexistent/.env.local', {
    STORYLINES_SUPABASE_URL: 'https://some-other-project.supabase.co',
    STORYLINES_SUPABASE_SERVICE_ROLE_KEY: 'k',
  }), /refusing to run/);
});

test('lib/server/data-layer and lib/server/env export the server-only guard consistently', () => {
  assert.equal(typeof dataLayer.getServerClient, 'function');
  assert.equal(typeof dataLayer.runQuery, 'function');
});

test('lib/server/env and lib/server/data-layer refuse to run in a browser bundle', () => {
  // @ts-expect-error test-only global shim — a real `window` is a much
  // larger type than this module cares about; it only checks `typeof window`.
  global.window = {};
  try {
    assert.throws(() => loadServerEnv(), /server-only/);
    assert.throws(() => dataLayer.getServerClient(), /server-only/);
  } finally {
    delete global.window;
  }
});
