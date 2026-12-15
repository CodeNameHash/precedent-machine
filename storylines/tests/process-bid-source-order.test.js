'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {processBidEvidence}=require('../lib/storylines/process-bid-evidence');
const {bidderMovement,statedTotal}=require('../lib/storylines/process-bid-movement');
const {processViewSummary}=require('../lib/server/lawyer-process-view-summary');
const {processOverview}=require('../components/storylines/LawyerProcessView');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
function offer(id,source,value,{date='2009-05-20',party='Bidder',increase=false}={}){
  const ref={record_ref:{record_id:'proposal:'+id,concept_id:'bid.proposal'},owner_event_id:id,
    evidence_span_ids:['span:'+id],source_indices:[source]};
  const detail={schema:'combined-event-detail/1',binding:{reading_revision:'reading'},event:{event_id:id},
    evidence_bank:[{evidence_span_id:'span:'+id,source_index:source,document_id:'document',start_byte:source*100,end_byte:source*100+50}],
    proposal:{origin:{status:'STATED',is_bidder_proposal:true,actor:party,references:[ref]},
      current:{consideration:{status:'STATED',value,references:[ref]}},calculations:[],explicit_changes:[]}};
  if(increase)detail.proposal.explicit_changes=[{concept_id:'bid.change',status:'STATED',value:{change_type:'INCREASE',
    description:'The bidder increased its proposal.',revised_bid_reference:{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:'proposal:'+id,evidence_span_id:'span:'+id}},
    references:[{...ref,record_ref:{record_id:'change:'+id,concept_id:'bid.change'}}]}];
  return {id,date:{start:date,end:date,precision:date?'DAY':'UNKNOWN',label:date||'Exact timing not stated'},source_units:[source],
    card:{kind:'proposal',party,partyLabel:'FROM',title:'Proposal '+id,terms:[{label:'Consideration',text:value,source_units:[source],record_ids:['claim:'+id]}]},
    preparedDetail:detail};
}
const report=events=>bidderMovement({events,bidderEvents:events,parties:['Bidder'],targetName:'Target'})[0];
function priced(value='40.00',text='$40.00 per share in cash, subject to diligence'){
  const event=offer('price',5,text),ref=event.preparedDetail.proposal.origin.references[0];
  event.preparedDetail.proposal.calculations=[{concept_id:'process.consideration_calculation',status:'STATED',calculation_kind:'PRICE',
    result:{status:'STATED',origin:'SOURCE_REPORTED',unit:'MONEY',basis:'PER_SHARE',currency:'$',amount:value},
    references:[{...ref,record_ref:{record_id:'calculation',concept_id:'process.consideration_calculation'}}],
    inputs:[{amount:value,amount_basis:'PER_SHARE',currency:'$',input_role:'CONSIDERATION_COMPONENT',payment_timing:null}],
    value:{related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:ref.record_ref.record_id,evidence_span_id:ref.evidence_span_ids[0]}]}}];
  return event;
}
test('bound undated increases use source order without changing dates, and separate an unknown amount',()=>{
  const events=[offer('known',10,'$38.00 per share'),offer('39',11,'$39.00 per share',{date:null,increase:true}),
    offer('unknown',12,'Further increase, amount not stated',{date:null,increase:true})],before=JSON.stringify(events);
  events[2].date.label='May 21';const snapshot=JSON.stringify(events),row=report(events);
  assert.deepEqual(row.steps.map(step=>step.value?.value),[38,39,undefined]);assert.equal(row.increases.length,1);
  assert.equal(row.unquantifiedIncreases.length,1);assert.equal(row.latest,null);assert.equal(row.lastPriced.value.value,39);
  assert.equal(row.change,null);assert.equal(row.pricedChange.delta,1);assert.equal(JSON.stringify(events),snapshot);
  assert.notEqual(before,snapshot);
  const html=renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]}));
  assert.match(html,/1 further source-stated increase, amount not stated/);assert.match(html,/Source order; complete date not stated/);
  assert.match(html,/May 21/);assert.doesNotMatch(html,/Final stated value|2009-05-21/);
  const compact=report(events.map(processViewSummary));
  assert.deepEqual(compact.steps.map(step=>[step.value,step.change,step.sourceOrderOnly]),row.steps.map(step=>[step.value,step.change,step.sourceOrderOnly]));
});
test('an unquantified offer above a rival is not counted as an increase in the bidder’s own offer',()=>{
  const first=offer('first',10,'Consideration exceeds the rival proposal, amount not stated',{increase:true});
  first.preparedDetail.proposal.explicit_changes[0].value.description='The consideration exceeded the rival bidder’s proposal.';
  const earlier=offer('earlier',9,'$30.00 per share',{date:'2009-05-19'});
  for(const events of [[first],[processViewSummary(first)],[earlier,first],[earlier,first].map(processViewSummary)]){
    const row=report(events);assert.equal(row.bids,events.length);assert.equal(row.increases.length,0);
    assert.equal(row.unquantifiedIncreases.length,0);
  }
});
test('bidder comparison separates upfront, CVR and total values and compares each component',()=>{
  const event=offer('components',9,'$45 upfront plus a CVR'),prior=offer('prior-components',8,'$42 upfront plus a CVR');
  const row={party:'Bidder',bids:2,allBids:2,first:{metric:'MAXIMUM',label:'Up to $50.00 per share'},latest:{metric:'MAXIMUM',label:'Up to $55.00 per share'},
    firstEvent:prior,lastEvent:event,increases:[],unquantifiedIncreases:[],uncompared:0,earlier:[],undated:[],orderingUncertain:false,
    change:{delta:5,label:'+$5.00 per share',percent:10},steps:[
      {event:prior,value:{label:'Up to $50.00 per share'},point:{initial:{value:42,currency:'$',basis:'PER_SHARE',qualifier:'STATED',label:'$42.00 per share'},maximum:{value:50,currency:'$',basis:'PER_SHARE',qualifier:'UP_TO',label:'Up to $50.00 per share'}}},
      {event,value:{label:'Up to $55.00 per share'},change:{delta:5},point:{initial:{value:45,currency:'$',basis:'PER_SHARE',qualifier:'STATED',label:'$45.00 per share'},maximum:{value:55,currency:'$',basis:'PER_SHARE',qualifier:'UP_TO',label:'Up to $55.00 per share'}},priorPoint:{initial:{value:42,currency:'$',basis:'PER_SHARE',qualifier:'STATED',label:'$42.00 per share'},maximum:{value:50,currency:'$',basis:'PER_SHARE',qualifier:'UP_TO',label:'Up to $50.00 per share'}}}
    ]};
  const html=renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]}));
  assert.match(html,/Bidder price comparison/);
  assert.match(html,/Opening total.*Latest total.*Total change/);
  assert.match(html,/\$42\.00 per share upfront \+ Up to \$8\.00 per share CVR/);
  assert.match(html,/\$45\.00 per share upfront \+ Up to \$10\.00 per share CVR/);
  assert.match(html,/Upfront.*CVR.*Total/);assert.match(html,/Up to \$10\.00 per share/);
  assert.match(html,/Upfront \+\$3\.00.*CVR \+\$2\.00.*Total \+\$5\.00/);
});
test('source-ordered opening must lie within the current known process, not an older or unbound source',()=>{
  const earliest=offer('other',1,'$20.00 per share',{date:'2008-10-03',party:'Other'}),opening=offer('opening',2,'$28.00 per share',{date:null});
  const formal=offer('formal',3,'$37.00 per share',{date:'2009-02-19'});
  const result=report([earliest,opening,formal]);assert.equal(result.first.value,28);assert.equal(result.increases[0].change.delta,9);
  const before=offer('too-early',0,'$10.00 per share',{date:null});assert.equal(report([earliest,before,formal]).first.value,37);
  const unbound=structuredClone(opening);unbound.preparedDetail.proposal.current.consideration.references=[];
  assert.equal(report([earliest,unbound,formal]).first.value,37);
});
test('source-order fallback refuses wrong ownership, held changes, changed targets, overlapping spans and date conflicts',()=>{
  for(const mutate of [
    event=>{event.preparedDetail.proposal.origin.references[0].owner_event_id='other';},
    event=>{event.preparedDetail.proposal.explicit_changes[0].held_fields=[{field:'change_type'}];},
    event=>{event.preparedDetail.proposal.explicit_changes[0].value.revised_bid_reference.candidate_id='other';},
    event=>{event.preparedDetail.evidence_bank[0].document_id='other';},
    event=>{event.preparedDetail.evidence_bank[0].start_byte=1020;},
    event=>{event.preparedDetail.proposal.origin.is_bidder_proposal=false;},
    event=>{event.preparedDetail.proposal.origin.references[0].record_ref.concept_id='negotiation.event';}
  ]){
    const known=offer('known',10,'$38.00 per share'),unknown=offer('unknown',11,'$39.00 per share',{date:null,increase:true});mutate(unknown);
    assert.deepEqual(report([known,unknown]).steps.map(step=>step.event.id),['known']);
  }
  const contradictory=[offer('first',20,'$37.00 per share',{date:'2009-01-01'}),offer('second',10,'$38.00 per share'),
    offer('unknown',30,'$39.00 per share',{date:null,increase:true})];
  assert.equal(report(contradictory).sourceOrdered,false);
});
test('an exact owned title anchor can isolate source order from earlier party context',()=>{
  const other=offer('other',1,'$20.00 per share',{date:'2008-10-03',party:'Other'}),opening=offer('opening',2,'$28.00 per share',{date:null});
  const detail=opening.preparedDetail,ref=detail.proposal.origin.references[0],selected=structuredClone(ref);
  detail.evidence_bank.push({evidence_span_id:'context',source_index:0,document_id:'document',start_byte:0,end_byte:50});
  ref.evidence_span_ids.push('context');ref.source_indices.push(0);
  const formal=offer('formal',3,'$37.00 per share',{date:'2009-02-19'});
  assert.equal(report([other,opening,formal]).first.value,37);
  detail.event.display_title={status:'PROPOSED_SOURCE_BOUND_CLAIM',owner_event_id:opening.id,references:[selected]};
  assert.equal(report([other,opening,formal]).first.value,28);
  detail.event.display_title.owner_event_id='other';
  assert.equal(report([other,opening,formal]).first.value,37);
});
test('typed total prices preserve basis, cash and approximation but reject components, ranges and earnouts',()=>{
  assert.deepEqual(processBidEvidence(priced().preparedDetail).price,{value:40,currency:'$',basis:'PER_SHARE',metric:'TOTAL',qualifier:'STATED',form:'cash',label:'$40.00 per share',source_units:[5]});
  const approximate=processBidEvidence(priced('36.00','approximately $36.00 per share in cash').preparedDetail).price;
  assert.equal(approximate.qualifier,'APPROXIMATE');assert.match(approximate.label,/Approximately/);
  for(const mutate of [
    event=>{event.preparedDetail.proposal.calculations=[];},
    event=>{event.preparedDetail.proposal.calculations[0].result.basis='AGGREGATE';},
    event=>{event.preparedDetail.proposal.calculations[0].result.origin='CALCULATED';},
    event=>{event.preparedDetail.proposal.calculations[0].inputs[0].input_role='COMPARISON_PRICE';},
    event=>{event.preparedDetail.proposal.calculations[0].inputs.push({amount:'2',amount_basis:'PER_SHARE',currency:'$',payment_timing:null});},
    event=>{event.preparedDetail.proposal.calculations[0].inputs[0].label='cash component';},
    event=>{event.preparedDetail.proposal.calculations[0].inputs[0].label='approximately stated price';},
    event=>{event.preparedDetail.proposal.calculations[0].held_fields=[{field:'result_amount'}];},
    event=>{event.preparedDetail.proposal.current.consideration.value='$40.00 to $43.00 per share';},
    event=>{event.preparedDetail.proposal.current.consideration.value='$40.00 per share plus stock';},
    event=>{event.preparedDetail.proposal.current.consideration.value='$40.00 per share contingent on FDA approval';},
    event=>{event.preparedDetail.proposal.current.consideration.value='$40.00 per share, with a contingent earnout';}
  ]){const event=priced();mutate(event);assert.equal(processBidEvidence(event.preparedDetail).price,null);}
});
test('owned raw consideration preserves exact cash totals and cannot borrow another event’s value',()=>{
  const event=offer('raw',16,'$40.00 per Share in cash to acquire 100% of the capital stock of RayzeBio');
  event.card.terms[0].text='A 104% premium for 100% ownership';
  for(const row of [event,processViewSummary(event)]){
    assert.equal(statedTotal(row).value,40);assert.equal(statedTotal(row).form,'cash');
    assert.deepEqual(statedTotal(row).source_units,[16]);
  }
  for(const mutate of [
    row=>{row.preparedDetail.event.event_id='other';},
    row=>{row.preparedDetail.binding.reading_revision=null;},
    row=>{row.preparedDetail.proposal.origin.is_bidder_proposal=false;},
    row=>{row.preparedDetail.proposal.current.consideration.status='UNKNOWN';},
    row=>{row.preparedDetail.proposal.current.consideration.references=[];},
    row=>{row.preparedDetail.proposal.current.consideration.references[0].owner_event_id='other';},
    row=>{row.preparedDetail.proposal.current.consideration.references[0].record_ref.record_id='other';},
    row=>{row.preparedDetail.proposal.current.consideration.references[0].evidence_span_ids=['other'];},
    row=>{row.preparedDetail.proposal.current.consideration.references[0].source_indices=[17];}
  ]){
    const changed=structuredClone(event);
    changed.preparedDetail.proposal.current.consideration=structuredClone(changed.preparedDetail.proposal.current.consideration);
    changed.card.terms[0].text='$999.00 per share';mutate(changed);
    assert.equal(statedTotal(changed),null);
  }
  const bounded=structuredClone(event);bounded.preparedDetail.proposal.current.consideration.value='Less than $330.00 per share';
  bounded.card.terms[0].text='$330.00 per share';assert.equal(statedTotal(bounded),null);
});
test('Mirati-shaped historical offer excludes its linked market price and does not set the current baseline',()=>{
  const old=priced('85.49','$125.00 per share in cash');
  old.date={start:'2022-03-23',end:'2022-03-23',precision:'DAY',label:'March 23, 2022'};
  old.preparedDetail.proposal.calculations[0].inputs[0].input_role='COMPARISON_PRICE';
  assert.equal(processBidEvidence(old.preparedDetail).price,null);
  const events=[old,offer('current','6','$50.00 per share',{date:'2023-09-01'}),
    offer('latest','7','$55.00 per share',{date:'2023-10-01'})];
  const row=report(events);
  assert.equal(row.first.value,50);assert.equal(row.latest.value,55);assert.equal(row.change.delta,5);
  assert.deepEqual(row.earlier.map(item=>[item.event.id,item.value.value]),[['price',125]]);
  assert(!row.steps.some(step=>step.value?.value===85.49));
});
test('actual Cougar compiled Process keeps source117/120, exact40/43 and qualified36, excluding drafting and repeated contact',t=>{
  const file='.extract-runs/jnj-cougar-compiled-sol-20261101/compiled.json';if(!fs.existsSync(file))return t.skip('Private compiled reading unavailable');
  const compiled=JSON.parse(fs.readFileSync(file)),before=JSON.stringify(compiled);
  const events=compiled.preview.draft.events.map(event=>({...event,preparedDetail:compiled.event_details.find(detail=>detail.event.event_id===event.id)}));
  const options={targetName:'Cougar',readingRevision:compiled.registration.reading_revision,typedDataRequired:true,typedDataReady:true};
  const overview=processOverview(events,compiled.preview.viewSelections.process,options),b=overview.bidderStats.find(row=>row.party==='Bidder B');
  assert.equal(b.lastPriced.value.value,39);assert.equal(b.latest,null);assert.equal(b.unquantifiedIncreases.length,1);
  assert.deepEqual(b.steps.slice(-2).map(step=>step.sourceOrderOnly),[true,true]);
  assert(!b.steps.some(step=>/continued drafting|Merrill Lynch.*39/i.test(step.event.card.title)));
  const j=overview.bidderStats.find(row=>row.party==='Johnson & Johnson');
  assert.deepEqual(j.steps.map(step=>step.value?.value),[36,40,43,43]);assert.equal(j.first.qualifier,'APPROXIMATE');
  assert.equal(j.change,null);assert.deepEqual(j.increases.map(step=>step.change.delta),[3]);
  const compact=processOverview(events.map(processViewSummary),compiled.preview.viewSelections.process,options);
  const shape=rows=>rows.map(row=>({party:row.party,values:row.steps.map(step=>step.value),increases:row.increases.map(step=>step.change),unquantified:row.unquantifiedIncreases.length}));
  assert.deepEqual(shape(compact.bidderStats),shape(overview.bidderStats));assert.equal(JSON.stringify(compiled),before);
});
test('restored Cougar source20 opening leads the actual bid sequence without reusing the held dates',t=>{
  const file='.extract-runs/jnj-cougar-compiled-undated-prices-sol-20261101/compiled.json';
  if(!fs.existsSync(file))return t.skip('Private successor unavailable');
  const compiled=JSON.parse(fs.readFileSync(file)),before=JSON.stringify(compiled);
  const events=compiled.preview.draft.events.map(event=>({...event,preparedDetail:compiled.event_details.find(detail=>detail.event.event_id===event.id)}));
  const options={targetName:'Cougar',readingRevision:compiled.registration.reading_revision,typedDataRequired:true,typedDataReady:true};
  for(const rows of [events,events.map(processViewSummary)]){
    const stats=processOverview(rows,compiled.preview.viewSelections.process,options).bidderStats,b=stats.find(row=>row.party==='Bidder B');
    assert.deepEqual(b.steps.map(step=>step.value?.value),[28,37,38,38,39,undefined]);
    assert.deepEqual(b.increases.map(step=>step.change.delta),[9,1,1]);assert.equal(b.unquantifiedIncreases.length,1);
    assert.equal(b.pricedChange.delta,11);assert.equal(b.change,null);assert.equal(b.latest,null);
    assert.equal(b.firstEvent.date.precision,'UNKNOWN');assert.equal(b.firstEvent.date.start,null);
    assert.match(b.firstEvent.reading_limitations?.join(' ')||compiled.preview.draft.events.find(event=>event.id===b.firstEvent.id).reading_limitations.join(' '),/No date or range is assigned/);
    const a=stats.find(row=>row.party==='Bidder A');assert.equal(a.steps.length,2);assert.equal(a.latest,null);
    assert.match(a.steps[1].event.card.terms[0].text,/43.00.*50.00.*stock.*collar/);
    assert.equal(a.change,null);
  }
  assert.equal(JSON.stringify(compiled),before);
});
test('actual Karuna compiled values keep Party A bound and unvalued BMS CVRs out of total-price movement',t=>{
  const file='.extract-runs/bms-karuna-compiled-sol-20261110/compiled.json';
  if(!fs.existsSync(file))return t.skip('Private compiled reading unavailable');
  const compiled=JSON.parse(fs.readFileSync(file)),before=JSON.stringify(compiled);
  const events=compiled.preview.draft.events.map(event=>({...event,preparedDetail:compiled.event_details.find(detail=>detail.event.event_id===event.id)}));
  for(const rows of [events,events.map(processViewSummary)]){
    const overview=processOverview(rows,compiled.preview.viewSelections.process,{targetName:'Karuna Therapeutics',
      readingRevision:compiled.registration.reading_revision,typedDataRequired:true,typedDataReady:true});
    assert.equal(overview.proposalCount,5);
    const a=overview.bidderStats.find(row=>row.party==='Party A'),b=overview.bidderStats.find(row=>row.party==='Bristol Myers Squibb');
    assert.deepEqual(a.steps.map(step=>step.value),[null,null]);assert.equal(a.change,null);assert.equal(a.increases.length,0);
    assert.deepEqual(b.steps.map(step=>step.value?.value??null),[null,null,330]);assert.equal(b.change,null);assert.equal(b.increases.length,0);
  }
  assert.equal(JSON.stringify(compiled),before);
});
test('actual RayzeBio compiled cash sequence excludes partnership, ownership percentage and market premium',t=>{
  const file='.extract-runs/bms-rayzebio-compiled-sol-20261110/compiled.json';
  if(!fs.existsSync(file))return t.skip('Private compiled reading unavailable');
  const compiled=JSON.parse(fs.readFileSync(file)),before=JSON.stringify(compiled);
  const events=compiled.preview.draft.events.map(event=>({...event,preparedDetail:compiled.event_details.find(detail=>detail.event.event_id===event.id)}));
  for(const rows of [events,events.map(processViewSummary)]){
    const overview=processOverview(rows,compiled.preview.viewSelections.process,{targetName:'RayzeBio',
      readingRevision:compiled.registration.reading_revision,typedDataRequired:true,typedDataReady:true});
    assert.equal(overview.proposalCount,6);
    const bms=overview.bidderStats.find(row=>row.party==='Bristol Myers Squibb'),b=overview.bidderStats.find(row=>row.party==='Party B');
    assert.deepEqual(bms.steps.map(step=>step.value.value),[40,48,62.5]);assert.equal(bms.change.delta,22.5);
    assert.deepEqual(bms.increases.map(step=>step.change.delta),[8,14.5]);
    assert.deepEqual(b.steps.map(step=>step.value.value),[36,40]);assert.equal(b.increases.length,1);
    const a=overview.bidderStats.find(row=>row.party==='Party A');assert.equal(a.bids,1);assert.equal(a.latest,null);
  }
  assert.equal(JSON.stringify(compiled),before);
});
