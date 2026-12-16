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
const { companyIdentity } = require('../../storylines/lib/storylines/company-identity');
const { buildCompanyProfiles } = require('../../storylines/lib/server/company-profiles-index');
const { searchAgreementCollection } = require('../../storylines/lib/server/general-agreement-search');
const { selectTermsPage } = require('../../storylines/lib/server/corpus-terms-page');
const { parseFilters, searchCompletedDeals } = require('../../storylines/lib/server/completed-deal-search-core');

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

// Use the registered transaction to reconcile abbreviations against the exact
// legal names in the directory. A shared acquirer alone never adds a reading.
function cohortCompanyDeals(filename, profiles, registeredIds) {
  const db = openCohortDatabase(filename);
  try {
    const rows = db.prepare('SELECT id,target,buyer,announced FROM deals ORDER BY announced DESC,id').all();
    const parties = new Map();
    for (const row of rows) {
      const profile = registeredIds.get(row.id);
      if (profile) for (const role of ['target','buyer']) {
        const entity = profile[role];
        if (entity) parties.set(row[role],{...entity,aliases:[...new Set([...entity.aliases,row[role]])]});
      }
    }
    for (const row of rows) {
      const existing = registeredIds.get(row.id);
      const recordHref = '/research/seed?'+new URLSearchParams({deal:row.id});
      if (existing) {
        existing.recordHref = recordHref;
        existing.seedId = row.id;
        for (const role of ['target','buyer']) if (parties.has(row[role])) existing[role] = parties.get(row[role]);
        continue;
      }
      const label = row.target + ' / ' + row.buyer;
      profiles.push({key:row.id,seedId:row.id,label,announcedOn:row.announced,state:'directory',bidders:[],recordHref,
        target:parties.get(row.target) || companyIdentity(row.target),
        buyer:parties.get(row.buyer) || companyIdentity(row.buyer)});
    }
    return profiles;
  } finally { db.close(); }
}

function agreementDestination(term, claimId) {
  if (!term) return null;
  const query = new URLSearchParams({deal:'d13',section:'agreement'});
  if (claimId) {
    const claim = term.documents.flatMap(document => document.claims).find(row => row.claim_occurrence_id === claimId);
    const publishedId = claim?.producer_fact?.review_item_id;
    if (!publishedId) return null;
    query.set('claim',publishedId);
  }
  return '/research/seed?' + query;
}

function scopeLinks(value, readings, terms) {
  // Older scoped adapters emit /research/storylines bookmarks before binding.
  if (typeof value === 'string' && value.startsWith('/research/storylines/')) value = value.slice('/research'.length);
  if (typeof value === 'string' && value.startsWith('/storylines/terms/')) {
    const url = new URL(value, 'https://research.invalid');
    const term = terms.deals.find(row=>row.transactionId === url.pathname.split('/').pop());
    const destination = agreementDestination(term,url.searchParams.get('claim'));
    if (!destination) throw Error('Unregistered agreement citation');
    return destination;
  }
  if (typeof value === 'string' && value.startsWith('/storylines/companies/')) {
    return value.replace('/storylines/companies/','/research/companies/');
  }
  if (typeof value === 'string' && value.startsWith('/storylines/deals/')) {
    const url = new URL(value, 'https://research.invalid');
    const match = readings.get(url.pathname.split('/').pop());
    if (!match) throw Error('Unregistered reading citation');
    const view = url.searchParams.get('view') || 'timeline';
    const query = new URLSearchParams({deal:match.id,section:view === 'advisers' ? 'advisers' : 'process'});
    if (view !== 'advisers') query.set('view',view);
    for (const [key,val] of url.searchParams) {
      if (!['selection_kind','registration_key','reading_revision','deal','view'].includes(key)) query.append(key,val);
    }
    return '/research/seed?' + query + url.hash;
  }
  if (Array.isArray(value)) return value.map(row => scopeLinks(row, readings, terms));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,scopeLinks(item, readings, terms)]));
  return value;
}

async function ownerContext({req,res}) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  return await seedAccessStatus(req) === 200 && seedDatabaseConfigured();
}

async function redirectBookmark(context, route) {
  if (!await ownerContext(context)) return {notFound:true};
  const {query={},params={}}=context;
  const redirect = destination => ({redirect:{destination,permanent:false}});
  const queryLink = (path, criteria) => {
    const filter = new URLSearchParams(Object.entries(criteria).filter(([,v])=>typeof v==='string' && v.length<=300));
    return path+(filter.size?'?'+filter:'');
  };
  if (route==='home' && typeof query.nl==='string' && query.nl.trim()) return redirect(queryLink('/research/process-search',{q:query.nl.trim()}));
  if (route==='home' || route==='deals') return redirect('/research/seed?review=storyline');
  if (route==='compare') return redirect('/research/compare');
  if ((route==='explore' || route==='search') && query.collection==='agreements') return redirect(queryLink('/research/terms',{q:query.q,page:query.agreementPage}));
  if (route==='explore' || route==='search') return redirect(queryLink('/research/process-search',route==='explore' || query.collection==='both'?query:{q:query.q}));
  if (route==='terms') return redirect(queryLink('/research/terms',{q:query.q,page:query.page}));
  if (route==='companies') return redirect('/research/companies');
  if (route==='company' && /^[a-z0-9][a-z0-9-]{0,199}$/.test(params.companyId)) return redirect('/research/companies/'+params.companyId);
  if (route==='term') {
    if (Object.keys(query).some(key=>!['transactionId','family','page','claim'].includes(key))
      || Object.values(query).some(v=>typeof v!=='string' || v.length>300)
      || [query.page,query.findingsPage].some(page=>page !== undefined && !/^[1-9]\d{0,4}$/.test(page))) return {notFound:true};
    const term=registry(await resolveSeedDatabase()).deals.find(row=>row.transactionId===params.transactionId);
    if (!term) return {notFound:true};
    const selected=selectTermsPage(term,query);
    if (!selected) return {notFound:true};
    const claim=query.claim || ((query.family || query.page) && selected.documents[0]?.claims[0]?.claim_occurrence_id);
    const destination=agreementDestination(term,claim);
    return destination ? redirect(destination) : {notFound:true};
  }
  return {notFound:true};
}

async function loadPage(context, route, loadHistoric) {
  if (!await ownerContext(context)) return {notFound:true};
  const {query={},params={}}=context;
  const filename = await resolveSeedDatabase();
  const readings = eligibleReadings(filename);
  const terms = registry(filename);
  const entries = Object.values(records).map(row=>readings.get(row.catalogue.selection.transaction_id)).filter(Boolean);
  const stories = {deals:entries.map(row=>row.catalogue), unavailableCount:0};
  const termRows = terms.deals.map(({transactionId,label,href,target,buyer}) => ({
    key:'terms-'+transactionId, label, transactionId,target,buyer, state:'terms_only', termsHref:href
  }));
  const catalogue = {...stories, deals:[...stories.deals,...termRows], termsAvailable:!!termRows.length};
  const props = result => ({props:scopeLinks(result,readings,terms)});
  if (route.startsWith('companies/')) {
    const registeredIds = new Map(entries.map(row=>[row.id,{...row.profile}]));
    const profiles = [...registeredIds.values()];
    const bms = require('./bms-acquisitions').readBmsAcquisitions(filename);
    for (const profile of require('./private/storyline-bms-companies.json')) {
      const verified = bms.find(entry=>entry.slug===profile.key && entry.announced===profile.announcedOn
        && (entry.targetType==='private' || entry.dealId));
      if (!verified) continue;
      const associated = {...profile, supplemental:!verified.dealId,
        recordHref:verified.dealId ? '/research/seed?deal='+verified.dealId : '/research/seed?deal=bms-'+encodeURIComponent(verified.slug)};
      profiles.push(associated);
      if (verified.dealId) registeredIds.set(verified.dealId,associated);
    }
    for (const row of termRows) {
      const profile={...row,target:companyIdentity(row.target),buyer:companyIdentity(row.buyer),bidders:[],
        coverageNote:'The published agreement is available.'};
      registeredIds.set('d13',profile);
      profiles.push(profile);
    }
    const companies = buildCompanyProfiles(cohortCompanyDeals(filename,profiles,registeredIds),{companiesBase:'/research/companies'});
    if (params.companyId) {
      const company = companies.find(item => item.id === params.companyId);
      if (!company) return {notFound:true};
      const buyerDeals = company.deals.filter(row=>row.roles.includes('buyer') && row.deal.seedId)
        .map(row=>({id:row.deal.seedId,key:row.deal.key}));
      return props({company,insights:require('./company-insights').buildCompanyInsights(filename,buyerDeals)});
    }
    return props({catalogue:{companies:companies.map(({deals,...row})=>row)}});
  }
  if (route === 'terms/index') {
    if (Object.keys(query).some(key=>!['page','findingsPage','q'].includes(key))
      || Object.values(query).some(v=>typeof v!=='string'||v.length>300)
      || [query.page,query.findingsPage].some(page=>page !== undefined && !/^[1-9]\d{0,4}$/.test(page))) return {notFound:true};
    const q = (query.q || '').trim();
    try {
      const results = searchAgreementCollection({registry:terms,catalogue,filters:{q,agreementPage:query.page},termsBase:'/research/storylines/terms'});
      const findings = await require('./corpus-agreement-search').searchCorpusAgreementFindings(filename,q,Number(query.findingsPage || 1),loadHistoric);
      if (findings.page > 1 && !findings.rows.length) return {notFound:true};
      return props({results,findings,query:q,agreements:termRows.map(row=>({label:row.label,href:row.termsHref}))});
    } catch(error) { if(error.message==='QUERY_INVALID') return {notFound:true}; throw error; }
  }
  if (route === 'explore') {
    try {
      const {dealPage, recordPage, ...search} = query;
      if (recordPage && (typeof recordPage !== 'string' || !/^[1-9]\d{0,3}$/.test(recordPage))) return {notFound:true};
      if (dealPage !== undefined && (typeof dealPage !== 'string' || !/^[1-9]\d?$/.test(dealPage))) return {notFound:true};
      const filters = parseFilters(search);
      const termsQuery = new URLSearchParams();
      if (filters.q) termsQuery.set('q',filters.q);
      if (filters.agreementPage) termsQuery.set('page',filters.agreementPage);
      const termsDestination = '/research/terms'+(termsQuery.size?'?'+termsQuery:'');
      if (filters.collection==='agreements') return {redirect:{destination:termsDestination,permanent:false}};
      const agreementHref = filters.collection==='both' ? termsDestination : null;
      if (filters.deal?.startsWith('terms-') && agreementHref) {
        if (!termRows.some(row=>row.key===filters.deal)) return {notFound:true};
        filters.deal='d13';
      }
      if (dealPage) filters.dealPage = dealPage;
      if (recordPage) filters.recordPage = recordPage;
      const seedProcess = require('./corpus-process-search').searchSeedProcess(filename,new Map(entries.map(row=>[row.id,row.catalogue.key])),filters,Number(recordPage || 1));
      if (recordPage && seedProcess.page>1 && !seedProcess.rows.length) return {notFound:true};
      const seedSelected = filters.deal && seedProcess.deals.some(row=>row.key===filters.deal);
      if (seedSelected && (filters.collection==='agreements' || filters.pattern || filters.event1 || filters.concept || filters.mode && filters.mode!=='language')) return {notFound:true};
      const selected = filters.deal && catalogue.deals.find(row=>row.key===filters.deal);
      if (filters.deal && !selected && !seedSelected) return {notFound:true};
      if (selected?.state==='terms_only') return {notFound:true};
      const result = seedSelected
        ? (filters.q || filters.party || filters.from || filters.to) ? { deals:[],mode:'words',searchedCount:0,matchedCount:0,typeCounts:{},unavailableDeals:[],unavailableCount:0 } : null
        : await searchCompletedDeals({catalogue:stories,filters,runtimeProvider:selection =>
            require('./storyline-search').getSearchRuntime(readings.get(selection.transaction_id).id)});
      // A broad wording search can exceed the hosting response limit with all
      // quotations and duplicated SSR markup. Preserve every match by paging deals.
      const page = Number(dealPage || 1);
      if (result?.deals.length > 1 && Buffer.byteLength(JSON.stringify(result)) > 900000) {
        const selected = require('../../storylines/lib/client/completed-search-results')
          .selectSearchResults(result, filters.type, filters.q);
        if (page > Math.max(1,selected.deals.length)) return {notFound:true};
        return props({catalogue,filters,seedProcess,agreementHref, result:{...selected,
          deals:selected.deals.slice(page-1,page), dealPagination:{page,total:selected.deals.length}}});
      }
      if (page > 1) return {notFound:true};
      return props({catalogue,filters,result,seedProcess,agreementHref});
    } catch(error) { if(error.message==='QUERY_INVALID') return {notFound:true}; throw error; }
  }
  return {notFound:true};
}

module.exports = {loadPage,redirectBookmark};
