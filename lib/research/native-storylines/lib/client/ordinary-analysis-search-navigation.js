'use strict';

const { isOrdinarySearchEvent }
  = require('../../../../../storylines/lib/storylines/ordinary-analysis-search-vocabulary');

const QUERY_KEYS = Object.freeze(['schema', 'scope_keys', 'bidder', 'event', 'date_from',
  'date_to', 'cursor', 'limit', 'text', 'topic']);
const QUERY_1_2_KEYS = Object.freeze([...QUERY_KEYS, 'response_category']);
const RESPONSE_CATEGORIES = new Set(['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL',
  'CONCERN_WITHOUT_REJECTION']);
const LOCATION_KEYS = new Set(['search', 'scope', 'bidder', 'event', 'from', 'to', 'text', 'topic',
  'response']);
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HISTORY_MUTATION_VERSIONS = new WeakMap();

function fail() { throw new Error('ORDINARY_ANALYSIS_SEARCH_NAVIGATION_INVALID'); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function canonicalDate(value) {
  if (value === null) return true;
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
function safeText(value, maximum) {
  return value === null || (typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value));
}
function assertQuery(value) {
  const version1_2 = value?.schema === 'storylines-ordinary-analysis-search-query/1.2.0';
  if (!exactKeys(value, version1_2 ? QUERY_1_2_KEYS : QUERY_KEYS)
    || (!version1_2 && value.schema !== 'storylines-ordinary-analysis-search-query/1.1.0')
    || !Array.isArray(value.scope_keys) || value.scope_keys.length === 0
    || value.scope_keys.length > 10 || new Set(value.scope_keys).size !== value.scope_keys.length
    || value.scope_keys.some(key => typeof key !== 'string' || !SCOPE.test(key))
    || !safeText(value.bidder, 120)
    || (value.event !== null && !isOrdinarySearchEvent(value.event))
    || !canonicalDate(value.date_from) || !canonicalDate(value.date_to)
    || (value.date_from && value.date_to && value.date_from > value.date_to)
    || value.cursor !== null || value.limit !== 20
    || !safeText(value.text, 200) || !['PROPOSAL_RESPONSE', null].includes(value.topic)
    || (version1_2 && (![null, ...RESPONSE_CATEGORIES].includes(value.response_category)
      || value.topic !== 'PROPOSAL_RESPONSE'))) fail();
  return structuredClone(value);
}
function catalogueScopeKeys(catalogue) {
  if (!Array.isArray(catalogue?.scopes) || catalogue.scopes.length === 0) fail();
  const keys = catalogue.scopes.map(scope => scope?.scope_key);
  if (keys.some(key => typeof key !== 'string' || !SCOPE.test(key))
    || new Set(keys).size !== keys.length) fail();
  return new Set(keys);
}
function one(params, key) {
  const values = params.getAll(key);
  if (values.length > 1) fail();
  return values.length === 1 ? values[0] : null;
}

function ordinaryAnalysisSearchHref(query, pathname = '/research/storylines/search') {
  const selected = assertQuery(query);
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.includes('?')
    || pathname.includes('#')) fail();
  const params = new URLSearchParams({ search: '1' });
  selected.scope_keys.forEach(key => params.append('scope', key));
  if (selected.schema === 'storylines-ordinary-analysis-search-query/1.2.0') {
    params.set('response', selected.response_category || '');
  }
  for (const [key, value] of [['bidder', selected.bidder], ['event', selected.event],
    ['from', selected.date_from], ['to', selected.date_to], ['text', selected.text],
    ['topic', selected.topic]]) {
    if (value !== null && value !== undefined) params.set(key, value);
  }
  return `${pathname}?${params}`;
}

function historyStateForHref(state, href) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || state.__N !== true) return state;
  if (typeof state.url !== 'string' || typeof state.as !== 'string'
    || !state.options || typeof state.options !== 'object' || Array.isArray(state.options)) fail();
  return { ...state, url: href, as: href,
    options: { ...state.options, shallow: true, scroll: false } };
}

function historyMutationVersion(windowObject) {
  return HISTORY_MUTATION_VERSIONS.get(windowObject) || 0;
}

function recordHistoryMutation(windowObject) {
  HISTORY_MUTATION_VERSIONS.set(windowObject, historyMutationVersion(windowObject) + 1);
}

function decodeOrdinaryAnalysisSearchLocation(search, catalogue) {
  const params = new URLSearchParams(search || '');
  if (!params.has('search')) return null;
  if ([...params.keys()].some(key => !LOCATION_KEYS.has(key)) || one(params, 'search') !== '1') fail();
  const allowedScopes = catalogueScopeKeys(catalogue);
  const scopes = params.getAll('scope');
  if (scopes.length === 0 || scopes.length > 10 || new Set(scopes).size !== scopes.length
    || scopes.some(key => !allowedScopes.has(key))) fail();
  const responsePresent = params.has('response');
  const responseValue = one(params, 'response');
  const responseCategory = responseValue || null;
  const value = assertQuery({ schema: responsePresent
    ? 'storylines-ordinary-analysis-search-query/1.2.0'
    : 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: scopes, bidder: one(params, 'bidder'), event: one(params, 'event'),
    date_from: one(params, 'from'), date_to: one(params, 'to'), cursor: null, limit: 20,
    text: one(params, 'text'), topic: one(params, 'topic'),
    ...(responsePresent ? { response_category: responseCategory } : {}) });
  return value;
}

function replaceOrdinaryAnalysisSearchLocation(query, windowObject = window) {
  if (!windowObject?.history?.replaceState || typeof windowObject.location?.pathname !== 'string') fail();
  const href = ordinaryAnalysisSearchHref(query, windowObject.location.pathname);
  windowObject.history.replaceState(historyStateForHref(windowObject.history.state, href), '', href);
  recordHistoryMutation(windowObject);
  return href;
}

function pushOrdinaryAnalysisSearchLocation(query, windowObject = window) {
  if (!windowObject?.history?.pushState || typeof windowObject.location?.pathname !== 'string') fail();
  const href = ordinaryAnalysisSearchHref(query, windowObject.location.pathname);
  windowObject.history.pushState(historyStateForHref(windowObject.history.state, href), '', href);
  recordHistoryMutation(windowObject);
  return href;
}

function observeOrdinaryAnalysisSearchLocation({ windowObject = window, catalogue,
  onChange, onInvalid }) {
  if (!windowObject?.addEventListener || !windowObject?.removeEventListener
    || typeof onChange !== 'function' || typeof onInvalid !== 'function') fail();
  let lastSearch;
  let lastMutationVersion = historyMutationVersion(windowObject);
  const listener = () => {
    const search = windowObject.location.search || '';
    const mutationVersion = historyMutationVersion(windowObject);
    if (search === lastSearch && mutationVersion === lastMutationVersion) return;
    lastSearch = search;
    lastMutationVersion = mutationVersion;
    try { onChange(decodeOrdinaryAnalysisSearchLocation(windowObject.location.search, catalogue)); }
    catch (error) { onInvalid(error); }
  };
  const pageShow = event => { if (event?.persisted === true) listener(); };
  const pageHide = () => {
    lastSearch = undefined;
    lastMutationVersion = historyMutationVersion(windowObject);
  };
  windowObject.addEventListener('popstate', listener);
  windowObject.addEventListener('pageshow', pageShow);
  windowObject.addEventListener('pagehide', pageHide);
  return () => {
    windowObject.removeEventListener('popstate', listener);
    windowObject.removeEventListener('pageshow', pageShow);
    windowObject.removeEventListener('pagehide', pageHide);
  };
}

async function reloadOrdinaryAnalysisSearchLocation({ search, catalogue, searcher, isCurrent }) {
  if (typeof searcher !== 'function' || typeof isCurrent !== 'function') fail();
  const query = decodeOrdinaryAnalysisSearchLocation(search, catalogue);
  if (!query) return null;
  const result = await searcher(query);
  return isCurrent() ? { query, result, stale: false } : { query, result: null, stale: true };
}

module.exports = { decodeOrdinaryAnalysisSearchLocation, observeOrdinaryAnalysisSearchLocation,
  ordinaryAnalysisSearchHref, pushOrdinaryAnalysisSearchLocation, reloadOrdinaryAnalysisSearchLocation,
  replaceOrdinaryAnalysisSearchLocation };
