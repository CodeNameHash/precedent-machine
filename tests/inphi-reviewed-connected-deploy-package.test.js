'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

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
