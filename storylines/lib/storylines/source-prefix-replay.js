'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('./phase0-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');
const {createCompletedModelRunRecord}=require('./phase1a-analysis');
const replayControllers=new WeakMap();
const replayRankings=new WeakMap();

function rewrite(value,map){
  if(Array.isArray(value))return value.map(v=>rewrite(v,map));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,
    k==='candidate_id'&&typeof v==='string' ? (assert(map.has(v),'PREFIX_REPLAY_REFERENCE_UNMAPPED'),map.get(v)) : rewrite(v,map)]));
  return value;
}
function candidateContent(c,map){
  return rewrite({concept_id:c.concept_id,value:c.value,document_id:c.document_id,source_unit_id:c.source_unit_id,
    evidence:c.evidence,field_evidence:c.field_evidence,supporting_evidence:c.supporting_evidence,
    context_field_support:c.context_field_support,disposition:c.disposition,disposition_reason:c.disposition_reason},map);
}
function derivePrefixCandidateMap({originalUnits,currentUnits,originalResults,currentResults,nextSequenceIndex}){
  assert(Number.isSafeInteger(nextSequenceIndex)&&nextSequenceIndex>=0,'PREFIX_REPLAY_SEQUENCE_INVALID');
  assert.deepEqual(currentUnits.slice(0,nextSequenceIndex+1),originalUnits.slice(0,nextSequenceIndex+1),'PREFIX_REPLAY_SOURCE_CHANGED');
  assert(currentUnits.length>nextSequenceIndex,'PREFIX_REPLAY_SOURCE_MISSING');
  const map=new Map();
  for(let i=0;i<nextSequenceIndex;i++){
    const id=currentUnits[i].source_unit_id,old=originalResults[id],fresh=currentResults[id];
    assert(old&&fresh,'PREFIX_REPLAY_RESULT_MISSING');
    assert.equal(old.candidates.length,fresh.candidates.length,'PREFIX_REPLAY_CANDIDATE_COUNT_CHANGED');
    const used=new Set();
    for(const candidate of old.candidates){
      const expected=candidateContent(candidate,map);
      const matches=fresh.candidates.filter(c=>!used.has(c.candidate_id)&&isDeepStrictEqual(candidateContent(c,new Map([...map.values()].map(id=>[id,id]))),expected));
      assert.equal(matches.length,1,'PREFIX_REPLAY_CANDIDATE_AMBIGUOUS_OR_CHANGED');
      assert(!map.has(candidate.candidate_id),'PREFIX_REPLAY_CANDIDATE_DUPLICATE');
      map.set(candidate.candidate_id,matches[0].candidate_id);used.add(matches[0].candidate_id);
    }
  }
  return map;
}
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
function requestContent(request,map){
  const result=rewrite(structuredClone(request),map);
  delete result.request_digest;delete result.section_manifest_id;
  const cp=result.preceding_context_checkpoint;
  for(const key of ['context_checkpoint_id','section_manifest_id','prior_result_digest','included_item_digest'])delete cp[key];
  delete cp.context_delivery.omitted_item_digest;
  delete result.section_context.context_checkpoint_id;
  delete result.section_context.delivery_summary.omitted_item_digest;
  for(const key of ['candidates','unresolved_references'])result.section_context[key].sort((a,b)=>canonical(a).localeCompare(canonical(b)));
  return result;
}
function deriveSourcePrefixReplay({originalModelRun,request,candidateMap}){
  assert.equal(originalModelRun.status,'COMPLETED','PREFIX_REPLAY_ORIGINAL_NOT_COMPLETED');
  const rebuilt=createCompletedModelRunRecord({analysis_run_id:originalModelRun.analysis_run_id,purpose:originalModelRun.purpose,
    request:originalModelRun.request,response:originalModelRun.response,prompt_template_digest:originalModelRun.prompt_template_digest,
    extraction_profile_version:originalModelRun.extraction_profile_version,source_unit_digest:originalModelRun.source_unit_digest,
    started_at_ms:originalModelRun.started_at_ms,completed_at_ms:originalModelRun.completed_at_ms});
  assert.equal(rebuilt.model_run_id,originalModelRun.model_run_id,'PREFIX_REPLAY_ORIGINAL_ID_INVALID');
  assert.equal(request.purpose,'source-unit-extraction','PREFIX_REPLAY_PURPOSE_INVALID');
  assert.equal(request.request_digest,modelRequestDigest(request),'PREFIX_REPLAY_REQUEST_DIGEST_INVALID');
  const identity=new Map([...candidateMap.values()].map(id=>[id,id]));
  assert.deepEqual(requestContent(originalModelRun.request,candidateMap),requestContent(request,identity),'PREFIX_REPLAY_REQUEST_CONTENT_CHANGED');
  const output=rewrite(originalModelRun.response.output,candidateMap);
  const provenance={schema:'source-prefix-replay/1',kind:'REPLAY_DERIVED',
    original_model_run_id:originalModelRun.model_run_id,original_request_digest:originalModelRun.request_digest,
    original_response_digest:originalModelRun.response_digest,derived_request_digest:request.request_digest,
    original_usage:structuredClone(originalModelRun.response.usage),candidate_id_map:Object.fromEntries(candidateMap),
    original_output_digest:contentId('prefix-replay-output',originalModelRun.response.output),derived_output_digest:contentId('prefix-replay-output',output),
    changed_output_fields:'candidate_id references only',new_model_calls:0,human_acceptance:false};
  return {provider:'REPLAY_DERIVED',model:'recorded-source-prefix',parameters:provenance,output,
    usage:{input_tokens:0,output_tokens:0,cost_usd:0},diagnostics:[]};
}
function createSourcePrefixReplayProvider({originalRun,originalUnits,originalModelRuns,currentUnits}){
  assert(currentUnits.length<=originalUnits.length,'PREFIX_REPLAY_NOT_PREFIX');
  assert.deepEqual(currentUnits,originalUnits.slice(0,currentUnits.length),'PREFIX_REPLAY_SOURCE_CHANGED');
  const data=structuredClone({originalRun,originalUnits,originalModelRuns,currentUnits});
  const count=data.originalRun.completed_source_unit_ids.length;
  assert(count>0&&count<=currentUnits.length,'PREFIX_REPLAY_PREFIX_COUNT_INVALID');
  assert.deepEqual(data.originalRun.completed_source_unit_ids,currentUnits.slice(0,count).map(u=>u.source_unit_id),'PREFIX_REPLAY_COMPLETED_PREFIX_INVALID');
  const records=new Map();
  for(let i=0;i<count;i++){
    const matches=data.originalModelRuns.filter(m=>m.status==='COMPLETED'&&m.purpose==='source-unit-extraction'&&m.request.sequence_index===i);
    assert.equal(matches.length,1,'PREFIX_REPLAY_MODEL_RECORD_AMBIGUOUS');records.set(i,matches[0]);
  }
  const token=Object.freeze({kind:'SOURCE_PREFIX_REPLAY'}),pending=new Map();let replays=0;
  replayControllers.set(token,{...data,count,records,pending});
  return {provider:'REPLAY_DERIVED',model:'recorded-source-prefix',parameters:{kind:'SOURCE_PREFIX_REPLAY'},
    sourcePrefixReplay:token,liveCallCount:0,get replayCallCount(){return replays;},
    async complete(request){
      assert(request.purpose==='source-unit-extraction'&&request.sequence_index<count,'PREFIX_REPLAY_NEW_CALL_REFUSED');
      const candidateMap=pending.get(request.sequence_index);assert(candidateMap,'PREFIX_REPLAY_PLAN_REQUIRED');
      const response=deriveSourcePrefixReplay({originalModelRun:records.get(request.sequence_index),request,candidateMap});
      replays++;return response;
    }};
}
function assertSourcePrefixReplayProvider(provider){
  if(provider.sourcePrefixReplay===undefined)return;
  assert(provider.provider==='REPLAY_DERIVED'&&provider.model==='recorded-source-prefix'&&provider.liveCallCount===0
    &&replayControllers.has(provider.sourcePrefixReplay),'PREFIX_REPLAY_PROVIDER_REQUIRED');
}
function sourcePrefixReplayRanking({provider,manifest,unitResults,nextSequenceIndex,currentUnit,runProfile,promptVersion}){
  assertSourcePrefixReplayProvider(provider);
  if(provider.sourcePrefixReplay===undefined)return null;
  const data=replayControllers.get(provider.sourcePrefixReplay);
  assert.deepEqual(manifest.units.map(u=>u.source_unit_id),data.currentUnits.map(u=>u.source_unit_id),'PREFIX_REPLAY_MANIFEST_CHANGED');
  if(nextSequenceIndex>=data.count)return null;
  assert.deepEqual(runProfile,data.originalRun.extraction_profile,'PREFIX_REPLAY_PROFILE_CHANGED');
  assert.equal(promptVersion,data.originalRun.extraction_prompt_version,'PREFIX_REPLAY_PROMPT_CHANGED');
  const {paragraph_ref, ...expectedUnit}=data.currentUnits[nextSequenceIndex];
  assert.deepEqual(currentUnit,expectedUnit,'PREFIX_REPLAY_SOURCE_CHANGED');
  assert.deepEqual(manifest.unit_provenance?.find(row=>row.source_unit_id===currentUnit.source_unit_id)?.paragraph_ref,
    paragraph_ref,'PREFIX_REPLAY_PARAGRAPH_CHANGED');
  const map=derivePrefixCandidateMap({originalUnits:data.originalUnits,currentUnits:data.currentUnits,
    originalResults:data.originalRun.unit_results,currentResults:unitResults,nextSequenceIndex});
  data.pending.set(nextSequenceIndex,map);
  const token=Object.freeze({kind:'SOURCE_PREFIX_REPLAY_RANKING'});
  replayRankings.set(token,{manifestId:manifest.section_manifest_id,nextSequenceIndex,
    reverse:new Map([...map].map(([oldId,newId])=>[newId,oldId]))});
  return token;
}
function assertSourcePrefixReplayRanking(token,manifestId,nextSequenceIndex){
  const data=replayRankings.get(token);
  assert(data&&data.manifestId===manifestId&&data.nextSequenceIndex===nextSequenceIndex,'PREFIX_REPLAY_RANKING_INVALID');
  return data;
}
function sourcePrefixReplayRankIdentity(token,manifestId,nextSequenceIndex,item){
  const data=assertSourcePrefixReplayRanking(token,manifestId,nextSequenceIndex);
  assert(item.kind==='candidate','PREFIX_REPLAY_UNRESOLVED_RANKING_UNSUPPORTED');
  assert(data.reverse.has(item.candidate_id),'PREFIX_REPLAY_RANK_ID_UNMAPPED');
  return data.reverse.get(item.candidate_id);
}
module.exports={derivePrefixCandidateMap,deriveSourcePrefixReplay,createSourcePrefixReplayProvider,
  assertSourcePrefixReplayProvider,sourcePrefixReplayRanking,sourcePrefixReplayRankIdentity,assertSourcePrefixReplayRanking};
