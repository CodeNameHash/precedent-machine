'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { client } = require('./helpers/registered-reading-note-client.cjs');
const { createRegisteredReadingNoteStore, createHostedRegisteredReadingNoteStore }
  = require('../lib/server/registered-reading-note-store');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
  '20260914183727_registered_reading_note_versions.sql'), 'utf8');
const scope = { revision: 'a'.repeat(64), eventId: 'occurrence:example' };
const table = 'storyline_registered_reading_note_versions';

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role;');
  await db.exec(migration);
  return db;
}

test('private note table removes inherited browser and destructive privileges', async t => {
  const db = await database(t);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const privileges = (await db.query(`select
      has_table_privilege($1,$2,'select') as read,
      has_table_privilege($1,$2,'insert') as append,
      has_table_privilege($1,$2,'update') as change,
      has_table_privilege($1,$2,'delete') as remove`, [role, `public.${table}`])).rows[0];
    assert.deepEqual(privileges, { read: role === 'service_role', append: role === 'service_role', change: false, remove: false });
  }
  assert.equal((await db.query('select relrowsecurity from pg_class where relname=$1', [table])).rows[0].relrowsecurity, true);
  await db.exec('set role anon');
  await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
  await db.exec('reset role; set role service_role');
  const store = createRegisteredReadingNoteStore({ client: client(db) });
  await store.save({ ...scope, text: 'Private', version: 0, reviewer_id: 'ben' });
  await assert.rejects(db.query(`update public.${table} set note_text='overwritten'`), /permission denied/);
  await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
});

test('notes survive reopening, retain audit history and isolate revisions/events', async t => {
  const db = await database(t), options = { client: client(db) };
  let store = createRegisteredReadingNoteStore(options);
  assert.deepEqual(await store.load(scope), { text: '', version: 0 });
  assert.deepEqual(await store.save({ ...scope, text: 'First', version: 0, reviewer_id: 'ben' }), { text: 'First', version: 1 });
  store = createRegisteredReadingNoteStore(options);
  assert.deepEqual(await store.load(scope), { text: 'First', version: 1 });
  assert.deepEqual(await store.load({ ...scope, revision: 'b'.repeat(64) }), { text: '', version: 0 });
  assert.deepEqual(await store.load({ ...scope, eventId: 'different' }), { text: '', version: 0 });
  await store.save({ ...scope, text: '', version: 1, reviewer_id: 'reviewer2' });
  const rows = (await db.query(`select version,note_text,reviewer_id from public.${table} order by version`)).rows;
  assert.deepEqual(rows, [{ version: 1, note_text: 'First', reviewer_id: 'ben' },
    { version: 2, note_text: '', reviewer_id: 'reviewer2' }]);
  assert.deepEqual(await store.save({ ...scope, text: 'Stale', version: 0, reviewer_id: 'ben' }), { conflict: true, text: '', version: 2 });
});

test('two server store instances cannot both save the same next version', async t => {
  const db = await database(t), options = { client: client(db) };
  const results = await Promise.all(['one', 'two'].map(text => createRegisteredReadingNoteStore(options)
    .save({ ...scope, text, version: 0, reviewer_id: 'ben' })));
  assert.equal(results.filter(result => result.conflict).length, 1);
  assert.equal((await db.query(`select count(*)::int as count from public.${table}`)).rows[0].count, 1);
  assert.equal(results[0].text, results[1].text);
});

test('invalid comments and missing reviewer are refused before database access', async () => {
  const store = createRegisteredReadingNoteStore({ client: { from() { throw Error('UNEXPECTED_IO'); } } });
  for (const input of [{ text: 'x'.repeat(20001) }, { text: 'x\0y' }, { version: -1 }, { version: 99999999 },
    { reviewer_id: undefined }, { reviewer_id: 'x' }]) {
    await assert.rejects(store.save({ ...scope, text: 'Good', version: 0, reviewer_id: 'ben', ...input }), /NOTE_INVALID/);
  }
  await assert.rejects(store.load({ ...scope, eventId: '../outside' }), /NOTE_ID_INVALID/);
});

test('hosted storage requires explicit preview activation and restricted server credentials', () => {
  const forbidden = () => { throw Error('UNEXPECTED_CLIENT'); };
  for (const env of [{}, { VERCEL_ENV: 'production', STORYLINES_REGISTERED_READING_NOTES_STORE: 'supabase' },
    { VERCEL_ENV: 'preview' }]) {
    assert.throws(() => createHostedRegisteredReadingNoteStore(env, forbidden), /NOTE_STORE_NOT_ENABLED/);
  }
  const env = { VERCEL_ENV: 'preview', STORYLINES_REGISTERED_READING_NOTES_STORE: 'supabase',
    STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-server-key' };
  assert.throws(() => createHostedRegisteredReadingNoteStore({ ...env,
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ngbhshfsnghfwsoemshf.supabase.co' }, forbidden), /PROJECT_REF_INVALID/);
  let calls = 0;
  createHostedRegisteredReadingNoteStore(env, (url, key, options) => {
    calls += 1;
    assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
    assert.equal(key, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
    assert.deepEqual(options, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    return { from() {} };
  });
  assert.equal(calls, 1);
});

test('read errors and corrupt rows never become an empty saved comment', async () => {
  for (const result of [{ data: null, error: { code: 'NETWORK' } },
    { data: { reading_revision: 'b'.repeat(64), event_id: scope.eventId,
      version: 1, note_text: 'Wrong revision', reviewer_id: 'ben' }, error: null }]) {
    const query = { select() { return query; }, eq() { return query; },
      order() { return query; }, limit() { return query; }, async maybeSingle() { return result; } };
    const store = createRegisteredReadingNoteStore({ client: { from() { return query; } } });
    await assert.rejects(store.load(scope), /NOTE_READ_FAILED|NOTE_CORRUPT/);
  }
});

test('malformed database responses cannot masquerade as an empty note or successful save', async () => {
  const row = { reading_revision: scope.revision, event_id: scope.eventId,
    version: 1, note_text: 'Saved', reviewer_id: 'ben' };
  for (const stage of ['read', 'write']) {
    for (const badError of [{}, { error: undefined }, { error: false }, { error: '' }]) {
      const result = { data: stage === 'read' ? null : row, ...badError };
      const query = { select() { return query; }, eq() { return query; },
        order() { return query; }, limit() { return query; }, insert() { return query; },
        async maybeSingle() { return stage === 'read' ? result : { data: null, error: null }; },
        async single() { return result; } };
      const store = createRegisteredReadingNoteStore({ client: { from() { return query; } } });
      await assert.rejects(stage === 'read' ? store.load(scope)
        : store.save({ ...scope, text: 'Saved', version: 0, reviewer_id: 'ben' }), /NOTE_RESPONSE_INVALID/);
    }
  }
});
