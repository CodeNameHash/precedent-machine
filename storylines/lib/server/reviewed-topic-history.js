'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
function prepareReviewedTopicHistory({preview,details,sources,review}) {
  const fail=()=>{throw Error('REVIEWED_TOPIC_HISTORY_INVALID');};
  const {review_id,...body}=review||{};
  if(review?.schema!=='reviewed-topic-history/1'||review.reading_revision!==preview.revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||review_id!==contentId('reviewed-topic-history',body)||!review.topic_label?.trim()
    ||!Array.isArray(review.rows)||review.rows.length<2)fail();
  const selected=details.find(d=>d.event.event_id===review.selected_event_id);
  if(!selected||selected.detail_id!==review.selected_detail_id)fail();
  const seen=new Set();let last='';
  const rows=review.rows.map(row=>{
    const d=details.find(d=>d.event.event_id===row.event_id);
    const event=preview.draft.events.find(e=>e.id===row.event_id);
    if(!d||!event||d.detail_id!==row.detail_id||d.binding.reading_revision!==preview.revision
      ||d.event.date.precision!=='DAY'||d.event.date.start!==row.date
      ||row.date>selected.event.date.start||row.date<last)fail();
    const {detail_id,...detailBody}=d;if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const c=d.display_claims.find(c=>c.claim_id===row.claim.claim_id);
    if(!c||!equal(c,row.claim)||c.owner_event_id!==row.event_id||seen.has(c.claim_id))fail();
    const record=d.fallback.owned_records.find(r=>r.references.some(ref=>equal(ref.record_ref,row.record_ref)));
    if(!record||record.status!=='STATED'||record.held_fields?.length||!equal(record.value,row.record_value)
      ||!record.references.length||record.references.some(ref=>ref.owner_event_id!==row.event_id)
      ||!c.references.some(ref=>equal(ref.record_ref,row.record_ref)))fail();
    if(!row.evidence?.length)fail();
    for(const checked of row.evidence){
      const e=d.evidence_bank.find(e=>e.evidence_span_id===checked.evidence.evidence_span_id);
      const source=sources.find(s=>s.index===e?.source_index);
      if(!equal(e,checked.evidence)||!source||source.source_unit_id!==e.source_unit_id
        ||createHash('sha256').update(source.text).digest('hex')!==checked.source_sha256
        ||!source.text.includes(e.quotation)
        ||!c.references.some(ref=>equal(ref.record_ref,row.record_ref)&&ref.evidence_span_ids.includes(e.evidence_span_id))
        ||!record.references.some(ref=>equal(ref.record_ref,row.record_ref)&&ref.evidence_span_ids.includes(e.evidence_span_id)))fail();
    }
    if(typeof row.excerpt!=='string'||!row.excerpt.trim()
      ||!row.evidence.some(e=>e.evidence.quotation.includes(row.excerpt)))fail();
    seen.add(c.claim_id);last=row.date;
    return {event_id:row.event_id,claim_id:c.claim_id,date:row.date,text:c.text,
      excerpt:row.excerpt,
      source_units:[...new Set(row.evidence.map(e=>e.evidence.source_index))],references:c.references};
  });
  if(!rows.some(row=>row.event_id===selected.event.event_id))fail();
  return {review_id,reading_revision:preview.revision,event_id:review.selected_event_id,
    topic_id:review.topic_id,label:review.topic_label,rows};
}
module.exports={prepareReviewedTopicHistory};
