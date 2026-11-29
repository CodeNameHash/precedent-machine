'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {isAdviserBackgroundDetail,adviserBackgroundPresentation}=require('../lib/server/combined-adviser-background-presentation');
function detail(){return {event:{event_id:'event',kind:'EVENT',date:{precision:'UNKNOWN',start:null,end:null}},
  fallback:{owned_records:[{concept_id:'adviser.engagement',status:'STATED',value:{adviser:'Adviser',disclosed_role:'Financial adviser',engagement_date:null,related_event_reference:null,conditions:[]},
    references:[{owner_event_id:'event',record_ref:{concept_id:'adviser.engagement'},evidence_span_ids:['evidence']}]}]}};}
test('undated role disclosure becomes background without changing source or detail',()=>{
  const input=detail(),before=structuredClone(input);
  assert.deepEqual(adviserBackgroundPresentation(input),{adviser_background:true});assert.deepEqual(input,before);
});
test('dated, linked, mixed, held and unsupported rows stay chronological',()=>{
  for(const change of [d=>d.event.date.precision='RELATIVE',d=>d.event.date.start='2025-09-21',
    d=>d.fallback.owned_records[0].value.engagement_date='2025-09-21',
    d=>d.fallback.owned_records[0].value.related_event_reference={kind:'CANDIDATE'},
    d=>d.fallback.owned_records.push({concept_id:'adviser.fee'}),
    d=>d.fallback.owned_records[0].status='HELD',
    d=>d.fallback.owned_records[0].held_fields=['engagement_date'],
    d=>d.fallback.owned_records[0].references=[],
    d=>d.fallback.owned_records[0].references[0].owner_event_id='another']){
    const input=detail();change(input);assert.equal(isAdviserBackgroundDetail(input),false);
  }
});
test('scope-only advice is distinct from substantive or meeting-specific advice',()=>{
  const input=detail(),row=input.fallback.owned_records[0];row.concept_id='adviser.advice';row.references[0].record_ref.concept_id=row.concept_id;
  row.value={advice_date:null,meeting_reference:null,disclosed_substance:null,substance_disclosure:'ADVICE_REPORTED_ONLY'};
  assert.equal(isAdviserBackgroundDetail(input),true);
  row.value.disclosed_substance='Discussed price';assert.equal(isAdviserBackgroundDetail(input),false);
});
const fixture=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('current Metsera moves only two adviser roles, preserving actual advice and fee/signing events',{skip:!fs.existsSync(fixture)},()=>{
  const data=JSON.parse(fs.readFileSync(fixture,'utf8'));
  const selected=data.event_details.filter(isAdviserBackgroundDetail).map(d=>d.event.event_id);
  assert.deepEqual(selected.sort(),[
    'occurrence:71e2e4d9635a9ce37721948ba2adc6ccbfd9d93a3387c1fed710e1a6ab6859d9',
    'occurrence:9285dbf55093df02511df09ad9520f9aa3c236cbfb309f3c7ce455b02f7ee515'].sort());
  assert.equal(data.preview.draft.events.length,119);
});
test('normal current runtime supplies background markers without changing the saved reading',{skip:!fs.existsSync(fixture)},async()=>{
  const runtime=require('../lib/server/registered-combined-reading-runtime');
  const selection=runtime.selectionOf(runtime.METSERA_BOARD_VALUATIONS_20261018);
  const result=await runtime.createRegisteredCombinedReadingRuntime().readPage(selection);
  const selected=Object.entries(result.preview.presentation.events).filter(([,value])=>value?.adviser_background).map(([id])=>id);
  assert.equal(selected.length,2);assert.equal(result.preview.draft.events.length,119);
  assert.equal(result.preview.revision,'46663538a72a49ab6cea28d4b8754ea9b3a99fd380616b79a25673bccd5d5845');
});
