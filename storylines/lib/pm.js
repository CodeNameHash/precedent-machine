// The agreement-side ("Deal Terms") database, which is the deal_id authority.
// The process side runs inside that app, so this reads the host app's own
// Supabase configuration (the variables lib/supabase.js's getServiceSupabase
// reads at the repository root) rather than a second PM_SUPABASE_* copy.
// The process side's own database is a separate project: see ./server/env.js.
const { createClient } = require('@supabase/supabase-js');

let cached = null;

function getPmClient() {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (agreement database)');
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

module.exports = { getPmClient };
