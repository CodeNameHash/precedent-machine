'use strict';

// The research process search (/research/process-search) keeps its saved
// searches apart from Sale Process explore and pages deals and records.
// Both are configurations of the Sale Process implementations.
const { createDealQueries, distinctDisclosedValue } = require('../../storylines/lib/client/completed-deal-queries');
const { createSearchResults } = require('../../storylines/lib/client/completed-search-results');

const queries = createDealQueries({
  key: 'biotech-storylines.saved-searches.v1',
  path: '/research/process-search',
  fields: ['q', 'deal', 'party', 'from', 'to', 'pattern', 'event1', 'event2', 'mode', 'concept', 'type', 'collection', 'agreementPage', 'dealPage', 'recordPage'],
});
const searchResults = createSearchResults(queries);

module.exports = { queries: { ...queries, distinctDisclosedValue }, searchResults };
