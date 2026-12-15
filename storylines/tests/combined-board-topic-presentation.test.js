'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareBoardTopicPresentation}=require('../lib/server/combined-board-topic-presentation');
const fixture=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
function input(){const c=JSON.parse(fs.readFileSync(fixture,'utf8'));return {preview:c.preview,details:c.event_details,sources:c.sources,
  review:structuredClone(require('../server-data/metsera-board-valuations-board-topic-review.json'))};}
function seal(review){const {review_id,...body}=review;review.review_id=contentId('board-topic-presentation-review',body);}
test('portable exact Board subject review refuses resealed foreign and held support',()=>{
  const sha=text=>require('crypto').createHash('sha256').update(text).digest('hex');
  function make(){
    const ref={record_ref:{record_id:'record',concept_id:'governance.decision'},owner_event_id:'board',evidence_span_ids:['evidence'],source_indices:[0]};
    const detail={binding:{reading_revision:'reading'},event:{event_id:'board',kind:'BOARD',subjects:[{status:'STATED',value:'Proposal review',references:[ref]}]},
      fallback:{owned_records:[{status:'STATED',references:[ref]}]},evidence_bank:[{evidence_span_id:'evidence',source_index:0,source_unit_id:'source',quotation:'The Board reviewed the proposal.'}]};
    detail.detail_id=contentId('combined-event-detail',detail);
    const review={schema:'reviewed-board-topic-labels/1',reading_revision:'reading',reviewer_kind:'AGENT_SOURCE_REVIEW',fact_acceptance:false,human_review:'NOT_REVIEWED',entries:[{
      event_id:'board',detail_id:detail.detail_id,label:'Proposal review',original_subjects_sha256:sha(JSON.stringify(detail.event.subjects)),
      evidence:[{evidence_span_id:'evidence',quotation_sha256:sha('The Board reviewed the proposal.'),source:{index:0,source_unit_id:'source',sha256:sha('The Board reviewed the proposal.')}}]}]};seal(review);
    return {preview:{revision:'reading',draft:{events:[{id:'board',card:{kind:'board'}}]}},details:[detail],sources:[{index:0,source_unit_id:'source',text:'The Board reviewed the proposal.'}],review};
  }
  assert.equal(prepareBoardTopicPresentation(make()).board.board_subjects[0].text,'Proposal review');
  const empty=make(),emptyDetail={binding:{reading_revision:'reading'},event:{event_id:'empty',kind:'BOARD',subjects:[]}};
  emptyDetail.detail_id=contentId('combined-event-detail',emptyDetail);
  empty.preview.draft.events.push({id:'empty',card:{kind:'board'}});empty.details.push(emptyDetail);
  assert.deepEqual(Object.keys(prepareBoardTopicPresentation(empty)),['board']);
  for(const subjects of [undefined,[{status:'UNKNOWN',value:null,references:[]}],[{status:'STATED',value:'Topic',references:[]}]]){
    const changed=structuredClone(empty),detail=changed.details[1];detail.event.subjects=subjects;
    const {detail_id,...body}=detail;detail.detail_id=contentId('combined-event-detail',body);
    assert.throws(()=>prepareBoardTopicPresentation(changed),/BOARD_TOPIC_PRESENTATION_REVIEW_INVALID/);
  }
  for(const held of [false,true]){
    const x=make(),d=x.details[0];
    if(held)d.fallback.owned_records[0].held_fields=['subject'];else d.event.subjects[0].references[0].owner_event_id='foreign';
    const {detail_id,...body}=d;d.detail_id=contentId('combined-event-detail',body);
    x.review.entries[0].detail_id=d.detail_id;x.review.entries[0].original_subjects_sha256=sha(JSON.stringify(d.event.subjects));seal(x.review);
    assert.throws(()=>prepareBoardTopicPresentation(x),/BOARD_TOPIC_PRESENTATION_REVIEW_INVALID/);
  }
});

test('Inphi brief subjects preserve all saved cards and detailed subjects',{
  skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/inphi-attendance-compiled-20261019/compiled.json'))
},()=>{
  const c=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/inphi-attendance-compiled-20261019/compiled.json')));
  const before=structuredClone(c),review=require('../server-data/inphi-attendance-board-topic-review-20261019.json');
  const result=prepareBoardTopicPresentation({preview:c.preview,details:c.event_details,sources:c.sources,review});
  assert.equal(Object.keys(result).length,17);assert.deepEqual(c,before);
  for(const row of Object.values(result))assert(row.board_subjects[0].text.split(/\s+/).length<=20);
  assert(Object.values(result).some(row=>row.board_subjects[0].text.includes('September 29 proposal')));
  assert(Object.values(result).some(row=>row.board_subjects[0].text.includes('October 8 proposal')));
  assert(Object.values(result).some(row=>row.board_subjects[0].text.includes('October 9 written proposal')));
});
test('all18 concise topics retain exact full subjects and every existing card/detail',{skip:!fs.existsSync(fixture)},()=>{
  const x=input(),before=structuredClone(x),out=prepareBoardTopicPresentation(x);
  assert.equal(Object.keys(out).length,18);assert.deepEqual(x,before);
  for(const [id,value]of Object.entries(out)){
    assert.equal(value.board_subjects.length,1);assert.ok(value.board_subjects[0].text.split(/\s+/).length<=20);
    assert.equal(value.board_full_subjects,undefined);
    assert.deepEqual(x.details.find(d=>d.event.event_id===id).event.subjects,before.details.find(d=>d.event.event_id===id).event.subjects);
  }
});
test('stale reading, foreign event, missing/mixed Board, changed source and quotation fail',{skip:!fs.existsSync(fixture)},()=>{
  for(const change of [x=>x.preview.revision='stale',x=>x.review.entries[0].event_id='foreign',
    x=>x.review.entries.pop(),x=>x.details.find(d=>d.event.event_id===x.review.entries[0].event_id).event.kind='EVENT',
    x=>x.sources.find(s=>s.index===4).text+=' changed',x=>x.review.entries[0].evidence[0].quotation_sha256='bad',
    x=>x.review.entries[0].original_subjects_sha256='bad']){
    const x=input();change(x);seal(x.review);assert.throws(()=>prepareBoardTopicPresentation(x),/BOARD_TOPIC_PRESENTATION_REVIEW_INVALID/);
  }
});
test('coherently rehashed held or foreign-owned subject support refuses',{skip:!fs.existsSync(fixture)},()=>{
  for(const held of [true,false]){
    const x=input(),d=x.details.find(d=>d.event.event_id===x.review.entries[0].event_id);
    if(held)d.fallback.owned_records.forEach(r=>r.held_fields=['subject']);
    else d.event.subjects[0].references[0].owner_event_id='foreign';
    const {detail_id,...body}=d;d.detail_id=contentId('combined-event-detail',body);
    x.review.entries[0].detail_id=d.detail_id;
    x.review.entries[0].original_subjects_sha256=require('crypto').createHash('sha256').update(JSON.stringify(d.event.subjects)).digest('hex');
    seal(x.review);assert.throws(()=>prepareBoardTopicPresentation(x),/BOARD_TOPIC_PRESENTATION_REVIEW_INVALID/);
  }
});
test('normal runtime gives18brief topics and retains original119cards',{skip:!fs.existsSync(fixture)},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime');
  const runtime=R.createRegisteredCombinedReadingRuntime(),selection=R.selectionOf(R.METSERA_BOARD_VALUATIONS_20261018);
  const {preview}=await runtime.readPage(selection);
  assert.equal(Object.values(preview.presentation.events).filter(x=>x?.board_topic_review_id).length,18);
  assert.deepEqual(preview.draft.events.map(e=>({id:e.id,card:e.card})),input().preview.draft.events.map(e=>({id:e.id,card:e.card})));
  const id=Object.keys(preview.presentation.events).find(id=>preview.presentation.events[id]?.board_topic_review_id);
  const demand=await runtime.demand(selection,{revision:selection.reading_revision,preview_id:R.METSERA_BOARD_VALUATIONS_20261018.preview_id,mode:'events',event_id:id});
  const {proposal_value_history,topic_history,...presentation}=demand.events[0].presentation;
  assert.equal(proposal_value_history,null);assert.equal(topic_history,null);
  assert.deepEqual(presentation,preview.presentation.events[id]);
});
