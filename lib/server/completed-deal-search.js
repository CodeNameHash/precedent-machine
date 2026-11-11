'use strict';

const { loadCompletedDealCatalogue, readingHref } = require('./completed-deal-catalogue');
const { privateEnvironment } = require('./registered-combined-reading-page');
const { preparedSearchRuntimeForSelection } = require('./prepared-search-inputs');
const { authenticateReviewer } = require('./phase1b-review-route');
const { getOrderedPattern, getPatternForEvents } = require('../storylines/ordered-query-patterns');
const { isPublicCombinedPreviewEnvironment } = require('./public-combined-preview-read-access');
const { isEvent, MODES } = require('../storylines/completed-search-vocabulary');
const { RESULT_TYPES, resultTypes, groupResultWording, matchesWording } = require('../storylines/search-wording');
const { recordAttributions } = require('../storylines/statement-attribution');

function parseFilters(query = {}) {
  const eventKeys = ['event1', 'event2'];
  const keys = ['q', 'deal', 'party', 'from', 'to', 'pattern', ...eventKeys, 'mode', 'concept', 'type', 'collection', 'agreementPage'];
  if (Object.keys(query).some(key => !keys.includes(key))
    || Object.values(query).some(value => typeof value !== 'string' || value.length > 300)) throw Error('QUERY_INVALID');
  const filters = Object.fromEntries(keys.map(key => [key, (query[key] || '').trim()]));
  if (filters.pattern && !getOrderedPattern(filters.pattern)) throw Error('QUERY_INVALID');
  if (filters.type && !RESULT_TYPES.some(type => type.key === filters.type)) throw Error('QUERY_INVALID');
  if (filters.mode && !MODES.some(mode => mode.key === filters.mode)
    || filters.concept && !isEvent(filters.concept)) throw Error('QUERY_INVALID');
  const events = eventKeys.map(key => filters[key]).filter(Boolean);
  if (events.length) {
    const contiguous = eventKeys.slice(0, events.length).every((key, index) => filters[key] === events[index])
      && eventKeys.slice(events.length).every(key => !filters[key]);
    const eventPattern = contiguous && events.length >= 2 ? getPatternForEvents(events) : null;
    const genericSequence = contiguous && events.length === 2 && events.every(isEvent);
    if ((!eventPattern && !genericSequence) || filters.pattern && filters.pattern !== eventPattern?.key) throw Error('QUERY_INVALID');
    if (eventPattern) filters.pattern = eventPattern.key;
  }
  if (filters.pattern && filters.concept || filters.event1 && filters.concept) throw Error('QUERY_INVALID');
  for (const key of ['from', 'to']) {
    if (!filters[key]) continue;
    const date = new Date(filters[key] + 'T00:00:00.000Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filters[key]) || !Number.isFinite(+date)
      || date.toISOString().slice(0, 10) !== filters[key]) throw Error('QUERY_INVALID');
  }
  if (filters.from && filters.to && filters.from > filters.to) throw Error('QUERY_INVALID');
  if (filters.collection && !['negotiations', 'agreements', 'both'].includes(filters.collection)) throw Error('QUERY_INVALID');
  if (filters.agreementPage && (!/^[1-9]\d{0,4}$/.test(filters.agreementPage)
    || !['agreements', 'both'].includes(filters.collection) || !filters.q)) throw Error('QUERY_INVALID');
  if (['agreements', 'both'].includes(filters.collection)
    && (filters.mode && filters.mode !== 'language' || ['pattern', 'event1', 'event2', 'concept', 'party', 'from', 'to'].some(key => filters[key]))) throw Error('QUERY_INVALID');
  if (filters.collection === 'agreements' && filters.type) throw Error('QUERY_INVALID');
  return filters;
}

async function searchCompletedDeals({ catalogue, filters, runtimeProvider = preparedSearchRuntimeForSelection }) {
  const chosen = filters.deal ? catalogue.deals.filter(row => row.key === filters.deal) : catalogue.deals;
  if (filters.deal && !chosen.length) throw Error('QUERY_INVALID');
  const query = Object.fromEntries(['q', 'party', 'from', 'to', 'concept'].filter(key => filters[key]).map(key => [key, filters[key]]));
  if (!Object.keys(query).length && !filters.pattern && !filters.event1) return null;
  const searchedDeals = await Promise.all(chosen.map(async deal => {
    if (deal.state !== 'ready') return { key: deal.key, label: deal.label, unavailable: true };
    try {
      const runtime = await runtimeProvider(deal.selection);
      const metadata = await runtime.metadata(deal.selection);
      if (metadata.readingRevision !== deal.revision) throw Error('QUERY_REVISION_CHANGED');
      if (filters.pattern || filters.event1) {
        const prepared = await runtime.questionInput(deal.selection);
        if (prepared.reading_revision !== deal.revision || prepared.index.index_id !== metadata.indexId) {
          throw Error('QUERY_REVISION_CHANGED');
        }
        const patternResult = filters.pattern
          ? require('./ordered-pattern-query').queryOrderedPattern({ index: prepared.index, patternKey: filters.pattern, deal, filters })
          : require('./completed-event-sequence').queryEventSequence({ index: prepared.index, deal, filters });
        return { key: deal.key, label: deal.label, revision: deal.revision, unavailable: false,
          href: deal.href || readingHref(deal.selection), ...patternResult };
      }
      const result = await runtime.search(deal.selection, { mode: 'search', index: metadata.indexId, ...query });
      const results = [...result.results];
      let cursor = result.next_cursor;
      const seen = new Set();
      while (cursor) {
        if (seen.has(cursor) || results.length > 2000) throw Error('QUERY_PAGE_LIMIT');
        seen.add(cursor);
        const page = await runtime.search(deal.selection, { mode: 'search', index: metadata.indexId, ...query, cursor });
        results.push(...page.results); cursor = page.next_cursor;
      }
      const passages = [...(result.background_passages?.results || [])];
      cursor = result.background_passages?.next_cursor;
      const passageCursors = new Set();
      while (cursor) {
        if (passageCursors.has(cursor) || passages.length > 2000) throw Error('QUERY_PAGE_LIMIT');
        passageCursors.add(cursor);
        const page = await runtime.search(deal.selection, { mode: 'passages', index: metadata.indexId, q: filters.q, cursor });
        passages.push(...page.results); cursor = page.next_cursor;
      }
      let records = new Map();
      let background = [];
      if (results.length && runtime.questionInput) {
        const prepared = await runtime.questionInput(deal.selection);
        if (prepared.reading_revision !== deal.revision || prepared.index.index_id !== metadata.indexId) throw Error('QUERY_REVISION_CHANGED');
        records = new Map(prepared.index.records.map(record => [record.record_ref.record_id, record]));
        background = prepared.index.background_passages || [];
      }
      const owners=new Map();
      for(const record of records.values())if(record.owner_event_id&&record.coded_search_eligible!==false&&!record.withheld_group_id){
        if(!owners.has(record.owner_event_id))owners.set(record.owner_event_id,[]);
        owners.get(record.owner_event_id).push(record);
      }
      const bidderNames = [...records.values()].filter(record => record.record_ref.concept_id === 'bid.proposal'
        && record.coded_search_eligible !== false && !record.withheld_group_id && !record.held_fields?.length)
        .flatMap(record => record.value?.bidder || []);
      const enriched = results.map(row => ({ ...row,
        result_types: resultTypes([...(owners.get(row.id)||[]),
          ...(row.matched_records || []).map(record => records.get(record.record_ref.record_id) || record)]),
        matched_records: (row.matched_records || []).map(record => ({ ...record,
          source: records.get(record.record_ref.record_id)?.source || [],
          attributions: recordAttributions(records.get(record.record_ref.record_id) || record,
            { dealLabel: deal.label, bidderNames }) })) }));
      const matchingRows = filters.q ? enriched.filter(row => row.matched_records.some(record =>
        record.source.some(source => source.quotation && matchesWording(source.quotation, filters.q)))) : enriched;
      const sourcePassages = passages.filter(passage=>matchesWording(passage.text,filters.q));
      const wording = groupResultWording(matchingRows, sourcePassages, filters.q);
      for (const group of wording.groups) {
        const normal = text => text.toLowerCase().replace(/\s+/g, ' ').trim();
        group.contexts = background.filter(passage => normal(passage.text).includes(normal(group.text)));
      }
      return { key: deal.key, label: deal.label, revision: deal.revision, unavailable: false,
        href: readingHref(deal.selection, 'search', query), coverage: result.coverage,
        results: matchingRows, wordingGroups: wording.groups,
        typeCounts: Object.fromEntries(RESULT_TYPES.map(type => [type.key, matchingRows.filter(row => row.result_types.includes(type.key)).length])),
        passages: { ...result.background_passages, next_cursor: null, results: wording.passages }, hasMore: false };
    } catch (error) {
      const candidate = error.code || error.message;
      const code = /^[A-Z][A-Z0-9_]{1,100}$/.test(candidate || '') ? candidate : 'UNEXPECTED';
      console.error('COMPLETED_DEAL_SEARCH_UNAVAILABLE', deal.key, code);
      return { key: deal.key, label: deal.label, unavailable: true };
    }
  }));
  const deals = searchedDeals.filter(deal => !deal.unavailable && (filters.pattern || filters.event1
    ? deal.matches.length > 0
    : deal.wordingGroups?.length > 0 || !filters.q && deal.results.length > 0 || deal.passages?.results?.length > 0));
  return { deals, mode: filters.pattern || filters.event1 ? 'pattern' : 'words',
    ...(filters.pattern ? { pattern: getOrderedPattern(filters.pattern) } : filters.event1
      ? { pattern: searchedDeals.find(deal => !deal.unavailable)?.pattern || null } : {}),
    searchedCount: searchedDeals.filter(deal => !deal.unavailable).length,
    matchedCount: deals.length,
    typeCounts: Object.fromEntries(RESULT_TYPES.map(type => [type.key, searchedDeals.reduce((sum, deal) => sum + (deal.typeCounts?.[type.key] || 0), 0)])),
    unavailableDeals: searchedDeals.filter(deal => deal.unavailable).map(({key, label}) => ({key, label})),
    unavailableCount: searchedDeals.filter(deal => deal.unavailable).length };
}

async function loadCompletedDealSearchPage({ req, res, query = {}, env = process.env }, {
  authenticate = authenticateReviewer, catalogueLoader = loadCompletedDealCatalogue,
  registryLoader = require('./deal-terms-product').loadTermsRegistry,
  runtimeProvider = preparedSearchRuntimeForSelection } = {}) {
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
  const [originalCatalogue, terms] = await Promise.all([catalogueLoader(), registryLoader()]);
  const catalogue = terms.deals.length ? require('./deal-terms-product').combineCatalogue(originalCatalogue, terms) : originalCatalogue;
  try {
    const includesAgreements = ['agreements', 'both'].includes(filters.collection);
    if (includesAgreements && !terms.deals.length) return { notFound: true };
    const agreementResults = includesAgreements
      ? require('./general-agreement-search').searchAgreementCollection({ registry: terms, catalogue, filters }) : null;
    const selected = filters.deal ? catalogue.deals.find(deal => deal.key === filters.deal) : null;
    if (filters.deal && !selected) return { notFound: true };
    if (selected?.state === 'terms_only' && !includesAgreements) return { notFound: true };
    const skipNegotiations = filters.collection === 'agreements' || selected?.state === 'terms_only';
    const result = skipNegotiations ? filters.q ? { deals: [], mode: 'words', searchedCount: 0, matchedCount: 0,
      typeCounts: {}, unavailableDeals: [], unavailableCount: 0 } : null
      : await searchCompletedDeals({ catalogue: originalCatalogue, filters, runtimeProvider });
    return { props: { catalogue, filters, result, ...(includesAgreements ? { agreementResults } : {}) } };
  } catch (error) {
    if (error.message === 'QUERY_INVALID') return { notFound: true };
    throw error;
  }
}

module.exports = { parseFilters, searchCompletedDeals, loadCompletedDealSearchPage };
