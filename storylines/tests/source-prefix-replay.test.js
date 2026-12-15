const test=require('node:test'),assert=require('node:assert/strict');
const {derivePrefixCandidateMap,deriveSourcePrefixReplay}=require('../lib/storylines/source-prefix-replay');
const {createCompletedModelRunRecord}=require('../lib/storylines/phase1a-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {createSourcePrefixReplayProvider,sourcePrefixReplayRanking}=require('../lib/storylines/source-prefix-replay');
const {reconstructSectionContext}=require('../lib/storylines/phase1a-section-context');
const {createPhase1AAnalysis}=require('../lib/storylines/phase1a-analysis');
const {createHash}=require('node:crypto');
function candidate(id){return{candidate_id:id,concept_id:'bid.proposal',source_unit_id:'unit0',document_id:'doc',
  value:{bidder:'Party A',consideration:'$30'},evidence:{quotation:'Party A offered $30'},field_evidence:{},
  supporting_evidence:[],context_field_support:{},disposition:'resolved',disposition_reason:'EXACT'};}
function request(id,manifest){const r={purpose:'source-unit-extraction',sequence_index:1,extraction_profile:{version:'2.1.0'},
  prompt_template:{digest:'prompt',version:'1.3.0'},source_unit:{source_unit_id:'unit1',text:'A revised offer'},section_manifest_id:manifest,
  preceding_context_checkpoint:{context_checkpoint_id:manifest,section_manifest_id:manifest,prior_result_digest:manifest,included_item_digest:manifest,
    next_sequence_index:1,prior_result_count:1,context_delivery:{omitted_item_count:0,omitted_item_digest:manifest}},
  section_context:{context_checkpoint_id:manifest,candidates:[{candidate_id:id,value:{consideration:'$30'}}],unresolved_references:[],
    delivery_summary:{omitted_item_count:0,omitted_item_digest:manifest}}};r.request_digest=modelRequestDigest(r);return r;}
function fixture(){const old=request('old','manifest-old'),fresh=request('new','manifest-new');
  const record=createCompletedModelRunRecord({analysis_run_id:'old-run',purpose:old.purpose,request:old,
    response:{provider:'original',model:'model',parameters:{},output:{candidates:[{value:{prior:{candidate_id:'old'}}}]},
      usage:{input_tokens:10,output_tokens:5,cost_usd:null,cost_basis:'NOT_REPORTED_BY_CLI'}},prompt_template_digest:'prompt',
    extraction_profile_version:'2.1.0',source_unit_digest:'source',started_at_ms:1,completed_at_ms:2});
  const units=[{source_unit_id:'unit0',text:'Party A offered $30'},{source_unit_id:'unit1',text:'A revised offer'}];
  return{record,fresh,mapArgs:{originalUnits:units,currentUnits:structuredClone(units),originalResults:{unit0:{candidates:[candidate('old')]}},
    currentResults:{unit0:{candidates:[candidate('new')]}},nextSequenceIndex:1}};}
test('prefix replay proves exact candidates and retains original generation provenance without a call',()=>{
  const f=fixture(),before=JSON.stringify(f);const map=derivePrefixCandidateMap(f.mapArgs);
  const replay=deriveSourcePrefixReplay({originalModelRun:f.record,request:f.fresh,candidateMap:map});
  assert.equal(replay.provider,'REPLAY_DERIVED');assert.equal(replay.output.candidates[0].value.prior.candidate_id,'new');
  assert.equal(replay.parameters.original_model_run_id,f.record.model_run_id);assert.equal(replay.parameters.original_usage.input_tokens,10);
  assert.equal(replay.usage.input_tokens,0);assert.equal(replay.parameters.new_model_calls,0);assert.equal(JSON.stringify(f),before);
});
test('changed source, value, owner and duplicate candidates refuse',()=>{
  for(const mutate of [f=>f.mapArgs.currentUnits[0].text='changed',f=>f.mapArgs.currentResults.unit0.candidates[0].value.consideration='$31',
    f=>f.mapArgs.currentResults.unit0.candidates[0].value.bidder='Party B',f=>f.mapArgs.currentResults.unit0.candidates.push(candidate('duplicate'))]){
    const f=fixture();mutate(f);assert.throws(()=>derivePrefixCandidateMap(f.mapArgs));
  }
});
test('changed prompt, supplied context, omission count or unknown references refuse',()=>{
  for(const mutate of [f=>f.fresh.prompt_template.version='1.2.0',f=>f.fresh.section_context.candidates[0].value.consideration='$31',
    f=>f.fresh.section_context.delivery_summary.omitted_item_count=1,f=>f.fresh.section_context.candidates[0].candidate_id='foreign']){
    const f=fixture();mutate(f);f.fresh.request_digest=modelRequestDigest(f.fresh);
    assert.throws(()=>deriveSourcePrefixReplay({originalModelRun:f.record,request:f.fresh,candidateMap:new Map([['old','new']])}));
  }
});

test('replay refuses a modified original response and unknown output reference',()=>{
  const f=fixture();f.record.response.output.candidates[0].value.prior.candidate_id='foreign';
  assert.throws(()=>deriveSourcePrefixReplay({originalModelRun:f.record,request:f.fresh,candidateMap:new Map([['old','new']])}),/ORIGINAL_ID_INVALID/);
  const rebuilt=createCompletedModelRunRecord({analysis_run_id:f.record.analysis_run_id,purpose:f.record.purpose,
    request:f.record.request,response:f.record.response,prompt_template_digest:f.record.prompt_template_digest,
    extraction_profile_version:f.record.extraction_profile_version,source_unit_digest:f.record.source_unit_digest,
    started_at_ms:1,completed_at_ms:2});
  assert.throws(()=>deriveSourcePrefixReplay({originalModelRun:rebuilt,request:f.fresh,candidateMap:new Map([['old','new']])}),/REFERENCE_UNMAPPED/);
});

test('equal-count changed context membership is not treated as harmless ordering',()=>{
  const f=fixture();f.fresh.section_context.candidates[0].value={consideration:'$30',bidder:'Party B'};
  f.fresh.request_digest=modelRequestDigest(f.fresh);
  assert.throws(()=>deriveSourcePrefixReplay({originalModelRun:f.record,request:f.fresh,candidateMap:new Map([['old','new']])}),/REQUEST_CONTENT_CHANGED/);
});

function rankingFixture(){
  const f=fixture(),units=[...f.mapArgs.originalUnits,{source_unit_id:'unit2',text:'Next live unit'}]
    .map(u=>({...u,text_sha256:createHash('sha256').update(u.text).digest('hex')}));
  const a={...candidate('old-a'),evidence:{...candidate('old-a').evidence,verification_state:'EXACT_UNIQUE_MATCH'}};
  const b={...candidate('old-z'),value:{bidder:'Party B',consideration:'$30'},
    evidence:{...candidate('old-z').evidence,quotation:'Party B offered $30',verification_state:'EXACT_UNIQUE_MATCH'}};
  const oldResults={unit0:{candidates:[a,b]},unit1:{candidates:[]}};
  const newResults={unit0:{candidates:[{...a,candidate_id:'new-z'},{...b,candidate_id:'new-a'}]},unit1:{candidates:[]}};
  const firstRequest={...f.record.request,sequence_index:0};firstRequest.request_digest=modelRequestDigest(firstRequest);
  const first=createCompletedModelRunRecord({analysis_run_id:f.record.analysis_run_id,purpose:f.record.purpose,
    request:firstRequest,response:f.record.response,prompt_template_digest:f.record.prompt_template_digest,
    extraction_profile_version:f.record.extraction_profile_version,source_unit_digest:f.record.source_unit_digest,
    started_at_ms:1,completed_at_ms:2});
  const profile={version:'2.1.0'};
  const provider=createSourcePrefixReplayProvider({originalRun:{completed_source_unit_ids:['unit0','unit1'],
    unit_results:oldResults,extraction_profile:profile,extraction_prompt_version:'1.3.0'},
    originalUnits:units,currentUnits:units,originalModelRuns:[first,f.record]});
  const manifest={section_manifest_id:'new-manifest',units:units.map((u,i)=>({...u,sequence_index:i}))};
  const args={provider,manifest,unitResults:newResults,nextSequenceIndex:1,currentUnit:units[1],runProfile:profile,promptVersion:'1.3.0'};
  return{provider,args,units,manifest,newResults};
}

test('checked replay tie-break retains old selection, default remains unchanged and new units get no override',async()=>{
  const f=rankingFixture();const replayRanking=sourcePrefixReplayRanking(f.args);
  const contextArgs={manifest:f.manifest,unitResults:f.newResults,nextSequenceIndex:1,currentUnit:f.units[1],
    selectorVersion:'ordered-section-context/2.0.0',limits:{max_context_items:1,max_context_bytes:10000}};
  const before=reconstructSectionContext(contextArgs);
  assert.equal(before.packet.candidates[0].candidate_id,'new-a');
  const replay=reconstructSectionContext({...contextArgs,replayRanking});
  assert.equal(replay.packet.candidates[0].candidate_id,'new-z');
  assert.deepEqual(reconstructSectionContext(contextArgs),before);
  const nextRanking=sourcePrefixReplayRanking({...f.args,nextSequenceIndex:2,currentUnit:f.units[2]});
  assert.equal(nextRanking,null);
  const next={...contextArgs,nextSequenceIndex:2,currentUnit:f.units[2]};
  assert.deepEqual(reconstructSectionContext({...next,replayRanking:nextRanking}),reconstructSectionContext(next));
  await assert.rejects(f.provider.complete({...request('new-z','new-manifest'),sequence_index:2}),/NEW_CALL_REFUSED/);
  assert.throws(()=>reconstructSectionContext({...next,replayRanking}),/RANKING_INVALID/);
});

test('live providers, arbitrary callback tokens and changed replay model contracts refuse',()=>{
  const f=rankingFixture();
  for(const provider of [{...f.provider,provider:'live'}, {...f.provider,sourcePrefixReplay:()=>({})}]){
    assert.throws(()=>createPhase1AAnalysis({sourceCore:{state:'READY'},provider}),/PROVIDER_REQUIRED/);
  }
  assert.throws(()=>sourcePrefixReplayRanking({...f.args,promptVersion:'1.2.0'}),/PROMPT_CHANGED/);
  assert.throws(()=>sourcePrefixReplayRanking({...f.args,runProfile:{version:'2.5.0'}}),/PROFILE_CHANGED/);
  assert.throws(()=>reconstructSectionContext({manifest:f.manifest,unitResults:{},nextSequenceIndex:0,currentUnit:f.units[0],
    selectorVersion:'ordered-section-context/2.0.0',limits:{max_context_items:1,max_context_bytes:10000},replayRanking:{}}),/RANKING_INVALID/);
});
