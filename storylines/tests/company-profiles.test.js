'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { companyIdentity, companyHref, dealCompanyLinks } = require('../lib/storylines/company-identity');
const { readCompanyDeal, loadCompanyProfiles, loadCompaniesPage,createCompanyDealCache,buildCompanyProfiles } = require('../lib/server/completed-company-profiles');
const revision = 'b'.repeat(64), transactionId = 'a'.repeat(64);
const selection = { selection_kind: 'COMBINED_READING', registration_key: 'test', transaction_id: transactionId, reading_revision: revision };
const deal = { key: 'sample', label: 'Target / Johnson & Johnson', state: 'ready', revision, selection,
  href: '/saved-reading', processHref: '/saved-reading?view=process' };
const intake = { schema: 'acquisition-intake/1', deals: [] };
const response = () => ({ headers: {}, setHeader(key, value) { this.headers[key] = value; }, removeHeader(key) { delete this.headers[key]; } });

function event(index, amount, { actor = 'Parent', date = `2025-01-${String(index).padStart(2, '0')}`, isBidder = true,
  qualifier = 'STATED', basis = 'PER_SHARE' } = {}) {
  const id = `occurrence:${String(index).padStart(64, '0')}`, recordId = `record:${index}`;
  return { id, date: { label: date, start: date, end: date, precision: 'DAY' },
    card: { kind: 'proposal', title: `${actor} makes a proposal`, party: actor, terms: [] },
    preparedDetail: { schema: 'combined-event-detail/1', event: { event_id: id }, binding: { reading_revision: revision },
      proposal: { origin: { status: 'STATED', is_bidder_proposal: isBidder, actor, target: 'the Company',
        references: [{ owner_event_id: id, record_ref: { record_id: recordId, concept_id: 'bid.proposal' },
          source_indices: [index], evidence_span_ids: [`evidence:${index}`] }] },
      movement_evidence: { schema: 'process-bid-evidence/1', event_id: id, reading_revision: revision,
        origin_record_id: recordId, document_id: 'document', start_byte: index * 100, end_byte: index * 100 + 50,
        single_source: true, consideration_bound: true, amount_not_stated: amount === null,
        price: amount === null ? null : { value: amount, currency: '$', basis, metric: 'TOTAL', qualifier,
          label: `$${amount.toFixed(2)} per share`, source_units: [index] } } } } };
}

function runtime(events, override = {}) {
  const binding = { reading_revision: revision, transaction_id: transactionId, registration_key: selection.registration_key,
    preview_id: 'preview', binding_id: 'binding', registration_id: 'registration', event_ids: events.map(row => row.id) };
  return { readPage: async () => ({ binding, dealName: deal.label, preview: { revision, previewId: 'preview' }, ...override.page }),
    demand: async () => ({ revision, preview_id: 'preview', binding_id: 'binding', registration_id: 'registration',
      view: 'process', event_ids: events.map(row => row.id), events, ...override.demand }) };
}

test('named company aliases are stable and Parent resolves only within its deal', () => {
  for (const name of ['J&J', 'Johnson and Johnson', 'Johnson & Johnson']) assert.equal(companyIdentity(name).id, 'johnson-and-johnson');
  for (const name of ['BMS', 'Bristol Myers Squibb', 'Bristol-Myers Squibb']) assert.equal(companyIdentity(name).id, 'bristol-myers-squibb');
  assert.equal(companyIdentity('Parent', { dealName: 'Target / J&J' }).id, 'johnson-and-johnson');
  assert.equal(companyIdentity('Parent', { dealName: 'Other / BMS' }).id, 'bristol-myers-squibb');
  assert.equal(companyIdentity('the Company', { dealName: 'Named Target / BMS' }).id, 'named-target');
  assert.notEqual(companyIdentity('Merck & Co.').id, companyIdentity('Merck KGaA').id);
  assert.equal(dealCompanyLinks(deal)[1].href, '/storylines/companies/johnson-and-johnson');
  assert.equal(dealCompanyLinks(deal, { companiesBase: '/research/companies' })[1].href, '/research/companies/johnson-and-johnson');
  assert.equal(companyHref(companyIdentity('BMS'), '/research/companies'), '/research/companies/bristol-myers-squibb');
});
test('company separate upfront count excludes rises already reported by pure-cash histories',()=>{
  const buyer=companyIdentity('BMS'),target=companyIdentity('Target');
  const history=(key,separate,count)=>({key,state:'ready',buyer,target,bidders:[{company:buyer,bidCount:3,increaseCount:separate?0:count,
    unquantifiedIncreaseCount:0,upfront:{separate,increaseCount:count}}]});
  const company=buildCompanyProfiles([history('cash',false,2),history('mixed',true,3)]).find(row=>row.id===buyer.id);
  assert.equal(company.counts.increases,2);assert.equal(company.counts.upfrontIncreases,3);
  assert.equal(company.counts.separateUpfrontHistories,1);
});
test('company summaries share one verified read per exact revision and return separate copies',async()=>{
  const cache=createCompanyDealCache();let calls=0;
  const provider=async()=>{calls++;await Promise.resolve();return runtime([event(1,40)]);};
  const [first,second]=await Promise.all([cache(deal,provider),cache(deal,provider)]);
  assert.equal(calls,1);assert.deepEqual(first,second);assert.notStrictEqual(first,second);
  first.bidders[0].first.value=999;
  assert.equal((await cache(deal,provider)).bidders[0].first.value,40);
  const next={...deal,revision:'c'.repeat(64),selection:{...selection,reading_revision:'c'.repeat(64)}};
  assert.equal((await cache(next,provider)).state,'unavailable');assert.equal(calls,2);
  await cache(next,provider);assert.equal(calls,3,'Unavailable or mismatched reads are not cached');
  let otherCalls=0;const other=()=>{otherCalls++;return runtime([event(1,45)]);};
  assert.equal((await cache(deal,other)).bidders[0].first.value,45);assert.equal(otherCalls,1);
});
test('company cache is bounded and does not replace the access check',async()=>{
  const cache=createCompanyDealCache({maximumEntries:1});let reads=0;
  const provider=()=>{reads++;return runtime([event(1,40)]);};
  await cache(deal,provider);await cache({...deal,key:'another'},provider);await cache(deal,provider);
  assert.equal(reads,3);
  let loaded=0;
  const result=await loadCompaniesPage({req:{method:'HEAD'},res:response(),env:{VERCEL_ENV:'preview',STORYLINES_SAVED_PREVIEW_ENABLED:'1'}},
    {authenticate:()=>{throw Error('denied');},profilesLoader:async()=>{loaded++;return {};}});
  assert.equal(result.props.authenticationRequired,true);assert.equal(loaded,0);
  for(const limit of [0,-1,257,1.5])assert.throws(()=>createCompanyDealCache({maximumEntries:limit}));
});

test('unnamed parties and investor groups never merge across transactions', () => {
  for (const name of ['Party 1', 'Party1', 'Bidder A', 'Company B', 'a second potential buyer', 'Investor Group']) {
    const first = companyIdentity(name, { transactionId: 'one' }), second = companyIdentity(name, { transactionId: 'two' });
    assert(first.anonymous, name); assert.notEqual(first.id, second.id); assert.equal(companyHref(first), null);
  }
  assert.equal(companyIdentity('Parent'), null);
});

test('source-bound same-bidder increases are counted without inventing rival topping', async () => {
  const events = [event(1, 40), event(2, 45, { actor: 'J&J' }), event(3, 45, { actor: 'Johnson & Johnson' }),
    event(4, 60, { actor: 'the Company', isBidder: false }), event(5, 44, { actor: 'Party 1' })];
  const result = await readCompanyDeal(deal, () => runtime(events));
  assert.equal(result.state, 'ready'); assert.equal(result.bidders.length, 2);
  const buyer = result.bidders.find(row => row.company.id === 'johnson-and-johnson');
  assert.equal(buyer.bidCount, 3); assert.equal(buyer.increaseCount, 1);
  assert.equal(buyer.first.value, 40); assert.equal(buyer.latest.value, 45); assert.equal(buyer.change.delta, 5);
  assert.deepEqual(buyer.rivalTopping, { status: 'NOT_ESTABLISHED', count: null });
  const source = new URL(buyer.steps[1].event.href, 'https://test');
  assert.equal(source.searchParams.get('event'), events[1].id); assert.equal(source.searchParams.get('reading_revision'), revision);
  assert.equal(source.pathname, `/storylines/deals/${transactionId}`);
});

test('an unstated final price stays unknown and cannot be bridged for an increase', async () => {
  const result = await readCompanyDeal(deal, () => runtime([event(1, 40), event(2, null), event(3, 50), event(4, null)]));
  const bidder = result.bidders[0];
  assert.equal(bidder.first.value, 40); assert.equal(bidder.latest, null); assert.equal(bidder.change, null);
  assert.equal(bidder.increaseCount, 0); assert.equal(bidder.uncomparedCount, 3);
});

test('different value bases and earlier processes are excluded from price comparisons', async () => {
  const result = await readCompanyDeal(deal, () => runtime([event(1, 20, { date: '2023-01-01' }),
    event(2, 40), event(3, 50, { qualifier: 'UP_TO' }), event(4, 60, { basis: 'TOTAL_EQUITY' })]));
  const bidder = result.bidders[0];
  assert.equal(bidder.earlierCount, 1); assert.equal(bidder.orderedBidCount, 3); assert.equal(bidder.first.value, 40);
  assert.equal(bidder.increaseCount, 0); assert.equal(bidder.change, null);
});

test('company comparison leads with recent-process counts and labels older bids separately',async()=>{
  const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
  const filename=path.resolve('components/storylines/CompanyProfiles.js');
  const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{
    compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
  }).outputText;
  const component=new Module(filename,module),actualRequire=Module.createRequire(filename);
  component.filename=filename;component.paths=Module._nodeModulePaths(path.dirname(filename));
  component.require=id=>id.endsWith('.css')?new Proxy({},{get:(_,key)=>key==='__esModule'?false:key}):actualRequire(id);
  component._compile(compiled,filename);
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const profiles=await loadCompanyProfiles({intake,catalogueLoader:async()=>({deals:[deal]}),
    runtimeProvider:()=>runtime([event(1,20,{date:'2023-01-01'}),event(2,40),event(3,45)])});
  const company=profiles.companies.find(row=>row.id==='johnson-and-johnson');
  const before=JSON.stringify(company);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(component.exports.CompanyDetail,{company})));
  assert.match($('.comparison thead').first().text(),/Recent-process bids/);
  assert.equal($('.comparison tbody tr').first().find('td').first().text(),'21 earlier, excluded');
  assert.equal(company.counts.bidEvents,3);
  assert.equal(JSON.stringify(company),before);
});

test('asset proposals addressed to a target are excluded, and contingent rights are not treated as asset purchases', async () => {
  const asset = event(1, null, { date: '2023-06-30' });
  asset.card.terms = [{ label: 'Consideration', text: 'acquire from 2seventy bio certain assets and liabilities related to Abecma',
    source_units: [1], record_ids: ['record:1'] }];
  const companyBid = event(2, 5);
  companyBid.card.terms = [{ label: 'Consideration', text: 'Acquire all shares for $5.00 per share plus a contingent value right tied to assets.',
    source_units: [2], record_ids: ['record:2'] }];
  const result = await readCompanyDeal(deal, () => runtime([asset, companyBid]));
  assert.equal(result.excludedAssetProposals.length, 1); assert.equal(result.excludedAssetProposals[0].id, asset.id);
  assert.equal(result.bidders[0].bidCount, 1); assert.equal(result.bidders[0].first.value, 5);
});

test('a changed reading or detached event fails closed rather than reporting zero bids', async () => {
  for (const override of [{ demand: { revision: 'c'.repeat(64) } }, { demand: { binding_id: 'different' } },
    { demand: { event_ids: ['unknown'] } }, { page: { dealName: 'Different / Buyer' } }]) {
    const result = await readCompanyDeal(deal, () => runtime([event(1, 40)], override));
    assert.equal(result.state, 'unavailable'); assert.deepEqual(result.bidders, []);
  }
  const result = await loadCompanyProfiles({ intake, catalogueLoader: async () => ({ deals: [deal] }),
    runtimeProvider: () => runtime([event(1, 40)], { demand: { binding_id: 'different' } }) });
  assert.equal(result.availableDeals, 0); assert.equal(result.unavailableDeals.length, 1);
});

test('source-limited and preparing acquisitions appear without synthetic bid metrics', async () => {
  const pending = { key: 'orbital', target: 'Orbital Therapeutics', acquirer: 'BMS', status: 'SOURCE_LIMITED',
    announced_on: '2025-10-10', consideration_summary: '$1.5 billion in cash', coverage_note: 'No public process narrative.',
    sources: [{ label: 'Announcement', url: 'https://example.com/source' }] };
  const result = await loadCompanyProfiles({ catalogueLoader: async () => ({ deals: [] }),
    intake: { schema: 'acquisition-intake/1', deals: [pending] } });
  const company = result.companies.find(row => row.id === 'bristol-myers-squibb');
  assert.equal(company.counts.deals, 1); assert.equal(company.counts.available, 0); assert.equal(company.counts.bidder, 0);
  assert.equal(company.deals[0].deal.state, 'source_limited'); assert.equal(company.deals[0].deal.href, null);
  assert.deepEqual(company.deals[0].deal.bidders, []); assert.equal(result.humanReview, 'NOT_REVIEWED');
});

test('an installed reading replaces intake status by transaction identity without double counting', async () => {
  const result = await loadCompanyProfiles({ catalogueLoader: async () => ({ deals: [deal] }),
    runtimeProvider: () => runtime([event(1, 40)]), intake: { schema: 'acquisition-intake/1', deals: [{
      key: 'other-key', target: 'Target', acquirer: 'J&J', status: 'EXTRACTION_IN_PROGRESS', transaction_id: transactionId,
      announced_on: '2025-01-04', consideration_summary: '$40 per share', sources: [] }] } });
  const company = result.companies.find(row => row.id === 'johnson-and-johnson');
  assert.equal(company.counts.deals, 1); assert.equal(company.deals[0].deal.state, 'ready');
  assert.equal(company.deals[0].deal.announcedOn, '2025-01-04');
});

test('profile routes use preview read access, keep production closed and reject unknown companies', async () => {
  const env = { VERCEL_ENV: 'preview', STORYLINES_SAVED_PREVIEW_ENABLED: '1' };
  const company = { id: 'buyer', name: 'Buyer', counts: {}, deals: [] };
  const profilesLoader = async () => ({ companies: [company], availableDeals: 0, unavailableDeals: [], humanReview: 'NOT_REVIEWED' });
  const dependencies = { authenticate: () => { throw Error('denied'); }, profilesLoader };
  const res = response(), result = await loadCompaniesPage({ req: { method: 'GET' }, res, env }, dependencies);
  assert.equal(res.statusCode, 200); assert.equal(result.props.catalogue.companies[0].deals, undefined);
  assert.match(res.headers['Cache-Control'], /no-store/);
  const detail = await loadCompaniesPage({ req: { method: 'GET' }, res: response(), env,
    params: { companyId: 'buyer' }, query: { companyId: 'buyer' } }, dependencies);
  assert.equal(detail.props.company.name, 'Buyer');
  const denied = await loadCompaniesPage({ req: { method: 'HEAD' }, res: response(), env }, dependencies);
  assert.equal(denied.props.authenticationRequired, true);
  assert.deepEqual(await loadCompaniesPage({ req: { method: 'GET' }, res: response(), env: { ...env, VERCEL_ENV: 'production' } }, dependencies), { notFound: true });
  assert.deepEqual(await loadCompaniesPage({ req: { method: 'GET' }, res: response(), env,
    params: { companyId: 'missing' }, query: { companyId: 'missing' } }, dependencies), { notFound: true });
});
