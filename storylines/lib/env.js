// Loads the process side's own .env.local into process.env for the older
// scripts and pages that read configuration from there.
//
// The file's Supabase keys may be written bare (SUPABASE_URL, ...), as in the
// standalone app. They are loaded under the STORYLINES_ prefix and never under
// the bare names: this code now shares a process with the Precedent Machine
// app, where the bare names are the agreement database. A value already set
// in process.env is left alone.
const fs = require('fs');
const path = require('path');

const PREFIXED = /^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL|DB_PASSWORD|REGION)$/;

function loadEnvLocal() {
  const envPath = path.join(require('./root').storylinesRoot(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^([^#=]+)=\s*"?([^"]*)"?\s*$/);
    if (!match) continue;
    const key = match[1].trim();
    const name = PREFIXED.test(key) ? `STORYLINES_${key}` : key;
    if (!(name in process.env)) process.env[name] = match[2].trim();
  }
}

module.exports = { loadEnvLocal };
