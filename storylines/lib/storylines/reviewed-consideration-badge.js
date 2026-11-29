'use strict';
const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
function reviewedConsiderationBadge({detail,term,review}) {
  if(!detail||!review||review.schema!=='reviewed-consideration-word/1'
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||detail.detail_id!==review.detail_id||detail.event.event_id!==review.event_id
    ||detail.binding.reading_revision!==review.reading_revision||!equal(term,review.term))return null;
  const claim=detail.display_claims.find(c=>c.claim_id===review.claim.claim_id);
  const record=detail.fallback.owned_records.find(r=>r.references.some(ref=>equal(ref.record_ref,review.record_ref)));
  if(!claim||!equal(claim,review.claim)||claim.owner_event_id!==review.event_id||!record
    ||record.concept_id!=='bid.proposal'||record.status!=='STATED'||record.held_fields?.length
    ||!equal(record.value,review.record_value)||!record.references.length
    ||record.references.some(ref=>ref.owner_event_id!==review.event_id)
    ||!term.record_ids.includes(claim.claim_id)||!claim.references.some(ref=>equal(ref.record_ref,review.record_ref)
      &&ref.evidence_span_ids.includes(review.evidence.evidence_span_id))
    ||!equal(detail.evidence_bank.find(e=>e.evidence_span_id===review.evidence.evidence_span_id),review.evidence)
    ||!review.evidence.quotation.includes(review.source_phrase)
    ||review.word!=='cash'||!review.source_phrase.includes(review.word)
    ||term.text.split(review.word).length!==2)return null;
  return {event_id:review.event_id,reading_revision:review.reading_revision,term:review.term,
    word:review.word,source_units:[review.evidence.source_index],record_ids:[claim.claim_id]};
}
function considerationBadgeParts({original,rendered=original,badge,eventId,revision}) {
  if(!badge||badge.event_id!==eventId||badge.reading_revision!==revision||!equal(original,badge.term)
    ||typeof rendered?.text!=='string'||rendered.text.split(badge.word).length!==2)return null;
  const [before,after]=rendered.text.split(badge.word);
  return {before,word:badge.word,after};
}
module.exports={reviewedConsiderationBadge,considerationBadgeParts};
