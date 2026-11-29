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

// Vercel-only: the first loadServerEnv() call in a process captures the
// platform env vars here, because the stale-key wipe below DELETES them from
// process.env. Without this snapshot, only the first call in a warm lambda
// ever succeeded — the page's getServerSideProps worked, then the
// span-context API's own loadServerEnv() in the same process found the keys
// already wiped and threw ".env.local not found" (found live 2026-07-27:
// every "More before/after" click 500'd on the deploy while pages rendered).
let vercelCaptured = null;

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
  // Default path is cwd-relative, NOT __dirname-relative: under `next start`
  // (and any other webpack-bundled server output) this module's compiled
  // location moves under .next/server/pages/... , so a `path.join(__dirname,
  // '..', '..', ...)` walk no longer lands on the repo root and this throws
  // "not found" for every request (discovered live during WP-V5-018b's smoke
  // test — getServerSideProps runs this module for the first time through a
  // real `next start` process; nothing before this packet exercised that
  // path). Next's server process always runs with cwd = the project root
  // (`next start`/`next dev` do not chdir), so process.cwd() is the stable
  // anchor across both `node --test` (cwd is already the repo root) and the
  // compiled server.
  const p = file || path.resolve(process.cwd(), '.env.local');

  // Vercel fallback (deploy-time addition): .env.local is gitignored and
  // never rides along in a git-sourced Vercel build, so there is no file to
  // parse there. If Vercel's own project env vars carry SUPABASE_URL /
  // SUPABASE_SERVICE_ROLE_KEY, capture them BEFORE the stale-key wipe below
  // — that wipe is the sandbox trap defense and must stay unconditional for
  // every other runtime (local dev, `node --test`, CI). This fallback only
  // ever activates when (a) process.env.VERCEL is set (Vercel always sets
  // this) AND (b) no .env.local file exists on disk, so it can never mask a
  // real .env.local or fire outside Vercel. The project-ref assertion below
  // still applies to this path — a wrong-project value is rejected exactly
  // like a wrong-project .env.local would be.
  const vercelFallback = process.env.VERCEL
    ? {
        url: process.env.SUPABASE_URL || (vercelCaptured && vercelCaptured.url),
        serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || (vercelCaptured && vercelCaptured.serviceKey),
        anonKey: process.env.SUPABASE_ANON_KEY || (vercelCaptured && vercelCaptured.anonKey) || null,
      }
    : null;
  if (process.env.VERCEL && !vercelCaptured) vercelCaptured = vercelFallback;

  // Delete first: never let a pre-set (stale) value leak through if a key is
  // simply absent from .env.local for some reason.
  for (const k of STALE_KEYS) delete process.env[k];

  if (!fs.existsSync(p)) {
    if (vercelFallback && vercelFallback.url && vercelFallback.serviceKey) {
      if (!vercelFallback.url.includes(EXPECTED_PROJECT_REF)) {
        throw new Error(
          `lib/server/env: refusing to run — Vercel-env SUPABASE_URL does not contain expected project ref "${EXPECTED_PROJECT_REF}"`
        );
      }
      return vercelFallback;
    }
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
