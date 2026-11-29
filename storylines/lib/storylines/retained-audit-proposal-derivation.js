'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {assertRepairPlainData}=require('./extraction-response-repair');
const {validateCandidateSourceAuditOutput}=require('./phase1c-candidate-source-audit');

function deriveRetainedAuditProposal({batch,output,candidate_id}){
 assertRepairPlainData({batch,output,candidate_id});
 const {audit_batch_id,...body}=batch;
 assert.equal(audit_batch_id,contentId('candidate-source-audit-batch',body));
 assert.equal(output.audit_batch_id,audit_batch_id);
 assert.equal(batch.candidates.filter(c=>c.candidate_id===candidate_id).length,1);
 const indices=output.audit_proposals.flatMap((p,i)=>p.candidate_id===candidate_id?[i]:[]);
 assert.equal(indices.length,1,'RETAINED_PROPOSAL_AMBIGUOUS');
 const index=indices[0],derived=structuredClone(output),proposal=derived.audit_proposals[index],changes=[],seen=new Set();
 const original_validation=validateCandidateSourceAuditOutput({batch,output});
 proposal.field_support=proposal.field_support.filter((row,rowIndex)=>{
  if(!/^\/[a-z_]+$/.test(row.json_pointer))return true;
  const key=row.json_pointer.slice(1),value=proposal.proposed_value[key];
  if(!Object.hasOwn(proposal.proposed_value,key)||(value!==null&&!(Array.isArray(value)&&value.length===0)))return true;
  assert(!seen.has(row.json_pointer),'RETAINED_PROPOSAL_DUPLICATE_EMPTY_ROW');seen.add(row.json_pointer);
  assert.deepEqual(Object.keys(row).sort(),['citations','json_pointer','origin']);
  assert.equal(row.origin,'UNSUPPORTED','RETAINED_PROPOSAL_CITED_EMPTY_ROW');
  assert.deepEqual(row.citations,[],'RETAINED_PROPOSAL_CITED_EMPTY_ROW');
  changes.push({path:`/audit_proposals/${index}/field_support/${rowIndex}`,original_value:structuredClone(value),original_row:structuredClone(row)});
  return false;
 });
 assert(changes.length,'RETAINED_PROPOSAL_NO_CHANGE');
 const validation=validateCandidateSourceAuditOutput({batch,output:derived});
 const checked=validation.audit_proposals.filter(p=>p.candidate_id===candidate_id);
 assert.equal(checked.length,1);assert.deepEqual(checked[0].validation_errors,[],'RETAINED_PROPOSAL_INVALID');
 assert(checked[0].field_support.every(r=>r.origin!=='UNSUPPORTED'),'RETAINED_PROPOSAL_UNSUPPORTED');
 assert.deepEqual(proposal.proposed_value,output.audit_proposals[index].proposed_value);
 const receipt={schema:'retained-audit-proposal-empty-row-derivation/1',audit_batch_id,candidate_id,
  original_output_id:contentId('source-audit-original-output',output),changes,output:derived,
  original_validation,validation,provider_calls:0,semantic_value_changes:false,
  source_review:'REQUIRED',fact_acceptance:false,human_acceptance:false,publication:false};
 return {derivation_id:contentId('retained-audit-proposal-empty-row-derivation',receipt),...receipt};
}
module.exports={deriveRetainedAuditProposal};
