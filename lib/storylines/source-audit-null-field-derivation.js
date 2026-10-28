'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {assertRepairPlainData}=require('./extraction-response-repair');
const {validateCandidateSourceAuditOutput}=require('./phase1c-candidate-source-audit');

function deriveEmptyFieldAuditRows({batch,output},emptyArray){
 assertRepairPlainData({batch,output});
 const {audit_batch_id,...body}=batch;
 assert.equal(audit_batch_id,contentId('candidate-source-audit-batch',body),'NULL_AUDIT_BATCH_CHANGED');
 assert.equal(output.audit_batch_id,audit_batch_id,'NULL_AUDIT_OUTPUT_CHANGED');
 const candidates=new Map(batch.candidates.map(c=>[c.candidate_id,c]));
 assert.equal(candidates.size,batch.candidates.length,'NULL_AUDIT_DUPLICATE_CANDIDATE');
 assert.equal(new Set(output.findings.map(f=>f.candidate_id)).size,output.findings.length,'NULL_AUDIT_DUPLICATE_FINDING');
 const originalValidation=validateCandidateSourceAuditOutput({batch,output});
 const derived=structuredClone(output),changes=[];
 for(const [findingIndex,finding]of derived.findings.entries()){
  const candidate=candidates.get(finding.candidate_id);assert(candidate,'NULL_AUDIT_FOREIGN_CANDIDATE');
  const pointers=new Set();
  finding.field_support=finding.field_support.filter((row,rowIndex)=>{
   if(!/^\/[a-z_]+$/.test(row.json_pointer))return true;
   const key=row.json_pointer.slice(1);
   if(!Object.hasOwn(candidate.value,key))return true;
   const value=candidate.value[key];
   if(emptyArray?!(Array.isArray(value)&&value.length===0):value!==null)return true;
   assert(!pointers.has(row.json_pointer),'NULL_AUDIT_DUPLICATE_NULL_ROW');pointers.add(row.json_pointer);
   assert.deepEqual(Object.keys(row).sort(),['citations','json_pointer','origin']);
   assert.equal(row.origin,'UNSUPPORTED','NULL_AUDIT_CITED_NULL_ROW');
   assert.deepEqual(row.citations,[],'NULL_AUDIT_CITED_NULL_ROW');
   changes.push({path:`/findings/${findingIndex}/field_support/${rowIndex}`,candidate_id:candidate.candidate_id,
    original_value:structuredClone(value),original_row:structuredClone(row)});return false;
  });
 }
 assert(changes.length,'NULL_AUDIT_NO_CHANGE');
 const validation=validateCandidateSourceAuditOutput({batch,output:derived});
 const kind=emptyArray?'source-audit-empty-array-field-derivation':'source-audit-null-field-derivation';
 const receipt={schema:kind+'/1',audit_batch_id,
  original_output_id:contentId('source-audit-original-output',output),changes,output:derived,
  original_validation:originalValidation,validation,provider_calls:0,semantic_value_changes:false,
  source_review:'REQUIRED',fact_acceptance:false,human_acceptance:false,publication:false};
 return{derivation_id:contentId(kind,receipt),...receipt};
}
function deriveNullFieldAuditRows(input){return deriveEmptyFieldAuditRows(input,false);}
function deriveEmptyArrayAuditRows(input){return deriveEmptyFieldAuditRows(input,true);}
module.exports={deriveNullFieldAuditRows,deriveEmptyArrayAuditRows};
