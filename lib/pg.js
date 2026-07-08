const { Client } = require('pg');

function directConnectionString() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL;
  const url = process.env.SUPABASE_URL;
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!url || !password) throw new Error('Missing SUPABASE_URL / SUPABASE_DB_PASSWORD');
  const ref = new URL(url).hostname.split('.')[0];
  return `postgresql://postgres:${encodeURIComponent(password)}@db.${ref}.supabase.co:5432/postgres`;
}

function poolerConnectionStrings() {
  const url = process.env.SUPABASE_URL;
  const password = process.env.SUPABASE_DB_PASSWORD;
  const region = process.env.SUPABASE_REGION || 'us-west-2';
  const ref = new URL(url).hostname.split('.')[0];
  return ['aws-1', 'aws-0'].map(
    (cluster) =>
      `postgresql://postgres.${ref}:${encodeURIComponent(password)}@${cluster}-${region}.pooler.supabase.com:5432/postgres`
  );
}

function hasDbCredentials() {
  return Boolean(
    process.env.SUPABASE_DB_URL || (process.env.SUPABASE_URL && process.env.SUPABASE_DB_PASSWORD)
  );
}

async function connectPg() {
  const candidates = process.env.SUPABASE_DB_URL
    ? [process.env.SUPABASE_DB_URL]
    : [directConnectionString(), ...poolerConnectionStrings()];
  let lastErr;
  for (const cs of candidates) {
    const client = new Client({ connectionString: cs, ssl: { rejectUnauthorized: false } });
    try {
      await client.connect();
      return client;
    } catch (err) {
      lastErr = err;
      await client.end().catch(() => {});
    }
  }
  throw lastErr;
}

module.exports = { connectPg, hasDbCredentials };
