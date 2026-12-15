const { createClient } = require('@supabase/supabase-js');

let cached = null;

function getLocalClient() {
  if (cached) return cached;
  // Never read process.env directly for Supabase credentials: the session env
  // injects STALE wrong-project keys (CLAUDE.md trap), and on the deploy the
  // raw vars carried a disabled legacy-format key — which is exactly how the
  // Full background page 500'd (2026-07-27). lib/server/env.js parses
  // .env.local (or, when hosted, the STORYLINES_SUPABASE_* variables) and enforces the project ref.
  const { loadServerEnv } = require('./server/env');
  const { url, serviceKey } = loadServerEnv();
  cached = createClient(url, serviceKey, { auth: { persistSession: false } });
  return cached;
}

module.exports = { getLocalClient };
