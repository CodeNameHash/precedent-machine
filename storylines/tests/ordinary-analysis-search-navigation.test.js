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

function fakeWindow(initialSearch = '', initialState = { page: 'search' }) {
  const listeners = { popstate: new Set(), pageshow: new Set(), pagehide: new Set() };
  const entries = [{ href: initialSearch || '/storylines/search', state: initialState }];
  let entry = 0;
  function select(saved) {
    const parsed = new URL(saved.href, 'https://search.example');
    windowObject.location.pathname = parsed.pathname;
    windowObject.location.search = parsed.search;
    windowObject.history.state = saved.state;
  }
  const windowObject = { location: { pathname: '/storylines/search', search: initialSearch },
    history: { state: initialState, replaceState(state, _title, href) {
      entries[entry] = { href, state }; select(entries[entry]);
    }, pushState(state, _title, href) {
      entries.splice(entry + 1); entries.push({ href, state }); entry += 1; select(entries[entry]);
    }, back() {
      if (entry === 0) return;
      entry -= 1; select(entries[entry]);
      for (const listener of listeners.popstate) listener({ type: 'popstate' });
    } },
    addEventListener(type, listener) { listeners[type]?.add(listener); },
    removeEventListener(type, listener) { listeners[type]?.delete(listener); },
    dispatchPop(search) {
      this.location.search = search;
      for (const listener of listeners.popstate) listener({ type: 'popstate' });
    },
    dispatchPageShow(search, persisted = true) {
      this.location.search = search;
      for (const listener of listeners.pageshow) listener({ type: 'pageshow', persisted });
    },
    dispatchPageHide(persisted = true) {
      for (const listener of listeners.pagehide) listener({ type: 'pagehide', persisted });
    },
    navigate(href) {
      entries.splice(entry + 1); entries.push({ href,
        state: { url: href, as: href, options: {}, __N: true, key: 'event-key' } });
      entry += 1; select(entries[entry]);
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

test('saved response category URL round-trips 1.2 without upgrading old 1.1 links', () => {
  const categorised = query({ schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    response_category: 'OUTRIGHT_REJECTION' });
  const href = ordinaryAnalysisSearchHref(categorised);
  const parsed = new URL(href, 'https://search.example');
  assert.equal(parsed.searchParams.get('response'), 'OUTRIGHT_REJECTION');
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(parsed.search, catalogue), categorised);
  const allResponses = query({ schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    response_category: null });
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(
    new URL(ordinaryAnalysisSearchHref(allResponses), 'https://search.example').search, catalogue),
  allResponses);
  const oldHref = ordinaryAnalysisSearchHref(query());
  assert.equal(new URL(oldHref, 'https://search.example').searchParams.has('response'), false);
  assert.equal(decodeOrdinaryAnalysisSearchLocation(
    new URL(oldHref, 'https://search.example').search, catalogue).schema,
  'storylines-ordinary-analysis-search-query/1.1.0');
});

test('saved URLs refuse a syntactically valid unknown event concept', () => {
  assert.throws(() => decodeOrdinaryAnalysisSearchLocation(
    '?search=1&scope=metsera-pfizer-draft&event=invented.semantic', catalogue),
  /ORDINARY_ANALYSIS_SEARCH_NAVIGATION_INVALID/);
  assert.throws(() => ordinaryAnalysisSearchHref(query({ event: 'invented.semantic' })),
    /ORDINARY_ANALYSIS_SEARCH_NAVIGATION_INVALID/);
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

test('supported search, broader search, event and two Back steps preserve exact URL order', () => {
  const first = query({ text: 'first executed search' });
  const second = query({ text: 'second executed search' });
  const restored = [];
  const locations = [];
  const states = [];
  const nextState = { url: '/storylines/search', as: '/storylines/search',
    options: { _shouldResolveHref: false }, __N: true, key: 'search-key' };
  const windowObject = fakeWindow('', nextState);
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  pushOrdinaryAnalysisSearchLocation(first, windowObject);
  locations.push(`${windowObject.location.pathname}${windowObject.location.search}`);
  states.push(structuredClone(windowObject.history.state));
  pushOrdinaryAnalysisSearchLocation(second, windowObject);
  locations.push(`${windowObject.location.pathname}${windowObject.location.search}`);
  states.push(structuredClone(windowObject.history.state));
  windowObject.navigate('/storylines/deals/metsera?job_id=ordinary-analysis-job%3Aexact#occurrence');
  locations.push(`${windowObject.location.pathname}${windowObject.location.search}`);
  windowObject.history.back();
  locations.push(`${windowObject.location.pathname}${windowObject.location.search}`);
  windowObject.history.back();
  locations.push(`${windowObject.location.pathname}${windowObject.location.search}`);
  stop();
  assert.deepEqual(restored, [second, first]);
  assert.deepEqual(locations, [ordinaryAnalysisSearchHref(first), ordinaryAnalysisSearchHref(second),
    '/storylines/deals/metsera?job_id=ordinary-analysis-job%3Aexact',
    ordinaryAnalysisSearchHref(second), ordinaryAnalysisSearchHref(first)]);
  assert.deepEqual(states.map(state => ({ url: state.url, as: state.as,
    shallow: state.options.shallow, scroll: state.options.scroll, key: state.key })), [
    { url: ordinaryAnalysisSearchHref(first), as: ordinaryAnalysisSearchHref(first),
      shallow: true, scroll: false, key: 'search-key' },
    { url: ordinaryAnalysisSearchHref(second), as: ordinaryAnalysisSearchHref(second),
      shallow: true, scroll: false, key: 'search-key' }
  ]);
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(windowObject.location.search, catalogue), first);
});

test('an explicit search after Back cannot hide a later return to the same URL', () => {
  const first = query({ text: 'first executed search' });
  const second = query({ text: 'second executed search' });
  const restored = [];
  const windowObject = fakeWindow();
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  pushOrdinaryAnalysisSearchLocation(first, windowObject);
  windowObject.navigate('/storylines/deals/metsera?job_id=ordinary-analysis-job%3Aexact#occurrence');
  windowObject.history.back();
  pushOrdinaryAnalysisSearchLocation(second, windowObject);
  windowObject.history.back();
  stop();
  assert.deepEqual(restored, [first, first]);
  assert.deepEqual(decodeOrdinaryAnalysisSearchLocation(windowObject.location.search, catalogue), first);
});

test('each BFCache return observes an unchanged Search URL once', () => {
  const first = query({ text: 'first executed search' });
  const search = new URL(ordinaryAnalysisSearchHref(first), 'https://search.example').search;
  const restored = [];
  const windowObject = fakeWindow(search);
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  windowObject.dispatchPageHide(true);
  windowObject.dispatchPageShow(search, true);
  windowObject.dispatchPop(search);
  windowObject.dispatchPageHide(true);
  windowObject.dispatchPageShow(search, true);
  windowObject.dispatchPop(search);
  stop();
  assert.deepEqual(restored, [first, first]);
});

test('persisted page restoration observes the current URL once and clears a bare Search entry', () => {
  const supported = query({ text: 'supported search' });
  const broader = query({ scope_keys: ['metsera-pfizer-draft'], bidder: null,
    event: null, date_from: null, date_to: null, text: null, topic: 'PROPOSAL_RESPONSE' });
  const restored = [];
  const windowObject = fakeWindow();
  const stop = observeOrdinaryAnalysisSearchLocation({ windowObject, catalogue,
    onChange: value => restored.push(value), onInvalid: error => { throw error; } });
  pushOrdinaryAnalysisSearchLocation(supported, windowObject);
  pushOrdinaryAnalysisSearchLocation(broader, windowObject);
  windowObject.dispatchPageShow(new URL(ordinaryAnalysisSearchHref(broader),
    'https://search.example').search, true);
  windowObject.dispatchPop(windowObject.location.search);
  windowObject.dispatchPageShow('', true);
  stop();
  windowObject.dispatchPageShow(new URL(ordinaryAnalysisSearchHref(supported),
    'https://search.example').search, true);
  assert.deepEqual(restored, [broader, null]);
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
