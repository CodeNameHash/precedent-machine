'use strict';

// Validation of a reading-demand query, without the reading runtime, so the
// research API (/api/research/storyline) can use it on its own.
const {isDeepStrictEqual}=require('node:util');
const {READING_DEMAND_SCHEMA:SCHEMA,READING_DEMAND_MAX_BYTES:MAX_RESPONSE_BYTES,
  READING_DEMAND_EVENT_BATCH_SIZE:EVENT_BATCH_SIZE,READING_DEMAND_SOURCE_BATCH_SIZE:SOURCE_BATCH_SIZE,
  READING_DEMAND_REVISION:REVISION,READING_DEMAND_PREVIEW:PREVIEW,READING_DEMAND_EVENT:EVENT,
  READING_DEMAND_VIEWS,READING_DEMAND_DETAIL_VIEWS,READING_DEMAND_KINDS}=require('../storylines/lawyer-reading-demand-contract');
const VIEWS=new Set(READING_DEMAND_VIEWS),DETAIL_VIEWS=new Set(READING_DEMAND_DETAIL_VIEWS),KINDS=new Set(READING_DEMAND_KINDS);

function exact(value,keys) {
  return value&&typeof value==='object'&&!Array.isArray(value)
    &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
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

module.exports={parseDemandQuery};
