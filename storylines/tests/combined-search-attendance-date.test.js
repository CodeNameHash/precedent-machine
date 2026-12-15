'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {searchCombinedAccount}=require('../lib/server/combined-search');
const saved=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
function search(index,month='09'){
  return searchCombinedAccount({index,expected_index_id:index.index_id,query:{text:null,concept_id:'meeting.attendance',party:'Goldman Sachs',date_from:`2025-${month}-01`,date_to:`2025-${month}-30`,limit:50,cursor:null}});
}
function reseal(index){delete index.index_id;index.index_id=contentId('combined-search-index',index);return index;}
test('Goldman attendance uses its exact selected meeting date without changing saved records',()=>{
  const index=structuredClone(saved),before=structuredClone(index);
  const september=search(index),august=search(index,'08');
  assert.equal(september.results.length,2);assert.equal(august.results.length,1);
  assert.deepEqual(september.results.map(row=>row.owner_event.event_id),[
    'occurrence:deb9a5e581564ffe09d84d78d0e94db47c0ed2103750e10629d30f862b432f90',
    'occurrence:1997a72e8b581fa2ec107f2b852a4cb9ac5b78439c092df090396834afe4182f']);
  assert.equal(september.coverage.excluded_unknown_date_count,0);
  for(const result of [...september.results,...august.results]){
    assert(result.matched_record_refs.every(ref=>ref.concept_id==='meeting.attendance'));
    assert.deepEqual(result.owner_event,index.events.find(event=>event.event_id===result.owner_event.event_id));
  }
  assert.deepEqual(index,before);
});
test('the current registered Search route returns September attendance and exact event links',async()=>{
  const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
  const {selectionOf,METSERA_COMBINED_READING_DOCUMENTS_20261017:registration}=require('../lib/server/registered-combined-reading-runtime');
  const runtime=createRegisteredCombinedReadingSearchRuntime(),selection=selectionOf(registration);
  const metadata=await runtime.metadata(selection);
  const result=await runtime.search(selection,{index:metadata.indexId,concept:'meeting.attendance',party:'Goldman Sachs',from:'2025-09-01',to:'2025-09-30'});
  assert.equal(result.results.length,2);
  for(const row of result.results){
    assert.equal(row.kind,'OWNER_EVENT');
    assert(row.preview_link.includes('reading_revision='+registration.reading_revision));
    assert(row.preview_link.includes(encodeURIComponent(row.id)));
  }
});
test('missing, held, stale or unrelated attendance references cannot supply dates',()=>{
  const changes=[
    row=>{row.value.meeting_reference=null;},
    row=>{row.held_fields.push({field:'meeting_reference',state:'UNRESOLVED'});},
    (row,meeting)=>{meeting.held_fields.push({field:'meeting_date',state:'UNRESOLVED'});},
    row=>{row.value.meeting_reference.candidate_id='candidate:missing';},
    row=>{row.value.meeting_reference.concept_id='bid.proposal';},
    row=>{row.owner_event_id='occurrence:unrelated';},
    (row,meeting,owner)=>{owner.context.push(owner.members.find(member=>member.record_ref.record_id===row.record_ref.record_id));owner.members=owner.members.filter(member=>member.record_ref.record_id!==row.record_ref.record_id);},
    (row,meeting)=>{meeting.record_ref.selected_revision_id='revision:stale';},
    (row,meeting,owner)=>{owner.context.push(owner.members.find(member=>member.record_ref.record_id===meeting.record_ref.record_id));owner.members=owner.members.filter(member=>member.record_ref.record_id!==meeting.record_ref.record_id);},
    (row,meeting)=>{meeting.source=[];},
    row=>{row.source=[];},
    (row,meeting)=>{meeting.source=meeting.source.map(source=>({...source,quotation:'different evidence'}));},
    (row,meeting)=>{meeting.value.meeting_date='unknown';},
    (row,meeting)=>{meeting.coded_search_eligible=false;},
    row=>{row.withheld_group_id=row.owner_event_id;}
  ];
  for(const change of changes){
    const index=structuredClone(saved);
    const attendance=index.records.filter(row=>row.record_ref.concept_id==='meeting.attendance'&&row.party_values.some(p=>p.includes('Goldman Sachs')));
    for(const row of attendance){
      const meeting=index.records.find(item=>item.record_ref.record_id===row.value.meeting_reference.candidate_id);
      change(row,meeting,index.events.find(event=>event.event_id===row.owner_event_id));
    }
    const result=search(reseal(index));
    assert.equal(result.results.length,0,change.toString());
    assert.equal(result.coverage.excluded_unknown_date_count,3);
  }
});
