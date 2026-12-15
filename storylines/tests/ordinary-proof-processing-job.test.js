'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const api=require('../lib/storylines/ordinary-analysis-job');
const {ordinaryAnalysisProfileIdentity:identity}=require('../lib/storylines/ordinary-analysis-worker');
const profile=require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const processing={version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'};
function binding(){return {host_id:'test-host',source_bundle_id:'local-source-bundle:'+'a'.repeat(64),
 extraction_profile_identity:identity(profile),source_audit_profile_identity:{profile_id:'storylines-candidate-source-audit',version:'2.1.0',
 contract_version:'storylines-candidate-source-audit/2.1.0',digest:'7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345'},
 runner_version:'storylines-local-analysis-runner/1.0.0',provider_settings_digest:'b'.repeat(64),assessment_partition:'DEVELOPMENT',
 extraction_prompt_version:'1.4.0',role_source_selection:{version:'ordinary-role-source-selection/2',selection_id:'role-source-retrieval:'+'c'.repeat(64),persistent_source_evidence:null}};}
const request={selection_key:'intake/'+'d'.repeat(64),request_nonce:'11111111-1111-4111-8111-111111111111'};
test('explicit candidate processing uses only job1.7 and retry preserves its exact option',()=>{
 const selected={...binding(),candidate_proof_processing:processing};
 const job=api.createOrdinaryAnalysisJob({request,catalogue:{resolve:()=>selected}});
 assert.equal(job.schema,'storylines-ordinary-analysis-job/1.7.0');
 assert.equal(job.request.schema,'storylines-ordinary-analysis-job-request/1.7.0');
 const parent=structuredClone(job);parent.status='FAILED';parent.outcome={code:'ORDINARY_ANALYSIS_RUN_FAILED'};
 const retry=api.createOrdinaryAnalysisRetryJob({parent,ordinary_source_intake_id:'ordinary-source-intake:'+'d'.repeat(64),request_nonce:'22222222-2222-4222-8222-222222222222'});
 assert.deepEqual(retry.request.binding,selected);assert.equal(retry.schema,job.schema);
 const old=api.createOrdinaryAnalysisJob({request,catalogue:{resolve:()=>binding()}});
 assert.equal(old.schema,'storylines-ordinary-analysis-job/1.6.0');
 for(const change of [j=>{j.schema=old.schema;j.request.schema=old.request.schema;},j=>{delete j.request.binding.candidate_proof_processing;},
  j=>{j.request.binding.candidate_proof_processing.mode='EVALUATION';},j=>{j.request.binding.assessment_partition='EVALUATION';}]){
  const altered=structuredClone(job);change(altered);altered.ordinary_analysis_job_id=contentId('ordinary-analysis-job',altered.request);
  assert.throws(()=>api.assertOrdinaryAnalysisJob(altered));
 }
 assert.throws(()=>api.createOrdinaryAnalysisJob({request:{...request,candidate_proof_processing:processing},catalogue:{resolve:()=>selected}}),/REQUEST_INVALID/);
 assert.throws(()=>api.createOrdinaryAnalysisJob({request,catalogue:{resolve:()=>({...selected,extraction_prompt_version:'1.5.0'})}}));
});
