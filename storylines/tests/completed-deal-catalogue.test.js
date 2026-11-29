'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEntries, loadCompletedDealCatalogue, readingHref, catalogueCandidates } = require('../lib/server/completed-deal-catalogue');
const { parseFilters, searchCompletedDeals, loadCompletedDealSearchPage } = require('../lib/server/completed-deal-search');
const { searchHref, readSavedQueries, saveQuery, removeQuery } = require('../lib/client/completed-deal-queries');
const selection = { selection_kind: 'COMBINED_READING', registration_key: 'saved',
  transaction_id: 'a'.repeat(64), reading_revision: 'b'.repeat(64) };
const entry = { key: 'sample', label: 'Target / Buyer', selection };
const metadata = { readingRevision: selection.reading_revision, requestContext: selection,
  dealName: entry.label, recordCount: 20, passageCount: 5, indexId: 'saved-index' };
const response = () => ({ headers: {}, setHeader(key, value) { this.headers[key] = value; },
  removeHeader(key) { delete this.headers[key]; } });

test('catalogue additions reject unbound or duplicate identities and provide exact reading links', () => {
  assert.equal(validateEntries([entry]).length, 1);
  for (const bad of [{ ...entry, key: '../escape' }, { ...entry, selection: { ...selection, extra: 'x' } },
    { ...entry, selection: { ...selection, reading_revision: 'wrong' } }]) assert.throws(() => validateEntries([bad]));
  assert.throws(() => validateEntries([entry, entry]));
  const url = new URL(readingHref(selection, 'process'), 'http://test');
  assert.equal(url.pathname, '/storylines/deals/' + selection.transaction_id);
  assert.equal(url.searchParams.get('reading_revision'), selection.reading_revision);
  assert.equal(url.searchParams.get('view'), 'process');
  const candidates = catalogueCandidates();
  assert(candidates.some(row => row.key === 'inphi'));
  assert(candidates.some(row => row.key === 'metsera'));
  assert.equal(new Set(candidates.map(row => row.selection.transaction_id)).size, candidates.length);
});

test('only verified versions receive links; unavailable readings cannot look ready', async () => {
  const result = await loadCompletedDealCatalogue({ candidates: [entry], runtimeProvider: () => ({ metadata: async () => metadata }) });
  assert.equal(result.deals[0].state, 'ready');
  assert.equal(result.deals[0].revision, selection.reading_revision);
  for (const changed of [{ ...metadata, readingRevision: 'c'.repeat(64) },
    { ...metadata, requestContext: { ...selection, transaction_id: 'c'.repeat(64) } }]) {
    const denied = await loadCompletedDealCatalogue({ candidates: [entry], runtimeProvider: () => ({ metadata: async () => changed }) });
    assert.deepEqual(denied.deals, [{ key: entry.key, label: entry.label, state: 'unavailable' }]);
    assert.equal(denied.unavailableCount, 1);
  }
});

test('cross-deal filters reject ambiguous dates and arrays; failures remain separate from zero matches', async () => {
  for (const query of [{ q: ['bid'] }, { from: '2025-02-30' }, { from: '2025-03-02', to: '2025-03-01' }, { extra: 'x' }]) {
    assert.throws(() => parseFilters(query), /QUERY_INVALID/);
  }
  const catalogue = { deals: [{ ...entry, state: 'ready', revision: selection.reading_revision },
    { key: 'offline', label: 'Unavailable deal', state: 'unavailable' }] };
  let request;
  const runtimeProvider = () => ({ metadata: async () => metadata,
    search: async (selected, query) => { request = { selected, query }; return {
      results: [], coverage: { matched_result_count: 0 }, background_passages: { state: 'NOT_SEARCHED_TYPED_FILTERS', results: [] }, next_cursor: null }; } });
  const result = await searchCompletedDeals({ catalogue, filters: parseFilters({ q: 'bid', party: 'Buyer' }), runtimeProvider });
  assert.equal(result.searchedCount, 1); assert.equal(result.unavailableCount, 1);
  assert.equal(result.matchedCount, 0); assert.deepEqual(result.deals, []);
  assert.deepEqual(request.query, { mode: 'search', index: 'saved-index', q: 'bid', party: 'Buyer' });
  assert.deepEqual(request.selected, selection);
  await assert.rejects(searchCompletedDeals({ catalogue, filters: parseFilters({ q: 'bid', deal: 'missing' }), runtimeProvider }), /QUERY_INVALID/);
});

test('cross-deal results contain matching deals only', async () => {
  const catalogue = { deals: [{ ...entry, state: 'ready', revision: selection.reading_revision },
    { ...entry, key: 'second', label: 'Second / Buyer', state: 'ready', revision: selection.reading_revision }] };
  const runtimeProvider = selected => ({ metadata: async () => ({ ...metadata, requestContext: selected }),
    search: async () => selected.registration_key === 'saved' ? {
      results: [], coverage: { matched_result_count: 0 },
      background_passages: { state: 'AVAILABLE', results: [{ passage_id: 'one', text: 'The bid was increased.' }] }, next_cursor: null
    } : { results: [], coverage: { matched_result_count: 0 },
      background_passages: { state: 'AVAILABLE', results: [] }, next_cursor: null } });
  catalogue.deals[1].selection = { ...selection, registration_key: 'other' };
  const result = await searchCompletedDeals({ catalogue, filters: parseFilters({ q: 'bid' }), runtimeProvider });
  assert.equal(result.searchedCount, 2); assert.equal(result.matchedCount, 1);
  assert.deepEqual(result.deals.map(deal => deal.key), ['sample']);
});

test('search is public read-only in preview and keeps production closed', async () => {
  const env = { VERCEL_ENV: 'preview', STORYLINES_SAVED_PREVIEW_ENABLED: '1' };
  const res = response();
  const publicPage = await loadCompletedDealSearchPage({ req: { method: 'GET' }, res, env, query: {} }, {
    authenticate: () => { throw Error('denied'); }, catalogueLoader: async () => ({ deals: [], unavailableCount: 0 }) });
  assert.equal(res.statusCode, 200); assert.equal(publicPage.props.authenticationRequired, undefined);
  assert.match(res.headers['Cache-Control'], /no-store/);
  assert.deepEqual(await loadCompletedDealSearchPage({ req: {}, res: response(), env: { ...env, VERCEL_ENV: 'production' } }), { notFound: true });
  const allowed = await loadCompletedDealSearchPage({ req: {}, res: response(), env, query: {} }, {
    authenticate: () => {}, catalogueLoader: async () => ({ deals: [], unavailableCount: 0 }) });
  assert.equal(allowed.props.result, null);
});

test('blank filters do not start a cross-deal search', async () => {
  let runtimeCalls = 0;
  const result = await searchCompletedDeals({ catalogue: { deals: [{ ...entry, state: 'ready' }] },
    filters: parseFilters({}), runtimeProvider: () => { runtimeCalls++; throw Error('should not run'); } });
  assert.equal(result, null); assert.equal(runtimeCalls, 0);
});

test('the exclusivity event chain returns only deals with the exact ordered sequence', async () => {
  const secondSelection = { ...selection, registration_key: 'second' };
  const catalogue = { deals: [{ ...entry, state: 'ready', revision: selection.reading_revision },
    { ...entry, key: 'second', label: 'Other Target / Buyer', selection: secondSelection,
      state: 'ready', revision: selection.reading_revision }] };
  const negotiation = (id, date, statement) => ({
    record_ref: { record_id: id, concept_id: 'negotiation.event' }, owner_event_id: 'occurrence:' + id.repeat(64),
    value: { negotiation_date: date, actors: ['Target', 'Buyer'], position_owner: 'Target', disclosed_position: statement },
    coded_search_eligible: true, held_fields: [], source: [{ evidence_span_id: id, quotation: `${statement} Target and Buyer.` }]
  });
  const matching = [
    negotiation('a', '2025-01-01', 'Target rejected the request for exclusivity from Buyer.'),
    negotiation('b', '2025-01-11', 'Target accepted exclusivity with Buyer.')
  ];
  const runtimeProvider = selected => ({
    metadata: async () => ({ ...metadata, requestContext: selected }),
    questionInput: async () => ({ reading_revision: selection.reading_revision,
      index: { index_id: 'saved-index', records: selected.registration_key === 'saved' ? matching : [matching[0]] } })
  });
  const filters = parseFilters({ event1: 'exclusivity_resisted', event2: 'exclusivity_granted', party: 'Buyer' });
  const result = await searchCompletedDeals({ catalogue, filters, runtimeProvider });
  assert.equal(result.searchedCount, 2); assert.equal(result.matchedCount, 1);
  assert.deepEqual(result.deals.map(deal => deal.key), ['sample']);
  assert.deepEqual(result.deals[0].matches[0].steps.map(step => step.label),
    ['Exclusivity rejected or resisted', 'Exclusivity accepted or granted']);
});

test('saved searches survive reload, keep only safe filters and deduplicate exact links', () => {
  let value = null;
  const storage = { getItem: () => value, setItem: (_, next) => { value = next; } };
  const filters = { q: 'best & final', deal: 'sample' };
  saveQuery(storage, filters, 'Best and final');
  saveQuery(storage, filters, 'Renamed');
  assert.equal(readSavedQueries(storage).length, 1);
  assert.equal(readSavedQueries(storage)[0].label, 'Renamed');
  assert.equal(searchHref(filters), '/storylines/explore?q=best+%26+final&deal=sample');
  assert.equal(removeQuery(storage, filters).length, 0);
  value = JSON.stringify([{ label: 'Injected', filters: { href: 'javascript:bad()' } }]);
  assert.deepEqual(readSavedQueries(storage), []);
  value = '{broken'; assert.deepEqual(readSavedQueries(storage), []);
});
