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
for(const recent of [false,true])for(const matched of [true,false])test(`processing review preserves exact private role binding and public checked sidecar, matched=${matched} recent=${recent}`,async t=>{
 const f=await setup(t,{extractionProfile:recent?require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:profile,sourceAuditProfile:auditProfile,extractionPromptVersion:recent?'1.5.0':'1.4.0',
  candidateProofProcessing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'},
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
 assert.equal(f.saved.job.schema,recent?'storylines-ordinary-analysis-job/1.8.0':'storylines-ordinary-analysis-job/1.7.0');
 const selected=f.snapshot.candidates.at(-1);
 const input={job_id:f.saved.job.ordinary_analysis_job_id,mode:'CALIBRATION',selected_candidate_ids:[selected.candidate_id],
  request_id:'11111111-1111-4111-8111-111111111111'};
 const result=await f.runtime.createBatch(input,reviewer);
 assert.equal(result.result.batch.schema,recent?'storylines-ordinary-selected-review-batch/1.4.0':'storylines-ordinary-selected-review-batch/1.3.0');
 assert.deepEqual(result.result.batch.candidate_proof_processing,f.saved.job.request.binding.candidate_proof_processing);
 const assertBatch=require('../lib/storylines/ordinary-selected-review-batch').assertSelectedReviewBatch;
 const contentId=require('../lib/storylines/phase0-analysis').contentId;
 const reseal=batch=>{const body={...batch};delete body.selected_review_batch_id;
  const fp={...body};delete fp.request_fingerprint;delete fp.created_at;
  body.request_fingerprint=contentId('ordinary-selected-review-request',fp);
  return {selected_review_batch_id:contentId('ordinary-selected-review-batch',body),...body};};
 for(const mutate of [v=>delete v.candidate_proof_processing,
  v=>v.candidate_proof_processing.mode='EVALUATION',
  v=>{v.schema='storylines-ordinary-selected-review-batch/1.2.0';delete v.candidate_proof_processing;}]){
  const bad=structuredClone(result.result.batch);mutate(bad);assert.throws(()=>assertBatch(reseal(bad),f.snapshot));
 }
 const wrongSnapshot=structuredClone(f.snapshot);delete wrongSnapshot.candidate_proof_processing;
 assert.throws(()=>assertBatch(result.result.batch,wrongSnapshot));
 if(recent){const downgraded=structuredClone(result.result.batch);downgraded.schema='storylines-ordinary-selected-review-batch/1.3.0';
  assert.throws(()=>assertBatch(reseal(downgraded),f.snapshot));}
 assert.deepEqual(result.result.batch.role_source_selection,f.saved.job.request.binding.role_source_selection);
 const response=await invoke(f.runtime,{action:'create_batch',...input});
 assert.equal(response.statusCode,200,JSON.stringify(response.body));
 const sidecar=response.body.result.field_origin_comparison;
 assert.equal(sidecar.notices.length,1,JSON.stringify(sidecar));
 assert.equal(sidecar.notices[0].candidate_id,selected.candidate_id);
 assert.equal(sidecar.acceptance_effect,'NONE');
 assert.doesNotMatch(JSON.stringify(response.body),/candidate_proof_processing|candidate_proof_decisions|role_source_selection|persistent_source_evidence|raw_response|source_units|request_digest/);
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
for(const recent of [false,true])test('numeric proof hold survives a supported semantic audit in an exception review batch recent='+recent,async t=>{
 const sentence='Buyer offered $75 per share, representing a 22% premium to closing price and a 20.5% premium to VWAP and included a dividend.';
 const f=await setup(t,{extractionProfile:recent?require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:profile,sourceAuditProfile:auditProfile,extractionPromptVersion:recent?'1.5.0':'1.4.0',
  roleSourceSelection:true,roleSourceSelectionVersion:'ordinary-role-source-selection/2',sourceText:sentence,
  candidateProofProcessing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'},
  extractionCandidateFactory(request){
   if(request.source_unit.text!==sentence)return [];
   const candidates=[{concept_id:'bid.proposal',quotation:sentence,value:{bidder:'Buyer',target:'Target',proposal_date:null,
    consideration:'$75 per share',source_binding_characterisation:null}},
   {concept_id:'process.consideration_calculation',quotation:sentence,value:{calculation_kind:'PREMIUM',subject:'Reported premium',
    inputs:[],formula:null,result_amount:'20.5',result_unit:'PERCENT',result_currency:null,result_basis:null,
    conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',
    related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',quotation:sentence}],
    reported_result_text:sentence,reported_result_clause:'a 20.5% premium to VWAP',reported_comparison_text:'VWAP'}}];
   return candidates.map(row=>({...row,field_evidence:Object.fromEntries(Object.keys(row.value).map(key=>
    [key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}));
  },sourceAuditFindingFactory(finding){return {...finding,concept_fit:{...finding.concept_fit,state:'SUPPORTED',
   reason:'Synthetic semantic support does not verify numeric occurrence.'}};}});
 const held=f.snapshot.candidates.find(row=>row.value.result_amount==='20.5');
 assert.equal(held.disposition,'review_queue');assert(!Object.hasOwn(held,'reported_result_proof'));
 const directory=require('node:path').join(f.saved.root,'selected-review-runtime-package');
 const auditRead=require('../lib/storylines/phase1c-candidate-source-audit-runner').readCandidateSourceAuditResult({
  analysis_snapshot:f.snapshot,profile:auditProfile,
  store:require('../lib/storylines/phase1c-candidate-source-audit-store').createFileCandidateSourceAuditStore({directory:require('node:path').join(directory,'analysis'),readOnly:true}),
  idempotency_key:require('../lib/storylines/local-analysis-runner').candidateSourceAuditInputKey(f.snapshot.analysis_snapshot_id,auditProfile),
  candidate_proof_context:require('../lib/server/saved-candidate-proof-context').loadSavedCandidateProofContext({directory,snapshot:f.snapshot})});
 const support=auditRead.audit.field_support_assessments.find(row=>row.candidate_id===held.candidate_id);
 assert.equal(support.evidence_state,'SUPPORTED');assert.equal(support.concept_fit.state,'SUPPORTED');
 assert.equal(auditRead.candidate_proof_holds.length,1);
 assert.equal(auditRead.candidate_proof_holds[0].state,'UNRESOLVED');
 assert.equal(auditRead.candidate_proof_holds[0].independent_of_semantic_audit,true);
 const result=await f.runtime.createBatch({job_id:f.saved.job.ordinary_analysis_job_id,mode:'EXCEPTION',
  selected_candidate_ids:[held.candidate_id],request_id:'33333333-3333-4333-8333-333333333333'},reviewer);
 assert.equal(result.result.batch.schema,recent?'storylines-ordinary-selected-review-batch/1.4.0':'storylines-ordinary-selected-review-batch/1.3.0');
 assert.equal(result.result.items[0].current_review_state,'PROPOSED');
 const reopened=await f.createRuntime().readBatch({job_id:f.saved.job.ordinary_analysis_job_id,
  selected_review_batch_id:result.result.batch.selected_review_batch_id},reviewer);
 assert.deepEqual(reopened.result.items,result.result.items);
 assert.equal(f.snapshot.candidates.find(row=>row.candidate_id===held.candidate_id).disposition,'review_queue');
});
