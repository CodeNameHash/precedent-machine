'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function response() {
  return { headers: {}, statusCode: 200,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.value = value; return this; } };
}

test('preview package verifies and serves the explicit Inphi reader', async () => {
  process.env.VERCEL_ENV = 'preview';
  const saved = require('../lib/server/registered-inphi-reviewed-connected-reading');
  const { resolveRegisteredCombinedReadingPage } = require('../lib/server/registered-combined-reading-page');
  const selection = { selection_kind: saved.registration.selection_kind,
    registration_key: saved.registration.registration_key,
    reading_revision: saved.registration.reading_revision };
  const res = { statusCode: 200, setHeader() {} };
  const resolved = await resolveRegisteredCombinedReadingPage({ req: {}, res,
    params: { dealId: saved.registration.transaction_id },
    query: { dealId: saved.registration.transaction_id, ...selection, view: 'timeline' },
    env: { VERCEL_ENV: 'preview', NODE_ENV: 'production' } }, { authenticate: () => true });
  assert.equal(res.statusCode, 200);
  assert.equal(resolved.props.registeredCombinedReading.dealName, 'Inphi / Marvell');
  assert.equal(resolved.props.registeredCombinedReading.draft.events.length, 106);
});

test('preview detail and search APIs use the explicit Inphi runtimes', async () => {
  process.env.VERCEL_ENV = 'preview';
  const saved = require('../lib/server/registered-inphi-reviewed-connected-reading');
  const { createRegisteredCombinedReadingDemandHandler }
    = require('../lib/server/registered-combined-reading-api');
  const { createRegisteredCombinedReadingSearchHandler }
    = require('../lib/server/registered-combined-reading-search-api');
  const selection = { selection_kind: saved.registration.selection_kind,
    registration_key: saved.registration.registration_key,
    transaction_id: saved.registration.transaction_id,
    reading_revision: saved.registration.reading_revision };
  const common = { ...selection, revision: saved.registration.reading_revision,
    preview_id: saved.registration.preview_id };
  const options = { environment: () => ({ VERCEL_ENV: 'preview' }),
    authenticate: () => ({ reviewer_id: 'test' }) };
  const demand = createRegisteredCombinedReadingDemandHandler(options);

  let res = response();
  await demand({ method: 'GET', query: { ...common, mode: 'view',
    view: 'documents' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.value.view, 'documents');
  assert(res.value.event_ids.length > 0);

  res = response();
  await demand({ method: 'GET', query: { ...common, mode: 'sources',
    index: '0' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.value.source_units[0].index, 0);

  res = response();
  await demand({ method: 'GET', query: { ...common, mode: 'background',
    index: '0' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.value.availability, 'SAVED_BASIS');
  assert.equal(res.value.paragraph.index, 0);

  const search = createRegisteredCombinedReadingSearchHandler(options);
  res = response();
  await search({ method: 'GET', query: { ...selection,
    index: 'combined-search-index:052a2caf032dab1bcba4311675023a21d096fd4d554e692eb2cc228b5a2fb231',
    q: 'Marvell' } }, res);
  assert.equal(res.statusCode, 200);
  assert(res.value.results.length > 0);
});
