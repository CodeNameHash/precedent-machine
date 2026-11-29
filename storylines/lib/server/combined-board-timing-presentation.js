'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const sha=text=>createHash('sha256').update(text).digest('hex');
const fail=()=>{throw Error('BOARD_TIMING_PRESENTATION_REVIEW_INVALID');};
function prepareBoardTimingPresentation({preview,details,sources,review}){
  const {review_id,...body}=review||{};
  if(review?.schema!=='reviewed-board-timing-labels/1'||review.reading_revision!==preview.revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.fact_acceptance!==false
    ||review.human_review!=='NOT_REVIEWED'||review_id!==contentId('board-timing-presentation-review',body)
    ||!Array.isArray(review.entries)||!review.entries.length)fail();
  const result={};
  for(const row of review.entries){
    const event=preview.draft.events.find(event=>event.id===row.event_id),detail=details.find(detail=>detail.event.event_id===row.event_id);
    if(!event||event.card.kind!=='board'||!detail||Object.hasOwn(result,row.event_id)
      ||detail.event.kind!=='BOARD'||detail.binding.reading_revision!==preview.revision
      ||detail.detail_id!==row.detail_id||!equal(event.date,row.date)||!equal(detail.event.date,row.date)
      ||typeof row.label!=='string'||!row.label.trim()||row.label!==row.label.trim()||row.label.length>60)fail();
    const {detail_id,...detailBody}=detail;if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const owned=detail.fallback.owned_records.find(record=>record.concept_id==='meeting.occurrence'
      &&record.references.some(ref=>equal(ref.record_ref,row.record_ref)));
    if(!owned||owned.status!=='STATED'||owned.held_fields?.length||!equal(owned.value,row.meeting)
      ||!owned.references.length||owned.references.some(ref=>ref.owner_event_id!==event.id)
      ||!owned.references.some(ref=>ref.evidence_span_ids.includes(row.evidence_span_id)))fail();
    const source=sources.find(source=>source.index===row.source.index),evidence=detail.evidence_bank.find(e=>e.evidence_span_id===row.evidence_span_id);
    if(!source||source.source_unit_id!==row.source.source_unit_id||sha(source.text)!==row.source.sha256
      ||!evidence||evidence.source_index!==source.index||evidence.source_unit_id!==source.source_unit_id
      ||evidence.quotation!==row.quotation||source.text.split(row.quotation).length!==2
      ||!row.quotation.toLowerCase().includes(row.label.toLowerCase()))fail();
    result[event.id]={date_qualifier:{text:row.label,source_units:[source.index],record_ids:[row.record_ref.record_id]},
      board_timing_review_id:review_id};
  }
  return result;
}
module.exports={prepareBoardTimingPresentation};
