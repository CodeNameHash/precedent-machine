'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const gunzip = promisify(require('node:zlib').gunzip);
const { explicitProductDatabase } = require('../product/product-database-env');

const PART_BYTES = 256 * 1024;
const MAX_PARTS = 128;
const MAX_SQLITE_BYTES = 96 * 1024 * 1024;
const PAGE = 2;
// Pages are read in concurrent waves. A cold function instance downloads the
// whole snapshot before its first answer, and one sequential page at a time
// cost about a second each in production (iad1 to us-west-2): five to six
// seconds on the first click into any route. One wave covers 24 parts.
const WAVE = 12;

function remoteConfig(env) {
  const sha = env.SEED_RESEARCH_SNAPSHOT_SHA256 || '';
  const ref = env.SEED_RESEARCH_PROJECT_REF || '';
  if (!/^[a-f0-9]{64}$/.test(sha) || !/^[a-z0-9]{20}$/.test(ref)) return null;
  const { url, key } = explicitProductDatabase(env);
  if (url?.replace(/\/$/, '') !== `https://${ref}.supabase.co`) return null;
  if (!key) return null;
  return { sha, ref, url, key };
}

function seedDatabaseConfigured(env = process.env) {
  return Boolean(env.SEED_RESEARCH_DATABASE || remoteConfig(env));
}

async function readPage(client, sha, from) {
  const { data, error } = await client.schema('public').from('seed_research_parts')
    .select('part_no,payload').eq('snapshot_sha256', sha)
    .order('part_no', { ascending: true }).range(from, from + PAGE - 1);
  if (error || !Array.isArray(data) || data.length > PAGE) throw Error('Could not read snapshot parts');
  return data;
}

async function fetchArchive(client, sha) {
  const parts = [];
  let ended = false;
  for (let start = 0; start <= MAX_PARTS && !ended; start += PAGE * WAVE) {
    const pages = await Promise.all(Array.from({ length: WAVE }, (_, i) => readPage(client, sha, start + i * PAGE)));
    for (const data of pages) {
      // Parts are contiguous from 0: nothing may follow the first short page.
      if (ended) {
        if (data.length) throw Error('Invalid snapshot part');
        continue;
      }
      for (const row of data) {
        if (row.part_no !== parts.length || parts.length >= MAX_PARTS || typeof row.payload !== 'string'
            || row.payload.length > 2 + PART_BYTES * 2 || !/^\\x(?:[a-f\d]{2})+$/i.test(row.payload)) {
          throw Error('Invalid snapshot part');
        }
        parts.push(Buffer.from(row.payload.slice(2), 'hex'));
      }
      if (data.length < PAGE) ended = true;
    }
  }
  if (!parts.length) throw Error('Empty snapshot');
  return Buffer.concat(parts);
}

function createSeedDatabaseResolver({ getClient, tempRoot = tmpdir() } = {}) {
  // Each function instance keeps its own private temporary directory. Concurrent
  // requests for the same hash share one download; a rejected attempt can retry.
  let cached;
  return function resolve(env = process.env) {
    if (env.SEED_RESEARCH_DATABASE) return Promise.resolve(env.SEED_RESEARCH_DATABASE);
    const cfg = remoteConfig(env);
    if (!cfg) return Promise.resolve(null);
    if (cached?.sha === cfg.sha && cached.ref === cfg.ref) return cached.promise;
    const job = { sha: cfg.sha, ref: cfg.ref };
    job.promise = (async () => {
      const client = getClient ? getClient() : require('@supabase/supabase-js').createClient(cfg.url, cfg.key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const compressed = await fetchArchive(client, cfg.sha);
      const db = await gunzip(compressed, { maxOutputLength: MAX_SQLITE_BYTES });
      if (createHash('sha256').update(db).digest('hex') !== cfg.sha
          || !db.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) {
        throw Error('Snapshot identity mismatch');
      }
      const dir = await fs.mkdtemp(path.join(tempRoot, 'seed-research-'));
      const filename = path.join(dir, cfg.sha + '.sqlite');
      try {
        await fs.writeFile(filename, db, { mode: 0o600, flag: 'wx' });
      } catch (error) {
        await fs.rm(dir, { recursive: true, force: true });
        throw error;
      }
      // The filename is returned only when the entire private copy was written.
      return filename;
    })().catch(error => {
      if (cached === job) cached = undefined;
      throw error;
    });
    cached = job;
    return job.promise;
  };
}

module.exports = { seedDatabaseConfigured, createSeedDatabaseResolver, resolveSeedDatabase: createSeedDatabaseResolver() };
