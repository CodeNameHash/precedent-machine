'use strict';

const core = require('./completed-deal-search-core');
const { loadCompletedDealCatalogue } = require('./completed-deal-catalogue');
const { privateEnvironment } = require('./registered-combined-reading-page');
const { preparedSearchRuntimeForSelection } = require('./prepared-search-inputs');
const { authenticateReviewer } = require('./phase1b-review-route');
const { isPublicCombinedPreviewEnvironment } = require('./public-combined-preview-read-access');

const { parseFilters } = core;
function searchCompletedDeals({ runtimeProvider = preparedSearchRuntimeForSelection, ...options }) {
  return core.searchCompletedDeals({ ...options, runtimeProvider });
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
