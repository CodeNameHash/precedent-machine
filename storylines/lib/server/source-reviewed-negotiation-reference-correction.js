'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {AGGREGATE_PROCESS_PROFILE,validateAggregateProcessValue}=require('../storylines/phase2-aggregate-process-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const seal=(v,key,kind)=>{const {[key]:id,...body}=v;assert.equal(id,contentId(kind,body),'NEGOTIATION_REVIEW_IDENTITY');return body;};
function prepareSourceReviewedNegotiationReference({snapshot,review,target_correction=null,target_selection=null,source_bundle=null,prior_audit=null}){
 if(review?.version==='negotiation-continuation-source-review/1'){
  assert.equal(target_correction,null);assert.equal(target_selection,null);
  return prepareNegotiationContinuation({snapshot,review,source_bundle,prior_audit});
 }
 if(review?.version==='negotiation-reference-source-review/2'){
  assert.equal(target_correction,null);assert.equal(target_selection,null);
  return prepareExistingProposalReference({snapshot,review,source_bundle,prior_audit});
 }
 const conditionalInquiry=review?.version==='negotiation-conditional-inquiry-source-review/1',contactChild=review?.version==='contact-child-negotiation-source-review/1';
 const negotiationChild=review?.operation==='REBIND_NEGOTIATION_CHILD_TO_REVIEWED_NEGOTIATION',checkedChild=negotiationChild||contactChild;
 assert.equal(source_bundle,null);if(!checkedChild&&!conditionalInquiry)assert.equal(prior_audit,null);
 plain({snapshot,review,target_correction,target_selection});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');
 const body=seal(review,'review_id','negotiation-reference-source-review');
 keys(body,['version','analysis_snapshot_id','candidate_id','revision_id','operation','original_target_id','actors','proposed_value','rationale','reviewer_kind','human_acceptance',...(conditionalInquiry?['conditional_inquiry']:[])]);
 if(conditionalInquiry)assert.equal(body.operation,'RECLASSIFY_CONDITIONAL_INQUIRY');else if(contactChild)assert.equal(body.operation,'REBIND_CONTACT_CHILD_TO_REVIEWED_NEGOTIATION');else assert.equal(body.version,'negotiation-reference-source-review/1');assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const selected=(id,allowReviewQueue=false)=>{const rows=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(rows.length,1,'NEGOTIATION_REVIEW_CANDIDATE');const c=rows[0],r=currentRevision(snapshot.revisions,id);assert(r);assert.equal(c.review_state,'PROPOSED');assert.equal(r.review_state,'PROPOSED');assert((allowReviewQueue?['resolved','review_queue']:['resolved']).includes(c.disposition));assert((allowReviewQueue?['resolved','review_queue']:['resolved']).includes(r.disposition));assert.deepEqual(r.proposed_value,c.value);return {candidate:c,revision:r};};
 const {candidate,revision}=selected(body.candidate_id,body.operation==='RECLASSIFY_DISCUSSION');assert.equal(revision.revision_id,body.revision_id,'NEGOTIATION_REVIEW_STALE');
 const proof=c=>{const unit=snapshot.source_units.find(u=>u.source_unit_id===c.evidence.source_unit_id);assert(unit&&unit.document_id===candidate.document_id,'NEGOTIATION_REVIEW_FOREIGN_SOURCE');const span=verifyQuotation(unit,c.evidence.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');assert.deepEqual(span,c.evidence,'NEGOTIATION_REVIEW_SOURCE_CHANGED');return span;};
 const evidence=[proof(candidate)];let expected,targetConcept=candidate.concept_id,referenceBinding=null;
 if(conditionalInquiry){
  assert.equal(candidate.concept_id,'bid.proposal');assert.equal(body.original_target_id,null);assert.equal(target_correction,null);assert.equal(target_selection,null);
  assert(typeof candidate.value.bidder==='string'&&candidate.value.bidder.trim(),'CONDITIONAL_INQUIRY_NAMED_PARTY_REQUIRED');
  assert(prior_audit,'CONDITIONAL_INQUIRY_AUDIT_REQUIRED');plain(prior_audit);seal(prior_audit,'candidate_source_audit_id','candidate-source-audit');assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.deepEqual(prior_audit.candidates.filter(c=>c.candidate_id===candidate.candidate_id),[candidate]);
  const findings=prior_audit.field_support_assessments.filter(f=>f.candidate_id===candidate.candidate_id);assert.equal(findings.length,1);const finding=findings[0];assert.equal(finding.evidence_state,'SUPPORTED');assert.equal(finding.concept_fit?.state,'UNCERTAIN');assert.deepEqual(finding.validation_errors||[],[]);assert.deepEqual(finding.concept_fit_validation_errors||[],[]);
  assert(finding.source_findings.some(f=>f.kind==='COMMUNICATION_FORM'&&f.value==='NEGOTIATING_POSITION'));assert(finding.source_findings.some(f=>f.kind==='COMPOSITION'&&f.value==='SELF_CONTAINED'));
  assert.deepEqual(prior_audit.issue_projection.candidate_issues.filter(i=>i.candidate_id===candidate.candidate_id),[{candidate_id:candidate.candidate_id,issue_codes:['CONCEPT_FIT_UNCERTAIN','NEGOTIATING_POSITION_NOT_PROPOSAL']}]);assert.deepEqual(prior_audit.issue_projection.dependency_issues.filter(i=>i.candidate_id===candidate.candidate_id),[]);
  const review=body.conditional_inquiry;keys(review,['classification','speaker','subject','condition_quotation','whole_quotation_retained']);assert.equal(review.classification,'CONDITIONAL_DILIGENCE_INQUIRY_NOT_CONFIRMED_OFFER');assert.equal(review.whole_quotation_retained,true);
  assert(Array.isArray(body.actors)&&body.actors.length>=2&&new Set(body.actors).size===body.actors.length);for(const actor of body.actors)assert(typeof actor==='string'&&actor.trim()&&evidence[0].quotation.includes(actor));assert(body.actors.includes(review.speaker));assert(typeof review.subject==='string'&&review.subject.trim());assert(typeof review.condition_quotation==='string'&&review.condition_quotation.trim()&&evidence[0].quotation.includes(review.condition_quotation));
  expected={negotiation_date:candidate.value.proposal_date,relative_time:null,actors:body.actors,position_owner:review.speaker,subject:review.subject,disclosed_position:evidence[0].quotation,conditions:[review.condition_quotation],related_event_references:[]};targetConcept='negotiation.event';
 }else if(body.operation==='RECLASSIFY_DISCUSSION'){
  assert.equal(candidate.concept_id,'bid.proposal');assert.equal(body.original_target_id,null);assert.equal(target_correction,null);
  assert.equal(candidate.value.bidder,null,'NEGOTIATION_REVIEW_UNKNOWN_OWNER_REQUIRED');
  assert(Array.isArray(body.actors)&&body.actors.length>=2&&new Set(body.actors).size===body.actors.length);
  for(const actor of body.actors)assert(evidence[0].quotation.includes(actor),'NEGOTIATION_REVIEW_ACTOR');
  expected={negotiation_date:candidate.value.proposal_date,relative_time:null,actors:body.actors,position_owner:null,
   subject:candidate.value.proposal_label,disclosed_position:evidence[0].quotation,conditions:[],related_event_references:[]};
  targetConcept='negotiation.event';
 }else if(body.operation==='WITHHOLD_REDUNDANT_SAME_QUOTE_LINK'){
  assert.equal(candidate.concept_id,'negotiation.event');assert.equal(target_correction,null);assert.deepEqual(body.actors,[]);
  const target=selected(body.original_target_id).candidate;assert.equal(target.concept_id,'bid.proposal');evidence.push(proof(target));
  assert.equal(target.evidence.evidence_span_id,candidate.evidence.evidence_span_id,'NEGOTIATION_REVIEW_NOT_REDUNDANT');
  const refs=candidate.value.related_event_references;assert.equal(refs.length,1,'NEGOTIATION_REVIEW_OTHER_LINKS');checkRef(refs[0],target);
  expected={...structuredClone(candidate.value),related_event_references:[]};
  referenceBinding={original_target_id:target.candidate_id,original_reference:structuredClone(refs[0]),treatment:'LINEAGE_ONLY_REDUNDANT_SAME_QUOTATION'};
 }else{
  assert(['REBIND_REVIEWED_NEGOTIATION','REBIND_NEGOTIATION_CHILD_TO_REVIEWED_NEGOTIATION','REBIND_CONTACT_CHILD_TO_REVIEWED_NEGOTIATION'].includes(body.operation));assert.equal(candidate.concept_id,contactChild?'contact.event':negotiationChild?'negotiation.event':'governance.decision');assert.deepEqual(body.actors,[]);
  assert(contactChild||body.operation!=='REBIND_CONTACT_CHILD_TO_REVIEWED_NEGOTIATION');
  if(checkedChild){
   assert(prior_audit&&target_selection,'NEGOTIATION_CHILD_CHECKED_INPUTS_REQUIRED');plain(prior_audit);seal(prior_audit,'candidate_source_audit_id','candidate-source-audit');
   assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
   assert.deepEqual(prior_audit.candidates.filter(c=>c.candidate_id===candidate.candidate_id),[candidate],'NEGOTIATION_CHILD_AUDITED_VALUE_CHANGED');
   const findings=prior_audit.field_support_assessments.filter(f=>f.candidate_id===candidate.candidate_id);assert.equal(findings.length,1);
   const f=findings[0];assert.equal(f.evidence_state,'SUPPORTED');assert.equal(f.concept_fit?.state,'SUPPORTED');assert.deepEqual(f.source_findings,[]);assert.deepEqual(f.validation_errors||[],[]);assert.deepEqual(f.concept_fit_validation_errors||[],[]);
   assert.deepEqual(prior_audit.issue_projection.candidate_issues.filter(i=>i.candidate_id===candidate.candidate_id),[],'NEGOTIATION_CHILD_SUBSTANTIVE_ISSUE');
   assert.deepEqual(prior_audit.issue_projection.dependency_issues.filter(i=>i.candidate_id===candidate.candidate_id),[{candidate_id:candidate.candidate_id,depends_on_candidate_id:body.original_target_id,issue_codes:['DEPENDENCY_SOURCE_AUDIT_ISSUE']}],'NEGOTIATION_CHILD_DEPENDENCY_CHANGED');
  }
  assert(target_correction&&['RECLASSIFY_DISCUSSION','WITHHOLD_REDUNDANT_SAME_QUOTE_LINK','RECLASSIFY_CONDITIONAL_INQUIRY'].includes(target_correction.source_review?.operation),'NEGOTIATION_REVIEW_LEAF_REQUIRED');
  const rebuilt=prepareSourceReviewedNegotiationReference({snapshot,review:target_correction.source_review,...(target_correction.prior_audit?{prior_audit:target_correction.prior_audit}:{})});assert.deepEqual(rebuilt,target_correction);
  assert.equal(rebuilt.target_concept_id,'negotiation.event');assert.deepEqual(rebuilt.proposed_value.related_event_references,[],'NEGOTIATION_REVIEW_TARGET_LINK_NOT_CLEAN');
  const old=selected(body.original_target_id,true).candidate;assert.equal(old.concept_id,'bid.proposal');evidence.push(proof(old));
  const target=selected(rebuilt.candidate_id,rebuilt.source_review.operation==='RECLASSIFY_DISCUSSION').candidate;proof(target);assert.equal(old.evidence.evidence_span_id,target.evidence.evidence_span_id,'NEGOTIATION_REVIEW_DIFFERENT_OCCURRENCE');
  let selectedTargetId=null;
  if(target_selection){
   const verified=require('./draft-correction-selection').verifyDraftCorrectionSelection({snapshot,selection:target_selection,expected_review_id:target_selection.source_review_id});
   assert.deepEqual(verified.correction,rebuilt);assert.equal(verified.records.length,1);
   selectedTargetId=contentId('draft-correction-record',{selection_id:verified.selection_id,selected_revision_id:verified.records[0].selected_revision_id});
  }
  let count=0;const refs=candidate.value.related_event_references.map(ref=>{
   if(ref.concept_id!=='bid.proposal'||ref.evidence_span_id!==old.evidence.evidence_span_id)return ref;
   checkRef(ref,old);count++;return selectedTargetId
    ?{kind:'CANDIDATE',concept_id:'negotiation.event',candidate_id:selectedTargetId,evidence_span_id:target.evidence.evidence_span_id}
    :{kind:'SOURCE_ANCHOR',concept_id:'negotiation.event',document_id:target.document_id,source_unit_id:target.source_unit_id,evidence_span_id:target.evidence.evidence_span_id};
  });assert.equal(count,1,'NEGOTIATION_REVIEW_REFERENCE_AMBIGUOUS');
  expected={...structuredClone(candidate.value),related_event_references:refs};
  referenceBinding={original_target_id:old.candidate_id,target_candidate_id:target.candidate_id,target_correction_id:rebuilt.correction_id,treatment:'EXACT_SOURCE_REVIEWED_SUCCESSOR_ONLY'};
 }
 assert.deepEqual(body.proposed_value,expected,'NEGOTIATION_REVIEW_SUBSTANTIVE_CHANGE');validateAggregateProcessValue(targetConcept,expected);
 if(body.operation!=='REBIND_REVIEWED_NEGOTIATION'&&!checkedChild)assert.equal(target_selection,null);
 const result={version:conditionalInquiry||contactChild?'source-reviewed-negotiation-reference-correction/3':target_selection?'source-reviewed-negotiation-reference-correction/2':'source-reviewed-negotiation-reference-correction/1',...(target_selection?{target_selection:structuredClone(target_selection)}:{}),base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,
  original_concept_id:candidate.concept_id,original_value:structuredClone(candidate.value),target_concept_id:targetConcept,target_profile:AGGREGATE_PROCESS_PROFILE,proposed_value:expected,
  evidence:[...new Map(evidence.map(e=>[e.evidence_span_id,e])).values()],source_review:structuredClone(review),target_correction:structuredClone(target_correction),reference_binding:referenceBinding,
  ...(checkedChild||conditionalInquiry?{prior_audit:structuredClone(prior_audit)}:{}),reference_treatment:'NO_CROSS_CONCEPT_ALIAS',new_proposal_price_point:false,application:false,human_acceptance:false,publication:false};
 return {...result,correction_id:contentId('source-reviewed-negotiation-reference-correction',result)};
}
function prepareExistingProposalReference({snapshot,review,source_bundle,prior_audit}){
 plain({snapshot,review,source_bundle,prior_audit});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');
 seal(prior_audit,'candidate_source_audit_id','candidate-source-audit');
 const body=seal(review,'review_id','negotiation-reference-source-review');
 keys(body,['version','analysis_snapshot_id','candidate_id','revision_id','operation','original_target_id','target_candidate_id','canonical_sha256','scope','direct_continuation','proposed_value','rationale','reviewer_kind','human_acceptance']);
 assert.equal(body.operation,'REBIND_EXISTING_PROPOSAL');assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(body.direct_continuation,true);
 assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const candidate=id=>{const rows=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(rows.length,1);return rows[0];};
 const child=candidate(body.candidate_id),old=candidate(body.original_target_id),target=candidate(body.target_candidate_id);
 assert.equal(child.concept_id,'negotiation.event');assert.equal(old.concept_id,'bid.proposal');assert.equal(target.concept_id,'bid.proposal');assert.notEqual(old.candidate_id,target.candidate_id);
 const current=c=>{const r=currentRevision(snapshot.revisions,c.candidate_id);assert(r);assert.equal(c.review_state,'PROPOSED');assert.equal(c.disposition,'resolved');assert.equal(r.review_state,'PROPOSED');assert.equal(r.disposition,'resolved');assert.deepEqual(r.proposed_value,c.value);return r;};
 const revision=current(child),targetRevision=current(target);assert.equal(revision.revision_id,body.revision_id);
 assert.equal(old.review_state,'PROPOSED');assert.equal(old.value.consideration,null);assert(typeof target.value.consideration==='string'&&target.value.consideration.trim());
 for(const field of ['bidder','target','proposal_date']){assert(typeof target.value[field]==='string'&&target.value[field].trim());assert.equal(target.value[field],old.value[field],'EXISTING_PROPOSAL_IDENTITY_CHANGED');}
 assert.equal(child.value.negotiation_date,target.value.proposal_date);assert.equal(child.value.position_owner,target.value.bidder);
 assert(child.value.actors.every(actor=>[target.value.bidder,target.value.target].includes(actor)),'EXISTING_PROPOSAL_PARTY_CHANGED');
 for(const c of [child,target]){
  const originals=prior_audit.candidates.filter(r=>r.candidate_id===c.candidate_id);assert.equal(originals.length,1);assert.deepEqual(originals[0],c);
  const findings=prior_audit.field_support_assessments.filter(r=>r.candidate_id===c.candidate_id);assert.equal(findings.length,1);
  const f=findings[0];assert.equal(f.evidence_state,'SUPPORTED');assert.equal(f.concept_fit?.state,'SUPPORTED');assert.deepEqual(f.validation_errors||[],[]);assert.deepEqual(f.concept_fit_validation_errors||[],[]);
 }
 assert.equal(child.value.related_event_references.length,1);checkRef(child.value.related_event_references[0],old);
 const document=source_bundle.package_document,docs=snapshot.documents.filter(d=>d.document_id===document.document_id);assert.equal(docs.length,1);
 const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex'),bytes=Buffer.from(document.canonical_utf8_base64,'base64');
 assert.equal(bytes.toString('base64'),document.canonical_utf8_base64);assert.equal(bytes.length,document.canonical_byte_length);assert.equal(hash(bytes),document.canonical_sha256);assert.equal(document.canonical_sha256,docs[0].canonical_sha256);assert.equal(body.canonical_sha256,document.canonical_sha256);
 for(const c of [child,old,target])assert.equal(c.document_id,document.document_id);
 const units=[old,child].map(c=>snapshot.source_units.find(u=>u.source_unit_id===c.source_unit_id));assert(units.every(Boolean));
 assert(units[0].start_byte<units[1].start_byte);assert.equal(target.source_unit_id,child.source_unit_id);
 const scopeUnits=snapshot.source_units.filter(u=>u.document_id===document.document_id&&u.start_byte>=units[0].start_byte&&u.end_byte<=units[1].end_byte).sort((a,b)=>a.start_byte-b.start_byte);
 keys(body.scope,['source_unit_ids','start_byte','end_byte','text']);assert.equal(body.scope.start_byte,units[0].start_byte);assert.equal(body.scope.end_byte,units[1].end_byte);assert.deepEqual(body.scope.source_unit_ids,scopeUnits.map(u=>u.source_unit_id));assert.equal(body.scope.text,bytes.subarray(body.scope.start_byte,body.scope.end_byte).toString());
 const section=source_bundle.ordered_section,manifest=snapshot.section_manifest;
 assert(section&&manifest,'EXISTING_PROPOSAL_BACKGROUND_REQUIRED');seal(manifest,'section_manifest_id','ordered-section-manifest');
 assert.equal(section.collection_version??null,null);assert(section.section_id.startsWith('background-section:'));
 for(const key of ['section_id','document_id','start_byte','end_byte'])assert.deepEqual(section[key],manifest[key],'EXISTING_PROPOSAL_BACKGROUND_CHANGED');
 assert(body.scope.start_byte>=section.start_byte&&body.scope.end_byte<=section.end_byte&&body.scope.source_unit_ids.every(id=>section.source_unit_ids.includes(id)),'EXISTING_PROPOSAL_OUTSIDE_BACKGROUND');
 for(const u of scopeUnits){assert.equal(bytes.subarray(u.start_byte,u.end_byte).toString(),u.text);assert.equal(hash(Buffer.from(u.text)),u.text_sha256);}
 const evidence=[child,old,target].map(c=>{const u=scopeUnits.find(u=>u.source_unit_id===c.source_unit_id);assert(u);const e=verifyQuotation(u,c.evidence.quotation);assert.equal(e.verification_state,'EXACT_UNIQUE_MATCH');assert.deepEqual(e,c.evidence);return e;});
 assert(target.evidence.end_byte<=child.evidence.start_byte,'EXISTING_PROPOSAL_NOT_CONTINUATION');
 const competing=snapshot.candidates.filter(c=>c.concept_id==='bid.proposal'&&c.document_id===document.document_id&&c.evidence.start_byte>=target.evidence.start_byte&&c.evidence.start_byte<child.evidence.end_byte);
 assert.deepEqual(competing.map(c=>c.candidate_id),[target.candidate_id],'EXISTING_PROPOSAL_COMPETING_OFFER');
 const expected={...structuredClone(child.value),related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:target.candidate_id,evidence_span_id:target.evidence.evidence_span_id}]};
 assert.deepEqual(body.proposed_value,expected,'EXISTING_PROPOSAL_TERM_CHANGED');validateAggregateProcessValue('negotiation.event',expected);
 const result={version:'source-reviewed-existing-proposal-reference/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:child.candidate_id,prior_revision_id:revision.revision_id,original_concept_id:child.concept_id,original_value:structuredClone(child.value),target_concept_id:child.concept_id,target_profile:AGGREGATE_PROCESS_PROFILE,proposed_value:expected,evidence,source_review:structuredClone(review),source_bundle:structuredClone(source_bundle),prior_audit:structuredClone(prior_audit),existing_target:{candidate_id:target.candidate_id,revision_id:targetRevision.revision_id,value:structuredClone(target.value)},original_target_remains_held:true,new_proposal_price_point:false,reference_treatment:'EXACT_EXISTING_SELECTED_PROPOSAL_NO_ALIAS',application:false,human_acceptance:false,publication:false};
 return {...result,correction_id:contentId('source-reviewed-existing-proposal-reference',result)};
}
function checkRef(ref,target){
 assert.equal(ref.concept_id,target.concept_id);assert.equal(ref.evidence_span_id,target.evidence.evidence_span_id);
 if(ref.kind==='CANDIDATE')assert.equal(ref.candidate_id,target.candidate_id);
 else{assert.equal(ref.kind,'SOURCE_ANCHOR');assert.equal(ref.document_id,target.document_id);assert.equal(ref.source_unit_id,target.source_unit_id);}
}
function prepareNegotiationContinuation({snapshot,review,source_bundle,prior_audit}){
 plain({snapshot,review,source_bundle,prior_audit});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');seal(prior_audit,'candidate_source_audit_id','candidate-source-audit');
 const body=seal(review,'review_id','negotiation-continuation-source-review');
 keys(body,['version','analysis_snapshot_id','candidate_id','revision_id','canonical_sha256','scope','citations','following_context','continuation_boundary','added_conditions','proposed_value','direct_continuation','rationale','reviewer_kind','human_acceptance']);
 assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert.equal(body.direct_continuation,true);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const rows=snapshot.candidates.filter(c=>c.candidate_id===body.candidate_id);assert.equal(rows.length,1);const candidate=rows[0];
 assert.equal(candidate.concept_id,'negotiation.event');assert.equal(candidate.review_state,'PROPOSED');assert.equal(candidate.disposition,'resolved');
 const revision=currentRevision(snapshot.revisions,candidate.candidate_id);assert(revision&&revision.revision_id===body.revision_id,'NEGOTIATION_CONTINUATION_STALE');assert.equal(revision.review_state,'PROPOSED');assert.equal(revision.disposition,'resolved');assert.deepEqual(revision.proposed_value,candidate.value);
 assert.deepEqual(prior_audit.candidates.filter(c=>c.candidate_id===candidate.candidate_id),[candidate]);
 const findings=prior_audit.field_support_assessments.filter(f=>f.candidate_id===candidate.candidate_id);assert.equal(findings.length,1);assert.equal(findings[0].concept_fit?.state,'SUPPORTED');assert.deepEqual(findings[0].concept_fit_validation_errors||[],[]);
 const finding=findings[0];assert.equal(finding.evidence_state,'PARTIAL');assert.deepEqual(finding.source_findings,[],'NEGOTIATION_CONTINUATION_OTHER_SOURCE_ISSUE');assert.deepEqual(finding.validation_errors,[]);
 const pointers=require('../storylines/phase1c-candidate-source-audit').candidateSourceAuditValuePointers(candidate.value);
 assert.deepEqual(finding.field_support.map(f=>f.json_pointer).sort(),[...pointers].sort(),'NEGOTIATION_CONTINUATION_FIELD_INVENTORY');
 for(const field of finding.field_support){
  if(field.json_pointer==='/disclosed_position'){assert.equal(field.origin,'UNSUPPORTED');assert.deepEqual(field.evidence_span_ids,[]);}
  else{assert(['CANDIDATE_QUOTATION','SAME_UNIT_CONTEXT','OTHER_UNIT_CONTEXT','MULTI_UNIT_COMPOSITION'].includes(field.origin),'NEGOTIATION_CONTINUATION_UNRELATED_FIELD_UNSUPPORTED');assert(field.evidence_span_ids.length>0);}
 }
 assert.deepEqual(prior_audit.issue_projection.dependency_issues.filter(i=>i.candidate_id===candidate.candidate_id),[],'NEGOTIATION_CONTINUATION_DEPENDENCY_ISSUE');
 const issues=prior_audit.issue_projection.candidate_issues.filter(i=>i.candidate_id===candidate.candidate_id);assert.equal(issues.length,1);assert.deepEqual([...issues[0].issue_codes].sort(),['FIELD_SUPPORT_INCOMPLETE','SOURCE_AUDIT_PROPOSAL_INVALID'],'NEGOTIATION_CONTINUATION_UNRELATED_ISSUE');
 const doc=source_bundle.package_document,bytes=Buffer.from(doc.canonical_utf8_base64,'base64'),hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
 assert.equal(bytes.toString('base64'),doc.canonical_utf8_base64);assert.equal(bytes.length,doc.canonical_byte_length);assert.equal(hash(bytes),doc.canonical_sha256);assert.equal(doc.document_id,candidate.document_id);
 const documents=snapshot.documents.filter(d=>d.document_id===doc.document_id);assert.equal(documents.length,1);assert.equal(doc.canonical_sha256,documents[0].canonical_sha256);assert.equal(body.canonical_sha256,doc.canonical_sha256);
 const section=source_bundle.ordered_section,manifest=snapshot.section_manifest;seal(manifest,'section_manifest_id','ordered-section-manifest');assert(section.section_id.startsWith('background-section:'));
 for(const key of ['section_id','document_id','start_byte','end_byte'])assert.deepEqual(section[key],manifest[key],'NEGOTIATION_CONTINUATION_BACKGROUND');
 keys(body.scope,['source_unit_ids','start_byte','end_byte','text']);assert(body.scope.start_byte>=section.start_byte&&body.scope.end_byte<=section.end_byte&&body.scope.end_byte>body.scope.start_byte);
 const units=snapshot.source_units.filter(u=>u.document_id===doc.document_id&&u.start_byte>=body.scope.start_byte&&u.end_byte<=body.scope.end_byte).sort((a,b)=>a.start_byte-b.start_byte);
 assert(units.length>=2);assert.equal(units[0].start_byte,body.scope.start_byte);assert.equal(units.at(-1).end_byte,body.scope.end_byte);assert.deepEqual(body.scope.source_unit_ids,units.map(u=>u.source_unit_id));assert(body.scope.source_unit_ids.every(id=>section.source_unit_ids.includes(id)));assert.equal(body.scope.text,bytes.subarray(body.scope.start_byte,body.scope.end_byte).toString());
 for(const u of units){assert.equal(u.text,bytes.subarray(u.start_byte,u.end_byte).toString());assert.equal(hash(Buffer.from(u.text)),u.text_sha256);}
 assert.equal(body.citations.length,2,'NEGOTIATION_CONTINUATION_TWO_PARTS');
 const evidence=body.citations.map(c=>{keys(c,['source_unit_id','quotation']);const u=units.find(u=>u.source_unit_id===c.source_unit_id);assert(u);const e=verifyQuotation(u,c.quotation);assert.equal(e.verification_state,'EXACT_UNIQUE_MATCH');return e;});
 assert.deepEqual(evidence[0],candidate.evidence,'NEGOTIATION_CONTINUATION_ORIGINAL_CHANGED');
 const first=units.findIndex(u=>u.source_unit_id===evidence[0].source_unit_id),second=units.findIndex(u=>u.source_unit_id===evidence[1].source_unit_id);assert.equal(second,first+1,'NEGOTIATION_CONTINUATION_GAP');
 assert.equal(evidence[0].end_byte,units[first].end_byte,'NEGOTIATION_CONTINUATION_NOT_TRUNCATED');assert.equal(evidence[1].start_byte,units[second].start_byte);
 assert.equal(body.following_context,bytes.subarray(evidence[1].end_byte,units[second].end_byte).toString(),'NEGOTIATION_CONTINUATION_CONTEXT_CHANGED');
 assert.equal(body.continuation_boundary,body.following_context.trim()?'INDEPENDENTLY_REVIEWED_NEW_REPORTED_EVENT':'SOURCE_UNIT_END');assert(evidence[1].quotation.endsWith('.'),'NEGOTIATION_CONTINUATION_INCOMPLETE_SENTENCE');
 assert(!snapshot.candidates.some(c=>c.concept_id==='bid.proposal'&&c.document_id===candidate.document_id&&c.evidence.start_byte>=evidence[0].start_byte&&c.evidence.start_byte<evidence[1].end_byte),'NEGOTIATION_CONTINUATION_COMPETING_PROPOSAL');
 assert(Array.isArray(body.added_conditions)&&body.added_conditions.length>0&&new Set(body.added_conditions).size===body.added_conditions.length);
 for(const condition of body.added_conditions){assert(typeof condition==='string'&&condition.trim());assert(evidence[1].quotation.includes(condition));assert(!candidate.value.conditions.includes(condition));}
 const expected={...structuredClone(candidate.value),disclosed_position:evidence.map(e=>e.quotation).join(' '),conditions:[...candidate.value.conditions,...body.added_conditions]};assert.deepEqual(body.proposed_value,expected,'NEGOTIATION_CONTINUATION_OTHER_FIELD_CHANGED');validateAggregateProcessValue('negotiation.event',expected);
 assert.equal(expected.related_event_references.length,1);assert.equal(expected.related_event_references[0].concept_id,'bid.proposal');
 const result={version:'source-reviewed-negotiation-continuation/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,original_concept_id:candidate.concept_id,original_value:structuredClone(candidate.value),target_concept_id:candidate.concept_id,target_profile:AGGREGATE_PROCESS_PROFILE,proposed_value:expected,evidence,source_review:structuredClone(review),source_bundle:structuredClone(source_bundle),prior_audit:structuredClone(prior_audit),reference_treatment:'UNCHANGED_EXISTING_PROPOSAL_REFERENCE',new_proposal_price_point:false,application:false,human_acceptance:false,publication:false};
 return {...result,correction_id:contentId('source-reviewed-negotiation-continuation',result)};
}
function verifyNegotiationReferenceApplication({correction,selections,fact_account,resolve}){
 if(correction.version==='source-reviewed-negotiation-continuation/1'){
  assert.deepEqual(correction.proposed_value.related_event_references,correction.original_value.related_event_references);
  const target=resolve(correction.proposed_value.related_event_references[0],'bid.proposal');assert.equal(target.state,'RESOLVED','NEGOTIATION_CONTINUATION_TARGET_UNRESOLVED');
  const rows=fact_account.records.filter(r=>r.record_ref.record_id===target.record_ref.record_id);assert.equal(rows.length,1);assert.deepEqual(rows[0].record_ref,target.record_ref);return;
 }
 if(correction.version==='source-reviewed-existing-proposal-reference/1'){
  const oldId=correction.source_review.original_target_id,old=fact_account.records.find(r=>r.record_ref.record_id===oldId);
  assert(old&&['UNRESOLVED','CONFLICTING'].includes(old.checks.model.state),'EXISTING_PROPOSAL_ORIGINAL_HOLD_REQUIRED');
  assert.deepEqual(old.record.value,correction.prior_audit.candidates.find(c=>c.candidate_id===oldId).value,'EXISTING_PROPOSAL_ORIGINAL_CHANGED');
  const expected=correction.existing_target,target=fact_account.records.find(r=>r.record_ref.record_id===expected.candidate_id);
  assert(target,'EXISTING_PROPOSAL_TARGET_NOT_SELECTED');assert.equal(target.record_ref.selected_revision_id,expected.revision_id);assert.deepEqual(target.record.value,expected.value);
  const resolved=resolve(correction.proposed_value.related_event_references[0],'bid.proposal');assert.equal(resolved.state,'RESOLVED','EXISTING_PROPOSAL_TARGET_UNRESOLVED');assert.deepEqual(resolved.record_ref,target.record_ref);
  assert(!selections.some(s=>s.records.some(r=>r.original_record_ref.record_id===oldId||r.original_record_ref.record_id===expected.candidate_id)),'EXISTING_PROPOSAL_PARENT_REPLACEMENT_FORBIDDEN');
  return;
 }
 if(!['REBIND_REVIEWED_NEGOTIATION','REBIND_NEGOTIATION_CHILD_TO_REVIEWED_NEGOTIATION','REBIND_CONTACT_CHILD_TO_REVIEWED_NEGOTIATION'].includes(correction.source_review.operation))return;
 const targets=selections.filter(s=>s.correction.correction_id===correction.target_correction.correction_id);
 assert.equal(targets.length,1,'NEGOTIATION_REVIEW_TARGET_SELECTION_MISSING');
 if(correction.target_selection)assert.deepEqual(targets[0],correction.target_selection,'NEGOTIATION_REVIEW_SELECTION_CHANGED');
 const rows=fact_account.records.filter(r=>r.draft_correction_lineage?.selection_id===targets[0].selection_id);
 assert.equal(rows.length,1,'NEGOTIATION_REVIEW_TARGET_RECORD_AMBIGUOUS');
 const target=rows[0];assert.equal(target.record_ref.concept_id,'negotiation.event');
 assert.deepEqual(target.record.value,correction.target_correction.proposed_value);assert.deepEqual(target.record.value.related_event_references,[]);
 const refs=correction.proposed_value.related_event_references.filter(r=>r.concept_id==='negotiation.event'&&r.evidence_span_id===correction.target_correction.evidence[0].evidence_span_id);
 assert.equal(refs.length,1);const resolved=resolve(refs[0],'negotiation.event');assert.equal(resolved.state,'RESOLVED','NEGOTIATION_REVIEW_TARGET_UNRESOLVED:'+resolved.reason);
 assert.deepEqual(resolved.record_ref,target.record_ref,'NEGOTIATION_REVIEW_WRONG_SUCCESSOR');
}
module.exports={prepareSourceReviewedNegotiationReference,verifyNegotiationReferenceApplication};
