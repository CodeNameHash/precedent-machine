'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
function negotiationContextTarget({review,expected_review_id,fact_account,event_account,resolve}){
 const {review_id,...body}=review;assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-negotiation-context',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','event_account_id','event_id','anchor','member','record','rationale','reviewer_kind','human_acceptance'].sort());
 assert.equal(body.schema,'reviewed-negotiation-context/1');assert.equal(body.fact_account_id,fact_account.account_id);assert.equal(body.event_account_id,event_account.event_account_id);
 assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const event=event_account.events.find(e=>e.event_id===body.event_id);assert(event);assert.deepEqual(event.anchor,body.anchor);assert.equal(event.anchor.record_ref.concept_id,'meeting.occurrence');
 assert(event.members.some(m=>isDeepStrictEqual(m,body.member)));
 const find=selection=>{const rows=fact_account.records.filter(r=>r.record_ref.record_id===selection.record_ref.record_id);assert.equal(rows.length,1);const row=rows[0];assert.deepEqual(row.record_ref,selection.record_ref);assert(selection.evidence_span_ids.length&&selection.evidence_span_ids.every(id=>row.selected_evidence_span_ids.includes(id)));assert.equal(row.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(row.checks.model.state));assert.equal(row.checks.human.state,'NOT_REVIEWED');return row;};
 const member=find(body.member),record=find(body.record);assert.equal(member.record_ref.concept_id,'governance.decision');assert.equal(record.record_ref.concept_id,'negotiation.event');assert(record.draft_correction_lineage);
 assert.deepEqual(body.record.evidence_span_ids,record.selected_evidence_span_ids);assert.deepEqual(record.record.value.related_event_references,[]);
 const refs=member.record.value.related_event_references.filter(r=>r.concept_id==='negotiation.event');assert.equal(refs.length,1);
 const resolved=resolve(refs[0],'negotiation.event');assert.equal(resolved.state,'RESOLVED');assert.deepEqual(resolved.record_ref,record.record_ref);
 assert(record.selected_evidence_span_ids.includes(refs[0].evidence_span_id));assert(member.selected_evidence_span_ids.includes(refs[0].evidence_span_id));
 assert(!event_account.events.some(e=>[e.anchor,...e.members,...e.context].some(r=>r.record_ref.record_id===record.record_ref.record_id)));
 return {event,record};
}
function extendReviewedNegotiationContext({extension,fact_account,draft_correction_input,review,expected_review_id}){
 const {extension_id,...body}=extension;assert.equal(extension_id,contentId('draft-correction-event-extension',body));
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 const build=draft=>createCombinedEventAccount({fact_account,source_account:applied.source_account,event_draft:draft,meeting_anchors:extension.meeting_anchors,membership_links:extension.membership_links,assessments:extension.assessments,selected_bid_reference_policy:extension.event_account.selected_bid_reference_policy||null,draft_correction_input});
 assert.deepEqual(build(extension.event_draft),extension.event_account);
 const {event,record}=negotiationContextTarget({review,expected_review_id,fact_account,event_account:extension.event_account,resolve:createSelectedReferenceResolver(fact_account,{draft_correction_input})});
 assert(extension.deferred_record_ids.includes(record.record_ref.record_id));
 const event_draft=structuredClone(extension.event_draft),target=event_draft.events.find(e=>e.anchor.record_ref.record_id===event.anchor.record_ref.record_id);target.context.push(structuredClone(review.record));
 const event_account=build(event_draft);for(const old of extension.event_account.events)if(old.event_id!==event.event_id)assert.deepEqual(event_account.events.find(e=>e.event_id===old.event_id),old);
 const next={...body,event_draft,event_account,changed_event_ids:[...new Set([...body.changed_event_ids,event.event_id])],deferred_record_ids:body.deferred_record_ids.filter(id=>id!==record.record_ref.record_id),reviewed_negotiation_context:structuredClone(review),parent_extension_id:extension_id};
 return {extension_id:contentId('draft-correction-event-extension',next),...next};
}
module.exports={negotiationContextTarget,extendReviewedNegotiationContext};
