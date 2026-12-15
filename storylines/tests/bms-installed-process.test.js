'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
const {readCompanyDeal}=require('../lib/server/completed-company-profiles');

test('installed RayzeBio keeps the actual bidder ladders and excludes the earlier product partnership',async t=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='rayzebio');
  if(!deal)return t.skip('RayzeBio package is not installed');
  const result=await readCompanyDeal(deal,readingRuntimeForSelection);assert.equal(result.state,'ready');
  const bms=result.bidders.find(row=>row.company.id==='bristol-myers-squibb');
  assert.equal(bms.bidCount,3);assert.deepEqual(bms.steps.map(row=>row.value?.value),[40,48,62.5]);
  assert.equal(bms.increaseCount,2);assert.equal(bms.change.delta,22.5);
  const b=result.bidders.find(row=>row.company.name==='Party B');
  assert.equal(b.bidCount,2);assert.deepEqual(b.steps.map(row=>row.value?.value),[36,40]);
  assert.equal(b.increaseCount,1);assert.equal(b.change.delta,4);
  const a=result.bidders.find(row=>row.company.name==='Party A');
  assert.equal(a.bidCount,1);assert.equal(a.first,null);assert.equal(a.latest,null);
  assert.equal(result.excludedAssetProposals.length,1);assert.equal(result.excludedAssetProposals[0].scope,'COLLABORATION');
  assert.match(result.excludedAssetProposals[0].title,/partnership/);
});

test('installed Karuna never converts a lower-than amount or unvalued CVR to an exact total',async t=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='karuna');
  if(!deal)return t.skip('Karuna package is not installed');
  const result=await readCompanyDeal(deal,readingRuntimeForSelection);assert.equal(result.state,'ready');
  const bms=result.bidders.find(row=>row.company.id==='bristol-myers-squibb');
  assert.equal(bms.bidCount,3);assert.equal(bms.first,null);assert.equal(bms.latest.value,330);
  assert.equal(bms.change,null);assert.equal(bms.increaseCount,0);
  const a=result.bidders.find(row=>row.company.name==='Party A');
  assert.equal(a.bidCount,2);assert(a.steps.every(row=>row.value===null));assert.equal(a.change,null);
});

test('installed 2seventy separates BMS bids from target counters and cap-table updates',async t=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='2seventy');
  if(!deal)return t.skip('2seventy package is not installed');
  const result=await readCompanyDeal(deal,readingRuntimeForSelection);assert.equal(result.state,'ready');
  const bms=result.bidders.find(row=>row.company.id==='bristol-myers-squibb');
  assert.equal(bms.bidCount,3);assert.deepEqual(bms.steps.map(row=>row.value?.value),[4.75,5.25,5]);
  assert.equal(bms.increaseCount,1);assert.equal(bms.change.delta,.25);
  assert.equal(bms.steps.filter(row=>row.change?.delta<0).length,1);
  assert(!bms.steps.some(row=>row.value?.value===5.5));
});

test('installed Mirati keeps five recent BMS offers and three earlier offers without counting source repeats',async t=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='mirati');
  if(!deal)return t.skip('Mirati package is not installed');
  const result=await readCompanyDeal(deal,readingRuntimeForSelection);assert.equal(result.state,'ready');
  const bms=result.bidders.find(row=>row.company.id==='bristol-myers-squibb');
  assert.equal(bms.bidCount,8);assert.equal(bms.orderedBidCount,5);assert.equal(bms.earlierCount,3);
  assert.equal(bms.unorderedCount,0);
  assert.deepEqual(bms.steps.map(row=>row.event.id),[
    'occurrence:032dfcfe36870c8f87d7bf138f9cc99c2a98128efb3efd98882bb6be01384a53',
    'occurrence:46e7f6c856ba978c726b2b6750387d6d83db2ea311cb7c16d5219011ac6cf0ba',
    'occurrence:dcae4941fdc66b13d6211418cfd5b15d8393cd38dba195e07deed8e8e7f297af',
    'occurrence:7283350564d3172784175acec070282fb8341f479e10994315b557409522ab25',
    'occurrence:fb02d56d64b01a64cbc2a90814a2d7a12b04abcc6df8ebecc422a4f3b547befa'
  ]);
  assert.deepEqual(bms.earlier.map(row=>row.value?.value),[125,140,124]);
  assert.deepEqual(bms.steps.map(row=>row.upfront?.value),[64,66,68,56,58]);
  assert.deepEqual(bms.steps.slice(1).map(row=>row.upfrontChange?.delta),[2,2,-12,2]);
  assert.equal(bms.upfront.increaseCount,3);assert.equal(bms.upfront.decreaseCount,1);
  assert.equal(bms.upfront.first.value,64);assert.equal(bms.upfront.latest.value,58);
  assert.equal(bms.upfront.change.delta,-6);assert.equal(bms.upfront.change.percent,-9.375);
  assert.equal(bms.change,null,'Cash and contingent totals must not become one guaranteed-price series');
  assert.equal(result.excludedAssetProposals.length,1);
  assert.equal(result.excludedAssetProposals[0].scope,'COLLABORATION');
  assert.equal(result.excludedAssetProposals[0].id,'occurrence:61731e39283b9ea0f39292956883577cba237747180e3e408f41b40254e97cb8');
  assert(bms.boundaries.some(row=>/pausing/.test(row.text)));
  assert(!bms.boundaries.some(row=>/data room|September 24/i.test(row.text)));
});

test('installed Mirati prices preserve each upfront payment and contingent maximum in proposals and timeline',async t=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='mirati');
  if(!deal)return t.skip('Mirati package is not installed');
  require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {LawyerProposalHistory,proposalHistoryPresentation}=require('../components/storylines/LawyerProposalHistory');
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  const {considerationBreakdown}=require('../lib/storylines/consideration-breakdown');
  const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
  const events=page.preview.draft.events,entries=proposalHistoryPresentation(events,page.preview.presentation.proposal_history,deal.revision);
  const process=await runtime.demand(deal.selection,{mode:'view',view:'process',revision:deal.revision,preview_id:page.preview.previewId});
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,entries,dealName:deal.label})));
  const expectations=[['2023-08-28',56,64,0,64],['2023-09-12',68,66,10,76],
    ['2023-09-15',70,68,0,68],['2023-09-24',80,56,10,66],['2023-10-06',98,58,12,70]];
  const amount=value=>Number(value?.match(/\$([\d,.]+)/)?.[1]?.replace(/,/g,''));
  for(const [date,source,upfront,cvr,total] of expectations){
    const event=events.find(row=>row.date.start===date&&row.card.kind==='proposal'&&row.card.party==='BMS'
      &&row.card.terms.some(term=>term.label==='Consideration'&&term.source_units.includes(source)));
    assert(event,date);
    const detail=process.events.find(row=>row.id===event.id).preparedDetail;
    assert(detail.proposal.origin.is_bidder_proposal);
    assert(detail.proposal.current.consideration.references.every(ref=>ref.owner_event_id===event.id&&ref.source_indices.includes(source)));
    for(const term of [event.card.terms.find(row=>row.label==='Consideration'),{text:detail.proposal.current.consideration.value}]){
      const value=considerationBreakdown(term);
      assert.equal(amount(value.upfront),upfront,date);assert.equal(value.cvr?amount(value.cvr):0,cvr,date);
      assert.equal(amount(value.total),total,date);assert.equal(/^Up to/i.test(value.total),cvr>0,date);
    }
    const row=$(`[data-event-id="${event.id}"]`),totalText=row.find('.totalConsideration>strong').text();
    assert.equal(amount(totalText),total,date);assert.equal(/^Up to/i.test(totalText),cvr>0,date);
    const card=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,
      styles:new Proxy({},{get:(_target,key)=>key}),eventId:event.id,proposalEntry:entries.get(event.id),dealName:deal.label})));
    assert.match(card.text(),new RegExp(`\\$${total}(?:\\.00)?(?: cash)?(?: per share|/share)`),date);
    if(cvr)assert.match(card.text(),new RegExp(`Up to \\$${total}`),date);
    if(date==='2023-10-06')assert.match(row.find('.conditions').text(),/announcing transaction by October 8/);
  }
});
