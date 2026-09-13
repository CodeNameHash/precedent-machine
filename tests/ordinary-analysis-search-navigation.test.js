'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  decodeOrdinaryAnalysisSearchLocation,
  observeOrdinaryAnalysisSearchLocation,
  ordinaryAnalysisSearchHref,
  pushOrdinaryAnalysisSearchLocation,
  reloadOrdinaryAnalysisSearchLocation,
  replaceOrdinaryAnalysisSearchLocation
} = require('../lib/client/ordinary-analysis-search-navigation');

const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes: [
  { scope_key: 'metsera-pfizer-draft' }, { scope_key: 'secureworks-sophos-reviewed' }
] };

function query(changes = {}) {
  return { schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'],
    bidder: 'Pfizer', event: 'governance.decision', date_from: '2025-01-01',
    date_to: '2025-09-30', cursor: null, limit: 20,
    text: 'Encouraging other actively engaged parties', topic: 'PROPOSAL_RESPONSE',
    ...changes };
}

function fakeWindow(initialSearch = '') {
  const listeners = new Set();
  const entries = [initialSearch];
  let entry = 0;
  function select(href) {
    const parsed = new URL(href, 'https://search.example');
    windowObject.location.pathname = parsed.pathname;
    windowObject.location.search = parsed.search;
  }
  const windowObject = { location: { pathname: '/storylines/search', search: initialSearch },
    history: { state: { page: 'search' }, replaceState(state, _title, href) {
      this.state = state;
      entries[entry] = href; select(href);
    }, pushState(state, _title, href) {
      this.state = state; entries.splice(entry + 1); entries.push(href); entry += 1; select(href);
    }, back() {
      if (entry === 0) return;
      entry -= 1; select(entries[entry]);
      for (const listener of listeners) listener();
    } },
    addEventListener(type, listener) { if (type === 'popstate') listeners.add(listener); },
    removeEventListener(type, listener) { if (type === 'popstate') listeners.delete(listener); },
    dispatchPop(search) {
      this.location.search = search;
      for (const listener of listeners) listener();
    } };
  return windowObject;
}

test('executed search URL preserves filters and selected saved scopes without result or authority data', () => {
  const href = ordinaryAnalysisSearchHref(query(), '/storylines/search');
  const parsed = new URL(href, 'https://search.example');
  assert.equal(parsed.pathname, '/storylines/search');
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(parsed.search, catalogue), query());
  assert.equal(parsed.searchParams.has('job_id'), false);
  assert.equal(parsed.searchParams.has('storyline_release_id'), false);
  assert.equal(parsed.searchParams.has('result'), false);
  assert.equal(href.includes('ordinary-analysis-job:'), false);
});

test('Back and Forward restore only the exact bounded URL query', () => {
  const first = new URL(ordinaryAnalysisSearchHref(query({ text: 'first search' })),
    'https://search.example').search;
  const secondQuery = query({ scope_keys: ['metsera-pfizer-draft'], bidder: null,
    event: null, date_from: null, date_to: null, text: 'second search', topic: null });
  const second = new URL(ordinaryAnalysisSearchHref(secondQuery), 'https://search.example').search;
  const restored = [];
  const windowObject = fakeWindow();
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  windowObject.dispatchPop(first);
  windowObject.dispatchPop(second);
  stop();
  windowObject.dispatchPop(first);
  assert.deepEqual(restored, [query({ text: 'first search' }), secondQuery]);
});

test('executed search A then executed search B pushes history so Back restores A', () => {
  const first = query({ text: 'first executed search' });
  const second = query({ text: 'second executed search' });
  const restored = [];
  const windowObject = fakeWindow();
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  pushOrdinaryAnalysisSearchLocation(first, windowObject);
  pushOrdinaryAnalysisSearchLocation(second, windowObject);
  windowObject.history.back();
  stop();
  assert.deepEqual(restored, [first]);
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(windowObject.location.search, catalogue), first);
});

test('marked URL state refuses duplicate, malformed, unknown-scope and foreign parameters', () => {
  assert.equal(decodeOrdinaryAnalysisSearchLocation('', catalogue), null);
  const valid = new URL(ordinaryAnalysisSearchHref(query()), 'https://search.example');
  for (const search of [
    `${valid.search}&text=duplicate`, `${valid.search}&job_id=foreign`,
    '?search=1&scope=unknown-scope', '?search=1&scope=metsera-pfizer-draft&from=2025-02-30',
    '?search=1&scope=metsera-pfizer-draft&from=2025-09-30&to=2025-01-01'
  ]) assert.throws(() => decodeOrdinaryAnalysisSearchLocation(search, catalogue),
    /ORDINARY_ANALYSIS_SEARCH_NAVIGATION_INVALID/);
});

test('location replacement keeps the current history entry and a late restored result is discarded', async () => {
  const windowObject = fakeWindow();
  const expected = query({ text: 'return search' });
  replaceOrdinaryAnalysisSearchLocation(expected, windowObject);
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(windowObject.location.search, catalogue), expected);
  assert.deepEqual(windowObject.history.state, { page: 'search' });

  let current = true;
  let finish;
  const pending = reloadOrdinaryAnalysisSearchLocation({ search: windowObject.location.search,
    catalogue, searcher: async submitted => {
      assert.deepEqual(submitted, expected);
      return new Promise(resolve => { finish = resolve; });
    }, isCurrent: () => current });
  current = false;
  finish({ marker: 'stale result' });
  assert.deepEqual(await pending, { query: expected, result: null, stale: true });
});
