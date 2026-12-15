// Loads the process side's own .env.local into process.env for the older
// scripts and pages that read configuration from there.
//
// This code shares a process with the Precedent Machine app, so it loads an
// allow-list and nothing else:
//   - the file's Supabase keys, which may be written bare (SUPABASE_URL, ...)
//     as in the standalone app, are loaded under the STORYLINES_ prefix and
//     never under the bare names, which are the agreement database here;
//   - keys already named STORYLINES_* or DS_*, and the two shared service
//     keys the process side's tools read.
// Anything else in the file (NEXT_PUBLIC_*, SESSION_SECRET, CRON_SECRET,
// PM_SUPABASE_*, ...) is the host's to configure and is ignored. A value
// already set in process.env is left alone.
const fs = require('fs');
const path = require('path');

const PREFIXED = /^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL|DB_PASSWORD|REGION)$/;
const OWN = /^(STORYLINES_|DS_)[A-Z0-9_]+$/;
const SHARED = new Set(['SEC_USER_AGENT', 'ANTHROPIC_API_KEY']);

function loadEnvLocal(file) {
  const envPath = file || path.join(require('./root').storylinesRoot(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^([^#=]+)=\s*"?([^"]*)"?\s*$/);
    if (!match) continue;
    const key = match[1].trim();
    let name = null;
    if (PREFIXED.test(key)) name = `STORYLINES_${key}`;
    else if (OWN.test(key) || SHARED.has(key)) name = key;
    if (name && !(name in process.env)) process.env[name] = match[2].trim();
  }
}

module.exports = { loadEnvLocal };
