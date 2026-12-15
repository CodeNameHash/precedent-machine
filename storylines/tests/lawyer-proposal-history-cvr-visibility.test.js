'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');

function proposal(id,party,consideration){
  return {id,date:{label:id},card:{kind:'proposal',title:'Proposal',party,terms:[{label:'Consideration',text:consideration}],note:null}};
}

test('proposal price table omits CVR column and scroll hint when the deal has no CVRs',()=>{
  const events=[proposal('cash-1','Buyer','$40 per share in cash'),proposal('cash-2','Buyer','$42 per share in cash with no CVRs')];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,selectedEventId:'cash-1'})));
  assert.deepEqual($('.priceTable thead th').map((_index,node)=>$(node).text()).get(),['Date','From','Total consideration','Upfront / form','Conditions']);
  assert.equal($('.priceTable tbody tr').first().children().length,5);
  assert.equal($('.inlineDetailRow td').attr('colspan'),'5');
  assert.equal($('.scrollHint').length,0);
  assert.equal($('.priceTableWithoutCvr').length,1);
});

test('deal-wide CVR column remains when the visible bidder subset has no CVR',()=>{
  const cash=proposal('cash','Buyer','$40 per share in cash');
  const cvr=proposal('cvr','Other bidder','$45 per share in cash plus a $5 per share CVR');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[cash],contextEvents:[cash],dealEvents:[cash,cvr]})));
  assert.equal($('.priceTable thead th').filter((_index,node)=>$(node).text()==='CVR / contingent payment').length,1);
  assert.equal($('.priceTable tbody tr').first().children().length,6);
});

test('missing consideration extraction keeps CVR column visible',()=>{
  const extracted=proposal('cash','Buyer','$40 per share in cash');
  const missing={id:'missing',date:{label:'missing'},card:{kind:'proposal',title:'Proposal',party:'Other bidder',terms:[{label:'Other term',text:'Price discussed'}]}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[extracted,missing],contextEvents:[extracted,missing]})));
  assert.equal($('.priceTable thead th').filter((_index,node)=>$(node).text()==='CVR / contingent payment').length,1);
});

test('fee-only draft exchanges do not create an empty CVR column',()=>{
  const feeOnly={id:'fee-only',date:{label:'fee-only'},card:{kind:'proposal',party:'Counsel',title:'Revised draft',terms:[
    {label:'Other term',text:'Proposed fiduciary termination fee of 3% of equity value',source_units:[4]}]}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[feeOnly]})));
  assert.equal($('.priceTable thead th').filter((_index,node)=>$(node).text()==='CVR / contingent payment').length,0);
});

test('installed Intra-Cellular proposal view hides CVR when no source-bound CVR exists',async t=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='intra-cellular');
  if(!deal)return t.skip('Intra-Cellular package is not installed');
  const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
  const events=page.preview.draft.events.filter(event=>event.card?.kind==='proposal');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,contextEvents:events,dealEvents:events,dealName:deal.label})));
  assert.equal($('.priceTable th').filter((_index,node)=>$(node).text()==='CVR / contingent payment').length,0);
});

test('proposal price rows show source-bound whole-deal values without replacing per-share consideration',()=>{
  const event=proposal('aggregate','Buyer','Approximately $4.5 billion aggregate consideration, reported as $39.51 per share.');
  event.card.terms[0].source_units=[2];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event],entries:new Map([[event.id,{event_id:event.id,terms:event.card.terms,values:[{amount:'4500000000',amount_basis:'AGGREGATE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2],record_ids:['aggregate']}]}]])})));
  assert.equal($('.totalConsideration>strong').text(),'$39.51 per share');
  assert.equal($('.dealValue').text(),'Deal valueApproximately $4.5 billion aggregate consideration');
  assert.equal($('.dealValueFigure').attr('data-record-ids'),'aggregate');
  assert.equal($('.dealValueFigure').attr('data-source-units'),'2');
  assert.deepEqual($('.priceTable tbody tr').first().children().map((_index,node)=>node.name).get(),['th','td','td','td','td']);
  assert.equal($('.totalConsideration [data-deal-value]').length,1);
  assert.equal($('.priceTable tbody tr>[data-deal-value]').length,0);
});

test('proposal displayed price units are compact without changing source wording',()=>{
  const event=proposal('unit','Buyer','$39.51 per Intra-Cellular common share in cash');
  event.card.terms[0].record_ids=['source'];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event],selectedEventId:event.id})));
  assert.equal($('.totalConsideration>strong').text(),'$39.51 per share');
  assert.equal($('.inlineDetail').text().includes('Intra-Cellular common share'),true);
});
