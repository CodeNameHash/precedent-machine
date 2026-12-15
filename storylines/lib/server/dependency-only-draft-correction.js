'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {projectCandidateSourceAuditIssues,validateCandidateSourceAuditOutput}=require('../storylines/phase1c-candidate-source-audit');
const {modelRequestDigest}=require('../storylines/phase1a-model-provider');
const {originalFactIssues}=require('./combined-source-audit-holds');
const {assertRepairPlainData}=require('../storylines/extraction-response-repair');
function seal(kind,value,key){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'DEPENDENCY_CORRECTION_IDENTITY');}
function references(value){
 if(!value||typeof value!=='object')return [];
 if(['CANDIDATE','SOURCE_ANCHOR'].includes(value.kind))return [value];
 return Object.values(value).flatMap(references);
}
function prepareDependencyOnlyDraftCorrection({snapshot,prior_audit,original_model_run,candidate_id,revision_id,dependency_selections,source_review_ids}){
 assertRepairPlainData({snapshot,prior_audit,original_model_run,candidate_id,revision_id,dependency_selections,source_review_ids});
 seal('analysis-snapshot',snapshot,'analysis_snapshot_id');seal('candidate-source-audit',prior_audit,'candidate_source_audit_id');
 assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(prior_audit.base_analysis_snapshot_digest,contentId('candidate-source-audit-base-snapshot',snapshot));
 assert.deepEqual(prior_audit.issue_projection,projectCandidateSourceAuditIssues(prior_audit),'DEPENDENCY_CORRECTION_PROJECTION');
 const candidate=snapshot.candidates.find(c=>c.candidate_id===candidate_id),revision=currentRevision(snapshot.revisions,candidate_id);
 assert(candidate&&revision);assert.equal(revision.revision_id,revision_id);
 assert.equal(candidate.review_state,'PROPOSED');assert.equal(revision.review_state,'PROPOSED');
 assert.equal(candidate.disposition,'resolved');assert.equal(revision.disposition,'resolved');
 assert.deepEqual(candidate.value,revision.proposed_value);assert.deepEqual(prior_audit.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const findings=prior_audit.field_support_assessments.filter(f=>f.candidate_id===candidate_id);assert.equal(findings.length,1);
 const finding=findings[0];assert.equal(finding.evidence_state,'SUPPORTED');assert.equal(finding.concept_fit?.state,'SUPPORTED');
 seal('candidate-source-audit-model-run',original_model_run,'model_run_id');assert.equal(original_model_run.status,'COMPLETED');
 assert.equal(original_model_run.request_digest,modelRequestDigest(original_model_run.request));
 assert.equal(original_model_run.response_digest,contentId('model-response',original_model_run.raw_response));
 const {purpose,source_audit_profile,prompt,base_analysis_snapshot_id,base_analysis_snapshot_digest,target_scope,request_digest,...batch}=original_model_run.request;
 assert.equal(base_analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(base_analysis_snapshot_digest,prior_audit.base_analysis_snapshot_digest);
 assert.equal(batch.audit_batch_id,original_model_run.audit_batch_id);assert(prior_audit.batch_ids.includes(batch.audit_batch_id));
 assert.deepEqual(batch.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const raw=validateCandidateSourceAuditOutput({batch,output:original_model_run.raw_response.output});
 assert.deepEqual(raw.findings.find(f=>f.candidate_id===candidate_id),finding,'DEPENDENCY_CORRECTION_RAW_FINDING');
 assert.deepEqual(finding.validation_errors,[]);assert.deepEqual(finding.concept_fit_validation_errors,[]);
 const issues=originalFactIssues(prior_audit.issue_projection);
 assert.deepEqual(issues.direct.get(candidate_id)||[],[],'DEPENDENCY_CORRECTION_DIRECT_ISSUE');
 const dependencies=[...new Set(issues.dependencies.filter(e=>e.candidate_id===candidate_id).map(e=>e.depends_on_candidate_id))].sort();
 assert(dependencies.length>0,'DEPENDENCY_CORRECTION_NO_DEPENDENCY');
 assert(Array.isArray(dependency_selections)&&dependency_selections.length===source_review_ids.length);
 const verified=dependency_selections.map((selection,index)=>{
  assert.notEqual(selection.correction?.version,'dependency-only-draft-correction/1','DEPENDENCY_CORRECTION_NESTED');
  return require('./draft-correction-selection').verifyDraftCorrectionSelection({snapshot,selection,expected_review_id:source_review_ids[index]});
 });
 const selected=verified.flatMap(s=>s.records.map(record=>({record,selection_id:s.selection_id})));
 assert.equal(selected.length,dependencies.length,'DEPENDENCY_CORRECTION_EXACT_DEPENDENCIES');
 const bindings=dependencies.map(id=>{
  const matches=selected.filter(s=>s.record.original_record_ref.record_id===id);assert.equal(matches.length,1,'DEPENDENCY_CORRECTION_MISSING_SUCCESSOR');
  const {record,selection_id}=matches[0],original=snapshot.candidates.find(c=>c.candidate_id===id);assert(original);
  assert.equal(record.concept_id,original.concept_id,'DEPENDENCY_CORRECTION_CONCEPT_CHANGED');
  assert.equal(record.original_record_ref.concept_id,original.concept_id);assert(!record.addition);
  const refs=references(candidate.value).filter(ref=>ref.concept_id===original.concept_id&&ref.evidence_span_id===original.evidence.evidence_span_id
   &&(ref.kind==='SOURCE_ANCHOR'||ref.candidate_id===id));
  assert(refs.length>0,'DEPENDENCY_CORRECTION_TYPED_REFERENCE_REQUIRED');
  return {candidate_id:id,selection_id,selected_revision_id:record.selected_revision_id,references:structuredClone(refs)};
 });
 const ids=new Set([...finding.field_support.flatMap(r=>r.evidence_span_ids),...finding.concept_fit.evidence_span_ids]);
 for(const id of ids)assert(id===candidate.evidence.evidence_span_id||prior_audit.evidence_spans.some(e=>e.evidence_span_id===id),'DEPENDENCY_CORRECTION_MISSING_EVIDENCE');
 const evidence=[];
 for(const old of [candidate.evidence,...prior_audit.evidence_spans.filter(e=>ids.has(e.evidence_span_id))]){
  const unit=snapshot.source_units.find(s=>s.source_unit_id===old.source_unit_id);assert(unit&&unit.document_id===candidate.document_id);
  const span=verifyQuotation(unit,old.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');
  for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(span[key],old[key]);
  if(!evidence.some(e=>e.evidence_span_id===span.evidence_span_id))evidence.push(span);
 }
 const body={version:'dependency-only-draft-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id,prior_revision_id:revision_id,
  original_value:structuredClone(candidate.value),proposed_value:structuredClone(candidate.value),prior_audit:structuredClone(prior_audit),original_model_run:structuredClone(original_model_run),
  dependency_selections:structuredClone(dependency_selections),source_review_ids:[...source_review_ids],bindings,evidence,
  state:'SOURCE_REVIEW_REQUIRED',provider_calls:0,application:false,human_acceptance:false,publication:false};
 return {correction_id:contentId('dependency-only-draft-correction',body),...body};
}
function verifyDependencyCorrectionApplication({correction,selections,fact_account,resolve}){
 for(const binding of correction.bindings){
  const selection=selections.find(s=>s.selection_id===binding.selection_id);assert(selection,'DEPENDENCY_CORRECTION_PACKAGE_MISSING');
  const target=fact_account.records.filter(r=>r.draft_correction_lineage?.selection_id===binding.selection_id
   &&r.record_ref.selected_revision_id===binding.selected_revision_id);assert.equal(target.length,1);
  for(const ref of binding.references){const result=resolve(ref,ref.concept_id);
   assert.equal(result.state,'RESOLVED','DEPENDENCY_CORRECTION_REFERENCE_UNRESOLVED');assert.deepEqual(result.record_ref,target[0].record_ref);}
 }
}
module.exports={prepareDependencyOnlyDraftCorrection,verifyDependencyCorrectionApplication};
