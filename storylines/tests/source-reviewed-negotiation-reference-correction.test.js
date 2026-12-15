'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis'),{verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {prepareSourceReviewedNegotiationReference:prepare}=require('../lib/server/source-reviewed-negotiation-reference-correction');
const seal=(kind,key,v)=>({...v,[key]:contentId(kind,v)});
function fixture(){
 const text='On October 23, 2020, Mr. A and Mr. B discussed $131.50 per share with a permitted dividend. On October 24, 2020, the Board instructed continued settlement talks while pursuing litigation.';
 const unit={document_id:'a'.repeat(64),source_unit_id:'source-unit:'+'b'.repeat(64),text,start_byte:0,end_byte:Buffer.byteLength(text),text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 const e=verifyQuotation(unit,text.split(' On October 24')[0]),d=verifyQuotation(unit,'On October 24'+text.split(' On October 24')[1]);
 const ref={kind:'CANDIDATE',candidate_id:'candidate:parent',concept_id:'bid.proposal',evidence_span_id:e.evidence_span_id};
 const values=[['parent','bid.proposal',{bidder:null,target:'Company',proposal_date:'October 23, 2020',consideration:'$131.50 per share with a permitted dividend',proposal_label:'$131.50 proposal',source_binding_characterisation:null},e],
 ['negotiation','negotiation.event',{negotiation_date:'October 23, 2020',relative_time:null,actors:['Mr. A','Mr. B'],position_owner:null,subject:'Price discussion',disclosed_position:e.quotation,conditions:[],related_event_references:[ref]},e],
 ['child','governance.decision',{decision_date:'October 24, 2020',relative_time:null,decision_body:'the Board',decision_action:'Instructed continued settlement talks while pursuing litigation.',subject:'Settlement',conditions:['while pursuing litigation'],related_event_references:[ref],proposal_response_category:null,proposal_response_stated_reason:null},d]];
 const candidates=values.map(([id,concept,value,evidence])=>({candidate_id:'candidate:'+id,concept_id:concept,value,evidence,document_id:unit.document_id,source_unit_id:unit.source_unit_id,review_state:'PROPOSED',disposition:'resolved'}));
 const revisions=candidates.map(c=>({revision_id:'revision:'+c.candidate_id,candidate_id:c.candidate_id,occurrence_id:'occurrence:'+c.candidate_id,proposed_value:c.value,review_state:'PROPOSED',disposition:'resolved'}));
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{source_units:[unit],candidates,revisions});
 function review(id,operation,proposed_value,original_target_id=null,actors=[]){return seal('negotiation-reference-source-review','review_id',{version:'negotiation-reference-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:'candidate:'+id,revision_id:'revision:candidate:'+id,operation,original_target_id,actors,proposed_value,rationale:'Exact source review, no issued bidder offer inferred.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});}
 const parentValue={negotiation_date:'October 23, 2020',relative_time:null,actors:['Mr. A','Mr. B'],position_owner:null,subject:'$131.50 proposal',disclosed_position:e.quotation,conditions:[],related_event_references:[]};
 return {snapshot,review,parentValue};
}
test('discussion recoding preserves the full quotation and unknown owner without a price point',()=>{
 const f=fixture(),r=prepare({snapshot:f.snapshot,review:f.review('parent','RECLASSIFY_DISCUSSION',f.parentValue,null,f.parentValue.actors)});
 assert.equal(r.target_concept_id,'negotiation.event');assert.equal(r.proposed_value.position_owner,null);assert.equal(r.new_proposal_price_point,false);assert.equal(r.reference_treatment,'NO_CROSS_CONCEPT_ALIAS');
 assert.deepEqual(r.original_value,f.snapshot.candidates[0].value);
});
test('redundant same-quote link is retained only in lineage before exact child reference rebind',()=>{
 const f=fixture(),value={...f.snapshot.candidates[1].value,related_event_references:[]};
 const target=prepare({snapshot:f.snapshot,review:f.review('negotiation','WITHHOLD_REDUNDANT_SAME_QUOTE_LINK',value,'candidate:parent')});
 const child={...f.snapshot.candidates[2].value,related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'negotiation.event',document_id:'a'.repeat(64),source_unit_id:'source-unit:'+'b'.repeat(64),evidence_span_id:target.evidence[0].evidence_span_id}]};
 const result=prepare({snapshot:f.snapshot,review:f.review('child','REBIND_REVIEWED_NEGOTIATION',child,'candidate:parent'),target_correction:target});
 assert.equal(result.proposed_value.decision_action,f.snapshot.candidates[2].value.decision_action);assert.deepEqual(result.proposed_value.conditions,['while pursuing litigation']);
 assert.equal(target.original_value.related_event_references.length,1);assert.equal(result.reference_binding.target_correction_id,target.correction_id);
});
test('resealed offer attribution, lost qualification, changed price and stale revision refuse',()=>{
 for(const mutate of [v=>v.position_owner='Parent',v=>v.disclosed_position='A $131.50 offer was made.',v=>v.negotiation_date='October 24, 2020',v=>v.actors.push('Mr. C')]){
  const f=fixture();mutate(f.parentValue);assert.throws(()=>prepare({snapshot:f.snapshot,review:f.review('parent','RECLASSIFY_DISCUSSION',f.parentValue,null,f.parentValue.actors)}));
 }
 const f=fixture(),r=f.review('parent','RECLASSIFY_DISCUSSION',f.parentValue,null,f.parentValue.actors);r.revision_id='stale';delete r.review_id;r.review_id=contentId('negotiation-reference-source-review',r);assert.throws(()=>prepare({snapshot:f.snapshot,review:r}));
});
test('unclean target, different quotation and extra original links cannot bypass a hold',()=>{
 const f=fixture(),value={...f.snapshot.candidates[1].value,related_event_references:[]},review=f.review('negotiation','WITHHOLD_REDUNDANT_SAME_QUOTE_LINK',value,'candidate:parent');
 const target=prepare({snapshot:f.snapshot,review});target.proposed_value.related_event_references=f.snapshot.candidates[1].value.related_event_references;delete target.correction_id;target.correction_id=contentId('source-reviewed-negotiation-reference-correction',target);
 assert.throws(()=>prepare({snapshot:f.snapshot,review:f.review('child','REBIND_REVIEWED_NEGOTIATION',f.snapshot.candidates[2].value,'candidate:parent'),target_correction:target}));
 for(const change of [s=>s.candidates[0].evidence=s.candidates[2].evidence,s=>s.candidates[1].value.related_event_references.push({...s.candidates[1].value.related_event_references[0]})]){
  const z=fixture();change(z.snapshot);delete z.snapshot.analysis_snapshot_id;z.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',z.snapshot);
  const r=z.review('negotiation','WITHHOLD_REDUNDANT_SAME_QUOTE_LINK',{...z.snapshot.candidates[1].value,related_event_references:[]},'candidate:parent');assert.throws(()=>prepare({snapshot:z.snapshot,review:r}));
 }
});
module.exports={fixture};
function negotiationChildFixture(contact=false){
 const f=fixture(),child=f.snapshot.candidates[2];child.concept_id='negotiation.event';child.value={negotiation_date:'October 24, 2020',relative_time:null,actors:['the Board'],position_owner:'the Board',subject:'Continued talks',disclosed_position:child.evidence.quotation,conditions:[],related_event_references:child.value.related_event_references};f.snapshot.revisions[2].proposed_value=child.value;delete f.snapshot.analysis_snapshot_id;f.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',f.snapshot);
 if(contact){child.concept_id='contact.event';child.value={contact_date:'October 24, 2020',relative_time:null,actors:['the Board'],contact_form:null,subject:child.evidence.quotation,conditions:[],related_event_references:child.value.related_event_references};f.snapshot.revisions[2].proposed_value=child.value;delete f.snapshot.analysis_snapshot_id;f.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',f.snapshot);}
 const target=prepare({snapshot:f.snapshot,review:f.review('negotiation','WITHHOLD_REDUNDANT_SAME_QUOTE_LINK',{...f.snapshot.candidates[1].value,related_event_references:[]},'candidate:parent')});
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:target.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:target.candidate_id,field:'negotiation_reference',status:'SOURCE_SUPPORTED',evidence_span_ids:target.evidence.map(e=>e.evidence_span_id),explanation:'Same quotation, no independent offer.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selection=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot:f.snapshot,correction:target,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)});
 const id=contentId('draft-correction-record',{selection_id:selection.selection_id,selected_revision_id:selection.records[0].selected_revision_id});
 const value={...child.value,related_event_references:[{kind:'CANDIDATE',concept_id:'negotiation.event',candidate_id:id,evidence_span_id:target.evidence[0].evidence_span_id}]};
 const audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:f.snapshot.analysis_snapshot_id,candidates:[structuredClone(child)],field_support_assessments:[{candidate_id:child.candidate_id,evidence_state:'SUPPORTED',concept_fit:{state:'SUPPORTED'},source_findings:[],validation_errors:[],concept_fit_validation_errors:[]}],issue_projection:{candidate_issues:[],dependency_issues:[{candidate_id:child.candidate_id,depends_on_candidate_id:'candidate:parent',issue_codes:['DEPENDENCY_SOURCE_AUDIT_ISSUE']}]}});
 const sourceReview=f.review('child',contact?'REBIND_CONTACT_CHILD_TO_REVIEWED_NEGOTIATION':'REBIND_NEGOTIATION_CHILD_TO_REVIEWED_NEGOTIATION',value,'candidate:parent');
 if(contact){sourceReview.version='contact-child-negotiation-source-review/1';delete sourceReview.review_id;sourceReview.review_id=contentId('negotiation-reference-source-review',sourceReview);}
 return {snapshot:f.snapshot,review:sourceReview,target_correction:target,target_selection:selection,prior_audit:audit};
}
test('explicit negotiation-child route preserves the whole position and requires the exact dependency-only audit',()=>{
 const input=negotiationChildFixture(),result=prepare(input);assert.deepEqual(result.original_value,input.snapshot.candidates[2].value);assert.equal(result.proposed_value.disclosed_position,result.original_value.disclosed_position);assert.equal(result.new_proposal_price_point,false);assert.deepEqual(result.prior_audit,input.prior_audit);
 for(const mutate of [a=>a.field_support_assessments[0].evidence_state='PARTIAL',a=>a.field_support_assessments[0].concept_fit.state='UNCERTAIN',a=>a.issue_projection.candidate_issues.push({candidate_id:'candidate:child',issue_codes:['FIELD_SUPPORT_INCOMPLETE']}),a=>a.issue_projection.dependency_issues[0].depends_on_candidate_id='other',a=>a.candidates[0].value.disclosed_position='Withdrawn',a=>a.issue_projection.dependency_issues.push({...a.issue_projection.dependency_issues[0]})]){
  const x=negotiationChildFixture();mutate(x.prior_audit);delete x.prior_audit.candidate_source_audit_id;x.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',x.prior_audit);assert.throws(()=>prepare(x));
 }
 for(const mutate of [x=>x.target_selection=null,x=>x.prior_audit=null,x=>x.review.proposed_value.disclosed_position='An offer was withdrawn.',x=>x.review.operation='REBIND_REVIEWED_NEGOTIATION']){const x=negotiationChildFixture();mutate(x);delete x.review.review_id;x.review.review_id=contentId('negotiation-reference-source-review',x.review);assert.throws(()=>prepare(x));}
});
test('selection remains draft and application refuses missing, ambiguous or wrong clean successor',()=>{
 const f=fixture(),target=prepare({snapshot:f.snapshot,review:f.review('parent','RECLASSIFY_DISCUSSION',f.parentValue,null,f.parentValue.actors)});
 const ref={kind:'SOURCE_ANCHOR',concept_id:'negotiation.event',document_id:'a'.repeat(64),source_unit_id:'source-unit:'+'b'.repeat(64),evidence_span_id:target.evidence[0].evidence_span_id};
 const child=prepare({snapshot:f.snapshot,review:f.review('child','REBIND_REVIEWED_NEGOTIATION',{...f.snapshot.candidates[2].value,related_event_references:[ref]},'candidate:parent'),target_correction:target});
 const {prepareDraftCorrectionSelection,verifyDraftCorrectionSelection}=require('../lib/server/draft-correction-selection');
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:target.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:target.candidate_id,field:'negotiation_reference',status:'SOURCE_SUPPORTED',evidence_span_ids:target.evidence.map(e=>e.evidence_span_id),explanation:'Source discloses discussion with no owner or issued offer.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const reviewId=contentId('draft-correction-source-review',review),selection=prepareDraftCorrectionSelection({snapshot:f.snapshot,correction:target,source_review:review,expected_review_id:reviewId});
 assert.deepEqual(verifyDraftCorrectionSelection({snapshot:f.snapshot,selection,expected_review_id:reviewId}),selection);assert.equal(selection.records[0].checks.model,'NOT_CHECKED');
 const selectedId=contentId('draft-correction-record',{selection_id:selection.selection_id,selected_revision_id:selection.records[0].selected_revision_id});
 const exactRef={kind:'CANDIDATE',concept_id:'negotiation.event',candidate_id:selectedId,evidence_span_id:ref.evidence_span_id};
 const exact=prepare({snapshot:f.snapshot,review:f.review('child','REBIND_REVIEWED_NEGOTIATION',{...f.snapshot.candidates[2].value,related_event_references:[exactRef]},'candidate:parent'),target_correction:target,target_selection:selection});
 assert.equal(exact.version,'source-reviewed-negotiation-reference-correction/2');assert.equal(exact.proposed_value.related_event_references[0].candidate_id,selectedId);
 assert.throws(()=>prepare({snapshot:f.snapshot,review:f.review('child','REBIND_REVIEWED_NEGOTIATION',{...f.snapshot.candidates[2].value,related_event_references:[{...exactRef,candidate_id:'foreign'}]},'candidate:parent'),target_correction:target,target_selection:selection}));
 const row={record_ref:{record_id:'selected',concept_id:'negotiation.event'},record:{value:target.proposed_value},draft_correction_lineage:{selection_id:selection.selection_id}};
 const verify=require('../lib/server/source-reviewed-negotiation-reference-correction').verifyNegotiationReferenceApplication;
 const input={correction:child,selections:[selection],fact_account:{records:[row]},resolve:()=>({state:'RESOLVED',record_ref:row.record_ref})};verify(input);
 assert.throws(()=>verify({...input,selections:[]}));assert.throws(()=>verify({...input,fact_account:{records:[row,row]}}));
 assert.throws(()=>verify({...input,resolve:()=>({state:'RESOLVED',record_ref:{...row.record_ref,record_id:'other'}})}));
 assert.throws(()=>verify({...input,resolve:()=>({state:'AMBIGUOUS'})}));
 const changed=structuredClone(row);changed.record.value.related_event_references=[ref];assert.throws(()=>verify({...input,fact_account:{records:[changed]}}));
});
test('null-bidder review-queue record can only enter the separately reviewed recoding path',()=>{
 const f=fixture();f.snapshot.candidates[0].disposition='review_queue';f.snapshot.revisions[0].disposition='review_queue';delete f.snapshot.analysis_snapshot_id;f.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',f.snapshot);
 const r=f.review('parent','RECLASSIFY_DISCUSSION',f.parentValue,null,f.parentValue.actors);
 assert.equal(prepare({snapshot:f.snapshot,review:r}).target_concept_id,'negotiation.event');
 for(const state of ['ACCEPTED','EXCLUDED']){const z=fixture();z.snapshot.candidates[0].review_state=state;delete z.snapshot.analysis_snapshot_id;z.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',z.snapshot);assert.throws(()=>prepare({snapshot:z.snapshot,review:z.review('parent','RECLASSIFY_DISCUSSION',z.parentValue,null,z.parentValue.actors)}));}
});
function conditionalInquiryFixture(){
 const f=fixture(),text='On October 23, 2020, Mr. A asked Mr. B whether Buyer could start diligence if Buyer were to propose $125 in cash.';
 const unit=f.snapshot.source_units[0];Object.assign(unit,{text,end_byte:Buffer.byteLength(text),text_sha256:crypto.createHash('sha256').update(text).digest('hex')});
 const parent=f.snapshot.candidates[0];parent.value.bidder='Buyer';parent.value.consideration='$125 in cash';parent.evidence=verifyQuotation(unit,text);
 f.snapshot.candidates=[parent];f.snapshot.revisions=[f.snapshot.revisions[0]];f.snapshot.revisions[0].proposed_value=parent.value;
 delete f.snapshot.analysis_snapshot_id;f.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',f.snapshot);
 const condition='if Buyer were to propose $125 in cash';
 const value={negotiation_date:parent.value.proposal_date,relative_time:null,actors:['Mr. A','Mr. B'],position_owner:'Mr. A',subject:'Conditional inquiry about access to due diligence.',disclosed_position:text,conditions:[condition],related_event_references:[]};
 const review=f.review('parent','RECLASSIFY_CONDITIONAL_INQUIRY',value,null,value.actors);review.version='negotiation-conditional-inquiry-source-review/1';
 review.conditional_inquiry={classification:'CONDITIONAL_DILIGENCE_INQUIRY_NOT_CONFIRMED_OFFER',speaker:'Mr. A',subject:value.subject,condition_quotation:condition,whole_quotation_retained:true};
 delete review.review_id;review.review_id=contentId('negotiation-reference-source-review',review);
 const prior_audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:f.snapshot.analysis_snapshot_id,candidates:[structuredClone(parent)],field_support_assessments:[{candidate_id:parent.candidate_id,evidence_state:'SUPPORTED',concept_fit:{state:'UNCERTAIN'},source_findings:[{kind:'COMMUNICATION_FORM',value:'NEGOTIATING_POSITION'},{kind:'COMPOSITION',value:'SELF_CONTAINED'}],validation_errors:[],concept_fit_validation_errors:[]}],issue_projection:{candidate_issues:[{candidate_id:parent.candidate_id,issue_codes:['CONCEPT_FIT_UNCERTAIN','NEGOTIATING_POSITION_NOT_PROPOSAL']}],dependency_issues:[]}});
 return {snapshot:f.snapshot,review,prior_audit};
}
test('explicit conditional inquiry preserves literal condition and full quote without relaxing the old null-bidder rule',()=>{
 const input=conditionalInquiryFixture(),before=structuredClone(input),result=prepare(input);
 assert.equal(result.version,'source-reviewed-negotiation-reference-correction/3');assert.equal(result.target_concept_id,'negotiation.event');assert.equal(result.new_proposal_price_point,false);assert.equal(result.reference_treatment,'NO_CROSS_CONCEPT_ALIAS');assert.deepEqual(input,before);
 assert.deepEqual(result.original_value,input.snapshot.candidates[0].value);assert.deepEqual(result.proposed_value.conditions,[input.review.conditional_inquiry.condition_quotation]);
 const old=structuredClone(input);delete old.review.conditional_inquiry;old.review.version='negotiation-reference-source-review/1';old.review.operation='RECLASSIFY_DISCUSSION';delete old.review.review_id;old.review.review_id=contentId('negotiation-reference-source-review',old.review);delete old.prior_audit;
 assert.throws(()=>prepare(old),/UNKNOWN_OWNER_REQUIRED/);
 const sourceReview={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:result.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:result.candidate_id,field:'negotiation_reference',status:'SOURCE_SUPPORTED',evidence_span_ids:result.evidence.map(e=>e.evidence_span_id),explanation:'Full conditional inquiry, not a confirmed offer.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const api=require('../lib/server/draft-correction-selection'),id=contentId('draft-correction-source-review',sourceReview),selection=api.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction:result,source_review:sourceReview,expected_review_id:id});
 assert.deepEqual(api.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id:id}),selection);
});
test('conditional inquiry rejects unrelated audit issues, changed qualification, attribution, date and reference',()=>{
 for(const mutate of [
  x=>x.prior_audit=null,
  x=>x.prior_audit.field_support_assessments[0].concept_fit.state='SUPPORTED',
  x=>x.prior_audit.field_support_assessments[0].evidence_state='PARTIAL',
  x=>x.prior_audit.issue_projection.candidate_issues[0].issue_codes.push('FIELD_SUPPORT_INCOMPLETE'),
  x=>x.review.proposed_value.conditions=[],
  x=>x.review.proposed_value.position_owner='Buyer',
  x=>x.review.proposed_value.negotiation_date='October 24, 2020',
  x=>x.review.proposed_value.disclosed_position='Buyer offered $125.',
  x=>x.review.conditional_inquiry.condition_quotation='if diligence succeeds',
  x=>x.review.proposed_value.related_event_references=[{kind:'CANDIDATE',candidate_id:'foreign'}],
 ]){
  const x=conditionalInquiryFixture();mutate(x);delete x.review.review_id;x.review.review_id=contentId('negotiation-reference-source-review',x.review);
  if(x.prior_audit){delete x.prior_audit.candidate_source_audit_id;x.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',x.prior_audit);}
  assert.throws(()=>prepare(x));
 }
});
test('explicit contact child changes only its checked reference, with old version and substantive mutations refused',()=>{
 const input=negotiationChildFixture(true),result=prepare(input);
 assert.equal(result.version,'source-reviewed-negotiation-reference-correction/3');assert.equal(result.target_concept_id,'contact.event');
 const {related_event_references:oldRefs,...oldValue}=result.original_value,{related_event_references:newRefs,...newValue}=result.proposed_value;
 assert.deepEqual(oldValue,newValue);assert.equal(oldRefs[0].concept_id,'bid.proposal');assert.equal(newRefs[0].concept_id,'negotiation.event');
 for(const mutate of [x=>x.review.version='negotiation-reference-source-review/1',x=>x.review.proposed_value.subject='A sale was approved.',x=>x.review.proposed_value.conditions=['new condition'],x=>x.review.proposed_value.contact_date='other date',x=>x.target_selection=null,x=>x.review.proposed_value.related_event_references[0].candidate_id='foreign']){
  const x=negotiationChildFixture(true);mutate(x);delete x.review.review_id;x.review.review_id=contentId('negotiation-reference-source-review',x.review);assert.throws(()=>prepare(x));
 }
});
