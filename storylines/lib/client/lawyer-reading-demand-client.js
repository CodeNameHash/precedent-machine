'use strict';

const {READING_DEMAND_SCHEMA:SCHEMA,READING_DEMAND_MAX_BYTES:MAX_BYTES,
  READING_DEMAND_EVENT_BATCH_SIZE:EVENT_BATCH_SIZE,READING_DEMAND_SOURCE_BATCH_SIZE:SOURCE_BATCH_SIZE,
  READING_DEMAND_REVISION:REVISION,READING_DEMAND_PREVIEW:PREVIEW,READING_DEMAND_EVENT:EVENT,
  READING_DEMAND_VIEWS:VIEWS,READING_DEMAND_DETAIL_VIEWS:DETAIL_VIEWS,READING_DEMAND_KINDS:KINDS,
  READING_DEMAND_PROCESS_SUMMARY_SCOPE:PROCESS_SUMMARY_SCOPE,
  uniqueStrings:unique}=require('../storylines/lawyer-reading-demand-contract');

function fail(message='The saved detail response was invalid. Reload this page.') {throw Error(message);}
// The research release serves the same demand contract at /api/research/storyline.
const API_PATH=/^\/api\/(?:storylines\/[a-z0-9-]+|research\/storyline)$/;
const REGISTRATION=/^registered-combined-reading:[a-f0-9]{64}$/;
const BINDING=/^registered-combined-reading-binding:[a-f0-9]{64}$/;
const TRANSACTION=/^[a-f0-9]{64}$/;
const CONTEXT_KEYS=['selection_kind','registration_key','transaction_id','reading_revision'];
function context(value,revision) {
  if(!value||typeof value!=='object'||Array.isArray(value)
    ||JSON.stringify(Object.keys(value).sort())!==JSON.stringify([...CONTEXT_KEYS].sort())
    ||value.selection_kind!=='COMBINED_READING'||typeof value.registration_key!=='string'
    ||!/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(value.registration_key)
    ||!TRANSACTION.test(value.transaction_id||'')||value.reading_revision!==revision)fail('The saved reading version is invalid.');
  return value;
}
function common(value,{revision,previewId,mode,registrationId,bindingId}) {
  if(!value||value.schema!==SCHEMA||value.revision!==revision||value.preview_id!==previewId||value.mode!==mode)fail();
  if(registrationId&&(value.registration_id!==registrationId||value.binding_id!==bindingId))fail();
}
function eventRows(value) {
  if(!Array.isArray(value.events)||!unique(value.events.map(event=>event?.id),EVENT))fail();
  return value.events;
}
function initialProcessSummary(value,{revision,previewId,registrationId,bindingId}={}) {
  if(value===undefined)return null;
  try {
    common(value,{revision,previewId,registrationId,bindingId,mode:'view'});
    if(value.view!=='process'||value.detail_scope!==PROCESS_SUMMARY_SCOPE
      ||!unique(value.event_ids,EVENT))return null;
    const events=eventRows(value);
    if(events.length!==value.event_ids.length||events.some((event,index)=>event.id!==value.event_ids[index]
      ||event.detail_scope!==PROCESS_SUMMARY_SCOPE||event.preparedDetail&&(
        event.preparedDetail.schema!=='combined-event-detail/1'||event.preparedDetail.event?.event_id!==event.id
        ||event.preparedDetail.binding?.reading_revision!==revision)))return null;
    return {eventIds:value.event_ids,events,detailScope:PROCESS_SUMMARY_SCOPE};
  }catch{return null;}
}
async function body(response) {
  const length=Number(response.headers?.get?.('content-length'));
  if(Number.isFinite(length)&&length>MAX_BYTES)fail('The saved detail exceeds the display limit.');
  let text;
  if(response.body?.getReader) {
    const reader=response.body.getReader(),decoder=new TextDecoder();let size=0;const parts=[];
    while(true) {
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();fail('The saved detail exceeds the display limit.');}
      parts.push(decoder.decode(value,{stream:true}));
    }
    parts.push(decoder.decode());text=parts.join('');
  } else {
    text=await response.text();
    if(new TextEncoder().encode(text).length>MAX_BYTES)fail('The saved detail exceeds the display limit.');
  }
  let value;try{value=JSON.parse(text);}catch{fail();}
  if(!response.ok)fail(typeof value?.error==='string'?value.error:'The saved detail could not be loaded.');
  return value;
}

function createLawyerReadingDemandClient({revision,previewId,fetcher,
  endpoint='/api/storylines/lawyer-reading-demand',requestContext=null,
  registrationId=null,bindingId=null}={}) {
  if(!REVISION.test(revision||'')||!PREVIEW.test(previewId||''))fail('The saved reading version is invalid.');
  if(!API_PATH.test(endpoint)||(requestContext===null
    ?registrationId!==null||bindingId!==null||endpoint!=='/api/storylines/lawyer-reading-demand'
    :(!REGISTRATION.test(registrationId||'')||!BINDING.test(bindingId||''))))fail('The saved reading version is invalid.');
  const boundContext=requestContext===null?null:context(requestContext,revision);
  const transport=fetcher||((...args)=>fetch(...args));
  const paragraphs=new Map();
  function requireActive(signal){
    if(signal?.aborted)throw Object.assign(new Error('The saved reading request was cancelled.'),{name:'AbortError'});
  }
  function checkedEvents(value,eventIds,scope){
    const events=eventRows(value);
    if(events.length!==eventIds.length||events.some((event,index)=>event.id!==eventIds[index]))fail();
    if(value.detail_scope!==scope||events.some(event=>event.detail_scope!==scope))fail();
    if(events.some(event=>event.preparedDetail!==undefined&&event.preparedDetail!==null
      &&(event.preparedDetail.schema!=='combined-event-detail/1'
        ||event.preparedDetail.event?.event_id!==event.id
        ||event.preparedDetail.binding?.reading_revision!==revision
        ||(event.preparedDetail.reading_notes_origin!==undefined&&event.preparedDetail.reading_notes_origin!=='EARLIER_GENERATION'))))fail();
    return events;
  }
  async function request(mode,params,signal) {
    const query=new URLSearchParams({...boundContext,mode,revision,preview_id:previewId});
    for(const [key,value] of Object.entries(params))for(const item of Array.isArray(value)?value:[value])query.append(key,String(item));
    const response=await transport(endpoint+'?'+query,{method:'GET',signal,
      headers:boundContext?{}:{'X-Storylines-Local-Reading':'1'},cache:'no-store',credentials:'same-origin'});
    const value=await body(response);common(value,{revision,previewId,mode,
      registrationId,bindingId});return value;
  }
  return {
    async background(index,{signal}={}){
      if(!Number.isSafeInteger(index)||index<0)fail('The saved paragraph request is invalid.');
      requireActive(signal);
      if(paragraphs.has(index))return paragraphs.get(index);
      const value=await request('background',{index},signal);
      if(value.index!==index||!['SAVED_BASIS','SAVED_BASIS_UNAVAILABLE'].includes(value.availability))fail();
      if(value.availability==='SAVED_BASIS'){
        const paragraph=value.paragraph;
        const validHolds=row=>row.held_fields===undefined||Array.isArray(row.held_fields)
          &&row.held_fields.every(hold=>typeof hold?.field==='string'&&hold.field.length>0
            &&['UNRESOLVED','CONFLICTING'].includes(hold.state));
        if(!paragraph||paragraph.index!==index||paragraph.reading_revision!==revision
          ||typeof paragraph.source_unit_id!=='string'
          ||!Array.isArray(paragraph.events)||!unique(paragraph.events.map(row=>row?.event_id),EVENT)
          ||paragraph.events.some(row=>typeof row.title!=='string'||typeof row.date?.label!=='string'
            ||!Array.isArray(row.owned_record_ids)||!Array.isArray(row.context_record_ids))
          ||!Array.isArray(paragraph.records)||!Array.isArray(paragraph.issues)
          ||new Set(paragraph.records.map(row=>row?.record_ref?.record_id)).size!==paragraph.records.length
          ||paragraph.records.some(row=>!row?.record_ref?.record_id||typeof row.record_ref.concept_id!=='string'
            ||!row.value||typeof row.value!=='object'||Array.isArray(row.value)||!Array.isArray(row.evidence)
            ||!validHolds(row)||!row.evidence.length||row.evidence.some(e=>e?.source_unit_id!==paragraph.source_unit_id||typeof e.quotation!=='string'))
          ||paragraph.issues.some(row=>typeof row?.record_ref?.concept_id!=='string'||!row.record_ref.record_id||!row.checks||!validHolds(row)))fail();
      }else if(value.paragraph!==null)fail();
      requireActive(signal);
      if(paragraphs.size===8)paragraphs.delete(paragraphs.keys().next().value);
      paragraphs.set(index,value.paragraph);
      return value.paragraph;
    },
    async events(eventIds,{signal}={}) {
      if(!unique(eventIds,EVENT)||!eventIds.length||eventIds.length>EVENT_BATCH_SIZE)fail('The saved event request is invalid.');
      return checkedEvents(await request('events',{event_id:eventIds},signal),eventIds);
    },
    async view(view,{signal}={}) {
      if(!DETAIL_VIEWS.includes(view))fail('The saved view request is invalid.');
      const value=await request('view',{view},signal);
      if(value.view!==view||!unique(value.event_ids,EVENT))fail();return value.event_ids;
    },
    async viewDetails(view,{signal}={}) {
      if(!DETAIL_VIEWS.includes(view))fail('The saved view request is invalid.');
      const value=await request('view',{view},signal);
      if(value.view!==view||!unique(value.event_ids,EVENT))fail();
      if(value.detail_scope!==undefined&&(view!=='process'||value.detail_scope!==PROCESS_SUMMARY_SCOPE
        ||value.events===undefined))fail();
      return {eventIds:value.event_ids,events:value.events===undefined?[]:checkedEvents(value,value.event_ids,value.detail_scope),
        ...(value.detail_scope?{detailScope:value.detail_scope}:{})};
    },
    async sources(indices,{signal}={}) {
      if(!Array.isArray(indices)||!indices.length||indices.length>SOURCE_BATCH_SIZE||new Set(indices).size!==indices.length
        ||indices.some(index=>!Number.isSafeInteger(index)||index<0))fail('The saved source request is invalid.');
      const value=await request('sources',{index:indices},signal);
      if(value.all!==false||!Array.isArray(value.source_units)||value.source_units.some(unit=>!unit
        ||!Number.isSafeInteger(unit.index)||unit.index<0||typeof unit.text!=='string')
        ||new Set(value.source_units.map(unit=>unit.index)).size!==value.source_units.length
        ||value.source_units.length!==indices.length||value.source_units.some((unit,index)=>unit.index!==indices[index]))fail();
      return value.source_units;
    },
    async search({view,kind,q},{signal}={}) {
      if(!VIEWS.includes(view)||!KINDS.includes(kind)||typeof q!=='string'||!q.trim()||q.length>300) {
        fail('The reading search is invalid.');
      }
      const value=await request('search',{view,kind,q},signal);const expected={view,kind,q};
      if(JSON.stringify(value.query)!==JSON.stringify(expected)||!unique(value.event_ids,EVENT)
        ||!Array.isArray(value.detail_matches)||value.detail_matches.some(row=>!row||!value.event_ids.includes(row.event_id)
          ||!Array.isArray(row.matches)))fail();
      return {eventIds:value.event_ids,detailMatches:new Map(value.detail_matches.map(row=>[row.event_id,row.matches]))};
    }
  };
}

module.exports={SCHEMA,MAX_BYTES,createLawyerReadingDemandClient,initialProcessSummary};
