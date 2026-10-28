'use strict';
const assert=require('node:assert/strict');
const sha=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');

function checkedOpinionAttachment({fact_account,event_account,source_unit,canonical_bytes,review,expected_review_id}){
 const {review_id,...body}=review;
 assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-same-passage-opinion',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','event_account_id','source_unit','reviewer_kind','human_acceptance','scope','passage_review','event_id','owner','opinion','owner_value','opinion_value','original_record_ref','meeting_evidence_span_id','opinion_evidence_span_id','meeting_evidence','opinion_evidence'].sort());
 assert.equal(body.schema,'reviewed-same-passage-opinion/1');
 assert.equal(body.fact_account_id,fact_account.account_id);assert.equal(body.event_account_id,event_account.event_account_id);
 assert.deepEqual(body.source_unit,source_unit);assert.equal(Buffer.byteLength(source_unit.text),source_unit.end_byte-source_unit.start_byte);
 assert(Buffer.isBuffer(canonical_bytes));const binding=fact_account.source_binding,range=binding.background_range;
 assert.equal(sha(canonical_bytes),binding.canonical_sha256);assert.equal(source_unit.document_id,binding.document_id);
 assert.equal(sha(canonical_bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);
 assert(range.source_unit_ids.includes(source_unit.source_unit_id));
 assert(Number.isSafeInteger(source_unit.start_byte)&&Number.isSafeInteger(source_unit.end_byte));
 assert(source_unit.start_byte>=range.start_byte&&source_unit.end_byte<=range.end_byte&&source_unit.end_byte>source_unit.start_byte);
 assert.equal(source_unit.source_unit_id,'source-unit:'+sha(`${source_unit.document_id}:${source_unit.start_byte}:${source_unit.end_byte}`));
 const passage=canonical_bytes.subarray(source_unit.start_byte,source_unit.end_byte);
 assert.equal(sha(passage),source_unit.text_sha256);assert.equal(passage.toString('utf8'),source_unit.text);
 assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);
 assert.equal(body.scope,'ORAL_PRESENTATION_ONLY_WRITTEN_CONFIRMATION_REMAINS_SUBSEQUENT');
 assert.equal(body.passage_review,'FULL_PASSAGE_CHECKED_NO_INTERVENING_MEETING_OR_DATE_HEADING');
 const row=selection=>{
  const matches=fact_account.records.filter(r=>r.record_ref.record_id===selection.record_ref.record_id);assert.equal(matches.length,1);
  const r=matches[0];assert.deepEqual(r.record_ref,selection.record_ref);assert(selection.evidence_span_ids.length);
  assert(selection.evidence_span_ids.every(id=>r.selected_evidence_span_ids.includes(id)));
  assert.equal(r.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state));assert.equal(r.checks.human.state,'NOT_REVIEWED');return r;
 };
 const owner=row(body.owner),opinion=row(body.opinion);
 assert.equal(owner.record_ref.concept_id,'meeting.occurrence');assert.equal(opinion.record_ref.concept_id,'adviser.opinion');
 assert.deepEqual(opinion.record.value,body.opinion_value);assert.deepEqual(owner.record.value,body.owner_value);
 assert(opinion.draft_correction_lineage);assert.deepEqual(opinion.draft_correction_lineage.original_value,opinion.record.value);
 assert.deepEqual(body.original_record_ref,opinion.draft_correction_lineage.original_record_ref);
 assert.equal(opinion.record.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');assert.equal(opinion.record.value.delivery_state,'EXPRESSLY_DELIVERED');
 assert.deepEqual(body.opinion.evidence_span_ids,opinion.selected_evidence_span_ids);
 const evidence=id=>{const rows=fact_account.evidence_catalog.filter(e=>e.evidence_span_id===id);assert.equal(rows.length,1);return rows[0];};
 const exact=id=>{
  const e=evidence(id);assert.equal(e.document_id,source_unit.document_id);assert.equal(e.source_unit_id,source_unit.source_unit_id);
  assert(e.start_byte>=source_unit.start_byte&&e.end_byte<=source_unit.end_byte&&e.end_byte>e.start_byte);
  assert.equal(Buffer.from(source_unit.text).subarray(e.start_byte-source_unit.start_byte,e.end_byte-source_unit.start_byte).toString('utf8'),e.quotation);return e;
 };
 assert(body.owner.evidence_span_ids.includes(body.meeting_evidence_span_id));assert(body.opinion.evidence_span_ids.includes(body.opinion_evidence_span_id));
 const opening=exact(body.meeting_evidence_span_id),spoken=exact(body.opinion_evidence_span_id);
 assert(opening.end_byte<=spoken.start_byte);assert.deepEqual(body.meeting_evidence,opening);assert.deepEqual(body.opinion_evidence,spoken);
 for(const id of body.opinion.evidence_span_ids)exact(id);
 const meetings=fact_account.records.filter(r=>r.record_ref.concept_id==='meeting.occurrence'&&r.selected_evidence_span_ids.some(id=>evidence(id).source_unit_id===source_unit.source_unit_id));
 assert.equal(meetings.length,1,'OPINION_MULTIPLE_PASSAGE_MEETINGS');assert.deepEqual(meetings[0].record_ref,owner.record_ref);
 const owners=event_account.events.filter(e=>e.anchor.record_ref.record_id===owner.record_ref.record_id);assert.equal(owners.length,1);
 const event=owners[0];assert.equal(event.event_id,body.event_id);assert.deepEqual(event.anchor,body.owner);
 assert(!event_account.events.some(e=>[e.anchor,...e.members,...e.context].some(s=>s.record_ref.record_id===opinion.record_ref.record_id)));
 return {event,opinion,anchor:{child_occurrence_id:opinion.record_ref.occurrence_id,meeting_occurrence_id:owner.record_ref.occurrence_id,
  child_candidate_id:opinion.record_ref.record_id,meeting_candidate_id:owner.record_ref.record_id,document_id:source_unit.document_id,source_unit_id:source_unit.source_unit_id,
  child_evidence_span_id:spoken.evidence_span_id,meeting_evidence_span_id:opening.evidence_span_id,basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'}};
}
function attachReviewedSamePassageOpinion({extension,fact_account,draft_correction_input,...input}){
 const {extension_id,...body}=extension;assert.equal(extension_id,contentId('draft-correction-event-extension',body));
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 const build=x=>createCombinedEventAccount({fact_account,source_account:applied.source_account,event_draft:x.event_draft,meeting_anchors:x.meeting_anchors,
  membership_links:x.membership_links,assessments:x.assessments,selected_bid_reference_policy:extension.event_account.selected_bid_reference_policy||null,draft_correction_input});
 assert.deepEqual(build(extension),extension.event_account);
 const {event,opinion,anchor}=checkedOpinionAttachment({fact_account,event_account:extension.event_account,...input});
 assert(extension.deferred_record_ids.includes(opinion.record_ref.record_id));
 const next=structuredClone(body),target=next.event_draft.events.find(e=>e.anchor.record_ref.record_id===event.anchor.record_ref.record_id);
 target.members.push(structuredClone(input.review.opinion));next.meeting_anchors.anchors.push(anchor);next.event_account=build(next);
 for(const old of extension.event_account.events){const current=next.event_account.events.find(e=>e.event_id===old.event_id);assert(current);
  if(old.event_id!==event.event_id)assert.deepEqual(current,old);
  else {const stripped=structuredClone(current);stripped.members=stripped.members.filter(m=>m.record_ref.record_id!==opinion.record_ref.record_id);stripped.membership_id=old.membership_id;assert.deepEqual(stripped,old);}}
 assert(!next.event_account.unassigned_fact_refs.some(r=>r.record_id===opinion.record_ref.record_id));
 next.changed_event_ids=[...new Set([...next.changed_event_ids,event.event_id])];next.deferred_record_ids=next.deferred_record_ids.filter(id=>id!==opinion.record_ref.record_id);
 next.reviewed_opinion_attachment=structuredClone(input.review);next.parent_extension_id=extension_id;
 return {extension_id:contentId('draft-correction-event-extension',next),...next};
}
module.exports={checkedOpinionAttachment,attachReviewedSamePassageOpinion};
