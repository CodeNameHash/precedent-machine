'use strict';
const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
function reviewedAdviceList(detail,review){
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.kind!=='BOARD'
    ||review?.schema!=='reviewed-advice-list/1'||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||review.event_id!==detail.event.event_id||review.detail_id!==detail.detail_id
    ||review.reading_revision!==detail.binding?.reading_revision)return null;
  const claim=detail.display_claims?.find(row=>row.claim_id===review.claim?.claim_id);
  const record=detail.board?.advice?.find(row=>equal(row,review.record));
  const owned=detail.fallback?.owned_records?.find(row=>row.concept_id==='adviser.advice'
    &&row.references?.some(ref=>record?.references?.some(r=>equal(r.record_ref,ref.record_ref))));
  const evidence=detail.evidence_bank?.find(row=>row.evidence_span_id===review.evidence?.evidence_span_id);
  if(!claim||!equal(claim,review.claim)||claim.owner_event_id!==detail.event.event_id
    ||!record||record.status!=='STATED'||record.held_fields?.length||record.value?.substance_disclosure!=='SUBSTANCE_STATED'
    ||!owned||owned.status!=='STATED'||owned.held_fields?.length||!equal(owned.value,record.value)
    ||!record.references?.length||record.references.some(ref=>ref.owner_event_id!==detail.event.event_id)
    ||!record.references.some(ref=>ref.evidence_span_ids?.includes(evidence?.evidence_span_id))
    ||!evidence||!equal(evidence,review.evidence)||!Array.isArray(review.items)||review.items.length<2
    ||!Array.isArray(review.separators)||review.separators.length!==review.items.length+1
    ||review.separators.some(text=>typeof text!=='string')
    ||typeof review.list_quotation!=='string'||!evidence.quotation.includes(review.list_quotation)
    ||review.items.map((item,index)=>review.separators[index]+item).join('')+review.separators.at(-1)!==review.list_quotation
    ||typeof review.heading!=='string'||!evidence.quotation.includes(review.heading)
    ||typeof review.introduction!=='string'||!review.introduction.trim())return null;
  let end=0;
  for(const item of review.items){
    if(typeof item!=='string'||!item.trim())return null;
    const start=evidence.quotation.indexOf(item,end);
    if(start<0||evidence.quotation.indexOf(item)!==start)return null;
    end=start+item.length;
  }
  return {claim,heading:review.heading,introduction:review.introduction,items:review.items,
    source_units:[evidence.source_index]};
}
module.exports={reviewedAdviceList};
