'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const sha=text=>createHash('sha256').update(text).digest('hex');
const fail=()=>{throw Error('BOARD_SUPPLEMENTARY_TOPIC_REVIEW_INVALID');};
const definitions={
  preliminary_analysis:{label:'Financial analyses: Preliminary',parent_topic_id:'adviser_analysis',concepts:['adviser.advice']},
  forecasts:{label:'Forecasts',parent_topic_id:null,concepts:['process.material_event','governance.decision']}
};
function prepareSupplementaryBoardTopics({preview,details,sources,review}){
  const {review_id,...body}=review||{};
  if(review?.schema!=='reviewed-supplementary-board-topics/1'||review.reading_revision!==preview.revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||review_id!==contentId('supplementary-board-topic-review',body)||!Array.isArray(review.entries)||!review.entries.length)fail();
  const result={},seen=new Set();
  for(const row of review.entries){
    const definition=definitions[row.topic_id],key=row.event_id+'\0'+row.topic_id;
    const event=preview.draft.events.find(event=>event.id===row.event_id),detail=details.find(detail=>detail.event.event_id===row.event_id);
    if(!definition||row.label!==definition.label||row.parent_topic_id!==definition.parent_topic_id||seen.has(key)
      ||event?.card.kind!=='board'||detail?.event.kind!=='BOARD'||detail.binding.reading_revision!==preview.revision
      ||detail.detail_id!==row.detail_id)fail();
    const {detail_id,...detailBody}=detail;if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const claim=detail.display_claims.find(claim=>claim.claim_id===row.claim?.claim_id);
    const record=detail.fallback.owned_records.find(record=>record.references.some(ref=>equal(ref.record_ref,row.record_ref)));
    if(!claim||!equal(claim,row.claim)||claim.owner_event_id!==event.id||!record||record.status!=='STATED'
      ||record.held_fields?.length||!definition.concepts.includes(record.concept_id)||!equal(record.value,row.record_value)
      ||!record.references.length||record.references.some(ref=>ref.owner_event_id!==event.id)
      ||!claim.references.some(ref=>equal(ref.record_ref,row.record_ref)&&ref.evidence_span_ids.includes(row.evidence_span_id))
      ||!record.references.some(ref=>equal(ref.record_ref,row.record_ref)&&ref.evidence_span_ids.includes(row.evidence_span_id)))fail();
    const source=sources.find(source=>source.index===row.source.index),evidence=detail.evidence_bank.find(e=>e.evidence_span_id===row.evidence_span_id);
    if(!source||source.source_unit_id!==row.source.source_unit_id||sha(source.text)!==row.source.sha256
      ||evidence?.source_index!==source.index||evidence.source_unit_id!==source.source_unit_id
      ||evidence.quotation!==row.quotation||source.text.split(row.quotation).length!==2)fail();
    if(row.topic_id==='preliminary_analysis'&&(!/\bpresented\b/i.test(row.quotation)||!/\bpreliminary financial analyses\b/i.test(row.quotation)))fail();
    if(row.topic_id==='forecasts'&&!/\bForecasts\b/.test(row.quotation))fail();
    seen.add(key);
    (result[event.id]||={supplementary_board_topics:[]}).supplementary_board_topics.push({
      event_id:event.id,topic_id:row.topic_id,label:row.label,parent_topic_id:row.parent_topic_id,
      assignment_id:contentId('supplementary-board-topic-assignment',row),review_id,
      reading_revision:preview.revision,claim_ids:[claim.claim_id],source_units:[source.index]});
  }
  return result;
}
module.exports={prepareSupplementaryBoardTopics};
