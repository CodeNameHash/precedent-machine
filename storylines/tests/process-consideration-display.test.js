'use strict';
const { skipWithoutPrivatePackage } = require('./helpers/local-artefacts');

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {processOverview}=require('../components/storylines/LawyerProcessView');
const {bidderMovement,statedTotal}=require('../lib/storylines/process-bid-movement');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
const {dealParties}=require('../lib/storylines/presentation-party-name');

const fixtures=new Map();
async function installed(key){
  if(!fixtures.has(key))fixtures.set(key,(async()=>{
    const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key===key);
    assert(deal,`${key} must remain installed`);
    const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
    const demand=await runtime.demand(deal.selection,{mode:'view',view:'process',revision:deal.revision,preview_id:page.preview.previewId});
    return processOverview(demand.events,page.preview.viewSelections.process,{chartRows:page.preview.viewSelections.proposal_chart,
      targetName:dealParties(deal.label).target,dealName:deal.label,readingRevision:deal.revision,typedDataRequired:true,typedDataReady:true}).bidderStats;
  })());
  return fixtures.get(key);
}
function rendered(row){return cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));}

test('raw cash consideration does not become a total when stock consideration is also payable',()=>{
  const total=text=>statedTotal({card:{terms:[{label:'Consideration',text,record_ids:['claim'],source_units:[44]}]}});
  for(const text of [
    'Purchase of all outstanding Inphi Shares for cash consideration of $66.00 per Inphi Share and stock consideration based on an exchange ratio of 2.323 Marvell Shares per Inphi Share.',
    '$66.00 per Inphi Share in cash and stock consideration based on an exchange ratio of 2.323 Marvell Shares per Inphi Share.',
    '$66.00 cash per Inphi Share plus 2.323 Marvell Shares per Inphi Share.'
  ])assert.equal(total(text),null,text);
  assert.equal(total('$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00 using a fixed 2.323 exchange ratio.').value,163);
  assert.equal(total('Cash consideration of $66.00 per Inphi Share.').value,66);
});

test('installed Inphi mixed cash and stock final proposal has no cash-only total or false decline',async(t)=>{
  if (skipWithoutPrivatePackage(t)) return;
  const rows=await installed('inphi'),id='occurrence:05306ea0d12f078c45f2b864d3b7afdf0712637ae756e8f0b29fb9f586f0ce8e';
  const row=rows.find(row=>row.steps.some(step=>step.event.id===id));assert(row);
  assert.deepEqual(row.steps.map(step=>step.value?.value??null),[145,152,160,163,null]);
  assert.equal(row.increases.length,3);assert.equal(row.latest,null);assert.equal(row.change,null);
  const $=rendered(row),cells=$(`[data-bid-event="${id}"] td`);
  assert.match(cells.eq(0).text(),/\$66\.00 cash \+ 2\.323 Marvell shares Per Inphi share/);
  assert.equal($(`[data-bid-event="${id}"] [data-price-component=total]`).text(),'Not stated');
  assert.doesNotMatch($('.bidderComparison').text(),/−\$79/);
});

test('installed Cougar conditional payment remains distinct from cash and is not a guaranteed total',async()=>{
  const rows=await installed('cougar'),id='occurrence:03742cc6e680f4cd841b492480c5f613b8d34f75fdcb9176b0da5607750188a5';
  const row=rows.find(row=>row.steps.some(step=>step.event.id===id));assert(row);
  const step=row.steps.find(step=>step.event.id===id);
  assert.equal(step.value,null);assert.equal(step.upfront.value,38.5);
  const $=rendered(row),cells=$(`[data-bid-event="${id}"] td`);
  assert.equal(cells.eq(0).text(),'$38.50 per share');
  assert.equal(cells.eq(1).text(),'Contingent payment: $7.50 per share');
  assert.equal(cells.eq(2).text(),'Calculated maximum: Up to $46 per share');
  assert.match($('.bidSteps thead').text(),/CVR \/ contingent payment/);
  const endpoint=rendered({...row,steps:[step]})('.bidderComparison').text();
  assert.match(endpoint,/Contingent payment: \$7\.50 per share/);
  assert.doesNotMatch(endpoint,/Contingent payment: \$7\.50 per share CVR/);
});

test('installed Secureworks unequal holder prices retain both scopes without one upfront or total amount',async()=>{
  const rows=await installed('secureworks'),id='occurrence:fce2a214cffe33c7a5f84e4c178b5eca42db18c80db091ef16dffb49dd29b3eb';
  const row=rows.find(row=>row.steps.some(step=>step.event.id===id));assert(row);
  assert.equal(row.steps.find(step=>step.event.id===id).value,null);
  const $=rendered(row),cells=$(`[data-bid-event="${id}"] td`);
  assert.equal(cells.eq(0).text(),'Not stated');
  assert.equal($(`[data-bid-event="${id}"] [data-price-component=total]`).text(),'Holder-specific prices: $7.50 per share for all Dell-owned Company shares; $9.00 per share for all others.');
  assert.equal(cells.last().find('button').text(),'Source');
  const sameId='occurrence:7e5a476ee3c2b0eddcdedc7f7741ea1779ba1db1fc2cb51f5bf39cd0ff294bc0';
  const same=rows.find(row=>row.steps.some(step=>step.event.id===sameId));assert(same);
  assert.equal(rendered(same)(`[data-bid-event="${sameId}"] [data-price-component=total]`).text(),'$9.00 per share');
});

test('installed Secureworks alternate share-count values are not upfront payments',async()=>{
  const rows=await installed('secureworks'),before=structuredClone(rows);
  for(const [id,adjusted] of [
    ['occurrence:a89164c7c5d9964da87fa40f6bfc472f5371f2e692919c77724c967ee5db9d12','8.67'],
    ['occurrence:6acf9da435499e0915cc87d750eb3b7fb1dc860e9d43b9b96efd54f038d2b37a','8.42']]){
    const row=rows.find(row=>row.steps.some(step=>step.event.id===id));assert(row);
    const $=rendered(row),cells=$(`[data-bid-event="${id}"] td`);
    assert.equal(cells.eq(0).text(),'Not stated');
    assert.equal($(`[data-bid-event="${id}"] [data-price-component=total]`).text(),`Source-adjusted: $${adjusted} per share`);
    assert.equal(cells.last().find('button').text(),'Source');
  }
  assert.deepEqual(rows,before);
});

test('installed Metsera maximum stays separate from aggregate closing cash and CVR',async()=>{
  const rows=await installed('metsera'),id='occurrence:db7bb0569337a4ac3acaad39ad0509cb6ebbeee6d2cc30a7b5ee75b1f1a4419a';
  const row=rows.find(row=>row.steps.some(step=>step.event.id===id));assert(row);
  const before=structuredClone(row),$=rendered(row),cells=$(`[data-bid-event="${id}"] td`);
  assert.equal(cells.eq(0).text(),'aggregate up to $6.5bn closing cash');
  assert.equal(cells.eq(1).text(),'up to $4bn');
  assert.equal(cells.eq(2).text(),'Up to approximately $90.68 per share');
  assert.doesNotMatch(cells.eq(0).text(),/90\.68|per share/);
  assert.deepEqual(row,before);
});

test('untyped fallback refuses alternate share counts and keeps explicit contingent qualifiers',()=>{
  const report=text=>{
    const event={id:'offer',date:{start:'2025-01-01',label:'1 January',precision:'DAY'},source_units:[1],
      card:{kind:'proposal',title:'Offer',party:'Buyer',partyLabel:'FROM',terms:[{label:'Consideration',text,record_ids:['claim'],source_units:[1]}]}};
    return bidderMovement({events:[event],bidderEvents:[event],parties:['Buyer'],targetName:'Target'})[0];
  };
  const alternative=rendered(report('All shares: $9.00/share assuming 97,302,092 fully diluted shares; $8.67/share using FY2025 Q2-end fully diluted shares.'));
  assert.equal(alternative('[data-bid-event="offer"] td').first().text(),'Not stated');
  for(const [text,expected] of [
    ['at least $30 per share upfront plus a $5 per share CVR','at least $30 per share upfront'],
    ['Up to approximately $30 per share upfront plus a $5 per share CVR','Up to approximately $30 per share upfront'],
    ['$30 per share in stock plus a $5 per share CVR','$30 per share in stock']]){
    const $=rendered(report(text));assert.equal($('[data-bid-event="offer"] td').first().text(),expected);
  }
});
