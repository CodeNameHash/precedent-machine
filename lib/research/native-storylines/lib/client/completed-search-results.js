'use strict';

const { RESULT_TYPES, groupResultWording, normal } = require('../../../../../storylines/lib/storylines/search-wording');
const { searchHref } = require('./completed-deal-queries');

function validResultType(type) {
  return RESULT_TYPES.some(item => item.key === type) ? type : '';
}

function selectSearchResults(result, type, query = '') {
  const selected = validResultType(type);
  if (!result || result.mode === 'pattern' || !selected) return result;
  const deals = result.deals.flatMap(deal => {
    const results = (deal.results || []).filter(row => row.result_types?.includes(selected));
    const wording = groupResultWording(results, [], query);
    for (const group of wording.groups) {
      group.contexts = [...new Map((deal.wordingGroups || []).flatMap(row => row.contexts || [])
        .filter(passage => normal(passage.text).includes(normal(group.text)))
        .map(passage => [passage.passage_id, passage])).values()];
    }
    if (!wording.groups.length && (query || !results.length)) return [];
    return [{ ...deal, results, wordingGroups: wording.groups,
      passages: { ...deal.passages, results: [], next_cursor: null } }];
  });
  return { ...result, deals, matchedCount: deals.length };
}

function newSearchFilters(filters = {}) {
  const { type, ...next } = filters;
  return next;
}

function localTypeFromHref(href, filters) {
  let url;
  try { url = new URL(href, 'http://search.local'); } catch { return null; }
  if (url.pathname !== '/research/storylines/explore') return null;
  const next = Object.fromEntries(url.searchParams);
  if (searchHref(newSearchFilters(next)) !== searchHref(newSearchFilters(filters))) return null;
  return validResultType(next.type);
}

async function changeResultType(router, filters, type) {
  const options = { shallow: true, scroll: false };
  // The original history entry must also be shallow so Back does not fetch it again.
  await router.replace(searchHref(filters), undefined, options);
  return router.push(searchHref({ ...filters, type: validResultType(type) }), undefined, options);
}

module.exports = { validResultType, selectSearchResults, newSearchFilters, localTypeFromHref, changeResultType };
