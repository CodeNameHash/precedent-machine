'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareMeetingDisplayJoins:prepare}=require('../lib/server/combined-meeting-display-joins');
const {meetingDisplayRows,meetingDisplayCard}=require('../lib/storylines/meeting-display-joins');
const sha=text=>createHash('sha256').update(text).digest('hex');
function reseal(input){
  input.details.forEach((detail,index)=>{delete detail.detail_id;detail.detail_id=contentId('combined-event-detail',detail);
    input.review.entries[0][index?'repeated':'primary'].detail_id=detail.detail_id;});
  delete input.review.review_id;input.review.review_id=contentId('meeting-display-join-review',input.review);
}
function fixture(historical=false){
  const date={label:'October 7, 2023',start:'2023-10-07',end:'2023-10-07',precision:'DAY'};
  const opening='On October 7, 2023, the Board of Directors held a meeting, attended by management and representatives of Centerview and Skadden.';
  const common=['financial analyses conducted by Centerview','including the assumptions made, procedures followed, matters considered and qualifications and limitations'];
  const context='Representatives of Centerview discussed the '+common[0]+', '+common[1]+'.';
  const prior='the October 7, 2023 meeting of the Board of Directors';
  const supplemental='Representatives of Centerview summarized the '+common[0]+' and previously reviewed at '+prior+', '+common[1]+'.';
  const texts=historical?[opening+' '+context,supplemental]:[opening,opening];
  const sources=texts.map((text,index)=>({index,source_unit_id:'source'+index,text}));
  const details=sources.map((source,index)=>{
    const ref={record_ref:{record_id:'meeting'+index,occurrence_id:'event'+index,concept_id:'meeting.occurrence'},
      owner_event_id:'event'+index,evidence_span_ids:['span'+index],source_indices:[index]};
    return {schema:'combined-event-detail/1',binding:{reading_revision:'reading',fact_account_id:'facts',event_account_id:'events'},
      event:{event_id:'event'+index,kind:'BOARD',concept_id:'meeting.occurrence',date,reference:ref},
      fallback:{owned_records:[{concept_id:'meeting.occurrence',status:'STATED',value:{meeting_date:date.start},references:[ref]}]},
      evidence_bank:[{evidence_span_id:'span'+index,source_index:index,source_unit_id:source.source_unit_id,
        document_id:'document'+index,quotation:historical&&index?prior:source.text}]};
  });
  const endpoints=details.map((detail,index)=>({event_id:detail.event.event_id,detail_id:'pending',record_ref:detail.event.reference.record_ref,
    evidence_span_id:'span'+index,quotation:detail.evidence_bank[0].quotation,
    source:{index,source_unit_id:sources[index].source_unit_id,sha256:sha(sources[index].text)}}));
  const input={preview:{revision:'reading',draft:{events:details.map((detail,index)=>({id:detail.event.event_id,date,source_units:[index],
    card:{kind:'board',title:'Board meeting',attendees:[{name:index?'Additional director':'Director',role:'Board'}],determinations:[]}}))}},details,sources,
    review:{schema:'reviewed-meeting-display-joins/1',reading_revision:'reading',reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'first',
      independent_reviewer_id:'second',human_review:'NOT_REVIEWED',fact_acceptance:false,entries:[{primary:endpoints[0],repeated:endpoints[1],
        identity_proof:historical?{kind:'EXPLICIT_HISTORICAL_REFERENCE',primary_context:context,supplement_context:supplemental,shared_context:common}
          :{kind:'REPEATED_MEETING_PASSAGE',supplement_additions:[]},rationale:'Exact independent source check.'}]}};
  reseal(input);return input;
}
test('exact cross-filing source join preserves every record, event and source passage',()=>{
  for(const historical of [false,true]){
    const input=fixture(historical),before=structuredClone(input),groups=prepare(input);
    assert.equal(groups.length,1);assert.deepEqual(groups[0].event_ids,['event0','event1']);
    assert.deepEqual(groups[0].source_units,[0,1]);assert.deepEqual(input,before);
  }
});
test('only an exact additive committee-member clause can differ between repeated meeting passages',()=>{
  const input=fixture(),addition=', consisting of Faheem Hasnain, David Meek and Aaron Davis';
  input.sources[1].text=input.sources[1].text.replace('Board of Directors','Board of Directors'+addition);
  input.details[1].evidence_bank[0].quotation=input.sources[1].text;
  Object.assign(input.review.entries[0].repeated,{quotation:input.sources[1].text,
    source:{...input.review.entries[0].repeated.source,sha256:sha(input.sources[1].text)}});
  input.review.entries[0].identity_proof.supplement_additions=[addition];reseal(input);assert.equal(prepare(input).length,1);
  for(const addition of [' not',', which was cancelled']){
    const changed=fixture();changed.sources[1].text=changed.sources[1].text.replace(' held',' held'+addition);
    changed.details[1].evidence_bank[0].quotation=changed.sources[1].text;
    changed.review.entries[0].repeated.quotation=changed.sources[1].text;
    changed.review.entries[0].repeated.source.sha256=sha(changed.sources[1].text);
    changed.review.entries[0].identity_proof.supplement_additions=[addition];reseal(changed);
    assert.throws(()=>prepare(changed),/MEETING_DISPLAY_JOIN_REVIEW_INVALID/);
  }
});
test('same date and body, historical date alone, stale readings, altered sources and foreign ownership cannot join',()=>{
  for(const mutate of [
    x=>{x.preview.revision='other';},x=>{x.review.independent_reviewer_id=x.review.reviewer_id;},
    x=>{x.review.entries[0].identity_proof={kind:'SAME_DATE_AND_BODY'};},
    x=>{x.preview.viewSelections={timeline_groups:[{event_ids:['event0','other']}]};},
    x=>{x.details[1].binding.event_account_id='other';},
    x=>{x.details[1].event.reference={...x.details[1].event.reference,owner_event_id:'other'};},
    x=>{x.details[1].fallback.owned_records[0].held_fields=['meeting_date'];},
    x=>{x.details[1].evidence_bank[0].document_id='document0';},
    x=>{x.details[1].evidence_bank[0].quotation='different';},
    x=>{x.sources[1].text+=' changed';},
    x=>{x.preview.draft.events[1].date={...x.preview.draft.events[1].date,start:'2023-10-08'};x.details[1].event.date=x.preview.draft.events[1].date;},
    x=>{x.review.entries.push(structuredClone(x.review.entries[0]));}
  ]){const input=fixture();mutate(input);reseal(input);assert.throws(()=>prepare(input),/MEETING_DISPLAY_JOIN_REVIEW_INVALID/);}
  for(const mutate of [x=>{x.review.entries[0].identity_proof.shared_context=[];},
    x=>{x.review.entries[0].identity_proof.supplement_context=x.review.entries[0].repeated.quotation;}]){
    const input=fixture(true);mutate(input);reseal(input);assert.throws(()=>prepare(input),/MEETING_DISPLAY_JOIN_REVIEW_INVALID/);
  }
});
test('Timeline and Board joins remain one row when either source matches a filter, with both event details accessible',()=>{
  const input=fixture(),groups=prepare(input),events=input.preview.draft.events,before=structuredClone(events);
  for(const selected of [events,[events[0]],[events[1]]]){
    const rows=meetingDisplayRows(selected.map(event=>({type:'event',event})),groups,events);
    assert.equal(rows.length,1);assert.deepEqual(rows[0].members.map(event=>event.id),['event0','event1']);
    assert.equal(meetingDisplayCard(groups[0],rows[0].members).attendees.length,2);
  }
  assert.deepEqual(meetingDisplayRows(events.map(event=>({type:'event',event})),[],events).map(row=>row.event.id),['event0','event1']);
  assert.deepEqual(events,before);
});
test('reader displays one source-checked meeting in Timeline and Board without changing other meetings',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  require.extensions['.css']=module=>{module.exports={};};
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const input=fixture(),groups=prepare(input),events=input.preview.draft.events.map(event=>({...event,
    card_sources:{title:event.source_units},detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]}));
  events.push({...structuredClone(events[0]),id:'separate',card:{...events[0].card,title:'Separate meeting'}});
  for(const view of ['timeline','board']){
    const draft={schema:'lawyer-reading-draft/1',events,coverage:[],limitations:[]};
    const before=structuredClone(draft),$=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
      draft,sourceUnits:input.sources,revision:'reading',view,styles:{},presentation:{meeting_display_joins:groups,
        events:{event0:{board_subjects:[{text:'Original source-supported discussion',source_units:[0]}]}}}})));
    assert.equal($('article').length,2);assert.equal($('[data-meeting-display-join]').length,1);
    assert.match($('article').first().text(),/Director/);assert.match($('article').first().text(),/Additional director/);
    assert.equal($('article').first().find('button[aria-label^="Open advisers for"]').length,2);
    assert.match($('article').first().text(),/Original source-supported discussion/);
    assert.equal($('[id="lawyer-event-separate"]').length,1);assert.deepEqual(draft,before);
  }
});
test('runtime retains both events and refuses stale or null display reviews before returning a page',async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime'),registration=R.METSERA_COMBINED_READING_DOCUMENTS_20261017;
  function setup(mutate){
    const input=fixture();if(mutate)mutate(input);
    const binding={registration_id:registration.registration_id};
    const runtime=R.createRegisteredCombinedReadingRuntime({registrations:[registration],
      artifacts:{[registration.registration_id]:{meetingDisplayJoinReview:input.review}},resolver:{
        resolvePreview:async()=>({binding,preview:input.preview}),
        resolveEventDetail:async({event_id})=>({event_detail:input.details.find(d=>d.event.event_id===event_id)}),
        resolveSource:async({source_index})=>({source:input.sources.find(s=>s.index===source_index)})}});
    return {input,runtime};
  }
  const {input,runtime}=setup(),before=structuredClone(input),page=await runtime.readPage({});
  assert.equal(page.preview.draft.events.length,2);assert.equal(page.preview.presentation.meeting_display_joins.length,1);
  assert.deepEqual(input,before);
  for(const mutation of [x=>{x.review=null;},x=>{x.review.reading_revision='stale';},x=>{x.sources[1].text+=' changed';}]){
    const {runtime}=setup(mutation);await assert.rejects(runtime.readPage({}),/MEETING_DISPLAY_JOIN_REVIEW_INVALID/);
  }
});
module.exports={fixture};
