// WP-V5-012 (step 8) — credential loading for the LIVE resolver run.
// The bare SUPABASE_* process variables are never this programme's database
// (in the host app they are the agreement database; a sandbox may inject
// another project's). They are neither read nor changed: .env.local is parsed
// here, under either spelling of its keys, and the expected project ref is
// asserted before any request is made.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXPECTED_PROJECT_REF = 'ngbhshfsnghfwsoemshf';

function loadEnvLocal(file) {
  const p = file || path.join(__dirname, '..', '..', '.env.local');
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  const url = out.STORYLINES_SUPABASE_URL || out.SUPABASE_URL;
  const key = out.STORYLINES_SUPABASE_SERVICE_ROLE_KEY || out.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('.env.local missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  if (!url.includes(EXPECTED_PROJECT_REF)) {
    throw new Error(`refusing to run: parsed SUPABASE_URL is not project ${EXPECTED_PROJECT_REF}`);
  }
  return { url, key };
}

module.exports = { loadEnvLocal, EXPECTED_PROJECT_REF };
