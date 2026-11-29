'use strict';

const DETAIL_SECTIONS=['discussion','advice','decisions','terms','follow_up'];

function compactReadingDraft(draft) {
  if(!draft?.events)return draft;
  return {...draft,events:draft.events.map(event=>{
    const detail=event.detail;
    return detail&&Object.keys(detail).length===DETAIL_SECTIONS.length
      &&DETAIL_SECTIONS.every(key=>Array.isArray(detail[key])&&detail[key].length===0)
      ?{...event,detail:null}:event;
  })};
}

function restoreReadingDraft(draft) {
  if(!draft?.events)return draft;
  return {...draft,events:draft.events.map(event=>event.detail===null
    ?{...event,detail:Object.fromEntries(DETAIL_SECTIONS.map(key=>[key,[]]))}:event)};
}

const STRING_TABLE_SCHEMA='reading-preview-strings/1';

function mapStrings(value,visit) {
  if(typeof value==='string')return visit(value);
  if(Array.isArray(value))return value.map(item=>mapStrings(item,visit));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value)
    .map(([key,item])=>[visit(key),mapStrings(item,visit)]));
  return value;
}

function compactReadingPreview(preview) {
  const original=JSON.stringify(preview);
  if(original.length<120000)return preview;
  const counts=new Map();
  mapStrings(preview,value=>{if(value.length>=3)counts.set(value,(counts.get(value)||0)+1);return value;});
  const strings=[...counts].filter(([,count])=>count>1).sort((a,b)=>b[1]-a[1]).map(([value])=>value);
  const indices=new Map(strings.map((value,index)=>[value,index]));
  const value=mapStrings(preview,text=>indices.has(text)?'~'+indices.get(text).toString(36)
    :text.startsWith('~')?'~'+text:text);
  const packed={packedPreview:{schema:STRING_TABLE_SCHEMA,strings,value}};
  return JSON.stringify(packed).length+1024<original.length?packed:preview;
}

function restoreReadingPreview(preview) {
  if(!preview?.packedPreview)return preview;
  const {packedPreview:packed,...rest}=preview;
  if(packed.schema!==STRING_TABLE_SCHEMA||!Array.isArray(packed.strings)
    ||!packed.strings.every(value=>typeof value==='string'))throw Error('READING_PREVIEW_STRINGS_INVALID');
  const value=mapStrings(packed.value,text=>{
    if(text.startsWith('~~'))return text.slice(1);
    if(!text.startsWith('~'))return text;
    if(!/^~[0-9a-z]+$/.test(text))throw Error('READING_PREVIEW_STRING_REFERENCE_INVALID');
    const index=parseInt(text.slice(1),36);
    if(!Number.isSafeInteger(index)||index>=packed.strings.length
      ||index.toString(36)!==text.slice(1))throw Error('READING_PREVIEW_STRING_REFERENCE_INVALID');
    return packed.strings[index];
  });
  return {...value,...rest};
}

module.exports={compactReadingDraft,restoreReadingDraft,compactReadingPreview,restoreReadingPreview};
