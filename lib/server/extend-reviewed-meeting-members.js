'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {assembleReviewedCombinedGrouping}=require('./combined-event-grouping-generation');
function extendReviewedMeetingMembers({prior,input,request,validation,source_review}){
 const {review_id,...reviewBody}=source_review;
 assert.equal(review_id,contentId('combined-event-grouping-source-review',reviewBody));
 const {extension_id,...body}=prior;
 assert.equal(extension_id,contentId('draft-correction-event-extension',body));
 const {fact_account,source_account,draft_correction_input}=input;
 const build=draft=>createCombinedEventAccount({fact_account,source_account,event_draft:draft.event_draft,
  meeting_anchors:draft.meeting_anchors,membership_links:draft.membership_links,assessments:draft.assessments,
  selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy,draft_correction_input});
 assert.deepEqual(build(prior),prior.event_account,'REVIEWED_EXTENSION_PRIOR_CHANGED');
 const reviewed=assembleReviewedCombinedGrouping({validation,request,fact_account,source_account,source_review,verified_input:input});
 assert.deepEqual(reviewed.unresolved_record_ids,[]);assert.deepEqual(reviewed.withheld_context_links,[]);
 assert(reviewed.event_draft.events.length>0);assert.equal(reviewed.membership_links.length,0);
 const event_draft=structuredClone(prior.event_draft),meeting_anchors=structuredClone(prior.meeting_anchors);
 assert(meeting_anchors);const changed=[],added=[];
 const used=new Set(event_draft.events.flatMap(e=>[e.anchor,...e.members,...e.context].map(r=>r.record_ref.record_id)));
 const unassigned=new Set(prior.event_account.unassigned_fact_refs.map(r=>r.record_id));
 for(const event of reviewed.event_draft.events){
  assert.equal(event.anchor.record_ref.concept_id,'meeting.occurrence');assert.equal(event.context.length,0);assert.equal(event.claims.length,0);
  const owners=event_draft.events.filter(e=>e.anchor.record_ref.record_id===event.anchor.record_ref.record_id);assert.equal(owners.length,1);
  const owner=owners[0];assert.deepEqual(owner.anchor,event.anchor);assert.equal(owner.claims.length,0);assert(event.members.length>0);
  for(const member of event.members){
   const id=member.record_ref.record_id;assert(!used.has(id)&&unassigned.has(id),'REVIEWED_EXTENSION_MEMBER_ALREADY_USED');
   const proofs=reviewed.meeting_anchors.anchors.filter(a=>a.child_candidate_id===id);assert.equal(proofs.length,1);
   assert.equal(proofs[0].meeting_candidate_id,owner.anchor.record_ref.record_id);
   owner.members.push(structuredClone(member));meeting_anchors.anchors.push(structuredClone(proofs[0]));used.add(id);added.push(id);
  }
  changed.push(owner.anchor.record_ref.occurrence_id);
 }
 const next={event_draft,meeting_anchors,membership_links:structuredClone(prior.membership_links),assessments:structuredClone(prior.assessments)};
 const event_account=build(next);assert.equal(event_account.events.length,prior.event_account.events.length);
 for(const old of prior.event_account.events){
  const current=event_account.events.find(e=>e.event_id===old.event_id);assert(current);
  if(!changed.includes(old.event_id))assert.deepEqual(current,old,'REVIEWED_EXTENSION_UNRELATED_CHANGE');
  else{assert.deepEqual(current.anchor,old.anchor);assert.deepEqual(current.context,old.context);assert.deepEqual(current.claims,old.claims);
   for(const member of old.members)assert(current.members.some(m=>require('node:util').isDeepStrictEqual(m,member)));}
 }
 for(const id of added)assert(!event_account.unassigned_fact_refs.some(r=>r.record_id===id),'REVIEWED_EXTENSION_OWNERSHIP_HELD');
 const result={schema:'reviewed-meeting-member-extension/1',original_extension_id:extension_id,request_id:request.request_id,
  source_review_id:source_review.review_id,...next,event_account,changed_event_ids:changed,new_event_ids:[],added_record_ids:added,
  membership_qualifications:validation.output.decisions.filter(d=>added.includes(d.record_id)).map(d=>({record_id:d.record_id,rationale:d.rationale,uncertainty:structuredClone(d.uncertainty)})),
  provider_calls:0,fact_acceptance:false,human_acceptance:false,publication:false};
 return{extension_id:contentId('reviewed-meeting-member-extension',result),...result};
}
module.exports={extendReviewedMeetingMembers};
