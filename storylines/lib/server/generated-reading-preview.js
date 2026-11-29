'use strict';
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {inspectSharedPreview}=require('./lawyer-reading-preview');
const fail=()=>{throw Error('GENERATED_PREVIEW_BINDING_INVALID');};

function createGeneratedSamplePreview({reading,source_units,held_events=[]}) {
  const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,reading?.[key]]));
  const original={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading?.revision,
    ...(reading?.source_origin_id?{source_origin_id:reading.source_origin_id}:{}),
    draft:structuredClone(reading?.draft),viewSelections:structuredClone(reading?.viewSelections),
    sourceUnits:source_units?.map(({index,text})=>({index,text}))};
  if(inspectSharedPreview({...original,preview_id:contentId('combined-lawyer-reading-preview',original)}).length)fail();
  for(const [key,idKey,kind]of [['event_account','event_account_id','combined-event-account'],['source_index','source_index_id','combined-lawyer-reading-source-index'],['layout','layout_id','combined-lawyer-reading-layout']]) {
    const {[idKey]:id,...body}=reading[key]||{};
    if(id!==ids[idKey]||id!==contentId(kind,body))fail();
  }
  const displayed=reading.draft.events.map(event=>event.id),retained=reading.event_account.events.map(event=>event.event_id);
  const generated=reading.generation_lineage.flatMap(row=>row.selected_event_ids);
  if(new Set(generated).size!==generated.length||!isDeepStrictEqual([...displayed].sort(),[...generated].sort())
    ||!isDeepStrictEqual(reading.layout.events.map(event=>event.event_id).sort(),[...displayed].sort())
    ||held_events.some(event=>!retained.includes(event.event_id)||displayed.includes(event.event_id))
    ||new Set(held_events.map(event=>event.event_id)).size!==held_events.length
    ||reading.event_account.events.some(event=>!displayed.includes(event.event_id)&&event.claims.length))fail();
  const preview_status={kind:'GENERATED_SAMPLE',generated_event_count:displayed.length,total_event_count:retained.length,
    held_event_count:held_events.length,human_review_state:'NOT_REVIEWED'};
  const revision=original.revision;
  const body={...original,preview_status,revision,viewSelections:{...original.viewSelections,draft_revision:revision}};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  if(inspectSharedPreview(preview).length)fail();
  return preview;
}
module.exports={createGeneratedSamplePreview};
