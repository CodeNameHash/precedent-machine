'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const sha=text=>createHash('sha256').update(text).digest('hex');
const fail=()=>{throw Error('BOARD_TOPIC_PRESENTATION_REVIEW_INVALID');};
function dense(rows){return Array.isArray(rows)&&Reflect.ownKeys(rows).length===rows.length+1
  &&Array.from({length:rows.length},(_,i)=>Object.hasOwn(rows,i)).every(Boolean);}

function prepareBoardTopicPresentation({preview,details,sources,review}){
  const {review_id,...body}=review||{};
  if(review?.schema!=='reviewed-board-topic-labels/1'||review.reading_revision!==preview.revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.fact_acceptance!==false
    ||review.human_review!=='NOT_REVIEWED'||review_id!==contentId('board-topic-presentation-review',body)
    ||!dense(review.entries)||!review.entries.length)fail();
  const boards=preview.draft.events.filter(event=>event.card.kind==='board').filter(event=>{
    const detail=details.find(detail=>detail.event.event_id===event.id);
    if(!detail||detail.event.kind!=='BOARD'||detail.binding.reading_revision!==preview.revision
      ||!dense(detail.event.subjects))fail();
    const {detail_id,...body}=detail;
    if(detail_id!==contentId('combined-event-detail',body))fail();
    return detail.event.subjects.length>0;
  });
  if(review.entries.length!==boards.length)fail();
  const result={},seen=new Set();
  for(const row of review.entries){
    if(!row||typeof row!=='object'||Array.isArray(row))fail();
    const event=boards.find(event=>event.id===row.event_id);
    const detail=details.find(detail=>detail.event.event_id===row.event_id);
    if(!event||!detail||seen.has(row.event_id)||detail.event.kind!=='BOARD'
      ||detail.binding.reading_revision!==preview.revision||detail.detail_id!==row.detail_id
      ||typeof row.label!=='string'||!row.label.trim()||row.label!==row.label.trim()
      ||row.label.length>240||row.original_subjects_sha256!==sha(JSON.stringify(detail.event.subjects))
      ||!dense(row.evidence)||!row.evidence.length)fail();
    const {detail_id,...detailBody}=detail;
    if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const required=new Set(),indices=new Set();
    for(const subject of detail.event.subjects){
      if(subject.status!=='STATED'||!subject.value||!dense(subject.references)||!subject.references.length)fail();
      for(const ref of subject.references){
        if(ref.owner_event_id!==event.id)fail();
        const owned=detail.fallback.owned_records.find(record=>record.references.some(r=>equal(r.record_ref,ref.record_ref)));
        if(!owned||owned.status!=='STATED'||owned.held_fields?.length)fail();
        for(const id of ref.evidence_span_ids)required.add(id);
      }
    }
    if(required.size!==row.evidence.length)fail();
    for(const proof of row.evidence){
      if(!proof||typeof proof!=='object'||!proof.source)fail();
      if(!required.delete(proof.evidence_span_id))fail();
      const evidence=detail.evidence_bank.find(e=>e.evidence_span_id===proof.evidence_span_id);
      const source=sources.find(source=>source.index===proof.source.index);
      if(!source||source.source_unit_id!==proof.source.source_unit_id||sha(source.text)!==proof.source.sha256
        ||!evidence||evidence.source_index!==source.index||evidence.source_unit_id!==source.source_unit_id
        ||!evidence.quotation||sha(evidence.quotation)!==proof.quotation_sha256
        ||source.text.split(evidence.quotation).length!==2)fail();
      indices.add(source.index);
    }
    seen.add(row.event_id);
    result[row.event_id]={board_subjects:[{text:row.label,source_units:[...indices].sort((a,b)=>a-b)}],
      board_topic_review_id:review_id};
  }
  return result;
}
module.exports={prepareBoardTopicPresentation};
