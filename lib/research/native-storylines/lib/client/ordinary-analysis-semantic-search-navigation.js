'use strict';

const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const KEYS = new Set(['semantic', 'scope', 'q']);
const VERSIONS = new WeakMap();

function fail() { throw new Error('ORDINARY_ANALYSIS_SEMANTIC_SEARCH_NAVIGATION_INVALID'); }
function safeText(value) {
  return typeof value === 'string' && value.trim() === value && value.length >= 3
    && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
}
function scopes(catalogue) {
  const rows = catalogue?.scopes;
  if (!Array.isArray(rows) || rows.length === 0) fail();
  const keys = rows.map(row => row?.scope_key);
  if (keys.some(key => !SCOPE.test(key || '')) || new Set(keys).size !== keys.length) fail();
  return new Set(keys);
}
function assertQuery(query, catalogue) {
  const allowed = scopes(catalogue);
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || Object.keys(query).sort().join('\0') !== ['cursor', 'limit', 'schema', 'scope_keys', 'text'].sort().join('\0')
    || query.schema !== 'storylines-ordinary-analysis-semantic-search-query/1.0.0'
    || !Array.isArray(query.scope_keys) || query.scope_keys.length < 1 || query.scope_keys.length > 10
    || new Set(query.scope_keys).size !== query.scope_keys.length
    || query.scope_keys.some(key => !allowed.has(key)) || !safeText(query.text)
    || query.cursor !== null || query.limit !== 20) fail();
  return structuredClone(query);
}
function one(params, key) {
  const values = params.getAll(key);
  if (values.length > 1) fail();
  return values.length === 1 ? values[0] : null;
}
function ordinaryAnalysisSemanticSearchHref(query, catalogue, pathname = '/research/storylines/search') {
  const selected = assertQuery(query, catalogue);
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.includes('?')
    || pathname.includes('#')) fail();
  const params = new URLSearchParams({ semantic: '1' });
  selected.scope_keys.forEach(key => params.append('scope', key));
  params.set('q', selected.text);
  return `${pathname}?${params}`;
}
function decodeOrdinaryAnalysisSemanticSearchLocation(search, catalogue) {
  const params = new URLSearchParams(search || '');
  if (!params.has('semantic')) return null;
  if ([...params.keys()].some(key => !KEYS.has(key)) || one(params, 'semantic') !== '1') fail();
  return assertQuery({ schema: 'storylines-ordinary-analysis-semantic-search-query/1.0.0',
    scope_keys: params.getAll('scope'), text: one(params, 'q'), cursor: null, limit: 20 }, catalogue);
}
function mutationVersion(windowObject) { return VERSIONS.get(windowObject) || 0; }
function pushOrdinaryAnalysisSemanticSearchLocation(query, catalogue, windowObject = window) {
  if (!windowObject?.history?.pushState || typeof windowObject.location?.pathname !== 'string') fail();
  const href = ordinaryAnalysisSemanticSearchHref(query, catalogue, windowObject.location.pathname);
  const state = windowObject.history.state;
  const nextState = state && typeof state === 'object' && !Array.isArray(state) && state.__N === true
    ? { ...state, url: href, as: href, options: { ...state.options, shallow: true, scroll: false } }
    : state;
  windowObject.history.pushState(nextState, '', href);
  VERSIONS.set(windowObject, mutationVersion(windowObject) + 1);
  return href;
}
function observeOrdinaryAnalysisSemanticSearchLocation({ windowObject = window, catalogue,
  onChange, onInvalid }) {
  if (!windowObject?.addEventListener || !windowObject?.removeEventListener
    || typeof onChange !== 'function' || typeof onInvalid !== 'function') fail();
  let lastSearch;
  let lastVersion = mutationVersion(windowObject);
  const listener = () => {
    const search = windowObject.location.search || '';
    const version = mutationVersion(windowObject);
    if (search === lastSearch && version === lastVersion) return;
    lastSearch = search; lastVersion = version;
    try { onChange(decodeOrdinaryAnalysisSemanticSearchLocation(search, catalogue)); }
    catch (error) { onInvalid(error); }
  };
  const pageShow = event => { if (event?.persisted === true) listener(); };
  const pageHide = () => { lastSearch = undefined; lastVersion = mutationVersion(windowObject); };
  windowObject.addEventListener('popstate', listener);
  windowObject.addEventListener('pageshow', pageShow);
  windowObject.addEventListener('pagehide', pageHide);
  return () => {
    windowObject.removeEventListener('popstate', listener);
    windowObject.removeEventListener('pageshow', pageShow);
    windowObject.removeEventListener('pagehide', pageHide);
  };
}

module.exports = { decodeOrdinaryAnalysisSemanticSearchLocation,
  observeOrdinaryAnalysisSemanticSearchLocation, ordinaryAnalysisSemanticSearchHref,
  pushOrdinaryAnalysisSemanticSearchLocation };
