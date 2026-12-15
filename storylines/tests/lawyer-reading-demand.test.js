'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createSharedReadingInitialPayload,parseDemandQuery,runLawyerReadingDemand,
  localReadingDemandRequest,localLawyerReadingPageRequest,createLawyerReadingDemandHandler}=require('../lib/server/lawyer-reading-demand');
const {getLawyerReadingPageProps}=require('../lib/server/lawyer-reading-page');

const revision='1'.repeat(64),previewId='combined-lawyer-reading-preview:'+'2'.repeat(64);
const ids=['a','b','c'].map(value=>'occurrence:'+value.repeat(64));
function event(id,title,kind='event',visibility='TIMELINE',source=0) {
  const detail={discussion:[{id:'record:'+id.slice(-64),topic:'Discussion',text:`Full-only detail for ${title}.`,source_units:[source]}],
    advice:[],decisions:[],terms:[],follow_up:[]};
  const card=kind==='proposal'?{kind,title,party:'Bidder',partyLabel:'FROM',note:null,terms:[]}:kind==='board'
    ?{kind,title,attendees:[],subject:null,assessment:null,determinations:[]}:{kind,title,points:[{text:`Summary for ${title}.`,source_units:[source]}]};
  return {id,date:{label:'2025-01-01',start:'2025-01-01',end:'2025-01-01',precision:'DAY'},source_units:[source],
    card_sources:{title:[source]},card,detail,related:[],timeline_visibility:visibility};
}
function fixture() {
  const events=[event(ids[0],'Proposal','proposal','TIMELINE',0),event(ids[1],'Hidden discussion','event','DETAIL_ONLY',1),
    event(ids[2],'Board review','board','TIMELINE',2)];
  const group={group_id:'combined-timeline-group:'+'3'.repeat(64),date_label:'Ongoing',title:'Hidden activity',
    summary:'One grouped event.',event_ids:[ids[1]],source_units:[1]};
  return {sourceMode:'shared',revision,previewId,draft:{schema:'lawyer-reading-draft/1',events,coverage:[],limitations:['Limit.']},
    sourceUnits:events.map((row,index)=>({index,text:`Exact source ${index}.`})),viewSelections:{draft_revision:revision,
      process:[{party:'Bidder',event_ids:ids}],documents:[{title:'History',record_ids:[events[0].detail.discussion[0].id]}],
      advisers:[{adviser:'Firm',role:'Counsel',client:null,timing:'Not stated',record_ids:[events[2].detail.discussion[0].id],
        relationship_record_ids:[events[2].detail.discussion[0].id],attendance_names:[]}],timeline_groups:[group]}};
}
const load=preview=>async options=>{assert.deepEqual(options,{source:'shared',revision});return preview;};
const query=(mode,extra={})=>({mode,revision,preview_id:previewId,...extra});

test('shared initial payload retains every card and removes sources and full event detail',()=>{
  const preview=fixture(),initial=createSharedReadingInitialPayload(preview);
  assert.equal(initial.draft.events.length,preview.draft.events.length);assert.deepEqual(initial.draft.events.map(row=>row.card),preview.draft.events.map(row=>row.card));
  assert.deepEqual(initial.sourceUnits,[]);assert.deepEqual(initial.draft.coverage,[]);
  assert(initial.draft.events.every(row=>Object.values(row.detail).every(values=>values.length===0)&&row.related.length===0));
  assert.equal(JSON.stringify(initial).includes('Full-only detail'),false);assert.deepEqual(initial.demand,
    {schema:'storylines-lawyer-reading-demand/1.0.0',preview_id:previewId,source_count:3});
  const historical={...preview,sourceMode:'historical'};
  assert.equal(createSharedReadingInitialPayload(historical),historical);
  delete preview.draft.events[0].timeline_visibility;
  const optional=createSharedReadingInitialPayload(preview);
  assert.equal(Object.hasOwn(optional.draft.events[0],'timeline_visibility'),false);
  assert.equal(Object.values(optional.draft.events[0]).includes(undefined),false);
});

test('exact revision demand returns ordered events, selected view detail and bounded sources',async()=>{
  const preview=fixture();
  const events=await runLawyerReadingDemand(query('events',{event_id:[ids[1],ids[2]]}),{loadPreview:load(preview)});
  assert.deepEqual(events.events.map(row=>row.id),[ids[1],ids[2]]);assert.match(events.events[0].detail.discussion[0].text,/Full-only/);
  const documents=await runLawyerReadingDemand(query('view',{view:'documents'}),{loadPreview:load(preview)});
  assert.deepEqual(documents.event_ids,[ids[0]]);
  const advisers=await runLawyerReadingDemand(query('view',{view:'advisers'}),{loadPreview:load(preview)});
  assert.deepEqual(advisers.event_ids,[ids[2]]);
  const subset=await runLawyerReadingDemand(query('sources',{index:['2','0']}),{loadPreview:load(preview)});
  assert.deepEqual(subset.source_units.map(row=>row.index),[2,0]);
});

test('server timeline search excludes detail-only members even when grouped, while Process retains source access',async()=>{
  const preview=fixture();
  let result=await runLawyerReadingDemand(query('search',{view:'timeline',kind:'all',q:'Full-only detail for Hidden'}),{loadPreview:load(preview)});
  assert.deepEqual(result.event_ids,[]);assert.deepEqual(result.detail_matches,[]);
  result=await runLawyerReadingDemand(query('search',{view:'process',kind:'all',q:'Full-only detail for Hidden'}),{loadPreview:load(preview)});
  assert.deepEqual(result.event_ids,[ids[1]]);
  result=await runLawyerReadingDemand(query('search',{view:'board',kind:'all',q:'Full-only detail for Board'}),{loadPreview:load(preview)});
  assert.deepEqual(result.event_ids,[ids[2]]);assert.equal(result.detail_matches[0].matches[0].id,preview.draft.events[2].detail.discussion[0].id);
  preview.viewSelections.timeline_groups=[];
  result=await runLawyerReadingDemand(query('search',{view:'timeline',kind:'all',q:'Full-only detail for Hidden'}),{loadPreview:load(preview)});
  assert.deepEqual(result.event_ids,[]);
});

test('Process demand includes exact typed exclusivity owners without changing party lanes',async()=>{
  const preview={...fixture(),factAccountId:'fact',eventAccountId:'event',sourceAccountId:'source',layoutId:'layout',sourceIndexId:'index'};
  preview.viewSelections.process=[{party:'Bidder',event_ids:[ids[0]]}];
  const before=structuredClone(preview),binding={reading_revision:revision,fact_account_id:'fact',event_account_id:'event',
    source_account_id:'source',layout_id:'layout',source_index_id:'index'};
  const prepared={reading_revision:revision,getEventDetail:id=>({schema:'combined-event-detail/1',event:{event_id:id},binding,
    process:{exclusivity:id===ids[2]?[{concept_id:'exclusivity.conditional_authorisation'}]:[]}})};
  const result=await runLawyerReadingDemand(query('view',{view:'process'}),{loadPreview:load(preview),loadPreparedDetail:async()=>prepared});
  assert.deepEqual(result.event_ids,[ids[0],ids[2]]);assert.deepEqual(preview,before);
  binding.reading_revision='9'.repeat(64);
  await assert.rejects(runLawyerReadingDemand(query('view',{view:'process'}),{loadPreview:load(preview),loadPreparedDetail:async()=>prepared}),/BASIS_EVENT_MISMATCH/);
  binding.reading_revision=revision;binding.fact_account_id='foreign';
  await assert.rejects(runLawyerReadingDemand(query('view',{view:'process'}),{loadPreview:load(preview),loadPreparedDetail:async()=>prepared}),/BASIS_EVENT_MISMATCH/);
});

test('proposal demand adds compact bid history only when its sidebar is requested',async()=>{
  const preview=fixture(),before=JSON.stringify(preview);
  const initial=createSharedReadingInitialPayload(preview);
  assert.equal(initial.draft.events[0].bidHistory,undefined);
  const result=await runLawyerReadingDemand(query('events',{event_id:ids[0]}),{loadPreview:load(preview)});
  assert.equal(result.events[0].bidHistory.party,'Bidder');
  assert.deepEqual(result.events[0].bidHistory.events.map(e=>e.id),[ids[0],ids[2]]);
  assert.ok(result.events[0].bidHistory.events.every(e=>!e.detail&&!e.preparedDetail));
  assert.equal(JSON.stringify(preview),before);
});

test('invalid and stale demand fails before returning saved data',async()=>{
  const preview=fixture();let loads=0;const guarded=async()=>{loads++;return preview;};
  for(const invalid of [
    {...query('events',{event_id:ids[0]}),extra:'x'},query('events',{event_id:'bad'}),query('sources',{index:'01'}),
    query('sources',{all:'1'}),query('search',{view:'timeline',kind:'all',q:''}),query('view',{view:'timeline'})
  ])assert.throws(()=>parseDemandQuery(invalid),/QUERY_INVALID/);
  assert.equal(loads,0);
  await assert.rejects(runLawyerReadingDemand(query('events',{event_id:ids[0]}),{loadPreview:async()=>({...preview,previewId:'combined-lawyer-reading-preview:'+'9'.repeat(64)})}),/REVISION_CHANGED/);
  await assert.rejects(runLawyerReadingDemand(query('events',{event_id:'occurrence:'+'9'.repeat(64)}),{loadPreview:load(preview)}),/EVENT_UNKNOWN/);
  const large=fixture();large.sourceUnits[0].text='x'.repeat(2100000);
  await assert.rejects(runLawyerReadingDemand(query('sources',{index:'0'}),{loadPreview:load(large)}),/RESPONSE_TOO_LARGE/);
});

test('private read route refuses production, remotes, writes and malformed requests before loading',async()=>{
  const req={method:'GET',socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3000','x-storylines-local-reading':'1'},
    query:query('events',{event_id:ids[0]})};
  assert.equal(localReadingDemandRequest(req,'development'),true);assert.equal(localReadingDemandRequest(req,'production'),false);
  assert.equal(localLawyerReadingPageRequest(req,'development'),true);assert.equal(localLawyerReadingPageRequest(req,'production'),false);
  assert.equal(localReadingDemandRequest({...req,socket:{remoteAddress:'10.0.0.1'}},'development'),false);
  assert.equal(localLawyerReadingPageRequest({...req,socket:{remoteAddress:'10.0.0.1'}},'development'),false);
  assert.equal(localLawyerReadingPageRequest({...req,headers:{...req.headers,host:'192.168.1.10:3000'}},'development'),false);
  assert.equal(localReadingDemandRequest({...req,headers:{...req.headers,origin:'https://elsewhere.test'}},'development'),false);
  const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(value){this.value=value;return this;}});
  let loads=0;const handler=createLawyerReadingDemandHandler({environment:()=> 'development',loadPreview:async()=>{loads++;return fixture();}});
  let res=response();await handler({...req,method:'POST'},res);assert.equal(res.code,405);assert.equal(loads,0);
  res=response();await handler({...req,query:{...req.query,extra:'x'}},res);assert.equal(res.code,400);assert.equal(loads,0);
  res=response();await handler(req,res);assert.equal(res.code,200);assert.equal(loads,1);assert.equal(res.headers['Cache-Control'],'private, no-store');
});

test('the private reading page rejects remote shared and historical requests before loading either draft',async()=>{
  const req={socket:{remoteAddress:'10.0.0.1'},headers:{host:'localhost:3000'}},res={setHeader(){throw Error('Remote response must not load.');}};
  let loads=0;const loadPreview=async()=>{loads++;return fixture();};
  for(const query of [{source:'shared',revision},{fixture:'1'}]) {
    assert.deepEqual(await getLawyerReadingPageProps({query,res,req},{environment:'development',loadPreview}),{notFound:true});
  }
  assert.equal(loads,0);
});
