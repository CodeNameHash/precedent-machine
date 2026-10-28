'use strict';
const dense=rows=>Array.isArray(rows)&&Reflect.ownKeys(rows).length===rows.length+1
  &&Array.from({length:rows.length},(_,i)=>Object.hasOwn(rows,i)).every(Boolean);
function contingentConsiderationSchedules(detail){
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.kind!=='PROPOSAL')return [];
  const origin=detail.proposal?.origin,originReferences=origin?.references;
  const target=originReferences?.[0]?.record_ref;
  if(origin?.status!=='STATED'||origin.held_fields?.length||!target||target.concept_id!=='bid.proposal'||!dense(originReferences)
    ||originReferences.some(ref=>ref.owner_event_id!==detail.event.event_id
      ||!dense(ref.source_indices)||!ref.source_indices.length
      ||ref.source_indices.some(index=>!Number.isSafeInteger(index)||index<0)))return [];
  const rows=detail.proposal.calculations;
  if(!dense(rows))return [];
  return rows.flatMap(row=>{
    const value=row?.value;
    if(row?.status!=='STATED'||row.held_fields?.length||value?.calculation_kind!=='CONSIDERATION'
      ||value.result_origin!=='SOURCE_REPORTED'||!dense(value.inputs)||value.inputs.length<3
      ||typeof value.subject!=='string'||!value.subject.trim()||typeof value.formula!=='string'||!value.formula.trim()
      ||!dense(row.references)||!row.references.length
      ||row.references.some(ref=>ref.owner_event_id!==detail.event.event_id
        ||ref.record_ref?.concept_id!=='process.consideration_calculation'
        ||!dense(ref.evidence_span_ids)||!ref.evidence_span_ids.length
        ||!dense(ref.source_indices)||!ref.source_indices.length
        ||ref.source_indices.some(index=>!Number.isSafeInteger(index)||index<0))
      ||!value.related_event_references?.some(ref=>ref.kind==='CANDIDATE'&&ref.concept_id==='bid.proposal'
        &&ref.candidate_id===target.record_id
        &&originReferences.some(originRef=>originRef.evidence_span_ids?.includes(ref.evidence_span_id))))return [];
    if(value.inputs.some(input=>input?.input_role!=='CONSIDERATION_COMPONENT'
      ||!['UPFRONT','CONTINGENT'].includes(input.payment_timing)||input.amount_basis!=='PER_SHARE'
      ||typeof input.amount!=='string'||!/^\d+(?:\.\d+)?$/.test(input.amount)
      ||typeof input.currency!=='string'||!input.currency.trim()
      ||typeof input.label!=='string'||!input.label.trim()))return [];
    const components=value.inputs.filter(input=>input.payment_timing==='CONTINGENT');
    if(components.length<2)return [];
    return [{event_id:detail.event.event_id,detail_id:detail.detail_id,
      calculation_record_id:row.references[0].record_ref.record_id,
      subject:value.subject,formula:value.formula,components:structuredClone(components),
      references:structuredClone(row.references),original_claim_ids:[...(row.claim_ids||[])],
      claim_association:'SHARED_RECORD_REFERENCE_NOT_FIELD_IDENTITY'}];
  });
}
function reviewedContingentSchedule(detail,review){
  if(review?.schema!=='reviewed-contingent-schedule-display/1'||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||review.reading_revision!==detail?.binding?.reading_revision||review.detail_id!==detail?.detail_id
    ||review.event_id!==detail?.event?.event_id)return null;
  const claim=detail.display_claims?.find(claim=>claim.claim_id===review.claim?.claim_id);
  if(!claim||JSON.stringify(claim)!==JSON.stringify(review.claim))return null;
  const schedule=contingentConsiderationSchedules(detail).find(row=>row.calculation_record_id===review.schedule?.calculation_record_id);
  if(!schedule||JSON.stringify(schedule)!==JSON.stringify(review.schedule))return null;
  return {schedule,claim};
}
module.exports={contingentConsiderationSchedules,reviewedContingentSchedule};
