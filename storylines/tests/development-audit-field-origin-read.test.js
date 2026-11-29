'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPhase1AAnalysis}=require('../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
const profile=require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
const api=require('../lib/storylines/phase1c-candidate-source-audit');
const runner=require('../lib/storylines/phase1c-candidate-source-audit-runner');
const format=require('../lib/storylines/phase1c-candidate-source-audit-format');
async function fixture({max_model_calls}={}){
 const f=createOrderedSectionFixture(),last=f.source_units.at(-1);
 const value={contact_date:null,relative_time:null,actors:['A'],contact_form:null,subject:'Process fact',conditions:[],related_event_references:[]};
 const engine=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(f),extractionProfile:profile,
  provider:createModelProvider({provider:'offline',model:'fixture',complete:async request=>request.purpose==='section-reconciliation'
   ?{resolved_reference_ids:[],clarifications:[],links:[]}
   :{candidates:request.source_unit.source_unit_id===last.source_unit_id?[{concept_id:'contact.event',value,quotation:last.text,
     field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}]:[],
    unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}}})});
 const start=await engine.startStorylineAnalysis({transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
  extraction_profile_id:profile.profile_id,idempotency_key:'field-origin-test',ordered_section:f.orderedSection,extraction_prompt_version:'1.4.0'});
 const completed=await engine.resumeStorylineAnalysis(start.analysis_run_id),snapshot=engine.store.getSnapshot(completed.analysis_snapshot_id);
 assert(snapshot);
 const store=require('../lib/storylines/phase1c-candidate-source-audit-store').createMemoryCandidateSourceAuditStore();
 const provider=createModelProvider({provider:'offline',model:'audit-fixture',parameters:{
  output_contract_version:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  output_contract_digest:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST},complete:async request=>{
   const c=request.candidates[0],earlier=request.source_units.find(u=>u.source_unit_id!==c.source_unit_id);
   return {audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
    findings:[{candidate_id:c.candidate_id,field_support:api.candidateSourceAuditValuePointers(c.value).map(pointer=>({json_pointer:pointer,
     origin:pointer==='/actors/0'?'OTHER_UNIT_CONTEXT':'CANDIDATE_QUOTATION',citations:[{source_unit_id:pointer==='/actors/0'?earlier.source_unit_id:c.source_unit_id,
      quotation:pointer==='/actors/0'?earlier.text:c.evidence.quotation}]})),source_findings:[],concept_fit:{state:'UNCERTAIN',reason:'Synthetic location check only.',citations:[{source_unit_id:c.source_unit_id,quotation:c.evidence.quotation}]}}],audit_proposals:[]};
  }});
 const input={analysis_snapshot:snapshot,store,idempotency_key:'audit-field-origin',profile:api.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE};
 await runner.runCandidateSourceAudit({...input,provider,...(max_model_calls===undefined?{}:{max_model_calls})});
 return {input,provider};
}
test('normal audit storage replays an independent source-location disagreement without changing old read or records',async()=>{
 const {input,provider}=await fixture(),before=runner.readCandidateSourceAuditResult(input);
 assert.equal(before.status,'ready');const run=input.store.getRun(before.audit_run_id),records=input.store.listModelRuns(before.audit_run_id);
 const args={...input,assessment_partition:'DEVELOPMENT'},read=runner.readCandidateSourceAuditFieldOriginComparisons(args);
 assert.deepEqual(read.audit_result,before);assert.equal(read.field_origin_comparison.comparisons.length,1);
 const comparison=read.field_origin_comparison.comparisons[0].comparison;
 assert.equal(comparison.mismatches.length,1,JSON.stringify({comparison,assessments:before.audit.field_support_assessments}));assert.equal(comparison.mismatches[0].json_pointer,'/actors/0');
 assert.equal(comparison.mismatches[0].code,'CURRENT_EVIDENCE_AUDITED_AS_OTHER_UNIT');
 assert.equal(comparison.acceptance_effect,'NONE');assert.equal(provider.callCount,1);
 assert.deepEqual(runner.readCandidateSourceAuditFieldOriginComparisons(args),read);
 assert.deepEqual(input.store.getRun(before.audit_run_id),run);assert.deepEqual(input.store.listModelRuns(before.audit_run_id),records);
 assert.deepEqual(runner.readCandidateSourceAuditResult(input),before);
});
test('an unfinished audit reports no checked batch and makes no complete-comparison claim',async()=>{
 const {input,provider}=await fixture({max_model_calls:0});
 const read=runner.readCandidateSourceAuditFieldOriginComparisons({...input,assessment_partition:'DEVELOPMENT'});
 assert.notEqual(read.audit_result.status,'ready');
 assert.equal(read.field_origin_comparison.completed_batch_count,0);
 assert.equal(read.field_origin_comparison.total_batch_count,1);
 assert.deepEqual(read.field_origin_comparison.comparisons,[]);
 assert.equal(read.audit_result.audit,null);assert.equal(provider.callCount,0);
});
test('non-development, missing original producer, changed raw response and changed request refuse',async()=>{
 const {input}=await fixture();
 assert.throws(()=>runner.readCandidateSourceAuditFieldOriginComparisons(input),/DEVELOPMENT_REQUIRED/);
 assert.throws(()=>runner.readCandidateSourceAuditFieldOriginComparisons({...input,assessment_partition:'EVALUATION'}),/DEVELOPMENT_REQUIRED/);
 for(const mutate of [rows=>[],rows=>{rows[0].raw_response.output.findings[0].field_support[0].origin='UNSUPPORTED';return rows;},
  rows=>{rows[0].request.source_units[0].text='foreign';return rows;}]){
  const store={...input.store,listModelRuns:id=>mutate(input.store.listModelRuns(id))};
  assert.throws(()=>runner.readCandidateSourceAuditFieldOriginComparisons({...input,store,assessment_partition:'DEVELOPMENT'}),/MODEL_RECORD_REQUIRED|MODEL_RECORD_INVALID|MODEL_BINDING_INVALID/);
 }
});
