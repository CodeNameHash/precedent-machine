'use strict';

const {isDeepStrictEqual}=require('node:util');
const {SECTIONS}=require('../storylines/lawyer-reading-draft');
const {selectEvents,detailMatches}=require('../storylines/lawyer-reading-views');
const {timelineCandidates}=require('../storylines/lawyer-reading-timeline-groups');
const {buildBidHistory}=require('../storylines/lawyer-bid-history');
const {sourceBoundMergerDraft}=require('../storylines/document-draft-identity');
const {READING_DEMAND_SCHEMA:SCHEMA,READING_DEMAND_MAX_BYTES:MAX_RESPONSE_BYTES,
  READING_DEMAND_EVENT_BATCH_SIZE:EVENT_BATCH_SIZE,READING_DEMAND_SOURCE_BATCH_SIZE:SOURCE_BATCH_SIZE,
  READING_DEMAND_REVISION:REVISION,READING_DEMAND_PREVIEW:PREVIEW,READING_DEMAND_EVENT:EVENT,
  READING_DEMAND_VIEWS,READING_DEMAND_DETAIL_VIEWS,READING_DEMAND_KINDS}=require('../storylines/lawyer-reading-demand-contract');
const VIEWS=new Set(READING_DEMAND_VIEWS),DETAIL_VIEWS=new Set(READING_DEMAND_DETAIL_VIEWS),KINDS=new Set(READING_DEMAND_KINDS);

function exact(value,keys) {
  return value&&typeof value==='object'&&!Array.isArray(value)
    &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
}

function localReadingRequest(req,{environment=process.env.NODE_ENV,header=false}={}) {
  if(environment==='production')return false;
  const address=req.socket?.remoteAddress;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address)
    ||(header&&req.headers['x-storylines-local-reading']!=='1'))return false;
  try {
    const host=new URL('http://'+req.headers.host);
    if(!['127.0.0.1','localhost','[::1]'].includes(host.hostname))return false;
    if(req.headers.origin&&new URL(req.headers.origin).host!==host.host)return false;
    return true;
  } catch {return false;}
}
function localReadingDemandRequest(req,environment=process.env.NODE_ENV) {
  return localReadingRequest(req,{environment,header:true});
}
function localLawyerReadingPageRequest(req,environment=process.env.NODE_ENV) {
  return localReadingRequest(req,{environment});
}

function summaryEvent(event) {
  return {id:event.id,date:event.date,source_units:event.source_units,card_sources:event.card_sources,
    card:event.card,detail:Object.fromEntries(SECTIONS.map(section=>[section,[]])),related:[],
    ...(event.timeline_visibility===undefined?{}:{timeline_visibility:event.timeline_visibility})};
}

function createSharedReadingInitialPayload(preview) {
  if(preview?.sourceMode!=='shared'||!preview.draft)return preview;
  return {...preview,draft:{schema:preview.draft.schema,events:preview.draft.events.map(summaryEvent),coverage:[],
    limitations:preview.draft.limitations},sourceUnits:[],demand:{schema:SCHEMA,preview_id:preview.previewId,
      source_count:preview.sourceUnits.length}};
}

function string(value) {
  if(Array.isArray(value)||typeof value!=='string')throw Error('READING_DEMAND_QUERY_INVALID');
  return value;
}
function values(value) {
  const rows=Array.isArray(value)?value:[value];
  if(!rows.length||rows.length>EVENT_BATCH_SIZE||rows.some(item=>typeof item!=='string'||!EVENT.test(item))
    ||new Set(rows).size!==rows.length)throw Error('READING_DEMAND_QUERY_INVALID');
  return rows;
}
function base(input,keys) {
  if(!exact(input,keys)||!REVISION.test(input.revision||'')||!PREVIEW.test(input.preview_id||'')) {
    throw Error('READING_DEMAND_QUERY_INVALID');
  }
}
function parseDemandQuery(input) {
  const mode=string(input?.mode);
  if(mode==='events') {
    base(input,['mode','revision','preview_id','event_id']);
    return {mode,revision:input.revision,preview_id:input.preview_id,event_ids:values(input.event_id)};
  }
  if(mode==='view') {
    base(input,['mode','revision','preview_id','view']);const view=string(input.view);
    if(!DETAIL_VIEWS.has(view))throw Error('READING_DEMAND_QUERY_INVALID');
    return {mode,revision:input.revision,preview_id:input.preview_id,view};
  }
  if(mode==='sources') {
    base(input,['mode','revision','preview_id','index']);
    const indices=(Array.isArray(input.index)?input.index:[input.index]).map(item=>Number(item));
    if(!indices.length||indices.length>SOURCE_BATCH_SIZE||indices.some((item,index)=>!Number.isSafeInteger(item)||item<0
      ||String(item)!==(Array.isArray(input.index)?input.index[index]:input.index)||indices.indexOf(item)!==index)) {
      throw Error('READING_DEMAND_QUERY_INVALID');
    }
    return {mode,revision:input.revision,preview_id:input.preview_id,indices};
  }
  if(mode==='background'){
    base(input,['mode','revision','preview_id','index']);
    const index=Number(input.index);
    if(typeof input.index!=='string'||!Number.isSafeInteger(index)||index<0||String(index)!==input.index)throw Error('READING_DEMAND_QUERY_INVALID');
    return {mode,revision:input.revision,preview_id:input.preview_id,index};
  }
  if(mode==='search') {
    base(input,['mode','revision','preview_id','view','kind','q']);
    const view=string(input.view),kind=string(input.kind),q=string(input.q);
    if(!VIEWS.has(view)||!KINDS.has(kind)||!q.trim()||q.length>300)throw Error('READING_DEMAND_QUERY_INVALID');
    return {mode,revision:input.revision,preview_id:input.preview_id,view,kind,q};
  }
  throw Error('READING_DEMAND_QUERY_INVALID');
}

function records(event) {
  return SECTIONS.flatMap(section=>event.detail[section]||[]);
}
function viewEvents(preview,view) {
  const selections=preview.viewSelections?.[view];
  if(view==='process'){
    const ids=new Set(Array.isArray(selections)?selections.flatMap(row=>row.event_ids||[]):[]);
    return preview.draft.events.filter(event=>ids.has(event.id));
  }
  const recordIds=new Set(Array.isArray(selections)?selections.flatMap(row=>row.record_ids||[]):[]);
  const eventIds=new Set(view==='advisers'&&Array.isArray(selections)
    ?selections.flatMap(row=>(row.attendance_items||[]).map(item=>item.event_id)):[]);
  return preview.draft.events.filter(event=>eventIds.has(event.id)||records(event).some(row=>recordIds.has(row.id))
    ||view==='documents'&&sourceBoundMergerDraft(event));
}
function response(query,preview) {
  const common={schema:SCHEMA,revision:query.revision,preview_id:query.preview_id,mode:query.mode};
  if(query.mode==='background')return common;
  if(query.mode==='events') {
    const byId=new Map(preview.draft.events.map(event=>[event.id,event]));
    const events=query.event_ids.map(id=>byId.get(id));
    if(events.some(event=>!event))throw Error('READING_DEMAND_EVENT_UNKNOWN');
    return {...common,events:events.map(event=>{
      const bidHistory=buildBidHistory(event,preview.draft.events,preview.viewSelections?.process);
      return bidHistory?{...event,bidHistory}:event;
    })};
  }
  if(query.mode==='view')return {...common,view:query.view,event_ids:viewEvents(preview,query.view).map(event=>event.id)};
  if(query.mode==='sources') {
    const source_units=query.indices.map(index=>preview.sourceUnits[index]);
    if(source_units.some(unit=>!unit))throw Error('READING_DEMAND_SOURCE_UNKNOWN');
    return {...common,all:false,source_units};
  }
  const candidates=query.view==='timeline'
    ?timelineCandidates(preview.draft.events,preview.viewSelections?.timeline_groups||[]):preview.draft.events;
  const events=selectEvents(candidates,{view:query.view,kind:query.kind,query:query.q});
  return {...common,query:{view:query.view,kind:query.kind,q:query.q},event_ids:events.map(event=>event.id),
    detail_matches:query.view==='board'?events.map(event=>({event_id:event.id,matches:detailMatches(event,query.q)})):[]};
}
function bounded(value) {
  if(Buffer.byteLength(JSON.stringify(value))>MAX_RESPONSE_BYTES)throw Error('READING_DEMAND_RESPONSE_TOO_LARGE');
  return value;
}

async function runLawyerReadingDemand(input,{loadPreview,loadPreparedDetail,directory=require('../root').storylinesRoot()}={}) {
  const query=parseDemandQuery(input);
  const load=loadPreview||((options)=>require('./lawyer-reading-preview').loadLawyerReadingPreview(options));
  const preview=await load({source:'shared',revision:query.revision});
  if(preview?.sourceMode!=='shared'||!preview.draft||preview.revision!==query.revision
    ||preview.previewId!==query.preview_id)throw Error('READING_DEMAND_REVISION_CHANGED');
  const value=response(query,preview);
  if(query.mode==='view'&&query.view==='process'&&(preview.factAccountId||preview.eventAccountId||preview.layoutId)){
    const loadDetails=loadPreparedDetail||require('./lawyer-reading-prepared-detail').loadPreparedSharedEventDetails;
    const prepared=await loadDetails({preview,directory});
    if(prepared?.reading_revision!==query.revision)throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
    if(prepared.capability==='ORIGINAL_SAVED_DETAIL_ONLY'
      &&(prepared.status?.revision!==query.revision||prepared.status.preview_id!==query.preview_id)){
      throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
    }
    if(prepared.capability!=='ORIGINAL_SAVED_DETAIL_ONLY'){
      const ids=new Set(value.event_ids);
      for(const event of preview.draft.events){
        const detail=prepared.getEventDetail(event.id);
        if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id
          ||detail.binding?.reading_revision!==query.revision||detail.binding.fact_account_id!==preview.factAccountId
          ||detail.binding.event_account_id!==preview.eventAccountId||detail.binding.source_account_id!==preview.sourceAccountId
          ||detail.binding.layout_id!==preview.layoutId||detail.binding.source_index_id!==preview.sourceIndexId){
          throw Error('READING_DEMAND_BASIS_EVENT_MISMATCH');
        }
        if(detail.process?.exclusivity?.length)ids.add(event.id);
      }
      value.event_ids=preview.draft.events.filter(event=>ids.has(event.id)).map(event=>event.id);
    }
    return bounded(value);
  }
  if(query.mode==='background'){
    if(!preview.sourceUnits.some(row=>row.index===query.index))throw Error('READING_DEMAND_SOURCE_UNKNOWN');
    const loadDetails=loadPreparedDetail||require('./lawyer-reading-prepared-detail').loadPreparedSharedEventDetails;
    const prepared=await loadDetails({preview,directory});
    if(prepared?.reading_revision!==query.revision)throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
    if(typeof prepared.getSourceParagraph!=='function')return bounded({...value,index:query.index,paragraph:null,availability:'SAVED_BASIS_UNAVAILABLE'});
    const paragraph=prepared.getSourceParagraph(query.index);
    if(paragraph.index!==query.index||paragraph.reading_revision!==query.revision)throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
    return bounded({...value,index:query.index,paragraph,availability:'SAVED_BASIS'});
  }
  if(query.mode==='events'&&(preview.factAccountId||preview.eventAccountId||preview.layoutId)){
    const loadDetails=loadPreparedDetail||require('./lawyer-reading-prepared-detail').loadPreparedSharedEventDetails;
    const prepared=await loadDetails({preview,directory});
    if(prepared?.reading_revision!==query.revision)throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
    if(prepared.capability==='ORIGINAL_SAVED_DETAIL_ONLY'){
      if(prepared.status?.revision!==query.revision||prepared.status.preview_id!==query.preview_id)throw Error('READING_DEMAND_BASIS_REVISION_MISMATCH');
      return bounded({...value,events:value.events.map(event=>({...event,preparedDetailStatus:prepared.status}))});
    }
    value.events=[];
    const byId=new Map(preview.draft.events.map(event=>[event.id,event]));
    for(const id of query.event_ids){
      const detail=prepared.getEventDetail(id);
      if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==id||detail.binding?.reading_revision!==query.revision
        ||detail.binding.fact_account_id!==preview.factAccountId||detail.binding.event_account_id!==preview.eventAccountId
        ||detail.binding.source_account_id!==preview.sourceAccountId||detail.binding.layout_id!==preview.layoutId
        ||detail.binding.source_index_id!==preview.sourceIndexId)throw Error('READING_DEMAND_BASIS_EVENT_MISMATCH');
      const event=byId.get(id),bidHistory=buildBidHistory(event,preview.draft.events,preview.viewSelections?.process);
      value.events.push({...event,preparedDetail:detail,...(bidHistory?{bidHistory}:{})});bounded(value);
    }
  }
  return bounded(value);
}

function createLawyerReadingDemandHandler({loadPreview,loadPreparedDetail,directory,environment=()=>process.env.NODE_ENV}={}) {
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    if(!localReadingDemandRequest(req,environment()))return res.status(404).json({error:'Unavailable'});
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
    try{return res.status(200).json(await runLawyerReadingDemand(req.query,{loadPreview,loadPreparedDetail,directory}));}
    catch(error) {
      if(error.message==='READING_DEMAND_QUERY_INVALID')return res.status(400).json({error:'The reading request is invalid.'});
      if(error.message==='READING_DEMAND_REVISION_CHANGED')return res.status(409).json({error:'The saved reading version changed. Reload this page.'});
      if(['READING_DEMAND_EVENT_UNKNOWN','READING_DEMAND_SOURCE_UNKNOWN'].includes(error.message))return res.status(404).json({error:'This saved reading item is unavailable.'});
      if(error.message==='READING_DEMAND_RESPONSE_TOO_LARGE')return res.status(413).json({error:'This saved detail exceeds the display limit.'});
      return res.status(503).json({error:'The saved detail could not be verified. No substitute data was loaded.'});
    }
  };
}

module.exports={SCHEMA,MAX_RESPONSE_BYTES,localReadingDemandRequest,localLawyerReadingPageRequest,summaryEvent,createSharedReadingInitialPayload,
  parseDemandQuery,runLawyerReadingDemand,createLawyerReadingDemandHandler};
