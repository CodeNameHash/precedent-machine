'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {bidderMovement,statedTotal,primaryPoint,movement}=require('../lib/storylines/process-bid-movement');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {processOverview}=require('../components/storylines/LawyerProcessView');

function offer(id,date,value,party='Bidder'){
  return {id,date:{start:date,label:date,precision:'DAY'},source_units:[1],
    card:{kind:'proposal',title:'Proposal',partyLabel:'FROM',party,terms:[{
      label:'Consideration',text:typeof value==='number'?`$${value} per share`:value,source_units:[1],record_ids:[`claim:${id}`]}]}};
}
function report(events,parties=['Bidder']){
  return bidderMovement({events,bidderEvents:events,parties,targetName:'Target'});
}
function rangedOffer(id,start,end,value,party='Bidder'){
  const event=offer(id,start,value,party);event.date={start,end,precision:'RANGE',label:`${start} to ${end}`};return event;
}
test('proximate Cougar-shaped $28 date range remains the opening without inventing a day',()=>{
  const opening=rangedOffer('opening','2008-10-22','2008-12-19',28);
  const original=structuredClone(opening);
  const row=report([offer('old','2006-01-01',20),opening,offer('later','2009-04-01',34),offer('final','2009-05-01',39)])[0];
  assert.deepEqual(row.steps.map(step=>step.value.value),[28,34,39]);assert.equal(row.increases.length,2);
  assert.equal(row.firstEvent.date.precision,'RANGE');assert.equal(row.change.delta,11);
  assert.deepEqual(opening,original);assert.deepEqual(row.earlier.map(item=>item.event.id),['old']);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  assert.match($.text(),/2008-10-22 to 2008-12-19/);
});
test('a year gap must be provable from the prior range end, not its earliest date',()=>{
  const uncertain=rangedOffer('range','2020-01-01','2020-12-31',28);
  const current=offer('current','2021-06-01',39);
  const joined=report([uncertain,current])[0];assert.equal(joined.first.value,28);assert.equal(joined.earlier.length,0);
  const separated=report([rangedOffer('old','2019-01-01','2019-12-31',20),uncertain,current])[0];
  assert.equal(separated.earlier.length,0,'Overlapping or adjoining ranges do not prove a one-year gap');
  const distinct=report([rangedOffer('old','2018-01-01','2018-12-31',20),uncertain,current])[0];
  assert.deepEqual(distinct.earlier.map(item=>item.event.id),['old']);assert.equal(distinct.first.value,28);
});
test('overlapping ranges are not ordered or silently bridged when counting increases',()=>{
  const uncertain=rangedOffer('unknown-order','2025-01-02','2025-01-20',28);
  const row=report([offer('a','2025-01-01',20),uncertain,offer('b','2025-01-10',39)])[0];
  assert.deepEqual(row.undated.map(event=>event.id),['unknown-order']);assert.equal(row.orderingUncertain,true);
  assert.equal(row.increases.length,0);assert.equal(row.change,null);assert.equal(row.pricedChange,null);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  assert.match($.text(),/Overlapping date ranges/);assert.match($.text(),/First ordered proposal/);
  assert.doesNotMatch($('.componentChanges').text(),/\+/);
  assert.doesNotMatch($.text(),/Final stated value/);
});
test('final unquantified Cougar-shaped increase does not label the prior $39 price as final',()=>{
  const row=report([rangedOffer('opening','2008-10-22','2008-12-19',28),offer('stated','2009-05-20',39),
    offer('final','2009-05-21','Increased proposal; revised amount not disclosed')])[0];
  assert.equal(row.latest,null);assert.equal(row.change,null);assert.equal(row.lastPriced.value.value,39);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  assert.equal($('[data-bid-event=stated] td').eq(2).text(),'$39.00 per share');
  assert.equal($('[data-bid-event=final] td').eq(2).text(),'Not stated');
  assert.match($.text(),/final proposal on 2009-05-21 does not state a comparable total/);
  assert.doesNotMatch($.text(),/Final stated value/);
});
test('counts every consecutive increase, retains unchanged and lower bids, and computes net movement',()=>{
  const events=[offer('a','2025-01-01',100),offer('b','2025-01-02',110),offer('c','2025-01-03',110),
    offer('d','2025-01-04',105),offer('e','2025-01-05',120)];
  const row=report(events)[0];
  assert.equal(row.bids,5);assert.deepEqual(row.increases.map(step=>step.change.delta),[10,15]);
  assert.equal(row.change.delta,20);assert.equal(row.change.percent,20);assert.equal(row.uncompared,0);
});
test('uses the latest sequence after a year-long gap and puts historical prices outside the baseline',()=>{
  const events=[offer('old','2020-01-01',20),offer('a','2025-01-01',100),offer('b','2025-02-01',110)];
  const row=report(events)[0];
  assert.equal(row.bids,2);assert.equal(row.first.value,100);assert.equal(row.change.delta,10);
  assert.deepEqual(row.earlier.map(item=>item.event.id),['old']);
});
test('a bidder present only in an older process has no current baseline or false zero-change result',()=>{
  const events=[offer('old','2020-01-01',20,'Old bidder'),offer('a','2025-01-01',100),offer('b','2025-02-01',110)];
  const old=report(events,['Old bidder','Bidder'])[0];
  assert.equal(old.bids,0);assert.equal(old.change,null);assert.equal(old.firstEvent,null);assert.equal(old.earlier.length,1);
});
test('a bidder returning after a year gets a new baseline even when other bidders bridge that gap',()=>{
  const events=[offer('old','2020-01-01',20),offer('bridge','2020-11-01',25,'Other'),offer('a','2021-06-01',100),offer('b','2021-07-01',110)];
  const row=report(events,['Bidder','Other'])[0];
  assert.equal(row.firstEvent.id,'a');assert.equal(row.change.delta,10);assert.equal(row.earlier.length,1);
});
test('does not bridge an unstated price when counting increases or claim the last priced value is final',()=>{
  const events=[offer('a','2025-01-01',100),offer('b','2025-01-02','Amount not disclosed'),
    offer('c','2025-01-03',120),offer('d','2025-01-04','$66 cash plus 2.323 Bidder shares per Target share')];
  const row=report(events)[0];
  assert.equal(row.increases.length,0);assert.equal(row.uncompared,3);assert.equal(row.change,null);
  assert.equal(row.lastPriced.event.id,'c');assert.equal(row.pricedChange.delta,20);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  assert.match($('.bidderCaution').text(),/ends on 2025-01-03.*final proposal on 2025-01-04/);
  assert.equal($('[data-bid-event=d] td').eq(2).text(),'Not stated');
  assert.match($('[data-bid-event=d] td').eq(0).text(),/\$66 cash \+ 2.323 Bidder shares/);
});
test('extracts only explicit source-linked totals and never sums consideration components',()=>{
  assert.equal(statedTotal(offer('a','2025-01-01','$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00 using a fixed 2.323 exchange ratio.')).value,163);
  assert.equal(statedTotal(offer('a','2025-01-01','Proposed acquisition for $152.00 per share, payable 25% in cash and 75% in stock.')).value,152);
  for(const text of ['$66 cash plus 2.323 shares per Target share','$100 per share plus 0.5 Buyer shares',
    '$66 per share cash and 2.323 Bidder shares','Previously $100 per share, increased to $120','Not $100 per share',
    '$100 to $120 per share','$100–$120 per share','Approximately $120 per share','Up to $120 per share',
    '$100 per share with a $20 CVR','$100 or $120 per share'])assert.equal(statedTotal(offer('a','2025-01-01',text)),null,text);
  const unbound=offer('a','2025-01-01',100);unbound.card.terms[0].record_ids=[];
  assert.equal(statedTotal(unbound),null);
});
test('chart comparison never uses a cash component as total or silently changes price basis',()=>{
  const cash={metric:'OFFERED_PRICE',range_role:'POINT',amount_source:{kind:'INPUT'},value:66};
  assert.equal(primaryPoint({scoped:[cash]}),null);
  const total={...cash,amount_source:{kind:'RESULT'},value:163};
  assert.equal(primaryPoint({scoped:[cash,total]}).value,163);
  const base={value:100,currency:'$',basis:'PER_SHARE',metric:'TOTAL',qualifier:'STATED'};
  for(const other of [{...base,currency:'EUR'},{...base,metric:'UPFRONT'},{...base,qualifier:'APPROXIMATE'},
    {...base,metric:'MAXIMUM',qualifier:'UP_TO'},{...base,metric:'SOURCE_ADJUSTED_PRICE'}])assert.equal(movement(base,other),null);
  assert.equal(movement({...base,metric:'SOURCE_ADJUSTED_PRICE'},{...base,metric:'SOURCE_ADJUSTED_PRICE'}),null);
});
test('exact cash-before-per-share wording retains cash and rejects mixed or contingent values',()=>{
  const value=statedTotal(offer('cash','2020-08-08','Under the proposal, consideration was $52.50 in cash per Share for all outstanding Shares.'));
  assert.equal(value.value,52.5);assert.equal(value.form,'cash');assert.deepEqual(value.source_units,[1]);
  for(const text of ['$52.50 in stock per Share','$52.50 in cash per Share plus stock',
    '$52.50 in cash per Share and one Parent share','$52.50 in cash per Share with a CVR',
    'Up to $52.50 in cash per Share','Approximately $52.50 in cash per Share',
    '$52.50 in cash per Share contingent on approval','$52.00 or $52.50 in cash per Share'])
    assert.equal(statedTotal(offer('bad','2020-08-08',text)),null,text);
  const events=[offer('a','2020-06-22',50),offer('b','2020-07-21','$54.00 in cash per Share'),
    offer('c','2020-08-08','$52.00 in cash per Share'),offer('d','2020-08-08','$52.50 in cash per Share')];
  const row=report(events)[0];assert.deepEqual(row.steps.map(x=>x.value.value),[50,54,52,52.5]);
  assert.deepEqual(row.increases.map(x=>x.change.delta),[4,.5]);assert.equal(row.change.delta,2.5);assert.equal(row.change.percent,5);
});
test('missing dates do not silently become an opening or final proposal',()=>{
  const undated=offer('unknown',null,80);undated.date.precision='UNKNOWN';
  const row=report([undated,offer('a','2025-01-01',100)])[0];
  assert.equal(row.bids,1);assert.equal(row.first.value,100);assert.deepEqual(row.undated.map(event=>event.id),['unknown']);
});
test('the displayed bidder report includes dated increments and retains detail and source actions',()=>{
  const events=[offer('a','2025-01-01',100),offer('b','2025-01-02',110),offer('c','2025-01-03',120)];
  const rows=report(events),opened=[],sourced=[];
  const tree=ProcessBidderMovement({rows,onOpen:id=>opened.push(id),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));
  assert.equal($('[data-movement=increase]').length,2);assert.equal($('.bidderMetrics').length,0);
  assert.equal($('.bidderComparison tbody td').eq(1).text(),'2');
  assert.match($('.comparisonChange').text(),/\+\$20.00 per share\+20.0%/);
  assert.equal($('[role=tablist]').length,0,'A sole bidder does not need a second chooser');
  const buttons=[];function walk(node){if(!node||typeof node!=='object')return;if(typeof node.type==='function')return walk(node.type.prototype?.render?new node.type(node.props).render():node.type(node.props));if(node.type==='button')buttons.push(node);React.Children.forEach(node.props?.children,walk);}walk(tree);
  buttons.find(button=>button.props.children==='2025-01-02').props.onClick();
  buttons.filter(button=>button.props.children==='Source')[1].props.onClick();
  assert.deepEqual(opened,['b']);assert.deepEqual(sourced,[['b',[1]]]);
});
test('process overview includes evidence-linked prices when no chart rows were selected',()=>{
  const events=[offer('a','2025-01-01',100),offer('b','2025-01-02',110)];
  const overview=processOverview(events,[{party:'Bidder',event_ids:['a','b']}],{targetName:'Target'});
  assert.equal(overview.bidderStats[0].increases.length,1);assert.equal(overview.bidderStats[0].delta,10);
});
