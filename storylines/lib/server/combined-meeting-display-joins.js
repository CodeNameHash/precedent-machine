'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const sha=text=>createHash('sha256').update(text).digest('hex');
const fail=()=>{throw Error('MEETING_DISPLAY_JOIN_REVIEW_INVALID');};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const unique=(text,part)=>typeof part==='string'&&part.length>0&&text.split(part).length===2;

function prepareMeetingDisplayJoins({preview,details,sources,review}){
  const {review_id,...body}=review||{};
  if(!exact(body,['schema','reading_revision','reviewer_kind','reviewer_id','independent_reviewer_id','human_review','fact_acceptance','entries'])
    ||body.schema!=='reviewed-meeting-display-joins/1'||body.reading_revision!==preview.revision
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||typeof body.reviewer_id!=='string'||!body.reviewer_id.trim()||typeof body.independent_reviewer_id!=='string'
    ||!body.independent_reviewer_id.trim()||body.reviewer_id===body.independent_reviewer_id
    ||review_id!==contentId('meeting-display-join-review',body)||!Array.isArray(body.entries)||!body.entries.length)fail();
  const used=new Set();
  function endpoint(row){
    if(!exact(row,['event_id','detail_id','record_ref','evidence_span_id','quotation','source']))fail();
    const event=preview.draft.events.find(event=>event.id===row.event_id),detail=details.find(item=>item.event.event_id===row.event_id);
    if(!event||event.card.kind!=='board'||!detail||detail.binding.reading_revision!==preview.revision
      ||detail.detail_id!==row.detail_id||detail.event.concept_id!=='meeting.occurrence'||!equal(detail.event.date,event.date)
      ||event.date.precision!=='DAY'||!/^\d{4}-\d{2}-\d{2}$/.test(event.date.start||'')
      ||preview.viewSelections?.timeline_groups?.some(group=>group.event_ids.includes(event.id))
      ||used.has(event.id))fail();
    used.add(event.id);
    const {detail_id,...detailBody}=detail;if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const reference=detail.event.reference;
    if(!reference||reference.owner_event_id!==event.id||!equal(reference.record_ref,row.record_ref)
      ||row.record_ref.concept_id!=='meeting.occurrence'||!reference.evidence_span_ids?.includes(row.evidence_span_id))fail();
    const owned=detail.fallback?.owned_records?.find(record=>record.concept_id==='meeting.occurrence'
      &&record.references.some(ref=>equal(ref.record_ref,row.record_ref)));
    if(!owned||owned.status!=='STATED'||owned.held_fields?.length
      ||!owned.references.every(ref=>ref.owner_event_id===event.id)
      ||!owned.references.some(ref=>ref.evidence_span_ids.includes(row.evidence_span_id)))fail();
    if(!exact(row.source,['index','source_unit_id','sha256']))fail();
    const source=sources.find(source=>source.index===row.source.index);
    const span=detail.evidence_bank.find(span=>span.evidence_span_id===row.evidence_span_id);
    if(!source||source.source_unit_id!==row.source.source_unit_id||sha(source.text)!==row.source.sha256
      ||!span||span.source_index!==source.index||span.source_unit_id!==source.source_unit_id
      ||span.quotation!==row.quotation||!unique(source.text,row.quotation)||!span.document_id
      ||!reference.source_indices?.includes(source.index))fail();
    return {event,detail,source,span};
  }
  return body.entries.map(row=>{
    if(!exact(row,['primary','repeated','identity_proof','rationale'])||typeof row.rationale!=='string'
      ||!row.rationale.trim()||row.rationale.length>4000)fail();
    const primary=endpoint(row.primary),repeated=endpoint(row.repeated),proof=row.identity_proof;
    if(primary.event.date.start!==repeated.event.date.start||primary.span.document_id===repeated.span.document_id
      ||primary.detail.binding.fact_account_id!==repeated.detail.binding.fact_account_id
      ||primary.detail.binding.event_account_id!==repeated.detail.binding.event_account_id)fail();
    if(proof?.kind==='REPEATED_MEETING_PASSAGE'){
      if(!exact(proof,['kind','supplement_additions'])||!Array.isArray(proof.supplement_additions)
        ||new Set(proof.supplement_additions).size!==proof.supplement_additions.length
        ||row.primary.quotation.length<100||!/(?:held|convened) a meeting/i.test(row.primary.quotation))fail();
      let text=row.repeated.quotation;
      for(const addition of proof.supplement_additions){
        if(addition.length>300||!/^, consisting of [A-Z][A-Za-z .,'’-]+$/.test(addition)
          ||/\b(?:not|never|cancelled|canceled|adjourned|postponed|meeting)\b/i.test(addition)||!unique(text,addition))fail();
        text=text.replace(addition,'');
      }
      if(text!==row.primary.quotation)fail();
    }else if(proof?.kind==='EXPLICIT_HISTORICAL_REFERENCE'){
      if(!exact(proof,['kind','primary_context','supplement_context','shared_context'])
        ||!unique(primary.source.text,proof.primary_context)||!unique(repeated.source.text,proof.supplement_context)
        ||!row.primary.quotation.includes(proof.primary_context)
        ||!proof.supplement_context.includes('previously reviewed at '+row.repeated.quotation)
        ||!Array.isArray(proof.shared_context)||!proof.shared_context.length
        ||proof.shared_context.some(text=>typeof text!=='string'||text.length<30
          ||!proof.primary_context.includes(text)||!proof.supplement_context.includes(text))
        ||proof.shared_context.join(' ').trim().split(/\s+/).length<12)fail();
    }else fail();
    const ids=[primary.event.id,repeated.event.id];
    return {group_id:contentId('meeting-display-join',{review_id,event_ids:ids}),kind:'MEETING_IDENTITY',review_id,
      primary_event_id:primary.event.id,event_ids:ids,title:primary.event.card.title,date_label:primary.event.date.label,
      member_labels:['Original filing','Supplement'],
      source_units:[...new Set([primary.source.index,repeated.source.index,...primary.event.source_units,...repeated.event.source_units])].sort((a,b)=>a-b)};
  });
}
module.exports={prepareMeetingDisplayJoins};
