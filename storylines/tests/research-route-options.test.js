'use strict';
// The owner-only research release serves Sale Process code under /research.
// These options keep its links and saved searches apart without a copy.
const test = require('node:test'), assert = require('node:assert/strict');
const { createDealQueries, searchHref, KEY } = require('../lib/client/completed-deal-queries');
const { createSearchResults, localTypeFromHref } = require('../lib/client/completed-search-results');
const { isDealPagePath } = require('../lib/client/deal-page-path');

test('saved-search store defaults to Sale Process explore and accepts a research configuration', () => {
  assert.equal(KEY, 'deal-storylines.saved-searches.v1');
  assert.equal(searchHref({ q: 'x', dealPage: '2' }), '/storylines/explore?q=x');
  const research = createDealQueries({ key: 'research.v1', path: '/research/process-search', fields: ['q', 'dealPage'] });
  assert.equal(research.searchHref({ q: 'x', dealPage: '2' }), '/research/process-search?q=x&dealPage=2');
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  research.saveQuery(storage, { q: 'x' }, 'label');
  assert.deepEqual([...store.keys()], ['research.v1']);
  assert.equal(research.readSavedQueries(storage).length, 1);
});

test('local result type is read only on the bound search page', () => {
  assert.equal(localTypeFromHref('/storylines/explore?q=x', { q: 'x' }), '');
  assert.equal(localTypeFromHref('/research/process-search?q=x', { q: 'x' }), null);
  const research = createSearchResults(createDealQueries({ path: '/research/process-search' }));
  assert.equal(research.localTypeFromHref('/research/process-search?q=x', { q: 'x' }), '');
  assert.equal(research.localTypeFromHref('/storylines/explore?q=x', { q: 'x' }), null);
});

test('deal page links are accepted at the Sale Process and research paths only', () => {
  const id = 'a'.repeat(64);
  assert.equal(isDealPagePath(`/storylines/deals/${id}`, id), true);
  assert.equal(isDealPagePath(`/research/storylines/deals/${id}`, id), true);
  assert.equal(isDealPagePath(`/other/storylines/deals/${id}`, id), false);
  assert.equal(isDealPagePath(`/storylines/deals/${'b'.repeat(64)}`, id), false);
});

test('light search, profile and demand modules are the ones Sale Process uses', () => {
  const core = require('../lib/server/completed-deal-search-core');
  const full = require('../lib/server/completed-deal-search');
  assert.equal(full.parseFilters, core.parseFilters);
  assert.equal(require('../lib/server/lawyer-reading-demand').parseDemandQuery,
    require('../lib/server/reading-demand-query').parseDemandQuery);
  assert.equal(require('../lib/server/completed-deal-catalogue').readingHref, require('../lib/server/reading-href').readingHref);
  const { buildCompanyProfiles } = require('../lib/server/company-profiles-index');
  assert.equal(require('../lib/server/completed-company-profiles').buildCompanyProfiles, buildCompanyProfiles);
  const deal = { key: 'd', target: { id: 'acme', name: 'Acme', aliases: ['Acme'], anonymous: false },
    buyer: null, bidders: [], state: 'ready' };
  const href = rows => rows.find(row => row.id === 'acme')?.href;
  assert.equal(href(buildCompanyProfiles([deal])), '/storylines/companies/acme');
  assert.equal(href(buildCompanyProfiles([deal], { companiesBase: '/research/companies' })), '/research/companies/acme');
});
