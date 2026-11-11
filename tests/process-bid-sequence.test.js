'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {processSequenceBreaks}=require('../lib/storylines/process-bid-sequence');
const {bidderMovement}=require('../lib/storylines/process-bid-movement');
const {processViewSummary}=require('../lib/server/lawyer-process-view-summary');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
function base(id,index,concept,date){
  const ref={owner_event_id:id,record_ref:{record_id:`record:${id}`,concept_id:concept},source_indices:[index],evidence_span_ids:[`span:${id}`]};
  const detail={schema:'combined-event-detail/1',event:{event_id:id},binding:{reading_revision:'revision'},
    evidence_bank:[{evidence_span_id:`span:${id}`,source_index:index,document_id:'document',start_byte:index*100,end_byte:index*100+50}]};
  return {ref,detail,event:{id,date:{start:date,end:date,precision:date?'DAY':'UNKNOWN',label:date||'After the May meeting'},
    source_units:[index],card:{kind:'event',title:id},preparedDetail:detail}};
}
function offer(id,index,date,price,actor='BMS'){
  const {event,detail,ref}=base(id,index,'bid.proposal',date),text=`$${price}.00 per share in cash`;
  event.card={kind:'proposal',title:id,party:actor,partyLabel:'FROM',terms:[{label:'Consideration',text,source_units:[index],record_ids:[ref.record_ref.record_id]}]};
  detail.proposal={origin:{status:'STATED',actor,is_bidder_proposal:true,references:[ref]},current:{consideration:{status:'STATED',value:text,references:[ref]}}};
  return event;
}
function stop(id,index,date,description,{actors=['BMS'],material=false}={}){
  const concept=material?'process.material_event':'negotiation.event',{event,detail,ref}=base(id,index,concept,date);
  const values=material?{actors,description,event_date:date}:{position_owner:actors[0],disclosed_position:description,negotiation_date:date};
  const row={concept_id:concept,references:[ref],fields:Object.fromEntries(Object.entries(values).map(([key,value])=>
    [key,{status:value===null?'UNKNOWN':'STATED',value,references:[ref]}]))};
  if(material)detail.process={actions:[row]};else detail.negotiation={positions:[row]};
  return event;
}
const report=(events,parties=['BMS'])=>bidderMovement({events,bidderEvents:events.filter(event=>event.card.kind==='proposal'),parties,targetName:'Mirati'});

test('source-reported withdrawal separates a later sequence despite a gap shorter than one year',()=>{
  const events=[offer('old',31,'2022-12-04',124),stop('withdrawal',32,'2022-12-07',
    'BMS needed more time to evaluate Mirati and was no longer able to proceed with a transaction on the terms described in the December 4, 2022 Proposal.'),
    offer('later',60,'2023-09-01',50),offer('latest',70,'2023-10-01',55)];
  const before=JSON.stringify(events);
  for(const input of [events,events.map(processViewSummary)]){
    const row=report(input)[0];assert.equal(row.bids,2);assert.equal(row.allBids,3);
    assert.equal(row.first.value,50);assert.equal(row.change.delta,5);assert.equal(row.increases.length,1);
    assert.deepEqual(row.earlier.map(step=>step.value.value),[124]);assert.equal(row.boundaries.length,1);
    const html=renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]}));
    assert.match(html,/source-reported withdrawal or pause/);assert.match(html,/no longer able to proceed/);assert.match(html,/>Source</);
  }
  assert.equal(JSON.stringify(events),before);
});
test('relative pause uses non-overlapping source order without inventing a calendar date',()=>{
  const events=[offer('old',31,'2022-12-04',124),stop('pause',46,null,
    'BMS was pausing in its consideration of a potential transaction given its internal view of valuation.'),offer('later',60,'2023-09-01',50)];
  const row=report(events)[0];assert.equal(row.first.value,50);assert.equal(row.earlier.length,1);
  assert.equal(row.boundaries[0].date,null);assert.equal(events[1].date.start,null);
  assert.deepEqual(report(events.map(processViewSummary))[0].steps.map(step=>step.event.id),['later']);
});
test('a report that two named bidders stopped applies to those bidders, not everyone in the process',()=>{
  const events=[offer('bms-old',31,'2022-12-04',124),offer('a-old',30,'2022-12-03',130,'Party A'),
    offer('other',29,'2022-12-02',120,'Party B'),stop('board-update',35,'2022-12-14',
      'The Board of Directors received an update that BMS and Party A did not intend to continue pursuing a potential transaction at the current time.',
      {actors:['Board of Directors','BMS','Party A'],material:true}),offer('later',60,'2023-09-01',50)];
  assert.deepEqual(processSequenceBreaks(events[3]).map(row=>row.actor),['BMS','Party A']);
  const [bms,a,b]=report(events,['BMS','Party A','Party B']);
  assert.equal(bms.first.value,50);assert.equal(a.bids,1);assert.equal(a.earlier.length,0);assert.equal(b.first.value,120);
});
test('a final withdrawal without a later same-bidder offer keeps the terminated sequence',()=>{
  const events=[offer('first',20,'2023-08-28',50),offer('last',25,'2023-09-05',55),
    stop('final-withdrawal',30,'2023-09-10','BMS was no longer able to proceed with the proposed acquisition.'),
    offer('other-bidder',40,'2023-10-01',60,'Party A')];
  for(const input of [events,events.map(processViewSummary)]){
    const row=report(input)[0];assert.equal(row.bids,2);assert.equal(row.allBids,2);
    assert.equal(row.first.value,50);assert.equal(row.latest.value,55);assert.equal(row.earlier.length,0);
    assert.equal(row.boundaries.length,0);assert.equal(row.change.delta,5);
  }
});
test('target pauses and expressly temporary bidder pauses do not restart ongoing negotiations',()=>{
  for(const [description,actors]of [
    ['Mirati was pausing access pending its consideration of a potential transaction.',['Mirati']],
    ['BMS was pausing its consideration of a potential transaction temporarily.',['BMS']],
    ['BMS suspended its consideration of a potential transaction until the scheduled meeting.',['BMS']],
  ]){
    const events=[offer('august-start',20,'2023-08-28',50),
      stop('access-pause',30,'2023-09-24',description,{actors}),offer('october-offer',40,'2023-10-06',55)];
    for(const input of [events,events.map(processViewSummary)]){
      const row=report(input)[0];assert.equal(row.first.value,50);assert.equal(row.bids,2);assert.equal(row.earlier.length,0);
    }
  }
});
test('Mirati September access closure and continued negotiations retain the August 27 baseline',()=>{
  const events=[offer('2022-offer',31,'2022-12-04',124),stop('2022-withdrawal',32,'2022-12-07',
    'BMS needed more time to evaluate Mirati and was no longer able to proceed with a transaction on the terms described in the December 4, 2022 Proposal.'),
    stop('may-pause',46,null,'BMS was pausing in its consideration of a potential transaction given its internal view of valuation for Mirati relative to Mirati’s then current trading prices.'),
    offer('august-opening',56,'2023-08-27',64),offer('september-12',68,'2023-09-12',66),
    offer('september-15',70,'2023-09-15',68),
    stop('continuing-negotiations',78,null,
      'Discussions and negotiations among representatives of Skadden and Kirkland continued through the transaction announcement; no specific negotiating position is disclosed.',
      {actors:['Skadden','Kirkland'],material:true}),
    offer('september-24',80,'2023-09-24',56),
    stop('target-rejection',84,'2023-09-24','Mirati was not prepared to engage further on the basis of the September 24 Proposal.',{actors:['Mirati']}),
    stop('access-closed',85,'2023-09-25','Mirati terminated virtual data room access for BMS and requested that BMS destroy all diligence materials.',
      {actors:['Mirati','BMS'],material:true}),
    stop('september-26',86,'2023-09-26','The BMS representative gave further explanation to the BMS position on the September 24 Proposal and inquired about the potential to shift to a partnership.',
      {actors:['BMS']}),
    stop('target-counter',88,'2023-09-29','Mirati proposed a counterproposal for BMS to acquire all of the outstanding shares of Mirati.',{actors:['Mirati']}),
    offer('october-final',98,'2023-10-06',58)];
  for(const [id,consideration]of [
    ['september-12','$66.00 per share in cash as upfront payment plus two $5.00 per share CVRs'],
    ['september-24','$56.00 per share upfront with one CVR for $10.00 per share'],
    ['october-final','$58.00 per share in upfront payment and one $12.00 per share CVR']]){
    const event=events.find(event=>event.id===id);event.card.terms[0].text=consideration;
    event.preparedDetail.proposal.current.consideration.value=consideration;
  }
  events.find(event=>event.id==='continuing-negotiations').preparedDetail.process.actions[0].fields.conditions={
    status:'STATED',value:['other than during the period in which Mirati suspended due diligence and negotiations'],references:[]};
  const before=structuredClone(events);
  for(const input of [events,events.map(processViewSummary)]){
    const row=report(input)[0];assert.equal(row.bids,5);assert.equal(row.allBids,6);assert.equal(row.first.value,64);
    assert.deepEqual(row.steps.map(step=>step.event.id),['august-opening','september-12','september-15','september-24','october-final']);
    assert.deepEqual(row.earlier.map(step=>step.event.id),['2022-offer']);
    assert.deepEqual(row.boundaries.map(boundary=>boundary.event_id),['2022-withdrawal','may-pause']);
  }
  assert.deepEqual(events,before);
});
test('titles, unbound facts, another revision, uncertain language and partnership exits do not split bids',()=>{
  for(const mutate of [
    e=>{e.preparedDetail.negotiation.positions[0].references[0].owner_event_id='other';},
    e=>{e.preparedDetail.evidence_bank=[];},
    e=>{e.preparedDetail.binding.reading_revision='stale';},
    e=>{e.preparedDetail.negotiation.positions[0].fields.disclosed_position.status='UNKNOWN';},
    e=>{e.preparedDetail.negotiation.positions[0].fields.disclosed_position.value='BMS considered pausing its consideration of a potential transaction.';},
    e=>{e.preparedDetail.negotiation.positions[0].fields.disclosed_position.value='BMS was pausing its consideration of a partnership transaction.';},
    e=>{e.preparedDetail.negotiation.positions=[];e.card.title='BMS withdrew';}
  ]){
    const boundary=stop('stop',32,'2022-12-07','BMS was pausing its consideration of a potential transaction.');mutate(boundary);
    assert.equal(report([offer('old',31,'2022-12-04',124),boundary,offer('later',60,'2023-09-01',50)])[0].first.value,124);
  }
});
test('undated breaks from another document and conflicting date/source order do not remove the baseline',()=>{
  const boundary=stop('pause',46,null,'BMS was pausing its consideration of a potential transaction.');
  boundary.preparedDetail.evidence_bank[0].document_id='other';
  assert.equal(report([offer('old',31,'2022-12-04',124),boundary,offer('later',60,'2023-09-01',50)])[0].first.value,124);
  const conflict=stop('conflict',46,'2022-01-01','BMS was pausing its consideration of a potential transaction.');
  assert.equal(report([offer('old',31,'2022-12-04',124),conflict,offer('later',60,'2023-09-01',50)])[0].first.value,124);
});
