'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {assertPreservedPriorSelections}=require('./isolated-anchor-correction-rebind');
function referenceOnlyMemberDraft({preparation,replacement,selection}){
 const old=replacement.draft_correction_lineage.original_record_ref;
 assert.equal(selection.correction.version,'source-reviewed-negotiation-reference-correction/1');
 assert.equal(selection.correction.source_review.operation,'WITHHOLD_REDUNDANT_SAME_QUOTE_LINK');
 assert.equal(old.concept_id,'negotiation.event');assert.equal(replacement.record_ref.concept_id,old.concept_id);
 assert.equal(replacement.record_ref.occurrence_id,old.occurrence_id);
 const {related_event_references:oldRefs,...oldValue}=replacement.draft_correction_lineage.original_value;
 const {related_event_references:newRefs,...newValue}=replacement.record.value;
 assert.deepEqual(newValue,oldValue);assert.equal(oldRefs.length,1);assert.deepEqual(newRefs,[]);
 const draft=structuredClone(preparation.event_draft);let owner=null,count=0;
 for(const event of draft.events){
  assert.notEqual(event.anchor.record_ref.record_id,old.record_id,'REFERENCE_MEMBER_ANCHOR_REFUSED');
  assert(!event.context.some(r=>r.record_ref.record_id===old.record_id),'REFERENCE_MEMBER_CONTEXT_REFUSED');
  event.members=event.members.map(row=>{if(row.record_ref.record_id!==old.record_id)return row;
   assert.deepEqual(row.record_ref,old);assert.equal(event.claims.length,0);assert(row.evidence_span_ids.every(id=>replacement.selected_evidence_span_ids.includes(id)));
   count++;owner=event.anchor.record_ref.occurrence_id;return {...row,record_ref:structuredClone(replacement.record_ref)};
  });
 }
 assert.equal(count,1,'REFERENCE_MEMBER_UNIQUE_OWNER');
 assert(!(preparation.meeting_anchors?.anchors||[]).some(a=>a.child_candidate_id===old.record_id||a.meeting_candidate_id===old.record_id),'REFERENCE_MEMBER_MEETING_ANCHOR_REFUSED');
 return {event_draft:draft,changed_event_ids:[owner]};
}
function rebindReferenceOnlyMember({original_fact_account:before,original_source_account,original_preparation:prior,expected_preparation_id,original_draft_correction_input,fact_account:after,draft_correction_input}){
 const {preparation_id,...body}=prior;assert.equal(preparation_id,expected_preparation_id);assert.equal(preparation_id,contentId('combined-reviewed-grouping-packet-preparation',body));
 const previous=verifiedDraftCorrectionApplication(before,original_draft_correction_input),applied=verifiedDraftCorrectionApplication(after,draft_correction_input);assertPreservedPriorSelections(previous,applied);
 assert.equal(before.records.length,after.records.length);assert.deepEqual(before.held_records,after.held_records);
 for(const key of new Set([...Object.keys(before.source_binding),...Object.keys(after.source_binding)]))if(key!=='draft_correction_selection')assert.deepEqual(before.source_binding[key],after.source_binding[key]);
 const build=(facts,source,draft,anchors,links,assessments,context)=>createCombinedEventAccount({fact_account:facts,source_account:source,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy,draft_correction_input:context});
 const original=build(before,original_source_account,prior.event_draft,prior.meeting_anchors,prior.membership_links,prior.assessments,original_draft_correction_input);assert.deepEqual(original,prior.event_account);
 const oldIds=new Set(before.records.map(r=>r.record_ref.record_id)),replacements=after.records.filter(r=>!oldIds.has(r.record_ref.record_id));assert.equal(replacements.length,1);
 const replacement=replacements[0],lineage=replacement.draft_correction_lineage;assert(lineage);const old=before.records.find(r=>r.record_ref.record_id===lineage.original_record_ref.record_id);assert(old);
 assert.deepEqual(lineage.original_record_ref,old.record_ref);assert.deepEqual(lineage.original_value,old.record.value);assert.deepEqual(lineage.original_checks,old.checks);assert.deepEqual(lineage.original_selected_evidence_span_ids,old.selected_evidence_span_ids);
 for(const row of before.records)if(row!==old){const current=structuredClone(after.records.find(r=>r.record_ref.record_id===row.record_ref.record_id));assert(current);current.history_reference.source_account_id=row.history_reference.source_account_id;assert.deepEqual(current,row);}
 const selection=applied.selections.find(s=>s.selection_id===lineage.selection_id);assert(selection);
 const transformed=referenceOnlyMemberDraft({preparation:prior,replacement,selection}),draft=transformed.event_draft;draft.fact_account_id=after.account_id;
 const anchors=structuredClone(prior.meeting_anchors);anchors.ordinary_chronological_account_id=after.source_account_id;
 const mapping=new Map();let changedLinks=0;
 const links=prior.membership_links.map(link=>{assert.notEqual(link.anchor.record_ref.record_id,old.record_ref.record_id);const next=structuredClone(link);next.fact_account_id=after.account_id;
  if(next.member.record_ref.record_id===old.record_ref.record_id){assert.equal(next.relation,'EVENT_COMPONENT');assert.deepEqual(next.member.record_ref,old.record_ref);next.member.record_ref=structuredClone(replacement.record_ref);changedLinks++;}
  mapping.set(contentId('combined-event-membership-link',link),contentId('combined-event-membership-link',next));return next;
 });assert.equal(changedLinks,1);
 const assessments=prior.assessments.map(a=>{assert(mapping.has(a.target_id),'REFERENCE_MEMBER_UNMAPPED_ASSESSMENT');return {...a,target_id:mapping.get(a.target_id)};});
 const event_account=build(after,applied.source_account,draft,anchors,links,assessments,draft_correction_input);assert.equal(event_account.events.length,original.events.length);
 for(const event of original.events){const next=event_account.events.find(e=>e.event_id===event.event_id);assert(next);assert.deepEqual(next.membership_checks,event.membership_checks);assert.deepEqual(next.presentation,event.presentation);}
 return {event_account,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,changed_event_ids:transformed.changed_event_ids,new_event_ids:[],provider_calls:0,human_acceptance:false,publication:false};
}
module.exports={referenceOnlyMemberDraft,rebindReferenceOnlyMember};
