// WP-V5-017 (step 15) — server-only Supabase credential loading for the app
// shell's data layer.
//
// CLAUDE.md environment trap (verified this project): the session env
// injects STALE SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY vars for the wrong
// project. process.env is never trusted for these — delete whatever is
// pre-set, parse .env.local ourselves, and abort unless the parsed URL names
// the expected project ref. This mirrors the pattern already proven in
// scripts/resolve/env.js (WP-V5-012); this module is the shell's own copy
// so lib/server/ (this packet's file) never depends on scripts/resolve
// (owned by a different packet).
//
// Server-only: throws if evaluated in a browser bundle. Never logs the key.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXPECTED_PROJECT_REF = 'ngbhshfsnghfwsoemshf';
const STALE_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_DB_URL'];

function assertServerSide() {
  if (typeof window !== 'undefined') {
    throw new Error('lib/server/env: server-only module, must not run in a browser bundle');
  }
}

/**
 * Parse .env.local directly, ignoring whatever the session/process env
 * carries for SUPABASE_* (it is stale, for a different project).
 * @param {string} [file] override path, for tests
 * @returns {{url: string, serviceKey: string, anonKey: string|null}}
 */
function loadServerEnv(file) {
  assertServerSide();
  const p = file || path.join(__dirname, '..', '..', '.env.local');

  // Delete first: never let a pre-set (stale) value leak through if a key is
  // simply absent from .env.local for some reason.
  for (const k of STALE_KEYS) delete process.env[k];

  if (!fs.existsSync(p)) {
    throw new Error(`lib/server/env: ${p} not found — cannot load Supabase credentials`);
  }

  const parsed = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    parsed[m[1]] = v;
  }

  const url = parsed.SUPABASE_URL;
  const serviceKey = parsed.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('lib/server/env: .env.local missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  }
  if (!url.includes(EXPECTED_PROJECT_REF)) {
    throw new Error(
      `lib/server/env: refusing to run — parsed SUPABASE_URL does not contain expected project ref "${EXPECTED_PROJECT_REF}"`
    );
  }

  return { url, serviceKey, anonKey: parsed.SUPABASE_ANON_KEY || null };
}

module.exports = { loadServerEnv, EXPECTED_PROJECT_REF, STALE_KEYS };
