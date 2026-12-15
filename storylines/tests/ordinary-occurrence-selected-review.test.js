'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOrdinarySelectedReviewRuntimeFixture:setup}=require('./helpers/ordinary-selected-review-runtime-fixture');
const {createOrdinarySelectedReviewHandler}=require('../lib/server/ordinary-selected-review-route');
const {assertOrdinaryFieldOriginNotices}=require('../lib/storylines/ordinary-field-origin-notices');
const profile=require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const auditProfile=require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE;
const reviewer={reviewer_id:'test-reviewer'};
const env={VERCEL_ENV:'preview',STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([
 {login:'test-user',reviewer_id:reviewer.reviewer_id,secret:'test-only-selected-review-secret'}])};
async function invoke(runtime,input){
 const handler=createOrdinarySelectedReviewHandler({env,runtimeProvider:()=>runtime});
 const response={headers:{},setHeader(k,v){this.headers[k]=v;},status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;}};
 await handler({method:'POST',query:{},body:input,headers:{authorization:`Basic ${Buffer.from('test-user:test-only-selected-review-secret').toString('base64')}`,
  origin:'https://preview.example',host:'preview.example','x-forwarded-proto':'https','sec-fetch-site':'same-origin','content-type':'application/json'}},response);
 return response;
}
for(const matched of [true,false])test(`occurrence review preserves exact private role binding and public checked sidecar, matched=${matched}`,async t=>{
 const f=await setup(t,{extractionProfile:profile,sourceAuditProfile:auditProfile,extractionPromptVersion:'1.4.0',
  roleSourceSelection:true,roleSourceSelectionVersion:'ordinary-role-source-selection/2',
  sourceText:matched?'Jane was Group Managing Director of Buyer.':undefined,
  sourceAuditFindingFactory(finding,request){
   const candidate=request.candidates.find(row=>row.candidate_id===finding.candidate_id);
   const currentIndex=request.source_units.findIndex(row=>row.source_unit_id===candidate.source_unit_id);
   const earlier=currentIndex>0?request.source_units[0]:null;
   if(earlier){const field=finding.field_support.find(row=>row.json_pointer==='/actors/0');
    field.origin='OTHER_UNIT_CONTEXT';field.citations=[{source_unit_id:earlier.source_unit_id,quotation:earlier.text}];}
   return finding;
  }});
 assert.equal(f.saved.job.schema,'storylines-ordinary-analysis-job/1.6.0');
 const selected=f.snapshot.candidates.at(-1);
 const input={job_id:f.saved.job.ordinary_analysis_job_id,mode:'CALIBRATION',selected_candidate_ids:[selected.candidate_id],
  request_id:'11111111-1111-4111-8111-111111111111'};
 const result=await f.runtime.createBatch(input,reviewer);
 assert.equal(result.result.batch.schema,'storylines-ordinary-selected-review-batch/1.2.0');
 assert.deepEqual(result.result.batch.role_source_selection,f.saved.job.request.binding.role_source_selection);
 const response=await invoke(f.runtime,{action:'create_batch',...input});
 assert.equal(response.statusCode,200,JSON.stringify(response.body));
 const sidecar=response.body.result.field_origin_comparison;
 assert.equal(sidecar.notices.length,1,JSON.stringify(sidecar));
 assert.equal(sidecar.notices[0].candidate_id,selected.candidate_id);
 assert.equal(sidecar.acceptance_effect,'NONE');
 assert.doesNotMatch(JSON.stringify(response.body),/role_source_selection|persistent_source_evidence|raw_response|source_units|request_digest/);
 const scope={job_id:input.job_id,selected_review_batch_id:result.result.batch.selected_review_batch_id};
 const reopened=await f.createRuntime().readBatch(scope,reviewer);
 assert.deepEqual(reopened.result.field_origin_comparison,result.result.field_origin_comparison);
 const validation={batchId:scope.selected_review_batch_id,snapshotId:f.snapshot.analysis_snapshot_id,items:result.result.items};
 for(const mutate of [v=>{v.notices[0].candidate_id=f.snapshot.candidates[0].candidate_id;},
  v=>{v.notices[0].revision_id='revision:'+'0'.repeat(64);},v=>{v.raw_response={secret:true};},
  v=>{v.notices[0].json_pointer='/foreign_field';},
  v=>{v.completed_batch_count=0;}]){
  const changed=structuredClone(sidecar);mutate(changed);assert.throws(()=>assertOrdinaryFieldOriginNotices(changed,validation));
 }
 const item=result.result.items[0];
 await f.runtime.appendDecision({...scope,candidate_id:item.candidate_id,decision_request_id:'22222222-2222-4222-8222-222222222222',
  expected_displayed_revision_id:item.current_displayed_revision_id,expected_displayed_value_id:item.current_displayed_value_id,
  expected_overlay_head_id:null,decision:'DEFER',reason:'Review source citation.'},reviewer);
 const deferred=await f.createRuntime().readBatch(scope,reviewer);
 assert.equal(deferred.result.items[0].current_review_state,'DEFERRED');
 assert.equal(deferred.result.field_origin_comparison.notices.length,0);
 assert.equal((await f.memory.readVersioned(f.snapshot.analysis_snapshot_id)).state.releases &&
  Object.keys((await f.memory.readVersioned(f.snapshot.analysis_snapshot_id)).state.releases).length,0);
 const fs=require('node:fs'),path=require('node:path');
 const file=path.join(f.saved.root,'selected-review-runtime-package','analysis','candidate-source-audit.json');
 const original=fs.readFileSync(file),state=JSON.parse(original);
 for(const mutate of [value=>{value.model_runs={};value.model_run_order=[];},value=>{
  Object.values(value.model_runs)[0].raw_response.output.findings[0].field_support[0].origin='UNSUPPORTED';}]){
  const changed=structuredClone(state);mutate(changed);fs.writeFileSync(file,JSON.stringify(changed));
  await assert.rejects(f.createRuntime().readBatch(scope,reviewer));
  fs.writeFileSync(file,original);
 }
});
