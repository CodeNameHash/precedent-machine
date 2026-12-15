'use strict';

const { loadCompletedDealCatalogue, readingHref } = require('./completed-deal-catalogue');
const { readingRuntimeForSelection, privateEnvironment } = require('./registered-combined-reading-page');
const { authenticateReviewer } = require('./phase1b-review-route');
const { isPublicCombinedPreviewEnvironment } = require('./public-combined-preview-read-access');
const { companyIdentity, companyHref } = require('../storylines/company-identity');
const { dealParties } = require('../storylines/presentation-party-name');
const { bidderMovement } = require('../storylines/process-bid-movement');
const { acquisitionProposalScope, isAssetProposal, isNonCompanyProposal } = require('../storylines/acquisition-proposal-scope');
const acquisitionIntake = require('../../server-data/acquisition-intake.json');

function bidderOrigin(event, revision) {
  const detail = event.preparedDetail, origin = detail?.proposal?.origin;
  if (detail?.schema !== 'combined-event-detail/1' || detail.event?.event_id !== event.id
    || detail.binding?.reading_revision !== revision || origin?.status !== 'STATED'
    || origin.is_bidder_proposal !== true || typeof origin.actor !== 'string' || !origin.actor.trim()
    || !origin.references?.length || !origin.references.every(ref => ref.owner_event_id === event.id
      && ref.record_ref?.concept_id === 'bid.proposal')) return null;
  return origin;
}

function sourceEvent(event, deal) {
  return event ? { id: event.id, date: event.date?.label || 'Date not stated',
    title: event.card?.title || 'Proposal', href: readingHref(deal.selection, 'timeline', { event: event.id }) } : null;
}

function compactMovement(row, identity, deal) {
  const step = value => {
    const scope = acquisitionProposalScope(value.event, deal.revision);
    return { event: sourceEvent(value.event, deal), value: value.value || null,
      upfront: value.upfront || null, upfrontChange: value.upfrontChange || null,
      change: value.change || null, priorEvent: sourceEvent(value.priorEvent, deal),
      sourceOrderOnly: !!value.sourceOrderOnly, ownershipTerms: scope.kind === 'OWNERSHIP_ONLY' ? scope.text : null };
  };
  return { company: identity, bidCount: row.allBids, orderedBidCount: row.bids,
    first: row.first, latest: row.latest, firstEvent: sourceEvent(row.firstEvent, deal),
    lastEvent: sourceEvent(row.lastEvent, deal), change: row.change, upfront: row.upfront,
    increaseCount: row.increases.length, unquantifiedIncreaseCount: row.unquantifiedIncreases.length,
    uncomparedCount: row.uncompared, earlierCount: row.earlier.length, unorderedCount: row.undated.length,
    orderingUncertain: row.orderingUncertain, sourceOrdered: row.sourceOrdered,
    rivalTopping: { status: 'NOT_ESTABLISHED', count: null },
    steps: row.steps.map(step), earlier: row.earlier.map(step),
    boundaries:(row.boundaries||[]).map(boundary=>({recordId:boundary.record_id,event:sourceEvent(boundary.event,deal),text:boundary.description})),
    unordered: row.undated.map(event => sourceEvent(event, deal)) };
}

async function readCompanyDeal(deal, runtimeProvider) {
  const context = { dealName: deal.label, transactionId: deal.selection?.transaction_id || deal.key };
  const parties = dealParties(deal.label);
  const base = { key: deal.key, label: deal.label, transactionId: deal.selection?.transaction_id || null,
    target: companyIdentity(parties.target, context), buyer: companyIdentity(parties.buyer, context),
    href: deal.href || null, processHref: deal.processHref || null, state: 'unavailable', bidders: [], excludedAssetProposals: [] };
  if (deal.state !== 'ready') return base;
  try {
    const runtime = await runtimeProvider(deal.selection), page = await runtime.readPage(deal.selection);
    const binding = page.binding, preview = page.preview;
    if (binding?.reading_revision !== deal.revision || binding.transaction_id !== deal.selection.transaction_id
      || binding.registration_key !== deal.selection.registration_key || preview?.revision !== deal.revision
      || preview.previewId !== binding.preview_id || !binding.binding_id || !binding.registration_id
      || !Array.isArray(binding.event_ids) || page.dealName !== deal.label) throw Error('COMPANY_READING_CHANGED');
    const demand = await runtime.demand(deal.selection, { mode: 'view', revision: deal.revision,
      preview_id: preview.previewId, view: 'process' });
    if (demand.revision !== deal.revision || demand.preview_id !== preview.previewId
      || demand.registration_id !== binding.registration_id || demand.binding_id !== binding.binding_id
      || demand.view !== 'process' || !Array.isArray(demand.events) || !Array.isArray(demand.event_ids)
      || new Set(demand.event_ids).size !== demand.event_ids.length
      || demand.events.length !== demand.event_ids.length
      || demand.events.some((event, index) => event.id !== demand.event_ids[index] || !binding.event_ids.includes(event.id))) {
      throw Error('COMPANY_READING_CHANGED');
    }
    const identities = new Map(), excludedAssetProposals = [], bidderEvents = demand.events.filter(event => {
      const origin = bidderOrigin(event, deal.revision);
      if (!origin) return false;
      if (isNonCompanyProposal(event, deal.revision)) {
        excludedAssetProposals.push({...sourceEvent(event, deal),scope:acquisitionProposalScope(event,deal.revision).kind}); return false;
      }
      const identity = companyIdentity(origin.actor, context);
      if (!identity || identity.id === base.target?.id) return false;
      identities.set(identity.id, identity); return true;
    });
    const movement = bidderMovement({ events: demand.events, bidderEvents, parties: [...identities.keys()],
      targetName: parties.target, chartRows: preview.viewSelections?.proposal_chart,
      partyName: name => companyIdentity(name, context)?.id });
    return { ...base, state: 'ready', revision: deal.revision, excludedAssetProposals,
      bidders: movement.map(row => compactMovement(row, identities.get(row.party), deal)) };
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message || '') ? error.message : 'UNEXPECTED';
    console.error('COMPANY_DEAL_UNAVAILABLE', deal.key, code);
    return base;
  }
}

function intakeDeal(row) {
  const label = `${row.target} / ${row.acquirer}`, context = { dealName: label, transactionId: row.transaction_id || row.key };
  return { key: row.key, label, transactionId: row.transaction_id || null,
    target: companyIdentity(row.target, context), buyer: companyIdentity(row.acquirer, context),
    state: ({ SOURCE_LIMITED: 'source_limited', SOURCE_IDENTIFIED: 'source_identified' })[row.status] || 'in_progress',
    bidders: [],
    href: null, processHref: null, announcedOn: row.announced_on,
    consideration: row.consideration_summary, coverageNote: row.coverage_note, sources: row.sources };
}

function buildCompanyProfiles(deals) {
  const companies = new Map();
  function add(identity, deal, role) {
    if (!identity || identity.anonymous) return;
    if (!companies.has(identity.id)) companies.set(identity.id, { ...identity, href: companyHref(identity), deals: [] });
    const company = companies.get(identity.id);
    company.aliases = [...new Set([...company.aliases, ...identity.aliases])];
    let relation = company.deals.find(row => row.key === deal.key);
    if (!relation) { relation = { key: deal.key, roles: [], deal }; company.deals.push(relation); }
    if (!relation.roles.includes(role)) relation.roles.push(role);
  }
  for (const deal of deals) {
    add(deal.target, deal, 'target'); add(deal.buyer, deal, 'buyer');
    for (const bidder of deal.bidders) add(bidder.company, deal, 'bidder');
  }
  return [...companies.values()].map(company => {
    const rows = company.deals.flatMap(row => row.deal.bidders.filter(bidder => bidder.company.id === company.id));
    const ready = company.deals.filter(row => row.deal.state === 'ready');
    return { ...company, counts: { deals: company.deals.length, available: ready.length,
      unavailable: company.deals.length - ready.length,
      buyer: company.deals.filter(row => row.roles.includes('buyer')).length,
      target: company.deals.filter(row => row.roles.includes('target')).length,
      bidder: rows.length, bidEvents: rows.reduce((sum, row) => sum + row.bidCount, 0),
      increases: rows.reduce((sum, row) => sum + row.increaseCount, 0),
      upfrontIncreases: rows.reduce((sum, row) => sum + (row.upfront?.separate ? row.upfront.increaseCount : 0), 0),
      separateUpfrontHistories: rows.filter(row => row.upfront?.separate).length,
      unquantifiedIncreases: rows.reduce((sum, row) => sum + row.unquantifiedIncreaseCount, 0),
      rivalToppings: null } };
  }).sort((a, b) => b.counts.deals - a.counts.deals || a.name.localeCompare(b.name));
}

function createCompanyDealCache({maximumEntries=64}={}) {
  if(!Number.isSafeInteger(maximumEntries)||maximumEntries<1||maximumEntries>256)throw Error('COMPANY_CACHE_LIMIT_INVALID');
  const providers=new WeakMap();
  return async (deal,runtimeProvider)=>{
    if(deal.state!=='ready')return readCompanyDeal(deal,runtimeProvider);
    let entries=providers.get(runtimeProvider);
    if(!entries){entries=new Map();providers.set(runtimeProvider,entries);}
    const key=JSON.stringify({key:deal.key,label:deal.label,revision:deal.revision,
      selection:deal.selection,href:deal.href,processHref:deal.processHref});
    let pending=entries.get(key);
    if(!pending){
      pending=readCompanyDeal(deal,runtimeProvider);entries.set(key,pending);
      while(entries.size>maximumEntries)entries.delete(entries.keys().next().value);
    }else{entries.delete(key);entries.set(key,pending);}
    try{
      const result=await pending;
      if(result.state!=='ready'&&entries.get(key)===pending)entries.delete(key);
      return structuredClone(result);
    }catch(error){if(entries.get(key)===pending)entries.delete(key);throw error;}
  };
}
const cachedCompanyDeal=createCompanyDealCache();

async function loadCompanyProfiles({ catalogueLoader = loadCompletedDealCatalogue,
  runtimeProvider = readingRuntimeForSelection, intake = acquisitionIntake,dealCache=null,useCompiled=true } = {}) {
  const catalogue = await catalogueLoader();
  if(useCompiled&&catalogueLoader===loadCompletedDealCatalogue&&runtimeProvider===readingRuntimeForSelection&&!dealCache){
    const saved=require('./compiled-company-profiles').load({catalogue,intake});
    if(saved)return saved;
  }
  const readDeal=dealCache||(runtimeProvider===readingRuntimeForSelection?cachedCompanyDeal:readCompanyDeal);
  const deals = await Promise.all(catalogue.deals.map(deal => readDeal(deal, runtimeProvider)));
  const intakeRows = intake?.schema === 'acquisition-intake/1' ? intake.deals || [] : [];
  for (const row of intakeRows) {
    const existing = deals.find(deal => row.transaction_id && deal.transactionId === row.transaction_id || deal.key === row.key);
    if (existing) {
      existing.announcedOn = row.announced_on; existing.consideration = row.consideration_summary; existing.sources = row.sources;
    } else deals.push(intakeDeal(row));
  }
  return { companies: buildCompanyProfiles(deals), availableDeals: deals.filter(deal => deal.state === 'ready').length,
    unavailableDeals: deals.filter(deal => deal.state !== 'ready').map(({ key, label, state }) => ({ key, label, state })),
    humanReview: 'NOT_REVIEWED' };
}

async function loadCompaniesPage({ req, res, params = {}, query = {}, env = process.env }, {
  authenticate = authenticateReviewer, profilesLoader = loadCompanyProfiles } = {}) {
  if (!privateEnvironment(env) || env.STORYLINES_SAVED_PREVIEW_ENABLED !== '1') return { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Authorization'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try { authenticate(req, env); } catch {
    if (isPublicCombinedPreviewEnvironment(req, env)) { res.statusCode = 200; res.removeHeader?.('WWW-Authenticate'); }
    else {
      res.statusCode = 401; res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { authenticationRequired: true } };
    }
  }
  const id = params.companyId;
  if (id !== undefined && (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,199}$/.test(id))
    || Object.keys(query).some(key => key !== 'companyId')
    || query.companyId !== undefined && query.companyId !== id) return { notFound: true };
  const profiles = await profilesLoader();
  if (id) {
    const company = profiles.companies.find(row => row.id === id);
    return company ? { props: { company, humanReview: profiles.humanReview } } : { notFound: true };
  }
  return { props: { catalogue: { ...profiles, companies: profiles.companies.map(({ deals, ...company }) => company) } } };
}

module.exports = { bidderOrigin, isAssetProposal, readCompanyDeal, buildCompanyProfiles, loadCompanyProfiles, loadCompaniesPage,createCompanyDealCache };
