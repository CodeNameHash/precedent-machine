'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const sha=x=>createHash('sha256').update(x).digest('hex'),clone=x=>structuredClone(x);
const EXCLUSIONS=['ORIGINAL_COMMUNICATION_DATE','SINGLE_COMMUNICATION','NEW_OCCURRENCE','ADVISER_RECOMMENDATION'];
function deriveSourceReviewedReportingContext({basis,source_units,canonical_bytes,original_grouping_decision,review,expected_review_id}){
 const {review_id,...body}=review;
 assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('source-reviewed-reporting-context',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','event_account_id','record_id','event_id','record_sha256','original_grouping_decision_id','reporting_evidence_id','meeting_evidence_id','reporting_scope','reporter','reporting_phrase','rationale','scope','excluded_inferences','reviewer_kind','human_review','fact_acceptance'].sort());
 assert.equal(body.schema,'source-reviewed-reporting-context/1');assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
 assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);assert.equal(body.scope,'REPORT_AT_EXISTING_MEETING_ONLY');assert.deepEqual(body.excluded_inferences,EXCLUSIONS);
 assert(typeof body.rationale==='string'&&body.rationale.trim());
 const facts=basis.fact_account,account=basis.event_account;
 const {account_id,...factBody}=facts,{event_account_id,...eventBody}=account;
 assert.equal(account_id,contentId('combined-fact-account',factBody));assert.equal(event_account_id,contentId('combined-event-account',eventBody));
 assert.equal(body.fact_account_id,account_id);assert.equal(body.event_account_id,event_account_id);assert.equal(account.fact_account_id,account_id);
 assert.equal(facts.source_account_id,contentId('ordinary-chronological-account',basis.source_account));
 const binding=facts.source_binding,range=binding.background_range;
 assert(Buffer.isBuffer(canonical_bytes));assert.equal(sha(canonical_bytes),binding.canonical_sha256);
 assert.equal(sha(canonical_bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);
 assert.deepEqual(source_units.map(u=>u.source_unit_id),range.source_unit_ids);
 for(const unit of source_units){assert.equal(unit.document_id,binding.document_id);assert(unit.start_byte>=range.start_byte&&unit.end_byte<=range.end_byte&&unit.end_byte>unit.start_byte);assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),unit.text);}
 const records=facts.records.filter(r=>r.record_ref.record_id===body.record_id),events=account.events.filter(e=>e.event_id===body.event_id);
 assert.equal(records.length,1);assert.equal(events.length,1);const record=records[0],event=events[0];
 assert.equal(sha(JSON.stringify(record)),body.record_sha256);assert.equal(record.record_ref.concept_id,'negotiation.event');
 assert.equal(record.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(record.checks.model.state));assert.equal(record.checks.human.state,'NOT_REVIEWED');
 assert.equal(event.anchor.record_ref.concept_id,'meeting.occurrence');assert.notEqual(event.presentation.membership.state,'HELD');
 const owners=facts.records.filter(r=>r.record_ref.record_id===event.anchor.record_ref.record_id);assert.equal(owners.length,1);
 assert.deepEqual(owners[0].record_ref,event.anchor.record_ref);assert.equal(owners[0].checks.structural.state,'PASS');
 assert(!['UNRESOLVED','CONFLICTING'].includes(owners[0].checks.model.state));
 assert(event.anchor.evidence_span_ids.every(id=>owners[0].selected_evidence_span_ids.includes(id)));
 assert(!account.events.some(e=>[e.anchor,...e.members,...e.context].some(r=>r.record_ref.record_id===body.record_id)));
 assert.equal(body.original_grouping_decision_id,contentId('reported-context-original-grouping-decision',original_grouping_decision));
 assert.equal(original_grouping_decision.record_id,body.record_id);assert.equal(original_grouping_decision.disposition,'UNRESOLVED');assert.equal(original_grouping_decision.owner_record_id,null);
 const proof=(id,selected)=>{
  assert(selected.includes(id));const matches=facts.evidence_catalog.filter(e=>e.evidence_span_id===id);assert.equal(matches.length,1);const e=matches[0],unit=source_units.find(u=>u.source_unit_id===e.source_unit_id);
  assert(unit);assert.equal(e.document_id,binding.document_id);assert(e.start_byte>=unit.start_byte&&e.end_byte<=unit.end_byte&&e.end_byte>e.start_byte);assert.equal(canonical_bytes.subarray(e.start_byte,e.end_byte).toString(),e.quotation);return e;
 };
 const reporting=proof(body.reporting_evidence_id,record.selected_evidence_span_ids),meeting=proof(body.meeting_evidence_id,event.anchor.evidence_span_ids);
 assert.deepEqual(Object.keys(body.reporting_scope).sort(),['start_byte','end_byte','text','source_unit_ids','no_intervening_distinct_meeting'].sort());
 assert.equal(body.reporting_scope.start_byte,Math.min(meeting.start_byte,reporting.start_byte));
 assert.equal(body.reporting_scope.end_byte,Math.max(meeting.end_byte,reporting.end_byte));
 assert.equal(body.reporting_scope.text,canonical_bytes.subarray(body.reporting_scope.start_byte,body.reporting_scope.end_byte).toString());
 assert.deepEqual(body.reporting_scope.source_unit_ids,source_units.filter(u=>u.end_byte>body.reporting_scope.start_byte&&u.start_byte<body.reporting_scope.end_byte).map(u=>u.source_unit_id));
 assert.equal(body.reporting_scope.no_intervening_distinct_meeting,'AGENT_SOURCE_REVIEWED');
 assert(typeof body.reporter==='string'&&body.reporter.trim());assert(typeof body.reporting_phrase==='string'&&body.reporting_phrase.trim());
 assert(record.record.value.actors.includes(body.reporter));
 assert(reporting.quotation.includes(body.reporter)&&reporting.quotation.includes(body.reporting_phrase));assert(meeting.quotation.includes(body.reporter));
 assert(original_grouping_decision.evidence.some(e=>e.record_id===body.record_id&&e.evidence_span_id===reporting.evidence_span_id&&e.source_unit_id===reporting.source_unit_id&&e.quotation===reporting.quotation));
 const result={schema:'source-reviewed-reporting-context-derivation/1',review:clone(review),parent_event_account_id:event_account_id,parent_fact_account_id:account_id,
  event_id:body.event_id,anchor:clone(event.anchor),context:{record_ref:clone(record.record_ref),evidence_span_ids:[reporting.evidence_span_id]},
  record:clone(record),reporting_evidence:clone(reporting),meeting_evidence:clone(meeting),original_grouping_decision:clone(original_grouping_decision),
  source_sha256:binding.canonical_sha256,source_examination:'AGENT_SOURCE_REVIEW',scope:body.scope,excluded_inferences:clone(EXCLUSIONS),
  unresolved_separate_occurrence_retained:true,changed_fact_values:0,changed_claim_text:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false,application_state:'NOT_APPLIED'};
 return {derivation_id:contentId('source-reviewed-reporting-context-derivation',result),...result};
}
function applySourceReviewedReportingContext(input,derivation){
 assert.deepEqual(deriveSourceReviewedReportingContext(input),derivation);
 const original=input.basis.event_account,target=original.events.find(e=>e.event_id===derivation.event_id),next=clone(original);
 const event=next.events.find(e=>e.event_id===target.event_id),fact_account_id=input.basis.fact_account.account_id;
 const membership=e=>{const body={fact_account_id,event_id:e.event_id,anchor:e.anchor,members:e.members,context:e.context};if(e.membership_links?.length)body.membership_link_ids=e.membership_links.map(l=>l.link_id).sort();return contentId('combined-event-membership',body);};
 assert.equal(target.membership_id,membership(target));assert.equal(target.membership_checks.human,'NOT_REVIEWED');
 event.context.push(clone(derivation.context));event.membership_id=membership(event);
 event.membership_checks={structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'};
 const claim_changes=[];
 for(const claim of event.claims){
  const prior_claim_id=claim.claim_id;assert.equal(claim.fact_account_id,fact_account_id);assert.equal(claim.membership_id,target.membership_id);
  assert.equal(prior_claim_id,contentId('combined-event-claim',{fact_account_id,membership_id:target.membership_id,text:claim.text,references:claim.references}));
  assert.equal(claim.checks.human,'NOT_REVIEWED');claim.membership_id=event.membership_id;
  claim.claim_id=contentId('combined-event-claim',{fact_account_id,membership_id:event.membership_id,text:claim.text,references:claim.references});
  if(!['UNRESOLVED','CONFLICTING'].includes(claim.checks.model.state))claim.checks={structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'};
  if(claim.presentation.state!=='HELD')claim.presentation={state:'DRAFT',reason:null};
  claim_changes.push({prior_claim_id,claim_id:claim.claim_id});
 }
 const ids=new Map(claim_changes.map(r=>[r.prior_claim_id,r.claim_id]));
 for(const key of ['displayable_claim_ids','held_claim_ids'])event.presentation[key]=event.presentation[key].map(id=>{assert(ids.has(id));return ids.get(id);});
 event.presentation.membership={state:'DRAFT',reason:null};delete next.event_account_id;next.event_account_id=contentId('combined-event-account',next);
 return {schema:'source-reviewed-reporting-context-application/1',derivation:clone(derivation),event_account:next,historical_event:clone(target),claim_changes,
  unchanged_fact_account:true,unchanged_owned_members:true,unresolved_separate_occurrence_retained:true,changed_claim_text:0,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
}
function addReviewedReportingQuotation(input,application){
 assert.deepEqual(applySourceReviewedReportingContext(input,application.derivation),application);
 const event_account=clone(application.event_account),event=event_account.events.find(e=>e.event_id===application.derivation.event_id);
 const body={fact_account_id:input.basis.fact_account.account_id,membership_id:event.membership_id,
  text:application.derivation.reporting_evidence.quotation,references:[clone(application.derivation.context)]};
 assert(!event.claims.some(c=>c.text===body.text),'Reporting quotation already present');
 const claim={claim_id:contentId('combined-event-claim',body),...body,checks:{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}};
 event.claims.push(claim);event.presentation.displayable_claim_ids.push(claim.claim_id);delete event_account.event_account_id;event_account.event_account_id=contentId('combined-event-account',event_account);
 return {schema:'source-reviewed-reporting-quotation/1',event_account,claim,placement:{claim_id:claim.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null},
  origin:'AGENT_SOURCE_REVIEWED_VERBATIM_QUOTATION',derivation_id:application.derivation.derivation_id,original_model_outputs:'UNCHANGED',changed_fact_values:0,changed_existing_claim_text:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
}
module.exports={deriveSourceReviewedReportingContext,applySourceReviewedReportingContext,addReviewedReportingQuotation,EXCLUSIONS};
