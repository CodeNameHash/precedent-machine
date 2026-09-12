const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveDealsPage } = require('../lib/admin/deals-page');

test('Preview Deals uses only the verified catalogue and preserves authentication outcomes', async () => {
  let libraryReads = 0;
  const catalogue = { schema: 'catalogue', scopes: [] };
  const loaded = await resolveDealsPage({ context: { req: {}, res: {} }, env: { VERCEL_ENV: 'preview' },
    searchLoader: async () => ({ props: { initialCatalogue: catalogue, authenticationRequired: false } }),
    libraryLoader: async () => { libraryReads += 1; } });
  assert.deepEqual(loaded, { props: { savedCatalogue: catalogue, authenticationRequired: false } });
  assert.equal(libraryReads, 0);
  const denied = await resolveDealsPage({ context: {}, env: { VERCEL_ENV: 'preview' },
    searchLoader: async () => ({ props: { initialCatalogue: null, authenticationRequired: true } }),
    libraryLoader: async () => { libraryReads += 1; } });
  assert.deepEqual(denied, { props: { savedCatalogue: null, authenticationRequired: true } });
  assert.equal(libraryReads, 0);
});

test('Preview catalogue failure stays visible and production retains the published library', async () => {
  const failed = await resolveDealsPage({ context: {}, env: { NODE_ENV: 'development' },
    searchLoader: async () => { throw new Error('offline'); }, libraryLoader: async () => assert.fail() });
  assert.deepEqual(failed, { props: { savedCatalogue: null, catalogueUnavailable: true } });
  let searches = 0;
  const published = { release: { release_id: 'release', as_of: 'date' }, releaseStamp: {},
    deals: [], stats: [] };
  const production = await resolveDealsPage({ context: {}, env: { VERCEL_ENV: 'production' },
    searchLoader: async () => { searches += 1; }, libraryLoader: async () => published });
  assert.deepEqual(production.props.deals, []); assert.equal(searches, 0);
});
