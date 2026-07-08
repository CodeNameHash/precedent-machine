#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');
const { connectPg } = require('../lib/pg');

loadEnvLocal();

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function main() {
  const only = process.argv[2];
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await connectPg();
  try {
    await client.query(`
      create table if not exists schema_migrations (
        filename text primary key,
        applied_at timestamptz default now()
      )
    `);
    const { rows } = await client.query('select filename from schema_migrations');
    const applied = new Set(rows.map((r) => r.filename));

    for (const file of files) {
      if (only && file !== only) continue;
      if (applied.has(file)) {
        console.log(`skip ${file} (applied)`);
        continue;
      }
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      console.log(`apply ${file}`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (filename) values ($1)', [file]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`${file}: ${err.message}`);
      }
    }
    console.log('done');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
