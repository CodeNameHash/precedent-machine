'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { client } = require('./helpers/registered-reading-note-client.cjs');
const { createRegisteredReadingNoteStore } = require('../lib/server/registered-reading-note-store');
const { createRegisteredCombinedReadingRuntime, selectionOf, METSERA_COMBINED_READING_DOCUMENTS_20261017, SECUREWORKS_DOCUMENT_HISTORY_20261018, SECUREWORKS_PRIOR_BIDS_20261018 }
  = require('../lib/server/registered-combined-reading-runtime');
const { createRegisteredCombinedReadingNotesHandler }
  = require('../lib/server/registered-combined-reading-api');
const registrationFile = '.extract-runs/combined-context-product-successor-20260914/registration.json';

function response() {
  return { headers: {}, statusCode: 200,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.value = value; return this; } };
}

for (const version of [false, true, 'secureworks', 'secureworks-prior']) test(`registered ${version} notes authenticate, bind, reopen and refuse stale or foreign writes through the real API`, async t => {
  const current=version==='secureworks-prior'?'secureworks':version;
  if (skipWithoutLocalRun(t, registrationFile)) return;
  const registration = version==='secureworks-prior'?SECUREWORKS_PRIOR_BIDS_20261018:current === 'secureworks' ? SECUREWORKS_DOCUMENT_HISTORY_20261018 : current ? METSERA_COMBINED_READING_DOCUMENTS_20261017 : JSON.parse(fs.readFileSync(registrationFile));
  assert.equal(registration.reading_revision, version==='secureworks-prior'?'d40ef1111a5079ae5645931a9227f594a5a9f265bcb1cb44165c82c1baffcd22':current === 'secureworks' ? '2050a7dee97bf318ded0d4f19160884dca23727b09c5dde750abab7188829b0d' : current ? '5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29' : '800d9921ff80de4a01a472febede514d560896d7025355f56d687c4592e139d0');
  const selection = selectionOf(registration);
  const eventId = current === 'secureworks' ? 'occurrence:15fd51fb395b04891e012848f944569b4759e5eb0baa2bd0eb7c22028ce8152b' : current ? 'occurrence:344e613b2c538da746ca2df638db35805d08d9b75e9897c6e47463b1de65bb12'
    : 'occurrence:b2dd6872779912364e0375d98eff308929c4ce5a5d10aa7c303de60b2188aff0';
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
