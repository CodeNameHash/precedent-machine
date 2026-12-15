'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA}=require('../storylines/ordinary-reading-display-groups');
const clone=structuredClone;
function applyReviewedSourceQuotationDetail({original_basis,current_basis,review,expected_review_id}){
 const parent=createCombinedLawyerReadingDraft(original_basis),{review_id,...body}=review;
 assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-source-quotation-detail',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','parent_revision','fact_account_id','event_id','record_id','evidence_span_id','quotation','reviewer_kind','human_acceptance'].sort());
 assert.equal(body.schema,'reviewed-source-quotation-detail/1');assert.equal(body.parent_revision,parent.revision);assert.equal(body.fact_account_id,current_basis.fact_account.account_id);assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);
 const facts=current_basis.fact_account,oldFacts=original_basis.fact_account;
 const verified=verifiedDraftCorrectionApplication(facts,current_basis.draft_correction_input);
 for(const key of ['analysis_snapshot_id','document_id','canonical_sha256','background_range','read_scope'])assert.deepEqual(facts.source_binding[key],oldFacts.source_binding[key]);
 assert.deepEqual(facts.held_records,oldFacts.held_records);assert.equal(facts.records.length,oldFacts.records.length+1);
 for(const old of oldFacts.records){const next=facts.records.find(r=>r.record_ref.record_id===old.record_ref.record_id);assert(next);for(const key of Object.keys(old).filter(k=>k!=='history_reference'))assert.deepEqual(next[key],old[key],'QUOTATION_EXISTING_FACT_CHANGED');const {source_account_id:a,...before}=old.history_reference,{source_account_id:b,...after}=next.history_reference;assert.deepEqual(after,before);}
 const row=facts.records.find(r=>r.record_ref.record_id===body.record_id);assert(row&&!oldFacts.records.some(r=>r.record_ref.record_id===body.record_id));
 const selection=verified.selections.find(s=>s.selection_id===row.draft_correction_lineage?.selection_id);assert(selection?.correction.recorded_same_source_derivation,'QUOTATION_REVIEWED_ADDITION_REQUIRED');
 assert.equal(row.record_ref.concept_id,'process.material_event');assert.equal(row.record.value.occurrence_scope,'MEETING_DETAIL');assert.equal(row.record.value.description,body.quotation);
 assert.deepEqual(row.record.value.conditions,[]);assert.deepEqual(row.record.value.related_event_references,[]);assert.equal(row.record.value.proposal_response_category,null);assert.equal(row.record.value.proposal_response_stated_reason,null);
 assert.equal(row.checks.structural.state,'PASS');assert.equal(row.checks.human.state,'NOT_REVIEWED');assert(!['UNRESOLVED','CONFLICTING'].includes(row.checks.model.state));
 assert(row.selected_evidence_span_ids.includes(body.evidence_span_id));const proof=facts.evidence_catalog.find(e=>e.evidence_span_id===body.evidence_span_id);assert(proof);assert.equal(proof.quotation,body.quotation);
 const owner=createSelectedReferenceResolver(facts,{draft_correction_input:current_basis.draft_correction_input})(row.record.value.meeting_reference,'meeting.occurrence');assert.equal(owner.state,'RESOLVED');
 const prior=original_basis.event_account,originalEvent=prior.events.find(e=>e.event_id===body.event_id);assert(originalEvent);assert.deepEqual(originalEvent.anchor.record_ref,owner.record_ref);assert.notEqual(originalEvent.presentation.membership.state,'HELD');
 assert(!prior.events.some(e=>[...e.members,...e.context].some(r=>r.record_ref.record_id===body.record_id)));assert(!originalEvent.claims.some(c=>c.text===body.quotation),'QUOTATION_ALREADY_PRESENT');
 const member={record_ref:clone(row.record_ref),evidence_span_ids:clone(row.selected_evidence_span_ids)};
 const draft={fact_account_id:facts.account_id,events:prior.events.map(e=>({anchor:clone(e.anchor),members:clone(e.members.slice(1)),context:clone(e.context),claims:e.claims.map(c=>({text:c.text,references:clone(c.references)}))}))};
 const target=draft.events.find(e=>e.anchor.record_ref.occurrence_id===body.event_id);target.members.push(member);target.claims.push({text:body.quotation,references:[{record_ref:clone(row.record_ref),evidence_span_ids:[body.evidence_span_id]}]});
 const anchors=clone(original_basis.meeting_anchors);anchors.schema=DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA;anchors.ordinary_chronological_account_id=facts.source_account_id;
 anchors.anchors.push({child_occurrence_id:row.record_ref.occurrence_id,meeting_occurrence_id:owner.record_ref.occurrence_id,child_candidate_id:row.record_ref.record_id,meeting_candidate_id:owner.record_ref.record_id,document_id:proof.document_id,source_unit_id:proof.source_unit_id,child_evidence_span_id:proof.evidence_span_id,meeting_evidence_span_id:owner.evidence.evidence_span_id,basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'});
 const links=[],assessments=[];
 for(const event of prior.events)for(const link of event.membership_links||[]){const next=Object.fromEntries(['fact_account_id','anchor','member','relation'].map(k=>[k,k==='fact_account_id'?facts.account_id:clone(link[k])]));links.push(next);assert.equal(link.checks.model.state,'SUPPORTED');assessments.push({target_id:contentId('combined-event-membership-link',next),...clone(link.checks.model)});}
 const build=()=>createCombinedEventAccount({source_account:current_basis.source_account,fact_account:facts,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,selected_bid_reference_policy:prior.selected_bid_reference_policy||null,draft_correction_input:current_basis.draft_correction_input});
 let account=build();const mapping=new Map();
 for(const old of prior.events){const next=account.events.find(e=>e.event_id===old.event_id);assert(next);assert.deepEqual(next.anchor,old.anchor);assert.deepEqual(next.context,old.context);assert.deepEqual(next.members,old.event_id===body.event_id?[...old.members,member]:old.members);
  for(const [index,c]of old.claims.entries()){const n=next.claims[index];assert.equal(n.text,c.text);assert.deepEqual(n.references,c.references);mapping.set(c.claim_id,n.claim_id);if(c.checks.model.assessment_id)assessments.push({target_id:n.claim_id,...clone(c.checks.model)});}
  if(old.event_id!==body.event_id&&old.membership_checks.model.assessment_id)assessments.push({target_id:next.membership_id,...clone(old.membership_checks.model)});
 }
 account=build();for(const old of prior.events){const next=account.events.find(e=>e.event_id===old.event_id);old.claims.forEach((c,i)=>assert.deepEqual(next.claims[i].checks,c.checks));if(old.event_id!==body.event_id)assert.deepEqual(next.membership_checks,old.membership_checks);}
 const unitIds=facts.source_binding.background_range.source_unit_ids,indexByUnit=new Map(unitIds.map((id,index)=>[id,index]));
 const sourceBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:facts.account_id,source_units:unitIds.map((source_unit_id,index)=>({index,source_unit_id})),evidence:facts.evidence_catalog.map(e=>({evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,index:indexByUnit.get(e.source_unit_id)}))};
 const source_index={...sourceBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceBody)};
 const map=v=>typeof v==='string'?mapping.get(v)||v:Array.isArray(v)?v.map(map):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,map(x)])):v;
 const layout=map(original_basis.layout);layout.fact_account_id=facts.account_id;layout.event_account_id=account.event_account_id;layout.source_index_id=source_index.source_index_id;
 const claim=account.events.find(e=>e.event_id===body.event_id).claims.at(-1);layout.events.find(e=>e.event_id===body.event_id).claims.push({claim_id:claim.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null});delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
 const basis={...original_basis,...current_basis,event_account:account,meeting_anchors:anchors,source_index,layout};const reading=createCombinedLawyerReadingDraft(basis);
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.equal(reading.draft.events.length,parent.draft.events.length);
 for(const old of parent.draft.events){const next=clone(reading.draft.events.find(e=>e.id===old.id));assert(next);assert.deepEqual(normalise(next.card),normalise(old.card));if(old.id===body.event_id){const added=next.detail.discussion.pop();assert.equal(added.text,body.quotation);assert.deepEqual(added.source_units,[indexByUnit.get(proof.source_unit_id)]);}assert.deepEqual(normalise(next),normalise(old),'QUOTATION_EXISTING_READING_CHANGED');}
 return {basis,reading,receipt:{schema:'reviewed-source-quotation-detail-application/1',review_id,parent_revision:parent.revision,revision:reading.revision,added_record_id:body.record_id,event_id:body.event_id,claim_id:claim.claim_id,provider_calls:0,model_generated_text:false,original_card_count:parent.draft.events.length,added_timeline_events:0,human_acceptance:false,publication:false}};
}
module.exports={applyReviewedSourceQuotationDetail};
