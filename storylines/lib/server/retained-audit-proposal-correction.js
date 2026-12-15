'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {modelRequestDigest}=require('../storylines/phase1a-model-provider');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {assertRepairPlainData}=require('../storylines/extraction-response-repair');
const {deriveRetainedAuditProposal}=require('../storylines/retained-audit-proposal-derivation');
const {proposedRevisionBase}=require('./proposed-revision-correction');
function seal(kind,value,key){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body));}
function prepareRetainedAuditProposalCorrection({snapshot,prior_audit,model_run,candidate_id,revision_id}){
 assertRepairPlainData({snapshot,prior_audit,model_run,candidate_id,revision_id});
 const {candidate}=proposedRevisionBase(snapshot,candidate_id,revision_id);
 assert.notEqual(candidate.concept_id,'bid.proposal','RETAINED_PROPOSAL_BID_REQUIRES_COMPOSITION_REVIEW');
 seal('candidate-source-audit',prior_audit,'candidate_source_audit_id');
 seal('candidate-source-audit-model-run',model_run,'model_run_id');
 assert.equal(model_run.status,'COMPLETED');assert.equal(model_run.request_digest,modelRequestDigest(model_run.request));
 assert.equal(model_run.response_digest,contentId('model-response',model_run.raw_response));
 assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(model_run.request.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(model_run.request.base_analysis_snapshot_digest,prior_audit.base_analysis_snapshot_digest);
 assert(prior_audit.batch_ids.includes(model_run.audit_batch_id));
 assert.deepEqual(prior_audit.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const {purpose,source_audit_profile,prompt,base_analysis_snapshot_id,base_analysis_snapshot_digest,target_scope,request_digest,...batch}=model_run.request;
 assert.equal(batch.audit_batch_id,model_run.audit_batch_id);
 assert.deepEqual(batch.candidates.find(c=>c.candidate_id===candidate_id),candidate);
 const derivation=deriveRetainedAuditProposal({batch,output:model_run.raw_response.output,candidate_id});
 const oldProposal=derivation.original_validation.audit_proposals.find(p=>p.candidate_id===candidate_id);
 assert.deepEqual(prior_audit.audit_proposals.find(p=>p.candidate_id===candidate_id),oldProposal);
 assert.deepEqual(oldProposal.validation_errors,['FIELD_SUPPORT_INVALID']);
 const finding=prior_audit.field_support_assessments.find(f=>f.candidate_id===candidate_id);
 assert.deepEqual(finding,derivation.original_validation.findings.find(f=>f.candidate_id===candidate_id));
 assert.equal(finding.concept_fit.state,'SUPPORTED');assert.deepEqual(finding.concept_fit_validation_errors,[]);
 assert.deepEqual(finding.source_findings,[],'RETAINED_PROPOSAL_OTHER_SOURCE_ISSUE');
 const issues=prior_audit.issue_projection.candidate_issues.find(c=>c.candidate_id===candidate_id);
 assert(issues?.issue_codes.length);assert(issues.issue_codes.every(c=>['FIELD_SUPPORT_INCOMPLETE','SOURCE_AUDIT_FINDING_INVALID','SOURCE_AUDIT_PROPOSAL_INVALID'].includes(c)));
 const proposal=derivation.validation.audit_proposals.find(p=>p.candidate_id===candidate_id);
 const ids=new Set([...proposal.field_support.flatMap(r=>r.evidence_span_ids),...finding.concept_fit.evidence_span_ids]);
 const available=[...derivation.validation.evidence_spans,...(prior_audit.evidence_spans||[])];
 const evidence=[];
 for(const id of ids){
  const old=available.find(e=>e.evidence_span_id===id);assert(old,'RETAINED_PROPOSAL_EVIDENCE_MISSING');
  const units=snapshot.source_units.filter(s=>s.source_unit_id===old.source_unit_id);assert.equal(units.length,1);
  assert.equal(units[0].document_id,candidate.document_id);
  const span=verifyQuotation(units[0],old.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');
  for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation','quotation_sha256'])assert.deepEqual(span[key],old[key]);
  if(!evidence.some(e=>e.evidence_span_id===span.evidence_span_id))evidence.push(span);
 }
 const body={version:'retained-audit-proposal-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
  candidate_id,prior_revision_id:revision_id,original_value:structuredClone(candidate.value),proposed_value:structuredClone(proposal.proposed_value),
  prior_audit:structuredClone(prior_audit),original_model_run:structuredClone(model_run),original_model_run_id:model_run.model_run_id,
  request_digest:model_run.request_digest,response_digest:model_run.response_digest,derivation,evidence,
  state:'SOURCE_REVIEW_REQUIRED',provider_calls:0,application:false,human_acceptance:false,publication:false};
 return {correction_id:contentId('retained-audit-proposal-correction',body),...body};
}
module.exports={prepareRetainedAuditProposalCorrection};
