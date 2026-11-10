'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{gunzipSync}=require('node:zlib');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {considerationBreakdown}=require('../lib/storylines/consideration-breakdown');
const {processOverview}=require('../components/storylines/LawyerProcessView');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {proposalTotalChange}=require('../lib/storylines/proposal-price-display');

function saved(key){
  const descriptor=require('../server-data/completed-reading-packages.json').packages.find(row=>row.key===key);
  const receipt=JSON.parse(fs.readFileSync(descriptor.directory+'/receipt.json'));
  const filename=receipt.objects[receipt.files['reviewed/reading.json']].path;
  return JSON.parse(gunzipSync(fs.readFileSync(descriptor.directory+'/'+filename)));
}

test('saved Momenta proposals name J&J, lead with exact total, and separate all conditions',()=>{
  const events=saved('momenta').draft.events;
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Momenta / Johnson & Johnson'})));
  const rows=$('.priceTable tbody tr');assert.equal(rows.length,4);
  assert.equal(rows.first().find('.party').text(),'Johnson & Johnson');
  assert.equal(rows.first().find('.totalConsideration>strong').text(),'$50.00 per Share');
  assert.match(rows.first().find('.conditions').text(),/due diligence, Parent Board approval and a mutually acceptable definitive agreement/);
  assert.doesNotMatch(rows.first().find('.totalConsideration').text(),/subject|due diligence|outstanding/);
  assert.equal(rows.eq(1).find('.totalConsideration>strong').text(),'$54.00 per Share');
  assert.match(rows.eq(1).find('.previous').text(),/\+\$4.00 vs prior Johnson & Johnson proposal/);
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Momenta / Johnson & Johnson',initialMode:'non-price'})));
  assert.equal(nonPrice('[data-term-history="Conditions"] tbody tr').length,3);
  assert.match(nonPrice('[data-term-history="Conditions"]').text(),/due diligence, Parent Board approval/);
  const overview=processOverview(events,[{party:'Johnson & Johnson',event_ids:events.map(row=>row.id)}],{targetName:'Momenta',dealName:'Momenta / Johnson & Johnson'});
  const process=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:overview.bidderStats})));
  const first=process('.bidSteps tbody tr').first();
  assert.equal(first.find('td').first().text(),'$50.00 per Share in cash');
  assert.doesNotMatch(first.find('td').slice(0,3).text(),/subject|Parent|outstanding|due diligence/);
  assert.equal(process('.bidderMetrics').length,0);
});

test('saved Metsera stock and CVR remain distinct and currency-unstated offers have no fabricated total',()=>{
  const events=saved('metsera').draft.events,styles=new Proxy({},{get:(_target,key)=>key});
  for(const day of ['2025-08-15','2025-08-16','2025-08-17']){
    const event=events.find(row=>row.date.start===day&&row.card.party==='Party 2');
    const parsed=considerationBreakdown(event.card.terms[0]);
    assert.match(parsed.upfront,/47.50 stock/);assert.equal(parsed.total,'Up to $95 per share');
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,styles,dealName:'Metsera / Pfizer'})));
    assert.equal($('dt').filter((_i,node)=>$(node).text()==='Cash').length,0);
    assert.match($.text(),/Upfront\$47.50 stock/);
  }
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Metsera / Pfizer'})));
  for(const day of ['2025-09-08','2025-09-11']){
    const event=events.find(row=>row.date.start===day&&row.card.party==='Party 1');
    const parsed=considerationBreakdown(event.card.terms[0]);
    assert.equal(parsed.upfront,'56.50 cash (currency unstated)');
    assert.match(parsed.cvr,/up to \$34.50/);assert.equal(parsed.total,null);
    const row=$(`[data-event-id="${event.id}"]`);
    assert.equal(row.find('.totalConsideration>strong').text(),'Not separately stated');
    assert.doesNotMatch(row.find('.totalConsideration').text(),/\$34.50|\$91/);
  }
  const contingentOnly=events.find(row=>row.card.title==='Agree proposed CVR milestones');
  assert.equal(considerationBreakdown(contingentOnly.card.terms[0]).total,null);
});

test('proposal totals compare the same sender and never equate guaranteed and maximum consideration',()=>{
  assert.equal(proposalTotalChange({text:'$50/share plus CVR for up to $10 cash'},{text:'$40 per share in cash'},'Buyer'),null);
  assert.equal(proposalTotalChange({text:'$50/share plus CVR for up to $10 cash'},{text:'$45/share plus CVR for up to $10 cash'},'Buyer'),'+$5.00 vs prior Buyer proposal');
});

test('process statistics resolve Parent and its affiliate before counting bidder movement',()=>{
  const offer=(id,party,price,day)=>({id,date:{start:`2025-01-0${day}`,label:`2025-01-0${day}`,precision:'DAY'},source_units:[1],
    card:{kind:'proposal',title:'Offer',partyLabel:'FROM',party,terms:[{label:'Consideration',text:`$${price} per share`,source_units:[1],record_ids:[id]}]}});
  const events=[offer('one','Parent',50,1),offer('two','Affiliate of Parent',55,2)];
  const overview=processOverview(events,[{party:'Johnson & Johnson',event_ids:['one','two']}],{targetName:'Momenta',dealName:'Momenta / Johnson & Johnson'});
  assert.deepEqual(overview.bidders,['Johnson & Johnson']);
  assert.equal(overview.bidderStats.length,1);assert.equal(overview.bidderStats[0].bids,2);assert.equal(overview.bidderStats[0].increases.length,1);
});
