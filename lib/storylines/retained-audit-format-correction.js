'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');
const {verifyQuotation}=require('./phase1a-analysis');
const {currentRevision}=require('./revision-lineage');
const {assertRepairPlainData}=require('./extraction-response-repair');
const {deriveNullFieldAuditRows,deriveEmptyArrayAuditRows}=require('./source-audit-null-field-derivation');
const {deriveReviewedEmptyArrayAuditRow}=require('./reviewed-empty-array-audit-row');
const {projectCandidateSourceAuditIssues}=require('./phase1c-candidate-source-audit');
function seal(kind,value,key){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'RETAINED_AUDIT_IDENTITY');}
function prepareCorrection({snapshot,prior_audit,model_run,candidate_id,revision_id},emptyArrays,reviewedContext=null){
 assertRepairPlainData({snapshot,prior_audit,model_run,candidate_id,revision_id});
 seal('analysis-snapshot',snapshot,'analysis_snapshot_id');seal('candidate-source-audit',prior_audit,'candidate_source_audit_id');
 seal('candidate-source-audit-model-run',model_run,'model_run_id');
 assert.equal(model_run.status,'COMPLETED');assert.equal(model_run.request_digest,modelRequestDigest(model_run.request));
 assert.equal(model_run.response_digest,contentId('model-response',model_run.raw_response));
 assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(model_run.request.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(model_run.request.base_analysis_snapshot_digest,prior_audit.base_analysis_snapshot_digest);
 assert(prior_audit.batch_ids.includes(model_run.audit_batch_id));
 const candidate=snapshot.candidates.find(c=>c.candidate_id===candidate_id);assert(candidate);
 assert.notEqual(candidate.concept_id,'bid.proposal','RETAINED_AUDIT_BID_REQUIRES_COMPOSITION_REVIEW');
 assert.deepEqual(prior_audit.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const revision=currentRevision(snapshot.revisions,candidate_id);assert.equal(revision?.revision_id,revision_id);
 assert.deepEqual(revision.proposed_value,candidate.value);assert.equal(revision.review_state,'PROPOSED');
 const {purpose,source_audit_profile,prompt,base_analysis_snapshot_id,base_analysis_snapshot_digest,target_scope,request_digest,...batch}=model_run.request;
 assert.equal(batch.audit_batch_id,model_run.audit_batch_id);
 assert.deepEqual(batch.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const originalOutput=model_run.raw_response.output;
 const hasNull=originalOutput.findings.some(f=>{const c=batch.candidates.find(c=>c.candidate_id===f.candidate_id);
  return f.field_support.some(r=>/^\/[a-z_]+$/.test(r.json_pointer)&&Object.hasOwn(c.value,r.json_pointer.slice(1))&&c.value[r.json_pointer.slice(1)]===null);});
 const preceding=!reviewedContext&&emptyArrays&&hasNull?deriveNullFieldAuditRows({batch,output:originalOutput}):null;
 let derivation;
 if(reviewedContext){
  assert.equal(reviewedContext.currentRecord.record_ref.selected_revision_id,revision_id);
  derivation=deriveReviewedEmptyArrayAuditRow({...reviewedContext,modelRecord:model_run,
   sourceUnits:batch.source_units,candidateId:candidate_id});
 }else{
  derivation=emptyArrays?deriveEmptyArrayAuditRows({batch,output:preceding?.output||originalOutput}):deriveNullFieldAuditRows({batch,output:originalOutput});
  assert([...derivation.changes,...(preceding?.changes||[])].some(c=>c.candidate_id===candidate_id),'RETAINED_AUDIT_TARGET_UNCHANGED');
 }
 const finding=derivation.validation.findings.find(f=>f.candidate_id===candidate_id);
 assert.equal(finding?.evidence_state,'SUPPORTED');assert.equal(finding.concept_fit?.state,'SUPPORTED');
 assert.deepEqual(finding.validation_errors,[]);assert.deepEqual(finding.concept_fit_validation_errors,[]);
 const priorFinding=prior_audit.field_support_assessments.find(f=>f.candidate_id===candidate_id);
 assert.deepEqual(priorFinding,(preceding||derivation).original_validation.findings.find(f=>f.candidate_id===candidate_id));
 const priorIssue=prior_audit.issue_projection.candidate_issues.find(r=>r.candidate_id===candidate_id);
 assert(priorIssue?.issue_codes.length);assert(priorIssue.issue_codes.every(c=>['FIELD_SUPPORT_INCOMPLETE','SOURCE_AUDIT_FINDING_INVALID'].includes(c)),
  'RETAINED_AUDIT_OTHER_ISSUES');
 const proposals=derivation.validation.audit_proposals.filter(p=>p.candidate_id===candidate_id);
 const projected=projectCandidateSourceAuditIssues({schema:batch.contract_version,candidates:[candidate],field_support_assessments:[finding],audit_proposals:proposals});
 assert.deepEqual(projected.candidate_issues,[],'RETAINED_AUDIT_REMAINING_ISSUES');
 const ids=new Set([...finding.field_support.flatMap(r=>r.evidence_span_ids),...finding.concept_fit.evidence_span_ids]);
 const selected=[candidate.evidence,...derivation.validation.evidence_spans.filter(e=>ids.has(e.evidence_span_id))];
 const evidence=[];
 for(const old of selected){
  const unit=snapshot.source_units.find(s=>s.source_unit_id===old.source_unit_id);assert(unit&&unit.document_id===candidate.document_id);
  const span=verifyQuotation(unit,old.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');
  for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(span[key],old[key]);
  if(!evidence.some(e=>e.evidence_span_id===span.evidence_span_id))evidence.push(span);
 }
 const body={version:reviewedContext?'retained-audit-reviewed-cited-empty-field-correction/1':emptyArrays?'retained-audit-empty-field-correction/1':'retained-audit-format-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
  candidate_id,prior_revision_id:revision_id,original_value:structuredClone(candidate.value),proposed_value:structuredClone(candidate.value),
  prior_audit:structuredClone(prior_audit),original_model_run:structuredClone(model_run),original_model_run_id:model_run.model_run_id,
  request_digest:model_run.request_digest,response_digest:model_run.response_digest,derivation,evidence,
  ...(emptyArrays?{preceding_null_derivation:preceding}:{}),
  state:'SOURCE_REVIEW_REQUIRED',provider_calls:0,application:false,human_acceptance:false,publication:false};
 return{correction_id:contentId('retained-audit-format-correction',body),...body};
}
function prepareRetainedAuditFormatCorrection(input){return prepareCorrection(input,false);}
function prepareRetainedEmptyFieldAuditCorrection(input){return prepareCorrection(input,true);}
function prepareRetainedReviewedEmptyFieldAuditCorrection(input){
 const {reviewed_context,...rest}=input;assert(reviewed_context,'RETAINED_AUDIT_REVIEW_REQUIRED');
 return prepareCorrection(rest,false,reviewed_context);
}
module.exports={prepareRetainedAuditFormatCorrection,prepareRetainedEmptyFieldAuditCorrection,prepareRetainedReviewedEmptyFieldAuditCorrection};
