'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {answerCombinedQuestion}=require('../lib/server/combined-question-answer');
function fixture(){
  const body={background_passages:[{passage_id:'p1',source_index:0,text:'Party 1 offered $10.'}],records:[],events:[]};
  const index={...body,index_id:contentId('combined-search-index',body)};
  return {index,expected_index_id:index.index_id,question:'How many Party 1 proposals?'};
}
function response(stage,request){
  if(stage==='QUESTION_SCOPE')return {request_id:request.request_id,scope:'COMPLETE_BACKGROUND',unit_definition:'Distinct Party 1 offers.',rationale:'Asks for a total.'};
  if(stage==='COMPLETE_SCAN')return {request_id:request.request_id,unit_definition:request.questions[0].unit_definition,
    examined:[{passage_id:'p1',item_keys:['offer'],reason:'Initial offer.'}],items:[{key:'offer',label:'Party 1: $10',citations:[{passage_id:'p1',quotation:'Party 1 offered $10.'}]}],ambiguities:[]};
  assert.equal(stage,'COMPLETE_AUDIT');
  return {request_id:request.request_id,examined_passage_ids:['p1'],missing_items:[],unsupported_item_keys:[],duplicate_groups:[],ambiguities:[]};
}
test('count route uses the whole source and never a shortlist',async()=>{
  const stages=[];const result=await answerCombinedQuestion({...fixture(),generate:async({stage,request})=>{stages.push(stage);return response(stage,request);}});
  assert.deepEqual(stages,['QUESTION_SCOPE','COMPLETE_SCAN','COMPLETE_AUDIT']);
  assert.equal(result.enumeration.total,1);assert.equal(result.complete_source_examination,true);
  assert.equal(result.sources[0].text,'Party 1 offered $10.');
  assert.deepEqual(result.claims[0].owner_event_ids,[]);assert.equal(result.fact_acceptance,false);
});
test('unresolved full review never returns a partial total',async()=>{
  const result=await answerCombinedQuestion({...fixture(),generate:async({stage,request})=>{
    const output=response(stage,request);if(stage==='COMPLETE_AUDIT')output.ambiguities=['Could be a repeated offer.'];return output;
  }});
  assert.equal(result.enumeration.total,null);assert.deepEqual(result.claims,[]);assert.equal(result.status,'INSUFFICIENT_EVIDENCE');
  assert.equal(result.candidate_items.length,1);assert.equal(result.candidate_items[0].review_status,'UNRESOLVED');
  assert.equal(result.sources.length,1);
});
test('undefined unit asks for definition without starting source calls',async()=>{
  let calls=0;const result=await answerCombinedQuestion({...fixture(),generate:async({request})=>{
    calls++;return {request_id:request.request_id,scope:'NEEDS_DEFINITION',unit_definition:null,rationale:'Does proposal include counters?'};
  }});
  assert.equal(calls,1);assert.equal(result.enumeration,null);assert.equal(result.status,'INSUFFICIENT_EVIDENCE');
});
test('stale scope response stops before source calls',async()=>{
  let calls=0;await assert.rejects(answerCombinedQuestion({...fixture(),generate:async({stage,request})=>{
    calls++;return {...response(stage,request),request_id:'stale'};
  }}),/scope changed/);assert.equal(calls,1);
});
test('misclassified count cannot enter the partial retrieval path',async()=>{
 let calls=0;await assert.rejects(answerCombinedQuestion({...fixture(),generate:async({request})=>{
  calls++;return {request_id:request.request_id,scope:'SELECTED_EVIDENCE',unit_definition:null,rationale:'Incorrect classification.'};
 }}),/cannot use selected evidence/);assert.equal(calls,1);
});
