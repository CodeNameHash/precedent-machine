'use strict';
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const dense=a=>Array.isArray(a)&&Reflect.ownKeys(a).length===a.length+1
  &&Array.from({length:a.length},(_,i)=>Object.hasOwn(a,i)).every(Boolean);
function reviewedProposalTermCollapse({detail,event,review}){
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.kind!=='PROPOSAL'
    ||review?.schema!=='reviewed-proposal-term-collapse/1'||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||detail.detail_id!==review.detail_id||detail.event.event_id!==review.event_id||event?.id!==review.event_id
    ||detail.binding?.reading_revision!==review.reading_revision||!equal(event.card,review.card)
    ||!dense(review.claims)||!review.claims.length||!dense(review.records)||!review.records.length
    ||!dense(review.evidence)||!review.evidence.length||!dense(review.collapsed_claim_ids)
    ||!review.collapsed_claim_ids.length||new Set(review.collapsed_claim_ids).size!==review.collapsed_claim_ids.length
    ||!dense(review.retained_claim_ids)||!review.retained_claim_ids.length)return null;
  if(!equal(detail.proposal?.current?.consideration,review.consideration)
    ||!detail.proposal?.calculations?.some(row=>equal(row,review.calculation))
    ||review.consideration.status!=='STATED'||review.consideration.held_fields?.length
    ||review.calculation.status!=='STATED'||review.calculation.held_fields?.length)return null;
  for(const record of review.records){
    const actual=detail.fallback?.owned_records?.find(row=>equal(row,record));
    if(!actual||actual.status!=='STATED'||actual.held_fields?.length||!dense(actual.references)||!actual.references.length
      ||actual.references.some(ref=>ref.owner_event_id!==review.event_id))return null;
  }
  for(const evidence of review.evidence)if(!detail.evidence_bank?.some(row=>equal(row,evidence)))return null;
  for(const claim of review.claims){
    if(!detail.display_claims?.some(row=>equal(row,claim))||claim.owner_event_id!==review.event_id
      ||!event.detail?.terms?.some(row=>row.id===claim.claim_id&&row.text===claim.text)
      ||!dense(claim.references)||!claim.references.length)return null;
    for(const ref of claim.references){
      if(ref.owner_event_id!==review.event_id||!review.records.some(record=>record.references.some(r=>equal(r.record_ref,ref.record_ref)))
        ||!dense(ref.evidence_span_ids)||!ref.evidence_span_ids.length
        ||ref.evidence_span_ids.some(id=>!review.evidence.some(e=>e.evidence_span_id===id&&ref.source_indices.includes(e.source_index))))return null;
    }
  }
  const ids=new Set(review.claims.map(c=>c.claim_id));
  if(ids.size!==review.claims.length||review.collapsed_claim_ids.some(id=>!ids.has(id)||review.retained_claim_ids.includes(id))
    ||review.retained_claim_ids.some(id=>!ids.has(id)))return null;
  if(!review.collapsed_claim_ids.includes(review.maximum_claim_id)
    ||!review.retained_claim_ids.includes(review.consideration_claim_id)
    ||typeof review.condition_text!=='string'||!review.condition_text.trim()
    ||!review.evidence.some(e=>equal(e,review.condition_evidence))
    ||!review.claims.find(c=>c.claim_id===review.consideration_claim_id).references.some(ref=>
      ref.evidence_span_ids.includes(review.condition_evidence.evidence_span_id)))return null;
  return {collapsed_claims:review.collapsed_claim_ids.map(id=>detail.display_claims.find(c=>c.claim_id===id)),
    retained_claim_ids:review.retained_claim_ids,maximum_claim_id:review.maximum_claim_id,
    consideration_claim:detail.display_claims.find(c=>c.claim_id===review.consideration_claim_id),
    condition_text:review.condition_text,condition_sources:[review.condition_evidence.source_index]};
}
module.exports={reviewedProposalTermCollapse};
