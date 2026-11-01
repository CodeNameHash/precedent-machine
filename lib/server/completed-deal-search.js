'use strict';

const { loadCompletedDealCatalogue, readingHref } = require('./completed-deal-catalogue');
const { searchRuntimeForSelection, privateEnvironment } = require('./registered-combined-reading-page');
const { authenticateReviewer } = require('./phase1b-review-route');
const { getOrderedPattern, getPatternForEvents } = require('../storylines/ordered-query-patterns');
const { isPublicCombinedPreviewEnvironment } = require('./public-combined-preview-read-access');

function parseFilters(query = {}) {
  const eventKeys = ['event1', 'event2'];
  const keys = ['q', 'deal', 'party', 'from', 'to', 'pattern', ...eventKeys];
  if (Object.keys(query).some(key => !keys.includes(key))
    || Object.values(query).some(value => typeof value !== 'string' || value.length > 300)) throw Error('QUERY_INVALID');
  const filters = Object.fromEntries(keys.map(key => [key, (query[key] || '').trim()]));
  if (filters.pattern && !getOrderedPattern(filters.pattern)) throw Error('QUERY_INVALID');
  const events = eventKeys.map(key => filters[key]).filter(Boolean);
  if (events.length) {
    const contiguous = eventKeys.slice(0, events.length).every((key, index) => filters[key] === events[index])
      && eventKeys.slice(events.length).every(key => !filters[key]);
    const eventPattern = contiguous && events.length >= 2 ? getPatternForEvents(events) : null;
    if (!eventPattern || filters.pattern && filters.pattern !== eventPattern.key) throw Error('QUERY_INVALID');
    filters.pattern = eventPattern.key;
  }
  for (const key of ['from', 'to']) {
    if (!filters[key]) continue;
    const date = new Date(filters[key] + 'T00:00:00.000Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filters[key]) || !Number.isFinite(+date)
      || date.toISOString().slice(0, 10) !== filters[key]) throw Error('QUERY_INVALID');
  }
  if (filters.from && filters.to && filters.from > filters.to) throw Error('QUERY_INVALID');
  return filters;
}

async function searchCompletedDeals({ catalogue, filters, runtimeProvider = searchRuntimeForSelection }) {
  const chosen = filters.deal ? catalogue.deals.filter(row => row.key === filters.deal) : catalogue.deals;
  if (filters.deal && !chosen.length) throw Error('QUERY_INVALID');
  const query = Object.fromEntries(['q', 'party', 'from', 'to'].filter(key => filters[key]).map(key => [key, filters[key]]));
  if (!Object.keys(query).length && !filters.pattern) return null;
  const searchedDeals = await Promise.all(chosen.map(async deal => {
    if (deal.state !== 'ready') return { key: deal.key, label: deal.label, unavailable: true };
    try {
      const runtime = await runtimeProvider(deal.selection);
      const metadata = await runtime.metadata(deal.selection);
      if (metadata.readingRevision !== deal.revision) throw Error('QUERY_REVISION_CHANGED');
      if (filters.pattern) {
        const prepared = await runtime.questionInput(deal.selection);
        if (prepared.reading_revision !== deal.revision || prepared.index.index_id !== metadata.indexId) {
          throw Error('QUERY_REVISION_CHANGED');
        }
        const patternResult = require('./ordered-pattern-query').queryOrderedPattern({ index: prepared.index,
          patternKey: filters.pattern, deal, filters });
        return { key: deal.key, label: deal.label, revision: deal.revision, unavailable: false,
          href: deal.href || readingHref(deal.selection), ...patternResult };
      }
      const result = await runtime.search(deal.selection, { mode: 'search', index: metadata.indexId, ...query });
      return { key: deal.key, label: deal.label, revision: deal.revision, unavailable: false,
        href: readingHref(deal.selection, 'search', query), coverage: result.coverage,
        results: result.results, passages: result.background_passages, hasMore: !!result.next_cursor };
    } catch (error) {
      const code = /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message || '') ? error.message : 'UNEXPECTED';
      console.error('COMPLETED_DEAL_SEARCH_UNAVAILABLE', deal.key, code);
      return { key: deal.key, label: deal.label, unavailable: true };
    }
  }));
  const deals = searchedDeals.filter(deal => !deal.unavailable && (filters.pattern
    ? deal.matches.length > 0
    : deal.results.length > 0 || deal.passages?.results?.length > 0));
  return { deals, mode: filters.pattern ? 'pattern' : 'words',
    ...(filters.pattern ? { pattern: getOrderedPattern(filters.pattern) } : {}),
    searchedCount: searchedDeals.filter(deal => !deal.unavailable).length,
    matchedCount: deals.length,
    unavailableCount: searchedDeals.filter(deal => deal.unavailable).length };
}

async function loadCompletedDealSearchPage({ req, res, query = {}, env = process.env }, {
  authenticate = authenticateReviewer, catalogueLoader = loadCompletedDealCatalogue,
  runtimeProvider = searchRuntimeForSelection } = {}) {
  if (!privateEnvironment(env) || env.STORYLINES_SAVED_PREVIEW_ENABLED !== '1') return { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Authorization');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try { authenticate(req, env); } catch {
    if (isPublicCombinedPreviewEnvironment(req, env)) {
      res.statusCode = 200;
      res.removeHeader?.('WWW-Authenticate');
    } else {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { authenticationRequired: true } };
    }
  }
  let filters;
  try { filters = parseFilters(query); } catch { return { notFound: true }; }
  const catalogue = await catalogueLoader();
  try {
    return { props: { catalogue, filters, result: await searchCompletedDeals({ catalogue, filters, runtimeProvider }) } };
  } catch (error) {
    if (error.message === 'QUERY_INVALID') return { notFound: true };
    throw error;
  }
}

module.exports = { parseFilters, searchCompletedDeals, loadCompletedDealSearchPage };
