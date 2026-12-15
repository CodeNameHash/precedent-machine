'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createBackgroundSourceFixture,defaultHtml}=require('./helpers/background-section-structure-fixture');
const {buildBackgroundSection}=require('../lib/storylines/background-section-source');
const {createLocalSourceBundle,saveLocalSourceBundle,COMBINED_BUNDLE_FILENAME}=require('../lib/storylines/local-source-bundle');
const {PROPOSAL_ORIGIN_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-proposal-origin-profile');
const api=require('../lib/storylines/ordinary-role-source-selection');
async function fixture(t,text){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ordinary-role-selection-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=await createBackgroundSourceFixture({html:defaultHtml().replace('The board met and discussed several paths.',text)}),section=buildBackgroundSection(source);
 const bundle=createLocalSourceBundle({transactionId:source.transactionId,admissionSetId:source.admissionSetId,packageDocument:[...source.core.store.documents.values()][0],sourceUnits:section.source_units,orderedSection:section.ordered_section});
 const directory=path.join(root,'source');saveLocalSourceBundle({directory,bundle});
 return {directory,extractionProfile:profile,extractionPromptVersion:'1.3.0',assessmentPartition:'DEVELOPMENT'};
}
test('explicit diagnostic1.5 role preparation retains the same source-only selection identity',async t=>{
 const input={...await fixture(t,'Jane was Group Managing Director of Buyer.'),
  extractionProfile:require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE,
  extractionPromptVersion:'1.4.0',selectionVersion:api.EXTENDED_VERSION};
 const old=api.deriveOrdinaryRoleSourceSelection(input), nextInput={...input,extractionPromptVersion:'1.5.0'};
 const next=api.deriveOrdinaryRoleSourceSelection(nextInput);
 assert.deepEqual(next.binding.persistent_source_evidence,old.binding.persistent_source_evidence);
 assert.deepEqual(next,old);
 assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({...nextInput,selection:next.binding}),next);
 assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({...nextInput,selection:old.binding}),old);
 assert.deepEqual(api.deriveOrdinaryRoleSourceSelection(input),old);
});
test('reported occurrence selection and job1.6 require the complete new development combination',async t=>{
 const input={...await fixture(t,'Jane was Group Managing Director of Buyer.'),
  extractionProfile:require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE,
  extractionPromptVersion:'1.4.0',selectionVersion:api.EXTENDED_VERSION};
 const selected=api.deriveOrdinaryRoleSourceSelection(input);
 assert.equal(selected.receipt.state,'EVIDENCE_SELECTED');
 assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({...input,selection:selected.binding}),selected);
 for(const patch of [{extractionPromptVersion:'1.3.0'},{selectionVersion:api.VERSION},{assessmentPartition:'EVALUATION'},
  {extractionProfile:profile}])assert.throws(()=>api.deriveOrdinaryRoleSourceSelection({...input,...patch}),/POLICY_INVALID/);
 const {ordinaryAnalysisProfileIdentity:identity}=require('../lib/storylines/ordinary-analysis-worker');
 const {createOrdinaryAnalysisJob:create,createOrdinaryAnalysisRetryJob:retry,assertOrdinaryAnalysisJob:check}=require('../lib/storylines/ordinary-analysis-job');
 const {contentId}=require('../lib/storylines/phase0-analysis');
 const binding={host_id:'local',source_bundle_id:'local-source-bundle:'+'a'.repeat(64),
  extraction_profile_identity:identity(input.extractionProfile),
  source_audit_profile_identity:identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),
  runner_version:'runner/1',provider_settings_digest:'c'.repeat(64),assessment_partition:'DEVELOPMENT',extraction_prompt_version:'1.4.0',role_source_selection:selected.binding};
 const request={selection_key:'intake/'+'d'.repeat(64),request_nonce:'11111111-1111-4111-8111-111111111111'};
 const make=b=>create({request,catalogue:{resolve:()=>b}}),job=make(binding);
 assert.equal(job.schema,'storylines-ordinary-analysis-job/1.6.0');
 for(const patch of [{extraction_prompt_version:'1.3.0'},{assessment_partition:'EVALUATION'},
  {role_source_selection:{...selected.binding,version:api.VERSION}},
  {source_audit_profile_identity:{...binding.source_audit_profile_identity,digest:'e'.repeat(64)}},
  {combined_source_bundle_id:'combined-local-source-bundle:'+'e'.repeat(64)},
  {extraction_profile_identity:identity(profile)}])assert.throws(()=>make({...binding,...patch}),/BINDING_INVALID/);
 for(const version of ['1.0.0','1.1.0','1.2.0','1.3.0','1.4.0','1.5.0']){
  const changed=structuredClone(job);changed.schema='storylines-ordinary-analysis-job/'+version;
  changed.request.schema='storylines-ordinary-analysis-job-request/'+version;
  changed.ordinary_analysis_job_id=contentId('ordinary-analysis-job',changed.request);assert.throws(()=>check(changed),/JOB_INVALID/);
 }
 const parent=structuredClone(job);parent.status='FAILED';parent.outcome={code:'ORDINARY_ANALYSIS_RUN_FAILED'};
 const retried=retry({parent,ordinary_source_intake_id:'ordinary-source-intake:'+'d'.repeat(64),request_nonce:'22222222-2222-4222-8222-222222222222'});
 assert.equal(retried.schema,job.schema);assert.deepEqual(retried.request.binding,binding);
});
test('ordinary role selection rederives exact canonical evidence synchronously',async t=>{
 const input=await fixture(t,'Jane was the Chief Executive Officer.');const result=api.deriveOrdinaryRoleSourceSelection(input);
 assert.equal(result.receipt.state,'EVIDENCE_SELECTED');assert.equal(result.binding.persistent_source_evidence.sources.length,1);
 assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({...input,selection:result.binding}),result);assert.equal(result.then,undefined);
 for(const mutate of [x=>x.selection_id='role-source-retrieval:'+'0'.repeat(64),x=>x.persistent_source_evidence=null,x=>x.extra='text',x=>x.persistent_source_evidence.sources[0].start_byte++]){const selection=structuredClone(result.binding);mutate(selection);assert.throws(()=>api.verifyOrdinaryRoleSourceSelection({...input,selection}),/SELECTION_CHANGED/);}
});
test('checked no-match is explicit null and remains distinct from absent selection',async t=>{
 const input=await fixture(t,'Representatives discussed the terms.'),result=api.deriveOrdinaryRoleSourceSelection(input);
 assert.equal(result.receipt.state,'NO_MATCH_ROLE_UNKNOWN');assert.equal(result.binding.persistent_source_evidence,null);
 assert.throws(()=>api.verifyOrdinaryRoleSourceSelection(input),/SELECTION_CHANGED/);
});
test('explicit version2 retrieves additional titles without changing version1 evidence or identity',async t=>{
 const input=await fixture(t,'Belloni was Group Managing Director of Parent. Farah was Chairman of the Board.');
 const old=api.deriveOrdinaryRoleSourceSelection(input);
 assert.equal(old.receipt.state,'NO_MATCH_ROLE_UNKNOWN');
 const selected=api.deriveOrdinaryRoleSourceSelection({...input,selectionVersion:'ordinary-role-source-selection/2'});
 assert.equal(selected.binding.version,'ordinary-role-source-selection/2');
 assert.equal(selected.receipt.schema,'storylines-role-source-retrieval/1.1.0');
 assert.equal(selected.binding.persistent_source_evidence.sources.length,1);
 assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({...input,selection:selected.binding}),selected);
 assert.deepEqual(api.deriveOrdinaryRoleSourceSelection(input),old);
 assert.notEqual(selected.binding.selection_id,old.binding.selection_id);
 assert.throws(()=>api.verifyOrdinaryRoleSourceSelection({...input,selection:{...selected.binding,version:'ordinary-role-source-selection/1'}}),/SELECTION_CHANGED/);
 assert.throws(()=>api.deriveOrdinaryRoleSourceSelection({...input,selectionVersion:'ordinary-role-source-selection/3'}),/POLICY_INVALID/);
});
test('ordinary role selection refuses other partitions, profiles, prompts and combined sources',async t=>{
 const input=await fixture(t,'Jane was Chief Executive Officer.');
 for(const patch of [{assessmentPartition:'EVALUATION'},{assessmentPartition:undefined},{extractionPromptVersion:'1.2.0'},{extractionProfile:{...profile,version:'changed'}}])assert.throws(()=>api.deriveOrdinaryRoleSourceSelection({...input,...patch}),/POLICY_INVALID/);
 fs.writeFileSync(path.join(input.directory,COMBINED_BUNDLE_FILENAME),'{}');assert.throws(()=>api.deriveOrdinaryRoleSourceSelection(input),/COMBINED_UNSUPPORTED/);
});
test('ordinary role selection refuses complete evidence overflow without truncating',async t=>{
 const text=Array.from({length:profile.limits.max_context_items+1},(_,i)=>`Person ${i} was Chief Executive Officer.`).join('</p><p>');
 const input=await fixture(t,text);assert.throws(()=>api.deriveOrdinaryRoleSourceSelection(input),/OVERFLOW_REFUSED/);
});
for(const selectionVersion of [api.VERSION,api.EXTENDED_VERSION])
test('role-source jobs use version1.5 and preserve exact selection on retry without changing old formats: '+selectionVersion,async t=>{
 const input=await fixture(t,'Jane was Chief Executive Officer.'),role=api.deriveOrdinaryRoleSourceSelection({...input,selectionVersion}).binding;
 const {ordinaryAnalysisProfileIdentity}=require('../lib/storylines/ordinary-analysis-worker');
 const {createOrdinaryAnalysisJob,createOrdinaryAnalysisRetryJob,assertOrdinaryAnalysisJob}=require('../lib/storylines/ordinary-analysis-job');
 const {contentId}=require('../lib/storylines/phase0-analysis');
 const binding={host_id:'local',source_bundle_id:'local-source-bundle:'+'a'.repeat(64),
  extraction_profile_identity:ordinaryAnalysisProfileIdentity(profile),source_audit_profile_identity:{profile_id:'audit',version:'1',contract_version:'1',digest:'b'.repeat(64)},
  runner_version:'runner/1',provider_settings_digest:'c'.repeat(64),assessment_partition:'DEVELOPMENT',extraction_prompt_version:'1.3.0',role_source_selection:role};
 const request={selection_key:'intake/'+'d'.repeat(64),request_nonce:'11111111-1111-4111-8111-111111111111'};
 const make=b=>createOrdinaryAnalysisJob({request,catalogue:{resolve:()=>b}}),job=make(binding);assert.equal(job.schema,'storylines-ordinary-analysis-job/1.5.0');
 const parent=structuredClone(job);parent.status='FAILED';parent.outcome={code:'ORDINARY_ANALYSIS_RUN_FAILED'};
 const retry=createOrdinaryAnalysisRetryJob({parent,ordinary_source_intake_id:'ordinary-source-intake:'+'d'.repeat(64),request_nonce:'22222222-2222-4222-8222-222222222222'});assert.deepEqual(retry.request.binding,binding);assert.equal(retry.schema,job.schema);
 for(const version of ['1.0.0','1.1.0','1.2.0','1.3.0','1.4.0']){const changed=structuredClone(job);changed.schema='storylines-ordinary-analysis-job/'+version;changed.request.schema='storylines-ordinary-analysis-job-request/'+version;changed.ordinary_analysis_job_id=contentId('ordinary-analysis-job',changed.request);assert.throws(()=>assertOrdinaryAnalysisJob(changed),/JOB_INVALID/);}
 for(const patch of [{assessment_partition:'EVALUATION'},{extraction_prompt_version:'1.2.0'},{combined_source_bundle_id:'combined-local-source-bundle:'+'e'.repeat(64)},{role_source_selection:{...role,version:'ordinary-role-source-selection/3'}},{role_source_selection:{...role,extra:true}},{role_source_selection:{...role,persistent_source_evidence:undefined}}])assert.throws(()=>make({...binding,...patch}),/BINDING_INVALID/);
 const legacy={...binding};delete legacy.role_source_selection;assert.throws(()=>make(legacy),/BINDING_INVALID/);
 legacy.extraction_profile_identity=ordinaryAnalysisProfileIdentity(require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE);assert.equal(make(legacy).schema,'storylines-ordinary-analysis-job/1.4.0');
});
