'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const fail=()=>{throw Error('PROPOSAL_RECIPIENT_REVIEW_INVALID');};
const sha=text=>createHash('sha256').update(text).digest('hex');
const names=(text,name)=>typeof text==='string'&&new RegExp('(^|[^\\p{L}\\p{N}_])'
  +name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^\\p{L}\\p{N}_])','u').test(text);

// Recipient identity is an explicit checked relation, never inferred from an actor list or prose.
function applyProposalRecipientPresentation({history,details,sources,review}){
  if(!review)return history;
  const {review_id,...body}=review;
  if(review.schema!=='reviewed-proposal-recipients/1'||review.reading_revision!==history.reading_revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.fact_acceptance!==false
    ||review.human_review!=='NOT_REVIEWED'||review_id!==contentId('proposal-recipient-review',body)
    ||!Array.isArray(review.relations)||!review.relations.length)fail();
  const recipients=new Map();
  for(const row of review.relations){
    const entry=history.entries.find(entry=>entry.event_id===row.event_id);
    const detail=details.find(detail=>detail.event.event_id===row.event_id);
    if(!entry||!detail||recipients.has(row.event_id)||entry.is_bidder_proposal
      ||row.kind!=='PROPOSAL_RECIPIENT'||typeof row.recipient!=='string'||!row.recipient.trim()
      ||row.recipient!==row.recipient.trim()||row.recipient===entry.party
      ||!history.entries.some(candidate=>candidate.is_bidder_proposal&&candidate.party===row.recipient)
      ||row.author!==entry.party||detail.binding.reading_revision!==review.reading_revision
      ||detail.detail_id!==row.detail_id)fail();
    const {detail_id,...detailBody}=detail;
    if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const positions=detail.negotiation?.positions.filter(position=>position.references.some(ref=>equal(ref.record_ref,row.record_ref)))||[];
    if(positions.length!==1)fail();
    const position=positions[0],fields=position.fields;
    if(!['position_owner','actors','disclosed_position'].every(key=>fields[key]?.status==='STATED')
      ||fields.position_owner.value!==row.author||!equal(fields.actors.value,row.actors)
      ||fields.disclosed_position.value!==row.disclosed_position
      ||!Array.isArray(row.actors)||!row.actors.includes(row.recipient_actor)
      ||!names(row.recipient_actor,row.recipient)||!names(row.quotation,row.recipient)
      ||!position.references.every(ref=>ref.owner_event_id===row.event_id)
      ||!position.references.some(ref=>equal(ref.record_ref,row.record_ref)
        &&ref.evidence_span_ids.includes(row.evidence_span_id)&&ref.source_indices.includes(row.source.index)))fail();
    const evidence=detail.evidence_bank.find(evidence=>evidence.evidence_span_id===row.evidence_span_id);
    const source=sources.find(source=>source.index===row.source.index);
    if(!source||source.source_unit_id!==row.source.source_unit_id||sha(source.text)!==row.source.sha256
      ||!evidence||evidence.source_index!==source.index||evidence.source_unit_id!==source.source_unit_id
      ||evidence.quotation!==row.quotation||!row.quotation||source.text.split(row.quotation).length!==2
      ||entry.counterparty&&entry.counterparty!==row.recipient)fail();
    recipients.set(row.event_id,row.recipient);
  }
  return {...history,recipient_review_id:review_id,entries:history.entries.map(entry=>recipients.has(entry.event_id)
    ?{...entry,counterparty:recipients.get(entry.event_id)}:entry)};
}
module.exports={applyProposalRecipientPresentation};
