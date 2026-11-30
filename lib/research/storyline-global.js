'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { openCohortDatabase } = require('./cohort-database');
const { resolveSeedDatabase, seedDatabaseConfigured } = require('./seed-database');
const { seedAccessStatus } = require('./seed-access');
const { matchesPublishedAgreement } = require('./published-agreement');
const pins = require('./story-readings/manifest.json');
const { storyKeys } = require('./native-deal-links');
const records = require('./private/storyline-companies.json');
const { companyIdentity } = require('./native-storylines/lib/storylines/company-identity');
const { buildCompanyProfiles } = require('./native-storylines/lib/server/company-profiles');
const { searchAgreementCollection } = require('./native-storylines/lib/server/general-agreement-search');
const { selectTermsPage } = require('./native-storylines/lib/server/corpus-terms-page');
const { parseFilters, searchCompletedDeals } = require('./native-storylines/lib/server/completed-deal-search');

let published;
function registry(filename) {
  if (!matchesPublishedAgreement(filename)) return {deals:[], unavailableCount:0};
  published ??= JSON.parse(gunzipSync(readFileSync(join(process.cwd(), 'lib/research/private/storyline-terms.json.gz'))));
  return published;
}

function eligibleReadings(filename) {
  const db = openCohortDatabase(filename);
  const byTransaction = new Map();
  try {
    for (const {id,links} of db.prepare('SELECT id,links FROM deals').all()) {
      for (const link of JSON.parse(links || '[]')) {
        if (!link.url?.startsWith('/storylines/deals/')) continue;
        const url = new URL(link.url, 'https://research.invalid');
        const transaction = url.pathname.split('/').pop();
        const pin = pins[transaction];
        if (pin && storyKeys[id] === pin.key && records[pin.key] && ['registration_key','selection_kind','reading_revision'].every(key =>
          url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === pin[key])) {
          byTransaction.set(transaction,{id, ...records[pin.key]});
        }
      }
    }
    return byTransaction;
  } finally { db.close(); }
}

function scopeLinks(value, readings) {
  if (typeof value === 'string' && value.startsWith('/storylines/deals/')) {
    const url = new URL(value, 'https://research.invalid');
    const match = readings.get(url.pathname.split('/').pop());
    if (!match) throw Error('Unregistered Storylines link');
    const query = new URLSearchParams({deal:match.id});
    for (const [key,val] of url.searchParams) {
      if (!['selection_kind','registration_key','reading_revision','deal'].includes(key)) query.append(key,val);
    }
    const search = query.get('view') === 'search';
    if (search) query.delete('view');
    return '/research/storyline' + (search ? '-search' : '') + '?' + query + url.hash;
  }
  if (typeof value === 'string' && /^\/storylines\/(?:companies|terms)(?:[/?#]|$)/.test(value)) {
    return '/research' + value;
  }
  if (Array.isArray(value)) return value.map(row => scopeLinks(row, readings));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,scopeLinks(item, readings)]));
  return value;
}

async function loadPage({req,res,query={},params={}}, route) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return {notFound:true};
  if (route === 'home') {
    const needle = typeof query.nl === 'string' ? query.nl.trim().slice(0,300) : '';
    return {redirect:{destination:needle ? '/research/storylines/explore?'+new URLSearchParams({q:needle}) : '/research/storylines/deals', permanent:false}};
  }
  if (route === 'search') return {props:{initialCatalogue:{
    schema:'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes:[]
  }}};
  if (route === 'compare') return {props:{initialAvailability:{
    schema:'storylines-ordinary-analysis-comparison-availability/1.0.0',
    state:'CORPUS_READ_SCOPE_REQUIRED', comparison_enabled:false, corpus_read_scope:null,
    comparison_universe:null, search_index:null, eligible_releases:[],
    missing_inputs:['CORPUS_READ_SCOPE','EXACT_ELIGIBLE_RELEASE_IDS','ELIGIBLE_POSITIVE_FACTS',
      'SEARCH_INDEX_VERSION','COMPARISON_UNIVERSE_VERSION']
  }}};
  if (route === 'deals' && query.saved === '1') return {props:{earlier:true}};
  const filename = await resolveSeedDatabase();
  const readings = eligibleReadings(filename);
  const terms = registry(filename);
  const entries = Object.values(records).map(row=>readings.get(row.catalogue.selection.transaction_id)).filter(Boolean);
  const stories = {deals:entries.map(row=>row.catalogue), unavailableCount:0};
  const termRows = terms.deals.map(({transactionId,label,href,target,buyer}) => ({
    key:'terms-'+transactionId, label, transactionId,target,buyer, state:'terms_only', termsHref:href
  }));
  const catalogue = {...stories, deals:[...stories.deals,...termRows], termsAvailable:!!termRows.length};
  const props = result => ({props:scopeLinks(result,readings)});
  if (route === 'deals') return props({catalogue});
  if (route.startsWith('companies/')) {
    const profiles = entries.map(row=>row.profile);
    const bms = require('./bms-acquisitions').readBmsAcquisitions(filename);
    for (const profile of require('./private/storyline-bms-companies.json')) {
      const verified = bms.find(entry=>entry.slug===profile.key && entry.announced===profile.announcedOn
        && (entry.targetType==='private' || entry.dealId));
      if (verified) profiles.push({...profile,acquisitionHref:'/research/bms?target='+verified.slug});
    }
    const companies = buildCompanyProfiles([...profiles, ...termRows.map(row=>({
      ...row,target:companyIdentity(row.target),buyer:companyIdentity(row.buyer),bidders:[],
      coverageNote:'Agreement terms are available. The negotiation history has not been added.'
    }))]);
    if (params.companyId) {
      const company = companies.find(item => item.id === params.companyId);
      return company ? props({company}) : {notFound:true};
    }
    return props({catalogue:{companies:companies.map(({deals,...row})=>row)}});
  }
  if (route.startsWith('terms/')) {
    if (!termRows.length || Object.keys(query).some(key=>!['transactionId','page','family','claim','q'].includes(key))
      || Object.values(query).some(v=>typeof v!=='string'||v.length>300)
      || (query.page && !/^[1-9]\d{0,4}$/.test(query.page))) return {notFound:true};
    if (params.transactionId) {
      const term = terms.deals.find(row=>row.transactionId===params.transactionId);
      const deal = term && selectTermsPage(term,query);
      return deal ? props({deal:{...deal,storyline:null}}) : {notFound:true};
    }
    const q = (query.q || '').trim();
    try {
      const results = searchAgreementCollection({registry:terms,catalogue,filters:{q,agreementPage:query.page}});
      return props({results,query:q});
    } catch(error) { if(error.message==='QUERY_INVALID') return {notFound:true}; throw error; }
  }
  if (route === 'explore') {
    try {
      const {dealPage, ...search} = query;
      if (dealPage !== undefined && (typeof dealPage !== 'string' || !/^[1-9]\d?$/.test(dealPage))) return {notFound:true};
      const filters = parseFilters(search);
      if (dealPage) filters.dealPage = dealPage;
      const selected = filters.deal && catalogue.deals.find(row=>row.key===filters.deal);
      if (filters.deal && !selected) return {notFound:true};
      const agreements = ['agreements','both'].includes(filters.collection);
      if ((agreements && !terms.deals.length) || (selected?.state==='terms_only'&&!agreements)) return {notFound:true};
      const agreementResults = agreements ? searchAgreementCollection({registry:terms,catalogue,filters}) : null;
      const result = filters.collection === 'agreements' || selected?.state === 'terms_only'
        ? filters.q ? { deals:[],mode:'words',searchedCount:0,matchedCount:0,typeCounts:{},unavailableDeals:[],unavailableCount:0 } : null
        : await searchCompletedDeals({catalogue:stories,filters,runtimeProvider:selection =>
            require('./storyline-search').getSearchRuntime(readings.get(selection.transaction_id).id)});
      // A broad wording search can exceed the hosting response limit with all
      // quotations and duplicated SSR markup. Preserve every match by paging deals.
      const page = Number(dealPage || 1);
      if (result?.deals.length > 1 && Buffer.byteLength(JSON.stringify(result)) > 900000) {
        const selected = require('./native-storylines/lib/client/completed-search-results')
          .selectSearchResults(result, filters.type, filters.q);
        if (page > Math.max(1,selected.deals.length)) return {notFound:true};
        return props({catalogue,filters,agreementResults, result:{...selected,
          deals:selected.deals.slice(page-1,page), dealPagination:{page,total:selected.deals.length}}});
      }
      if (page > 1) return {notFound:true};
      return props({catalogue,filters,result,agreementResults});
    } catch(error) { if(error.message==='QUERY_INVALID') return {notFound:true}; throw error; }
  }
  return {notFound:true};
}

module.exports = {loadPage};
