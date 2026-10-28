'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepareReviewedTopicHistory:prepare}=require('../lib/server/reviewed-topic-history');
const {contentId}=require('../lib/storylines/phase0-analysis');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const compiledPath=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
const review=require('../server-data/metsera-party2-cvr-efforts-history-review.json');
const fixture=()=>{
  const r=structuredClone(review),details=[],sources=[];
  for(const row of r.rows){
    let d=details.find(d=>d.event.event_id===row.event_id);
    if(!d){d={binding:{reading_revision:r.reading_revision},event:{event_id:row.event_id,date:{precision:'DAY',start:row.date}},
      display_claims:[],fallback:{owned_records:[]},evidence_bank:[]};details.push(d);}
    d.display_claims.push(row.claim);d.fallback.owned_records.push({status:'STATED',value:row.record_value,references:row.claim.references});
    for(const checked of row.evidence){
      d.evidence_bank.push(checked.evidence);
      const e=checked.evidence;sources[e.source_index]={index:e.source_index,source_unit_id:e.source_unit_id,text:e.quotation};
      checked.source_sha256=createHash('sha256').update(e.quotation).digest('hex');
    }
  }
  for(const d of details){d.detail_id=contentId('combined-event-detail',d);
    for(const row of r.rows.filter(row=>row.event_id===d.event.event_id))row.detail_id=d.detail_id;}
  r.selected_detail_id=details.find(d=>d.event.event_id===r.selected_event_id).detail_id;
  for(let index=0;index<sources.length;index++)if(!sources[index])sources[index]={index,text:''};
  const i={preview:{revision:r.reading_revision,draft:{events:details.map(d=>({id:d.event.event_id}))}},details,sources,review:r};
  seal(i);return i;
};
function seal(i){delete i.review.review_id;i.review.review_id=contentId('reviewed-topic-history',i.review);}
test('August16 CVR efforts history contains only the reviewed prior and current Party2 statements',()=>{
  const input=fixture(),before=JSON.stringify(input),history=prepare(input);
  assert.equal(history.label,'Party 2: CVR efforts');
  assert.deepEqual(history.rows.map(r=>r.date),['2025-08-12','2025-08-12','2025-08-16']);
  assert.deepEqual(history.rows.map(r=>r.source_units),[[19],[20,21],[30]]);
  assert.equal(history.rows[2].event_id,history.event_id);
  assert.deepEqual(history.rows.map(r=>r.text),review.rows.map(r=>r.claim.text));
  assert.equal(JSON.stringify(input),before);
});
test('stale, held, foreign and changed evidence cannot create a topic link',()=>{
  for(const mutate of [i=>i.preview.revision='old',i=>i.review.rows[0].claim.text='changed',
    i=>i.sources[19].text+=' changed',i=>i.review.rows[0].evidence[0].evidence.quotation='different',
    i=>i.review.rows.reverse(),i=>i.review.rows.push(i.review.rows[0]),
    i=>i.review.selected_detail_id='foreign',i=>i.review.rows[0].record_value={wrong:true},
    i=>{const d=i.details.find(d=>d.event.event_id===i.review.rows[0].event_id);
      d.fallback.owned_records.find(r=>r.references.some(ref=>ref.record_ref.record_id===i.review.rows[0].record_ref.record_id)).held_fields=['subject'];}]){
    const i=fixture();mutate(i);seal(i);assert.throws(()=>prepare(i),/REVIEWED_TOPIC_HISTORY_INVALID/);
  }
});
test('moving selection back to August12 refuses the future August16 statement',()=>{
  const i=fixture();i.review.selected_event_id=i.review.rows[0].event_id;
  i.review.selected_detail_id=i.review.rows[0].detail_id;seal(i);
  assert.throws(()=>prepare(i),/REVIEWED_TOPIC_HISTORY_INVALID/);
});
test('history affordance binds the selected claim and has keyboard button semantics',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {ReviewedTopicHistory}=require('../components/storylines/ReviewedTopicHistory');
  const history=prepare(fixture()),props={history,eventId:history.event_id,
    claimId:history.rows[2].claim_id,revision:history.reading_revision,onPin:()=>{}};
  const html=renderToStaticMarkup(React.createElement(ReviewedTopicHistory,props));
  assert.match(html,/<button type="button" aria-expanded="false" aria-controls=/);
  assert.match(html,/Earlier discussion/);
  assert.doesNotMatch(html,/The reduced termination fee/);
  for(const bad of [{eventId:'other'},{claimId:'other'},{revision:'old'},{onPin:null}])
    assert.equal(renderToStaticMarkup(React.createElement(ReviewedTopicHistory,{...props,...bad})), '');
});
test('preview Escape stays inside the panel and narrow-screen geometry stays inside the viewport',()=>{
  const React=require('react'),{ReviewedTopicHistory}=require('../components/storylines/ReviewedTopicHistory');
  const originals={useState:React.useState,useRef:React.useRef,useId:React.useId,window:global.window};
  const history=prepare(fixture());let opened,position,pinned,stopped=false,index=0;
  try{
    global.window={innerWidth:320,innerHeight:568};
    React.useState=()=>index++===0?[true,value=>opened=value]:[{},value=>position=value];
    React.useRef=()=>({current:{getBoundingClientRect:()=>({left:260,bottom:530})}});
    React.useId=()=>'history-preview';
    const tree=ReviewedTopicHistory({history,eventId:history.event_id,claimId:history.rows[2].claim_id,
      revision:history.reading_revision,onPin:value=>pinned=value});
    tree.props.onMouseEnter();assert.equal(opened,true);
    assert(position.left>=0&&position.left+position.width<=320);
    assert(position.top>=0&&position.top+position.maxHeight<=568);
    tree.props.onKeyDown({key:'Escape',stopPropagation:()=>stopped=true});
    assert.equal(stopped,true);assert.equal(opened,false);
    tree.props.children[0].props.onFocus();assert.equal(opened,true);
    tree.props.children[0].props.onClick();assert.equal(pinned,history);assert.equal(opened,false);
  }finally{React.useState=originals.useState;React.useRef=originals.useRef;React.useId=originals.useId;
    if(originals.window===undefined)delete global.window;else global.window=originals.window;}
});
test('registered event supplies checked history and proposal detail exposes its exact claim',{skip:!fs.existsSync(compiledPath)},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime'),runtime=R.createRegisteredCombinedReadingRuntime();
  const registration=R.METSERA_BOARD_VALUATIONS_20261018,selection=R.selectionOf(registration);
  const page=(await runtime.readPage(selection)).preview;
  const compiled=require(compiledPath);
  assert.equal(page.presentation.topic_history,undefined);
  const result=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,
    preview_id:registration.preview_id,event_id:review.selected_event_id});
  const event=result.events[0],React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  assert.deepEqual(event.presentation.topic_history,prepare({preview:compiled.preview,details:compiled.event_details,sources:compiled.sources,review}));
  const {renderLawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const seen=[];
  renderToStaticMarkup(renderLawyerEventDetails({event,events:[event],preparedDetail:event.preparedDetail,
    styles:{},detailStyles:{},inlineSource:()=>null,onJump:()=>{},topicAffordance:id=>{seen.push(id);return null;}}));
  assert.equal(seen.filter(id=>id===review.rows[2].claim.claim_id).length,1);
});
