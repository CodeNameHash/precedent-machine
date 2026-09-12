'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

test('comment migration is append-only and private', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    '20260912172520_ordinary_item_comments.sql'), 'utf8');
  assert.match(sql, /create table public\.storyline_ordinary_item_comments/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all[\s\S]*anon, authenticated, service_role/i);
  assert.match(sql, /grant select, insert .* service_role/i);
  assert.doesNotMatch(sql, /grant (update|delete)/i);
  assert.match(sql, /char_length\(comment_text\) between 1 and 5000/i);
});

test('migration removes hostile default write privileges before its narrow grant', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec('alter default privileges in schema public grant all on tables to service_role;');
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    '20260912172520_ordinary_item_comments.sql'), 'utf8'));
  const row = (await db.query(`select
    has_table_privilege('service_role','public.storyline_ordinary_item_comments','select') as can_select,
    has_table_privilege('service_role','public.storyline_ordinary_item_comments','insert') as can_insert,
    has_table_privilege('service_role','public.storyline_ordinary_item_comments','update') as can_update,
    has_table_privilege('service_role','public.storyline_ordinary_item_comments','delete') as can_delete`)).rows[0];
  assert.deepEqual(row, { can_select: true, can_insert: true, can_update: false,
    can_delete: false });
});
