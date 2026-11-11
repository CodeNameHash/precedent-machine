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
test('no-CVR process hides the empty column and explains a missing per-share basis',()=>{
  const rows=report([offer('first','2024-12-13',115),offer('middle','2025-01-08','Proposed purchase price: $126.50.'),offer('last','2025-01-09',132)]);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows})));
  assert.equal($('[data-price-component=cvr]').length,0);
  assert.doesNotMatch($('.bidSteps thead').text(),/CVR/);
  assert.match($('[data-bid-event=middle]').text(),/2025-01-08: amount stated without a per-share basis/);
  assert.match($('[data-bid-event=last]').text(),/2025-01-08: amount stated without a per-share basis/);
  assert.match($('.comparisonChange').text(),/\+\$17.00 per share/);
});
test('process retains the CVR column across bidder histories and shows explicit whole-deal values',()=>{
  const rows=report([offer('cash','2025-01-01','$50 per share in cash; equity value of $2 billion'),offer('cvr','2025-01-02','$50 per share plus a CVR of up to $10 per share','Other')],['Bidder','Other']);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows})));
  assert.equal($('[data-price-component=cvr]').length,1);
  assert.match($('.bidSteps thead').text(),/CVR/);
  assert.match($('[data-whole-deal-value=EQUITY_VALUE]').text(),/\$2 billion/);
});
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
  assert.equal($('[data-bid-event=stated] [data-price-component=total]').text(),'$39.00 per share');
  assert.equal($('[data-bid-event=final] [data-price-component=total]').text(),'Not stated');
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
  assert.match($('.bidderCaution').text(),/final proposal on 2025-01-04 does not state a comparable total/);
  assert.doesNotMatch($('.bidderCaution').text(),/dated price record ends/);
  assert.equal($('[data-bid-event=d] [data-price-component=total]').text(),'Not stated');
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
test('bounds, comparisons and unvalued contingent payments are not exact proposal prices',()=>{
  for(const text of ['Below $330.00 per share','Above $330.00 per share','Less than $330.00 per share',
    'More than $330.00 per share','No less than $330.00 per share','No more than $330.00 per share',
    'A per-share price < $330.00 per share','A per-share price > $330.00 per share',
    'At most $330.00 per share','At least $330.00 per share','Under $330.00 per share','Over $330.00 per share',
    'Maximum $330.00 per share','Minimum $330.00 per share',
    '$320.00 per share in cash plus an unvalued CVR','$320.00 per share with an unvalued right',
    'All-cash consideration was meaningfully above the Initial Party A Proposal but below $330.00 per share.']){
    assert.equal(statedTotal(offer('bound','2023-12-21',text)),null,text);
  }
  const a=report([offer('a-first','2023-12-11','Initial cash price was not disclosed','Party A'),
    offer('a-last','2023-12-21','All-cash consideration was meaningfully above the Initial Party A Proposal but below $330.00 per share.','Party A')],['Party A'])[0];
  assert.equal(a.bids,2);assert.equal(a.first,null);assert.equal(a.latest,null);assert.equal(a.change,null);assert.equal(a.increases.length,0);
  const b=report([offer('b-first','2023-12-12','$320.00 per share in cash plus an unvalued CVR'),
    offer('b-revised','2023-12-19','$320.00 per share in cash plus a moderately extended unvalued CVR'),
    offer('b-last','2023-12-21','All-cash consideration of $330.00 per share, with no contingent value rights or other contingent consideration.')])[0];
  assert.equal(b.bids,3);assert.equal(b.first,null);assert.equal(b.latest.value,330);assert.equal(b.change,null);assert.equal(b.increases.length,0);
});
test('Process upfront fallback preserves the price bound shown in the proposal',()=>{
  for(const bound of ['below','above','less than','more than','under','over','not exceeding','at least','up to','at or above','at or below','no less than','no more than','at most','minimum','maximum']){
    const event=offer('bound','2023-12-21',`All-cash consideration was ${bound} $330.00 per share.`);
    const rows=report([event]);
    const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows})));
    assert.equal($('[data-bid-event=bound] td').eq(0).text(),`${bound} $330.00 per share`);
  }
});
test('cash per Share prices do not confuse acquired capital stock, ownership or premiums with payment',()=>{
  for(const text of ['$40.00 cash per Share for all RayzeBio capital stock.',
    '$48.00 in cash per Share for 100% of RayzeBio’s capital stock, representing a 72% premium.',
    '$62.50 cash per Share for all RayzeBio capital stock; reported 104% premium.']){
    const value=statedTotal(offer('cash','2023-12-24',text));
    assert.equal(value.value,Number(text.match(/\$([\d.]+)/)[1]));assert.equal(value.form,'cash');
  }
  for(const text of ['Acquire 100% of the capital stock','A 104% premium to the market price',
    '$40.00 cash per Share plus Buyer stock','A maximum $40.00 cash per Share',
    '$40.00 cash per Share with unvalued contingent consideration']){
    assert.equal(statedTotal(offer('not-total','2023-12-24',text)),null,text);
  }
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
test('express absence of contingent consideration permits a cash price, without ignoring an actual contingency',()=>{
  const ending=', with no contingent value rights or other contingent consideration.';
  assert.equal(statedTotal(offer('cash','2023-12-21','All-cash consideration of $330.00 per share'+ending)).value,330);
  for(const text of ['$330.00 per share plus a CVR'+ending,
    '$330.00 per share contingent on approval'+ending,
    'All-cash consideration of $330.00 per share, with no contingent value rights or other contingent consideration unless the parties agree otherwise.']) {
    assert.equal(statedTotal(offer('uncertain','2023-12-21',text)),null,text);
  }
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

function ownedCash(id,date,amount){
  const event=offer(id,date,`$${amount} cash per share plus an unvalued CVR`);
  const reference={owner_event_id:id,record_ref:{concept_id:'bid.proposal',record_id:`bid:${id}`},
    source_indices:[1],evidence_span_ids:[`span:${id}`]};
  event.preparedDetail={schema:'combined-event-detail/1',event:{event_id:id},binding:{reading_revision:'saved'},
    proposal:{origin:{status:'STATED',is_bidder_proposal:true,actor:'Bidder',target:'Target',references:[reference]},
      current:{consideration:{status:'STATED',value:event.card.terms[0].text,references:[structuredClone(reference)]}}}};
  return event;
}
test('a later upfront price is not described as the end of the earlier comparable-total record',()=>{
  const first=ownedCash('first','2023-08-28',64),middle=ownedCash('middle','2023-09-15',68),last=ownedCash('last','2023-10-06',58);
  for(const event of [first,middle]){
    const cash=event.card.terms[0].text.replace(' plus an unvalued CVR','');
    event.card.terms[0].text=cash;event.preparedDetail.proposal.current.consideration.value=cash;
  }
  const row=report([first,middle,last])[0];assert.equal(row.latest,null);assert.equal(row.upfront.latest.value,58);
  assert.equal(row.pricedChange.delta,4);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  assert.match($('.bidderCaution').text(),/final proposal on 2023-10-06 does not state a comparable total\. Its upfront amount is shown separately\./);
  assert.doesNotMatch($('.bidderCaution').text(),/dated price record ends/);
  assert.match($('[data-bid-event=last]').text(),/\$58\.00 per share/);
});
test('upfront movement requires the owned offer field, not card wording or another record',()=>{
  const first=ownedCash('first','2025-01-01',64),last=ownedCash('last','2025-01-02',58);
  const row=report([first,last])[0];
  assert.equal(row.upfront.change.delta,-6);assert.equal(row.upfront.decreaseCount,1);
  assert.equal(row.change,null);assert.equal(row.increases.length,0);
  const html=renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]}));
  assert.match(html,/0 increases and 1 decrease\./);assert.doesNotMatch(html,/1 decreases/);
  for(const mutate of [event=>{event.preparedDetail.proposal.current.consideration.references[0].owner_event_id='foreign';},
    event=>{event.preparedDetail.proposal.current.consideration.references[0].record_ref.record_id='foreign';},
    event=>{event.preparedDetail.proposal.current.consideration.references[0].source_indices=[2];},
    event=>{event.preparedDetail.proposal.current.consideration.references[0].evidence_span_ids=['foreign'];},
    event=>{delete event.preparedDetail;}]){
    const changed=structuredClone(last);mutate(changed);
    const result=report([first,changed])[0];assert.equal(result.steps[1].upfront,null);
    assert.equal(result.upfront.change,null);assert.equal(result.upfront.decreaseCount,0);
  }
});
test('upfront rise counts do not bridge a missing value or an incompatible share basis',()=>{
  const first=ownedCash('first','2025-01-01',64),middle=ownedCash('middle','2025-01-02',66),last=ownedCash('last','2025-01-03',68);
  middle.preparedDetail.proposal.current.consideration.value='Revised cash amount not disclosed';
  const row=report([first,middle,last])[0];assert.equal(row.upfront.increaseCount,0);
  assert.equal(row.upfront.uncomparedCount,2);assert.equal(row.upfront.change.delta,4);
  last.preparedDetail.proposal.current.consideration.value='$68 cash per Buyer share';
  const different=report([first,last])[0];assert.equal(different.upfront.change,null);
  assert.equal(different.upfront.increaseCount,0);
});
