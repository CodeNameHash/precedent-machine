// WP-V5-017 (step 15) — data-layer env-trap test.
//
// CLAUDE.md (verified this project): the session env injects STALE
// SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY vars for the wrong project.
// lib/server/env.js (which lib/server/data-layer.js's getServerClient()
// calls) must ignore process.env entirely, parse .env.local directly, and
// abort unless the URL contains the expected project ref.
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

test('loadServerEnv: ignores whatever is already in process.env (the stale trap)', () => {
  const file = writeTmpEnv(
    [
      `SUPABASE_URL=https://${EXPECTED_PROJECT_REF}.supabase.co`,
      'SUPABASE_SERVICE_ROLE_KEY=correct-key-from-dotenv',
    ].join('\n')
  );
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://stale-wrong-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'stale-wrong-key';
  try {
    const { url, serviceKey } = loadServerEnv(file);
    assert.equal(url, `https://${EXPECTED_PROJECT_REF}.supabase.co`);
    assert.equal(serviceKey, 'correct-key-from-dotenv');
    // The trap-vars must actually be gone from process.env afterward, not
    // just shadowed — the whole point is nothing downstream can read them.
    assert.equal(process.env.SUPABASE_URL, undefined);
    assert.equal(process.env.SUPABASE_SERVICE_ROLE_KEY, undefined);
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

test('loadServerEnv on Vercel: the SECOND call in a warm process still works after the wipe', () => {
  // The stale-key wipe deletes SUPABASE_* from process.env, so on Vercel the
  // fallback must survive repeat calls in one process (page SSR builds the
  // client, then the span-context API calls loadServerEnv() again — that
  // second call is exactly the one that broke every "More before/after"
  // click on the deploy, 2026-07-27).
  const prev = {};
  for (const k of ['VERCEL', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) prev[k] = process.env[k];
  process.env.VERCEL = '1';
  process.env.SUPABASE_URL = `https://${EXPECTED_PROJECT_REF}.supabase.co`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'vercel-key';
  try {
    const first = loadServerEnv('/nonexistent/.env.local');
    assert.equal(first.serviceKey, 'vercel-key');
    // process.env is wiped now — this call must come from the module snapshot
    const second = loadServerEnv('/nonexistent/.env.local');
    assert.equal(second.url, `https://${EXPECTED_PROJECT_REF}.supabase.co`);
    assert.equal(second.serviceKey, 'vercel-key');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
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
