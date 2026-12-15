'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {selectEventProposalRecord:select,selectedCalendarDay}=require('../lib/server/combined-event-proposal-selection');
const clone=value=>structuredClone(value);
function fixture(counter=false){
  const record=(id,concept,value)=>({record_ref:{record_id:id,concept_id:concept,occurrence_id:'event:'+id,
    selected_revision_id:'revision:'+id,record_kind:'DRAFT_PROPOSAL'},value,selected_evidence_span_ids:['evidence:1'],
    checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}});
  const contact=record('contact','contact.event',{contact_date:'March 5, 2025',actors:['Goldman Sachs'],subject:'Offer transmitted'});
  const proposal=counter?record('counter','negotiation.event',{position_owner:'2seventy bio',negotiation_date:'2025-03-05',
    subject:'Counteroffer',disclosed_position:'$5.50 per share cash'}):record('bid','bid.proposal',{
    bidder:'Bristol Myers Squibb',proposal_date:'2025-03-05',consideration:'$4.75 per share cash'});
  contact.value.related_event_references=[{kind:'CANDIDATE',candidate_id:proposal.record_ref.record_id,
    concept_id:proposal.record_ref.concept_id,evidence_span_id:'evidence:1'}];
  const reference=row=>({record_ref:clone(row.record_ref),evidence_span_ids:['evidence:1']});
  return {records:[contact,proposal],event:{anchor:reference(contact),members:[reference(contact),reference(proposal)],context:[]}};
}
test('current source-linked offers retain the real proposer, including target counters',()=>{
  for(const counter of [false,true]){
    const input=fixture(counter),before=clone(input),result=select(input);
    assert.equal(result,input.records[1]);assert.deepEqual(input,before);
    const facts=clone(input);facts.records=facts.records.map(row=>({...row,record:{value:row.value}}));
    assert.equal(select(facts).record_ref.record_id,input.records[1].record_ref.record_id);
  }
});
test('context, historical offers, uncertain links and held fields cannot set contact offer identity',()=>{
  for(const mutate of [
    input=>{input.event.context.push(input.event.members.pop());},
    input=>{input.records[1].value.proposal_date='2024-03-05';},
    input=>{input.records[0].value.contact_date=null;},
    input=>{input.records[1].value.bidder='';},
    input=>{input.records[0].value.related_event_references=[];},
    input=>{input.records[0].value.related_event_references[0].candidate_id='other';},
    input=>{input.records[0].value.related_event_references[0].concept_id='meeting.occurrence';},
    input=>{input.records[0].value.related_event_references[0].evidence_span_id='unselected';},
    input=>{input.records[1].checks.model.state='UNRESOLVED';},
    input=>{input.records[1].checks.structural.state='FAIL';},
    input=>{input.event.members[1].evidence_span_ids=[];},
    input=>{input.heldFields=id=>id==='bid'?[{field:'consideration'}]:[];},
    input=>{input.records[0].record_ref.concept_id='meeting.occurrence';input.event.anchor.record_ref.concept_id='meeting.occurrence';}
  ]){const input=fixture();mutate(input);assert.equal(select(input),null);}
  const unrelated=fixture(true);unrelated.records[1].value.subject='Terms';
  assert.equal(select(unrelated),null);
  const ambiguous=fixture(),other=clone(ambiguous.records[1]);other.record_ref.record_id='other';
  ambiguous.records.push(other);ambiguous.event.members.push({record_ref:clone(other.record_ref),evidence_span_ids:['evidence:1']});
  ambiguous.records[0].value.related_event_references.push({...ambiguous.records[0].value.related_event_references[0],candidate_id:'other'});
  assert.equal(select(ambiguous),null);
});
test('calendar-day selection refuses ranges, partial and impossible dates',()=>{
  assert.equal(selectedCalendarDay('March 5, 2025'),'2025-03-05');
  for(const value of ['March 2025','2025-03-05 to 2025-03-06','2025-02-30','February 30, 2025',null])assert.equal(selectedCalendarDay(value),null);
});
const realPath=path.resolve(__dirname,'../.extract-runs/bms-2seventy-grouping-final-sol-20261110/packets/combined-event-grouping-request:f71db9723904126576a96fb43fc2c8662bfc69b9bf4269b74d03c83c0e6edf37/request.json');
test('recorded 2seventy contacts select BMS offers and the target counter separately',{skip:!fs.existsSync(realPath)},()=>{
  const request=JSON.parse(fs.readFileSync(realPath,'utf8'));
  for(const [anchorIndex,proposalIndex,price] of [[1,0,'4.75'],[23,24,'5.50'],[31,32,'5.25']]){
    const records=[request.records[anchorIndex],request.records[proposalIndex]].map(row=>({...row,
      selected_evidence_span_ids:row.evidence_span_ids,checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}}));
    const reference=record=>({record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids});
    const event={anchor:reference(records[0]),members:records.map(reference),context:[]};
    const result=select({event,records});assert(result);assert.equal(result.record_ref.record_id,records[1].record_ref.record_id);
    assert.match(JSON.stringify(result.value),new RegExp(price.replace('.','\\.')));
  }
});
