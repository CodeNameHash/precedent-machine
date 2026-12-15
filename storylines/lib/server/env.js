// Server-only Supabase credential loading for the process side's own
// database (project ref below). It is a different Supabase project from the
// agreement side's.
//
// The process side now runs inside the Precedent Machine app, where the bare
// names SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belong to the AGREEMENT
// database. So this module never reads those names from process.env and
// never changes process.env at all. (As a standalone app it deleted them
// from process.env on every call, to defeat a sandbox that injected another
// project's values; in a shared process that would wipe the host app's own
// credentials.) Not reading them gives the same protection.
//
// Credentials come from exactly one of two places:
//   1. <process-side root>/.env.local — the process side's own file, parsed
//      here. Its keys may be written STORYLINES_SUPABASE_* or, as in the
//      standalone app, bare SUPABASE_*; the file belongs to this side only,
//      so the bare names are unambiguous inside it.
//   2. When that file is absent (any hosted deployment): the
//      STORYLINES_SUPABASE_URL / STORYLINES_SUPABASE_SERVICE_ROLE_KEY /
//      STORYLINES_SUPABASE_ANON_KEY environment variables.
// Either way the URL must name the expected project ref, or this throws.
//
// Server-only: throws if evaluated in a browser bundle. Never logs the key.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXPECTED_PROJECT_REF = 'ngbhshfsnghfwsoemshf';

function assertServerSide() {
  if (typeof window !== 'undefined') {
    throw new Error('lib/server/env: server-only module, must not run in a browser bundle');
  }
}

function assertProjectRef(url, origin) {
  if (!url.includes(EXPECTED_PROJECT_REF)) {
    throw new Error(
      `lib/server/env: refusing to run — ${origin} does not contain expected project ref "${EXPECTED_PROJECT_REF}"`
    );
  }
}

/**
 * @param {string} [file] override path to the process side's .env.local, for tests
 * @param {NodeJS.ProcessEnv} [env] injectable for tests; defaults to process.env
 * @returns {{url: string, serviceKey: string, anonKey: string|null}}
 */
function loadServerEnv(file, env = process.env) {
  assertServerSide();
  // Root-relative, not __dirname-relative: in a webpack-bundled server this
  // module's compiled location is under .next/, not the source tree. See
  // lib/root.js.
  const p = file || path.resolve(require('../root').storylinesRoot(), '.env.local');

  if (!fs.existsSync(p)) {
    const url = env.STORYLINES_SUPABASE_URL;
    const serviceKey = env.STORYLINES_SUPABASE_SERVICE_ROLE_KEY;
    if (url && serviceKey) {
      assertProjectRef(url, 'STORYLINES_SUPABASE_URL');
      return { url, serviceKey, anonKey: env.STORYLINES_SUPABASE_ANON_KEY || null };
    }
    throw new Error(
      `lib/server/env: ${p} not found and STORYLINES_SUPABASE_URL / STORYLINES_SUPABASE_SERVICE_ROLE_KEY are not set — cannot load Supabase credentials`
    );
  }

  const parsed = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    parsed[m[1]] = v;
  }

  const url = parsed.STORYLINES_SUPABASE_URL || parsed.SUPABASE_URL;
  const serviceKey = parsed.STORYLINES_SUPABASE_SERVICE_ROLE_KEY || parsed.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('lib/server/env: .env.local missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  }
  assertProjectRef(url, 'parsed SUPABASE_URL');

  return { url, serviceKey, anonKey: parsed.STORYLINES_SUPABASE_ANON_KEY || parsed.SUPABASE_ANON_KEY || null };
}

/** True when loadServerEnv() would find credentials, without throwing. */
function hasServerEnv(env = process.env) {
  const p = path.resolve(require('../root').storylinesRoot(), '.env.local');
  return fs.existsSync(p) || Boolean(env.STORYLINES_SUPABASE_URL && env.STORYLINES_SUPABASE_SERVICE_ROLE_KEY);
}

module.exports = { loadServerEnv, hasServerEnv, EXPECTED_PROJECT_REF };
