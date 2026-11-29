'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
const profile=require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
function setup(selected=profile){
 const f=createOrderedSectionFixture(),store=createMemoryPhase1AStore(),calls=[];
 const sourceCore=createOrderedSectionSourceCore(f);
 const provider=createModelProvider({provider:'offline',model:'boundary',complete:async request=>{
  calls.push(request);return request.purpose==='section-reconciliation'?{resolved_reference_ids:[],clarifications:[],links:[]}
   :{candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
 }});
 const open=()=>createPhase1AAnalysis({sourceCore,store,provider,extractionProfile:selected});
 const input={transaction_id:f.transactionId,admission_set_id:f.admissionSetId,extraction_profile_id:selected.profile_id,
  idempotency_key:'relationship-boundary',ordered_section:f.orderedSection,extraction_prompt_version:'1.4.0'};
 return {f,store,calls,open,input};
}
test('1.4 cannot replace an existing1.3 run or silently lose its own version on cold reopen',async()=>{
 const old=setup();await old.open().startStorylineAnalysis({...old.input,extraction_prompt_version:'1.3.0'});
 await assert.rejects(old.open().startStorylineAnalysis(old.input),/IDEMPOTENCY_KEY_CONFLICT/);assert.equal(old.calls.length,0);
 for(const patch of [{extraction_prompt_version:'1.3.0'},{extraction_prompt_version:'1.5.0'},
  {extraction_prompt_version:null,extraction_prompt_binding:null}]){
  const s=setup(),start=await s.open().startStorylineAnalysis(s.input);
  const finished=await s.open().resumeStorylineAnalysis(start.analysis_run_id);assert.equal(finished.status,'ready');
  const count=s.calls.length;s.store.updateRun(start.analysis_run_id,'ready',patch);
  await assert.rejects(s.open().resumeStorylineAnalysis(start.analysis_run_id),/PROMPT_BINDING_INVALID/);
  assert.equal(s.calls.length,count);
 }
});
test('unknown prompt and unsupported persistent-role profile refuse before transport',async()=>{
 const s=setup();for(const version of ['1.6.0',null,14,{}]){
  await assert.rejects(s.open().startStorylineAnalysis({...s.input,extraction_prompt_version:version}),/VERSION_NOT_SUPPORTED/);
 }
 const old=setup(require('../lib/storylines/phase2-reported-calculation-profile').REPORTED_CALCULATION_PROCESS_PROFILE);
 const u=old.f.source_units[0],selection={version:'storylines-persistent-source-evidence/1.0.0',sources:[{
  transaction_id:old.f.transactionId,admission_set_id:old.f.admissionSetId,
  ...Object.fromEntries(['document_id','source_unit_id','start_byte','end_byte','text_sha256'].map(k=>[k,u[k]]))}]};
 await assert.rejects(old.open().startStorylineAnalysis({...old.input,persistent_source_evidence:selection}),/PROFILE_NOT_SUPPORTED/);
 assert.equal(s.calls.length+old.calls.length,0);
});
