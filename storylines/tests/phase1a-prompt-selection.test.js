'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
const {reviseSectionFieldSupportRequest}=require('../lib/storylines/phase1a-field-support-prompt');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
function setup(){
  const fixture=createOrderedSectionFixture(),requests=[],store=createMemoryPhase1AStore();
  const provider=createModelProvider({provider:'offline',model:'recorded',parameters:{live_call:false},
    complete:async request=>{requests.push(structuredClone(request));return request.purpose==='section-reconciliation'
      ?{resolved_reference_ids:[],clarifications:[],links:[]}
      :{candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};}});
  const analysis=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(fixture),provider,store,extractionProfile:fixture.profile});
  const input={transaction_id:fixture.transactionId,admission_set_id:fixture.admissionSetId,
    extraction_profile_id:fixture.profile.profile_id,idempotency_key:'prompt-selection',ordered_section:fixture.orderedSection};
  return {analysis,input,requests,store};
}
test('explicit currency revision uses the 1.2 parent and cannot replace an existing selection',async()=>{
  const previous=setup(),next=setup();
  const a=await previous.analysis.startStorylineAnalysis({...previous.input,extraction_prompt_version:'1.2.0'});
  const b=await next.analysis.startStorylineAnalysis({...next.input,extraction_prompt_version:'1.3.0'});
  assert.notEqual(a.analysis_run_id,b.analysis_run_id);
  await previous.analysis.resumeStorylineAnalysis(a.analysis_run_id);
  await next.analysis.resumeStorylineAnalysis(b.analysis_run_id);
  assert.deepEqual(next.requests[0],require('../lib/storylines/phase1a-currency-support-prompt')
    .reviseSectionCurrencySupportRequest(previous.requests[0]).request);
  await assert.rejects(previous.analysis.startStorylineAnalysis({...previous.input,extraction_prompt_version:'1.3.0'}),/IDEMPOTENCY_KEY_CONFLICT/);
  const injected=setup(),start=await injected.analysis.startStorylineAnalysis({...injected.input,extraction_prompt_version:'1.2.0'});
  injected.store.updateRun(start.analysis_run_id,'queued',{extraction_prompt_version:'1.3.0'});
  await assert.rejects(injected.analysis.resumeStorylineAnalysis(start.analysis_run_id),/PROMPT_BINDING_INVALID/);
  assert.equal(injected.requests.length,0);
});
test('fresh Metsera cases render 1.3 through the API with identical frozen source and no live provider',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-phase2-development-g79B5n')) return;
  const fs=require('node:fs');
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const {reviseSectionCurrencySupportRequest}=require('../lib/storylines/phase1a-currency-support-prompt');
  const loaded=loadLocalSourceBundle({directory:'.extract-runs/metsera-phase2-development-g79B5n'});
  for(const id of ['pfizer','party2']){
    const directory='.extract-runs/metsera-proposal-development-20261018/';
    const parent=JSON.parse(fs.readFileSync(directory+id+'.request.json'));
    const input=JSON.parse(fs.readFileSync(directory+id+'.input.json'));
    const requests=[];
    const provider=createModelProvider({provider:'offline',model:'none',parameters:{live_call:false},complete:async request=>{
      requests.push(request);throw Error('OFFLINE_REQUEST_CAPTURED');
    }});
    const analysis=createPhase1AAnalysis({sourceCore:loaded.sourceCore,provider,store:createMemoryPhase1AStore(),extractionProfile:parent.extraction_profile});
    const started=await analysis.startStorylineAnalysis({...input,extraction_prompt_version:'1.3.0',idempotency_key:input.idempotency_key+'-currency-1.3'});
    await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    assert.equal(requests.length,1);
    assert.deepEqual(requests[0],reviseSectionCurrencySupportRequest(parent).request);
    assert.equal(requests[0].section_context.candidates.length,0);
  }
});
test('opt-in new-run prompt exactly reuses tested revision helper while omitted default is unchanged',async()=>{
  const old=setup(),next=setup();
  const a=await old.analysis.startStorylineAnalysis(old.input);
  const b=await next.analysis.startStorylineAnalysis({...next.input,extraction_prompt_version:'1.2.0'});
  assert.notEqual(a.analysis_run_id,b.analysis_run_id);
  assert.equal(Object.hasOwn(old.store.getRun(a.analysis_run_id),'extraction_prompt_binding'),false);
  await old.analysis.resumeStorylineAnalysis(a.analysis_run_id);
  await next.analysis.resumeStorylineAnalysis(b.analysis_run_id);
  assert.equal(old.requests[0].prompt_template.version,'1.0.0');
  assert.deepEqual(next.requests[0],reviseSectionFieldSupportRequest(old.requests[0]).request);
  const repeat=setup();const c=await repeat.analysis.startStorylineAnalysis(repeat.input);
  assert.equal(c.analysis_run_id,a.analysis_run_id);
  await repeat.analysis.resumeStorylineAnalysis(c.analysis_run_id);
  assert.deepEqual(repeat.requests,old.requests);
});
test('existing idempotency selection cannot be changed and an unpinned injected version cannot resume',async()=>{
  const s=setup(),started=await s.analysis.startStorylineAnalysis(s.input);
  await assert.rejects(s.analysis.startStorylineAnalysis({...s.input,extraction_prompt_version:'1.2.0'}),/IDEMPOTENCY_KEY_CONFLICT/);
  s.store.updateRun(started.analysis_run_id,'queued',{extraction_prompt_version:'1.2.0'});
  await assert.rejects(s.analysis.resumeStorylineAnalysis(started.analysis_run_id),/PROMPT_BINDING_INVALID/);
  assert.equal(s.requests.length,0);
  s.store.updateRun(started.analysis_run_id,'queued',{extraction_prompt_binding:contentId('analysis-extraction-prompt',{
    analysis_run_id:started.analysis_run_id,version:'1.2.0'}),extraction_prompt_start_input:{...s.input,extraction_prompt_version:'1.2.0'}});
  await assert.rejects(s.analysis.resumeStorylineAnalysis(started.analysis_run_id),/PROMPT_BINDING_INVALID/);
  const n=setup();await n.analysis.startStorylineAnalysis({...n.input,extraction_prompt_version:'1.2.0'});
  await assert.rejects(n.analysis.startStorylineAnalysis(n.input),/IDEMPOTENCY_KEY_CONFLICT/);
});
test('selected run cannot lose selector and pin while retaining its original start witness',async()=>{
  const s=setup(),started=await s.analysis.startStorylineAnalysis({...s.input,extraction_prompt_version:'1.2.0'});
  s.store.updateRun(started.analysis_run_id,'queued',{extraction_prompt_version:null,extraction_prompt_binding:null});
  await assert.rejects(s.analysis.resumeStorylineAnalysis(started.analysis_run_id),/PROMPT_BINDING_INVALID/);
  assert.equal(s.requests.length,0);
});
test('unsupported prompt versions, supplied pins and structural-range sources are rejected before transport',async()=>{
  const s=setup();
  await assert.rejects(s.analysis.startStorylineAnalysis({...s.input,extraction_prompt_version:'9'}),/VERSION_NOT_SUPPORTED/);
  await assert.rejects(s.analysis.startStorylineAnalysis({...s.input,extraction_prompt_binding:'forged'}),/BINDING_RESERVED/);
  await assert.rejects(s.analysis.startStorylineAnalysis({...s.input,extraction_prompt_version:'1.2.0',ordered_section:{
    ...s.input.ordered_section,collection_version:'storylines-ordered-structural-range-collection/1.0.0'}}),/STRUCTURAL_RANGE_NOT_SUPPORTED/);
  assert.equal(s.requests.length,0);
});
