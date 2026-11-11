'use strict';

const path = require('node:path');
const releaseConfig = require('../../server-data/deal-terms-releases.json');
const { termsHref } = require('../storylines/deal-terms-presentation');
const HASH = /^[a-f0-9]{64}$/;
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200;

function validateConfig(config) {
  if (config?.schema !== 'deal-terms-releases/1' || !Array.isArray(config.releases)
    || config.releases.length > 16) throw Error('DEAL_TERMS_CONFIG_INVALID');
  const corpora = new Set(), transactions = new Set();
  for (const release of config.releases) {
    if (!HASH.test(release.corpus_id || '') || !HASH.test(release.package_digest || '')
      || !HASH.test(release.bundle_digest || '') || corpora.has(release.corpus_id)
      || !Array.isArray(release.transactions) || !release.transactions.length || release.transactions.length > 100) {
      throw Error('DEAL_TERMS_CONFIG_INVALID');
    }
    corpora.add(release.corpus_id);
    for (const row of release.transactions) {
      if (!HASH.test(row.transaction_id || '') || transactions.has(row.transaction_id)
        || !text(row.label) || row.target != null && !text(row.target)
        || row.buyer != null && !text(row.buyer)) throw Error('DEAL_TERMS_CONFIG_INVALID');
      transactions.add(row.transaction_id);
    }
  }
  return config;
}

async function loadTermsRegistry({ config = releaseConfig,
  storeRoot = path.join(process.cwd(), 'server-data/deal-terms-store'),
  packageLoader = require('./deal-terms-package-store').loadDealTermsPackage } = {}) {
  validateConfig(config);
  const deals = [], unavailable = [];
  for (const release of config.releases) {
    let loaded;
    try { loaded = await packageLoader({ storeRoot, digest: release.package_digest,
      trustedBundleDigests: [release.bundle_digest] }); } catch { loaded = null; }
    const expected = new Set(release.transactions.map(row => row.transaction_id));
    const actual = new Set(loaded?.documents?.map(row => row.transaction_id));
    if (loaded?.state !== 'AVAILABLE' || loaded.corpus_id !== release.corpus_id
      || loaded.package_digest !== release.package_digest || expected.size !== actual.size
      || [...expected].some(id => !actual.has(id))) {
      unavailable.push(release.corpus_id); continue;
    }
    for (const row of release.transactions) deals.push({ transactionId: row.transaction_id,
      label: row.label, target: row.target || null, buyer: row.buyer || null, href: termsHref(row.transaction_id),
      packageDigest: loaded.package_digest, releaseId: loaded.production_release_id,
      documents: loaded.documents.filter(document => document.transaction_id === row.transaction_id) });
  }
  return { deals, unavailableCount: unavailable.length };
}

function combineCatalogue(catalogue, terms) {
  const byId = new Map(terms.deals.map(deal => [deal.transactionId, deal]));
  const deals = catalogue.deals.map(deal => {
    const id = deal.selection?.transaction_id;
    const termsDeal = byId.get(id);
    if (!termsDeal) return deal;
    byId.delete(id);
    return { ...deal, termsHref: termsDeal.href, termsDocumentCount: termsDeal.documents.length };
  });
  for (const deal of byId.values()) deals.push({ key: `terms-${deal.transactionId}`, label: deal.label,
    state: 'terms_only', termsHref: deal.href, termsDocumentCount: deal.documents.length,
    transactionId: deal.transactionId, target: deal.target, buyer: deal.buyer });
  return { ...catalogue, deals, termsAvailable: terms.deals.length > 0 };
}

async function loadUnifiedDealCatalogue() {
  const catalogue = await require('./completed-deal-catalogue').loadCompletedDealCatalogue();
  const terms = await loadTermsRegistry();
  return terms.deals.length ? combineCatalogue(catalogue, terms) : catalogue;
}

async function attachTermsToReading(result, transactionId, { registryLoader = loadTermsRegistry, env = process.env } = {}) {
  const reading = require('../storylines/reading-page-payload').restoreReadingPreview(result?.props?.registeredCombinedReading);
  const bindingId = reading?.binding?.transaction_id
    || result?.props?.registeredCombinedSearch?.metadata?.requestContext?.transaction_id;
  if (env.STORYLINES_SAVED_PREVIEW_ENABLED !== '1' || bindingId !== transactionId
    || typeof transactionId !== 'string' || !HASH.test(transactionId)
    || !result?.props?.registeredCombinedReading && !result?.props?.registeredCombinedSearch) return result;
  const terms = await registryLoader();
  const deal = terms.deals.find(row => row.transactionId === transactionId);
  return deal ? { ...result, props: { ...result.props, agreementTermsHref: deal.href } } : result;
}

async function loadUnifiedCompanyProfiles() {
  const { loadCompanyProfiles, buildCompanyProfiles } = require('./completed-company-profiles');
  const profiles = await loadCompanyProfiles();
  const terms = await loadTermsRegistry();
  if (!terms.deals.length) return profiles;
  const { companyIdentity } = require('../storylines/company-identity');
  const deals = new Map(profiles.companies.flatMap(company => company.deals.map(row => [row.deal.key, row.deal])));
  for (const term of terms.deals) {
    const existing = [...deals.values()].find(deal => deal.transactionId === term.transactionId);
    if (existing) { deals.set(existing.key, { ...existing, termsHref: term.href }); continue; }
    const context = { transactionId: term.transactionId, dealName: term.label };
    deals.set(`terms-${term.transactionId}`, { key: `terms-${term.transactionId}`, label: term.label,
      transactionId: term.transactionId, target: companyIdentity(term.target, context),
      buyer: companyIdentity(term.buyer, context), state: 'terms_only', bidders: [], termsHref: term.href,
      coverageNote: 'Agreement terms are available. The negotiation history has not been added.' });
  }
  return { ...profiles, companies: buildCompanyProfiles([...deals.values()]) };
}

async function loadTermsPage({ req, res, params = {}, query = {}, env = process.env }, {
  registryLoader = loadTermsRegistry,
  catalogueLoader = require('./completed-deal-catalogue').loadCompletedDealCatalogue,
  authenticate = require('./phase1b-review-route').authenticateReviewer } = {}) {
  const { privateEnvironment } = require('./registered-combined-reading-page');
  const { isPublicCombinedPreviewEnvironment } = require('./public-combined-preview-read-access');
  if (!privateEnvironment(env) || env.STORYLINES_SAVED_PREVIEW_ENABLED !== '1') return { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Authorization'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try { authenticate(req, env); } catch {
    if (!isPublicCombinedPreviewEnvironment(req, env)) {
      res.statusCode = 401; res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { authenticationRequired: true } };
    }
    res.statusCode = 200; res.removeHeader?.('WWW-Authenticate');
  }
  const id = params.transactionId;
  if (id !== undefined && (typeof id !== 'string' || !HASH.test(id)) || Object.keys(query).some(key => !['q', 'page', 'transactionId'].includes(key))
    || query.transactionId !== undefined && query.transactionId !== id
    || query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 300)
    || query.page !== undefined && (typeof query.page !== 'string' || !/^[1-9]\d{0,4}$/.test(query.page))) return { notFound: true };
  const registry = await registryLoader();
  if (!registry.deals.length) return { notFound: true };
  if (id) {
    const deal = registry.deals.find(row => row.transactionId === id);
    if (!deal) return { notFound: true };
    const catalogue = await catalogueLoader();
    return { props: { deal: { ...deal,
      storyline: catalogue.deals.find(row => row.selection?.transaction_id === deal.transactionId) || null } } };
  }
  const q = (query.q || '').trim();
  const matches = require('../storylines/deal-terms-presentation').searchTerms(registry.deals, q);
  const page = Number(query.page || 1), pageSize = 40, offset = (page - 1) * pageSize;
  if (page > 1 && (!matches || offset >= matches.length)) return { notFound: true };
  return { props: { query: q, results: matches === null ? null : { rows: matches.slice(offset, offset + pageSize),
    total: matches.length, page, pageSize, hasMore: offset + pageSize < matches.length } } };
}

module.exports = { validateConfig, loadTermsRegistry, combineCatalogue, loadUnifiedDealCatalogue,
  attachTermsToReading, loadUnifiedCompanyProfiles, loadTermsPage };
