'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
function reviewedContextTarget({review,expected_review_id,fact_account,event_account,resolve}){
 const {review_id,...body}=review;assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-correction-context',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','event_account_id','record','anchor','event_id','rationale','reviewer_kind','human_acceptance','fact_acceptance'].sort());
 assert.equal(body.schema,'reviewed-correction-context/1');assert.equal(body.fact_account_id,fact_account.account_id);assert.equal(body.event_account_id,event_account.event_account_id);
 assert.equal(body.reviewer_kind,'INDEPENDENT_AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert.equal(body.fact_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const event=event_account.events.find(e=>e.event_id===body.event_id);assert(event);assert.deepEqual(body.anchor,event.anchor);
 const records=fact_account.records.filter(r=>r.record_ref.record_id===body.record.record_ref.record_id);assert.equal(records.length,1);const record=records[0];
 assert.deepEqual(body.record,{record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids});
 assert(record.draft_correction_lineage);assert.equal(record.record_ref.concept_id,'process.material_event');
 assert.equal(record.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(record.checks.model.state));assert.equal(record.checks.human.state,'NOT_REVIEWED');
 assert.equal(event.anchor.record_ref.concept_id,'bid.proposal');
 const refs=record.record.value.related_event_references||[];assert.equal(refs.length,1);assert.equal(refs[0].concept_id,'bid.proposal');
 const resolved=resolve(refs[0],'bid.proposal');assert.equal(resolved.state,'RESOLVED');assert.deepEqual(resolved.record_ref,event.anchor.record_ref);
 assert(event.anchor.evidence_span_ids.includes(refs[0].evidence_span_id));
 assert(!event_account.events.some(e=>[e.anchor,...e.members,...e.context].some(r=>r.record_ref.record_id===record.record_ref.record_id)),'Context record already placed');
 return {event,record};
}
function extendReviewedCorrectionContext({extension,fact_account,draft_correction_input,review,expected_review_id}){
 const {extension_id,...body}=extension;assert.equal(extension_id,contentId('draft-correction-event-extension',body));
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 const build=draft=>createCombinedEventAccount({fact_account,source_account:applied.source_account,event_draft:draft,
  meeting_anchors:extension.meeting_anchors,membership_links:extension.membership_links,assessments:extension.assessments,
  selected_bid_reference_policy:extension.event_account.selected_bid_reference_policy||null,draft_correction_input});
 assert.deepEqual(build(extension.event_draft),extension.event_account);
 const {event,record}=reviewedContextTarget({review,expected_review_id,fact_account,event_account:extension.event_account,
  resolve:createSelectedReferenceResolver(fact_account,{draft_correction_input})});
 assert(extension.deferred_record_ids.includes(record.record_ref.record_id));
 const event_draft=structuredClone(extension.event_draft),target=event_draft.events.find(e=>e.anchor.record_ref.record_id===event.anchor.record_ref.record_id);
 target.context.push(structuredClone(review.record));const event_account=build(event_draft);
 for(const old of extension.event_account.events)if(old.event_id!==event.event_id)assert.deepEqual(event_account.events.find(e=>e.event_id===old.event_id),old);
 const next={...body,event_draft,event_account,changed_event_ids:[...new Set([...body.changed_event_ids,event.event_id])],
  deferred_record_ids:body.deferred_record_ids.filter(id=>id!==record.record_ref.record_id),reviewed_context:structuredClone(review),parent_extension_id:extension_id};
 return {extension_id:contentId('draft-correction-event-extension',next),...next};
}
module.exports={reviewedContextTarget,extendReviewedCorrectionContext};
