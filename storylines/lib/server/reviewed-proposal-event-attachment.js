'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
function attachReviewedProposal({extension,fact_account,source_account,draft_correction_input,review,expected_review_id}){
  const {extension_id,...body}=extension;
  assert.equal(extension_id,contentId('draft-correction-event-extension',body));
  assert.equal(expected_review_id,contentId('proposal-event-attachment-review',review));
  assert.equal(review.schema,'proposal-event-attachment-review/1');
  assert.equal(review.extension_id,extension_id);assert.equal(review.fact_account_id,fact_account.account_id);
  assert.equal(review.state,'SOURCE_REVIEWED_NOT_ACCEPTED');assert.equal(review.human_acceptance,false);
  assert.equal(extension.changed_event_ids.length,0);assert.deepEqual(extension.new_event_ids,[review.proposal_event_id]);
  const draft=structuredClone(extension.event_draft);
  const proposal=draft.events.find(e=>e.anchor.record_ref.occurrence_id===review.proposal_event_id);
  const owner=draft.events.find(e=>e.anchor.record_ref.occurrence_id===review.owner_event_id);
  assert(proposal&&owner&&proposal!==owner);assert.equal(proposal.anchor.record_ref.concept_id,'bid.proposal');
  assert.equal(owner.anchor.record_ref.concept_id,'contact.event');
  assert.equal(proposal.members.length,0);assert.equal(proposal.context.length,0);assert.equal(proposal.claims.length,0);
  assert.equal(owner.claims.length,0);
  for(const [selected,proof]of [[owner.anchor,review.owner_evidence],[proposal.anchor,review.proposal_evidence]]){
    assert(selected.evidence_span_ids.includes(proof.evidence_span_id));
    const exact=fact_account.evidence_catalog.find(e=>e.evidence_span_id===proof.evidence_span_id);assert(exact);
    for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(proof[key],exact[key]);
  }
  assert.equal(review.owner_evidence.source_unit_id,review.proposal_evidence.source_unit_id);
  assert.equal(review.owner_evidence.document_id,review.proposal_evidence.document_id);
  assert(review.owner_evidence.start_byte<=review.proposal_evidence.start_byte);
  assert(typeof review.explanation==='string'&&review.explanation.trim());
  const selection=row=>({record_ref:structuredClone(row.record_ref),evidence_span_ids:[...row.evidence_span_ids].sort()});
  const link={fact_account_id:fact_account.account_id,anchor:selection(owner.anchor),member:selection(proposal.anchor),relation:'EVENT_COMPONENT'};
  const membership_links=[...extension.membership_links,link];
  const assessments=[...extension.assessments,{target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:expected_review_id}];
  owner.members.push(structuredClone(proposal.anchor));draft.events=draft.events.filter(e=>e!==proposal);
  const event_account=createCombinedEventAccount({fact_account,source_account,event_draft:draft,meeting_anchors:extension.meeting_anchors,
    membership_links,assessments,selected_bid_reference_policy:extension.event_account.selected_bid_reference_policy,draft_correction_input});
  assert.equal(event_account.events.length,extension.event_account.events.length-1);
  const oldOwner=extension.event_account.events.find(e=>e.event_id===review.owner_event_id);
  const newOwner=event_account.events.find(e=>e.event_id===review.owner_event_id);
  assert.deepEqual(newOwner.anchor,oldOwner.anchor);
  assert.deepEqual(newOwner.members,[...oldOwner.members,selection(proposal.anchor)]);
  assert.deepEqual(newOwner.context,oldOwner.context);assert.deepEqual(newOwner.claims,oldOwner.claims);
  for(const e of extension.event_account.events)if(![review.proposal_event_id,review.owner_event_id].includes(e.event_id)){
    const next=event_account.events.find(n=>n.event_id===e.event_id);assert(next);
    assert.deepEqual(next,e);
  }
  const result={schema:'reviewed-proposal-event-attachment/1',original_extension_id:extension_id,review_id:expected_review_id,
    event_account,event_draft:draft,meeting_anchors:extension.meeting_anchors,membership_links,assessments,
    changed_event_ids:[review.owner_event_id],new_event_ids:[],provider_calls:0,human_acceptance:false,publication:false};
  return{attachment_id:contentId('reviewed-proposal-event-attachment',result),...result};
}
module.exports={attachReviewedProposal};
