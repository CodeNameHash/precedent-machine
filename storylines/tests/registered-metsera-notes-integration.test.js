'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { client } = require('./helpers/registered-reading-note-client.cjs');
const { createRegisteredReadingNoteStore } = require('../lib/server/registered-reading-note-store');
const { createRegisteredCombinedReadingRuntime, selectionOf }
  = require('../lib/server/registered-combined-reading-runtime');
const { createRegisteredCombinedReadingNotesHandler }
  = require('../lib/server/registered-combined-reading-api');
const registrationFile = '.extract-runs/combined-final-private-view-successor-20260914/registration.json';

function response() {
  return { headers: {}, statusCode: 200,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.value = value; return this; } };
}

test('registered86279 notes authenticate, bind, reopen and refuse stale or foreign writes through the real API', async t => {
  if (!fs.existsSync(registrationFile)) return t.skip('Private saved86279 registration absent');
  const registration = JSON.parse(fs.readFileSync(registrationFile));
  assert.equal(registration.reading_revision, '86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a');
  const selection = selectionOf(registration);
  const eventId = 'occurrence:b2dd6872779912364e0375d98eff308929c4ce5a5d10aa7c303de60b2188aff0';
  const runtime = createRegisteredCombinedReadingRuntime({ registrations: [registration] });
  const bound = await runtime.resolveCommentTarget(selection, eventId);
  assert.deepEqual(bound.event_binding, { reading_revision: selection.reading_revision, event_id: eventId });
  assert.equal(bound.binding.registration_id, registration.registration_id);

  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20260914183727_registered_reading_note_versions.sql'), 'utf8'));
  await db.exec('set role service_role');
  const credentials = { login: 'fixture-reader', reviewer_id: 'fixture-server-reviewer', secret: 'fixture-only-secret-not-a-real-credential' };
  const env = { NODE_ENV: 'production', VERCEL_ENV: 'preview',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([credentials]) };
  const headers = { host: 'private-preview.test', origin: 'https://private-preview.test',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin',
    authorization: 'Basic ' + Buffer.from(credentials.login + ':' + credentials.secret).toString('base64') };
  let storeRequests = 0;
  function handler() {
    return createRegisteredCombinedReadingNotesHandler({ environment: () => env,
      runtimeProvider: () => runtime,
      storeProvider: () => { storeRequests += 1; return createRegisteredReadingNoteStore({ client: client(db) }); } });
  }
  async function request(method, input, overrides = {}) {
    const res = response();
    await handler()({ method, headers, [method === 'GET' ? 'query' : 'body']: input, ...overrides }, res);
    return res;
  }
  const target = { ...selection, eventId };
  const expectedBinding = { registration_id: registration.registration_id, binding_id: bound.binding.binding_id };
  let res = await request('GET', target);
  assert.equal(res.statusCode, 200); assert.deepEqual(res.value, { text: '', version: 0, ...expectedBinding });
  res = await request('PUT', { ...target, text: 'Fixture comment, first version.', version: 0 });
  assert.equal(res.statusCode, 200); assert.deepEqual(res.value, { text: 'Fixture comment, first version.', version: 1, ...expectedBinding });
  res = await request('GET', target);
  assert.deepEqual(res.value, { text: 'Fixture comment, first version.', version: 1, ...expectedBinding });
  res = await request('PUT', { ...target, text: 'Fixture comment, second version.', version: 1 });
  assert.equal(res.statusCode, 200); assert.equal(res.value.version, 2);
  res = await request('PUT', { ...target, text: 'Stale fixture text must not replace it.', version: 1 });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.value, { conflict: true, text: 'Fixture comment, second version.', version: 2, ...expectedBinding });

  const beforeRefusals = storeRequests;
  for (const change of [{ reading_revision: 'a'.repeat(64) }, { eventId: 'occurrence:' + 'f'.repeat(64) }]) {
    res = await request('PUT', { ...target, text: 'Refused fixture.', version: 0, ...change });
    assert.equal(res.statusCode, 404);
  }
  res = await request('PUT', { ...target, text: 'Forged fixture.', version: 2, reviewer_id: 'browser-forged' });
  assert.equal(res.statusCode, 400);
  res = await request('PUT', { ...target, text: 'Unauthenticated fixture.', version: 2 }, { headers: { ...headers, authorization: undefined } });
  assert.equal(res.statusCode, 401);
  assert.equal(storeRequests, beforeRefusals);
  res = await request('GET', target);
  assert.deepEqual(res.value, { text: 'Fixture comment, second version.', version: 2, ...expectedBinding });
  const audit = await db.query('select reading_revision,event_id,version,note_text,reviewer_id from public.storyline_registered_reading_note_versions order by version');
  assert.deepEqual(audit.rows, [1, 2].map((version, i) => ({ reading_revision: selection.reading_revision, event_id: eventId,
    version, note_text: ['Fixture comment, first version.', 'Fixture comment, second version.'][i], reviewer_id: 'fixture-server-reviewer' })));
});
