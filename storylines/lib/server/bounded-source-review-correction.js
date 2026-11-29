'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {validateProposedRevisionSourceReview}=require('../storylines/bounded-original-source-review');
const {projectCandidateSourceAuditIssues}=require('../storylines/phase1c-candidate-source-audit');
function reviewedUniquePrimarySpan({candidate,originalUnit,reviewedSpan}){
 const original=verifyQuotation(originalUnit,candidate.evidence.quotation);assert.deepEqual(original,candidate.evidence);
 assert.equal(original.verification_state,'AMBIGUOUS_MATCH','BOUNDED_CORRECTION_ORIGINAL_NOT_AMBIGUOUS');
 assert.equal(original.evidence_span_id,null);assert(reviewedSpan);
 assert.equal(reviewedSpan.source_unit_id,candidate.source_unit_id);assert.equal(originalUnit.source_unit_id,candidate.source_unit_id);
 assert(reviewedSpan.quotation.includes(original.quotation),'BOUNDED_CORRECTION_ORIGINAL_QUOTE_MISSING');
 const span=verifyQuotation(originalUnit,reviewedSpan.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');
 for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(span[key],reviewedSpan[key]);
 return span;
}
function prepareBoundedSourceReviewCorrection({snapshot,request,output,candidate_id,revision_id,proposal_id=null,replacement_primary_evidence_span_id=null}){
 const reviewed=validateProposedRevisionSourceReview({snapshot,request,output});
 assert(request.batch.target_candidate_ids.includes(candidate_id));
 const candidate=snapshot.candidates.find(c=>c.candidate_id===candidate_id),revision=currentRevision(snapshot.revisions,candidate_id);
 assert(candidate&&revision);assert.equal(revision.revision_id,revision_id);assert.deepEqual(revision.proposed_value,candidate.value);
 require('./proposed-revision-correction').proposedRevisionBase(snapshot,candidate_id,revision_id);
 for(const row of [candidate,revision]){assert.equal(row.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(row.disposition));}
 const finding=reviewed.validation.findings.find(f=>f.candidate_id===candidate_id);
 assert.equal(finding.evidence_state,'SUPPORTED');assert.equal(finding.concept_fit.state,'SUPPORTED');
 assert.deepEqual(finding.validation_errors,[]);assert.deepEqual(finding.concept_fit_validation_errors,[]);
 const proposals=reviewed.validation.audit_proposals.filter(p=>p.candidate_id===candidate_id);
 let value=candidate.value,support=finding.field_support;
 if(proposal_id!==null){
  assert.equal(proposals.length,1);const proposal=proposals[0];assert.equal(proposal.audit_proposal_id,proposal_id);
  assert.deepEqual(proposal.validation_errors,[]);assert.equal(proposal.proposal_state,'MACHINE_PROPOSED');
  value=proposal.proposed_value;support=proposal.field_support;
 }else assert.equal(proposals.length,0,'BOUNDED_CORRECTION_UNSELECTED_PROPOSAL');
 if(candidate.concept_id==='bid.proposal')assert(proposals.length===1&&proposals[0].consideration_components?.some(c=>c.counting_role==='COUNT_ONCE'),'BOUNDED_CORRECTION_COMPOSITION_REQUIRED');
 const ids=new Set([...support.flatMap(r=>r.evidence_span_ids),...finding.concept_fit.evidence_span_ids,
  ...finding.source_findings.flatMap(r=>r.evidence_span_ids)]);
 const originalUnit=snapshot.source_units.find(s=>s.source_unit_id===(candidate.evidence.source_unit_id||candidate.source_unit_id));assert(originalUnit);
 const originalSpan=verifyQuotation(originalUnit,candidate.evidence.quotation);assert.deepEqual(originalSpan,candidate.evidence);
 let primary=originalSpan;
 if(replacement_primary_evidence_span_id!==null){
  assert.equal(proposal_id,null);assert.deepEqual(value,candidate.value);
  assert(ids.has(replacement_primary_evidence_span_id),'BOUNDED_CORRECTION_REPLACEMENT_NOT_REVIEWED');
  const replacement=reviewed.validation.evidence_spans.find(e=>e.evidence_span_id===replacement_primary_evidence_span_id);assert(replacement);
  primary=reviewedUniquePrimarySpan({candidate,originalUnit,reviewedSpan:replacement});
 }else assert.equal(originalSpan.verification_state,'EXACT_UNIQUE_MATCH');
 const projected=projectCandidateSourceAuditIssues({schema:request.batch.contract_version,candidates:[{...candidate,evidence:primary}],field_support_assessments:[finding],audit_proposals:proposals});
 assert.deepEqual(projected.candidate_issues,[],'BOUNDED_CORRECTION_REMAINING_ISSUES');
 const evidence=[primary];
 for(const id of ids){
  const old=reviewed.validation.evidence_spans.find(e=>e.evidence_span_id===id);assert(old,'BOUNDED_CORRECTION_EVIDENCE_REQUIRED');
  const unit=snapshot.source_units.find(s=>s.source_unit_id===old.source_unit_id);assert(unit&&unit.document_id===candidate.document_id);
  const span=verifyQuotation(unit,old.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');
  for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(span[key],old[key]);
  if(!evidence.some(e=>e.evidence_span_id===span.evidence_span_id))evidence.push(span);
 }
 const body={version:replacement_primary_evidence_span_id===null?'bounded-source-review-correction/1':'bounded-ambiguous-evidence-correction/1',
  ...(replacement_primary_evidence_span_id===null?{}:{replacement_primary_evidence_span_id,original_primary_evidence:structuredClone(originalSpan)}),
  base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id,prior_revision_id:revision_id,
  request:structuredClone(request),output:structuredClone(output),proposal_id,review:reviewed,
  request_digest:request.request_digest,response_digest:contentId('bounded-original-source-review-output',output),
  original_value:structuredClone(candidate.value),proposed_value:structuredClone(value),evidence,
  state:'SOURCE_REVIEW_REQUIRED',application:false,human_acceptance:false,publication:false};
 return {correction_id:contentId('bounded-source-review-correction',body),...body};
}
module.exports={prepareBoundedSourceReviewCorrection,reviewedUniquePrimarySpan};
