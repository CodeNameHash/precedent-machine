const { createClient } = require('@supabase/supabase-js');

let cached = null;

function getPmClient() {
  if (cached) return cached;
  const url = process.env.PM_SUPABASE_URL;
  const key = process.env.PM_SUPABASE_SERVICE_ROLE_KEY || process.env.PM_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Missing PM_SUPABASE_URL / PM_SUPABASE_ANON_KEY');
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

module.exports = { getPmClient };
