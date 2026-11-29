// WP-V5-012 (step 8) — credential loading for the LIVE resolver run.
// CLAUDE.md environment trap: the session env injects STALE SUPABASE_* vars
// for the WRONG project. We delete them and parse .env.local ourselves, then
// assert the expected project ref before any request is made.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXPECTED_PROJECT_REF = 'ngbhshfsnghfwsoemshf';

function loadEnvLocal(file) {
  const p = file || path.join(__dirname, '..', '..', '.env.local');
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  const url = out.SUPABASE_URL;
  const key = out.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('.env.local missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  if (!url.includes(EXPECTED_PROJECT_REF)) {
    throw new Error(`refusing to run: parsed SUPABASE_URL is not project ${EXPECTED_PROJECT_REF}`);
  }
  return { url, key };
}

module.exports = { loadEnvLocal, EXPECTED_PROJECT_REF };
