'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {answerSelectedEvidenceQuestion:answerCombinedQuestion}=require('../lib/server/combined-question-answer');
const file='.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json';
const available=fs.existsSync(file)&&fs.existsSync('.extract-runs/combined-question-check-20261017/parsed.json');
function fixture(id='R10') {
 const read=p=>JSON.parse(fs.readFileSync(p));
 const index=read(file),short=read('.extract-runs/combined-cli-shortlist-20261017/parsed.json').output.results.find(r=>r.question_id===id);
 const request=read('.extract-runs/combined-question-check-20261017/request.json');
 const answer=read('.extract-runs/combined-question-check-20261017/parsed.json').output.answers.find(a=>a.question_id===id);
 return {index,question:request.questions.find(q=>q.id===id).question,
   short:{results:[{...short,question_id:'question'}]},answer:{answers:[{...answer,question_id:'question'}]}};
}
test('real recorded question passes both stages and retains source context and exact owners',{skip:!available},async()=>{
 const f=fixture(),stages=[];
 const result=await answerCombinedQuestion({...f,expected_index_id:f.index.index_id,generate:async({stage,request})=>{
   stages.push(stage);assert.equal(request.questions.length,1);
   assert(!JSON.stringify(request).includes('required_source_indices'));
   return structuredClone(stage==='SHORTLIST'?f.short:f.answer);
 }});
 assert.deepEqual(stages,['SHORTLIST','ANSWER_CHECK']);
 assert(result.sources.some(s=>s.source_index===89&&s.role==='RECORD_CONTEXT'));
 for(const c of result.claims)assert.deepEqual(c.owner_event_ids,[...new Set(c.supporting_record_refs.map(ref=>f.index.records.find(r=>r.record_ref.record_id===ref.record_id).owner_event_id).filter(Boolean))]);
 assert.equal(result.meaning_acceptance,'NOT_ESTABLISHED');assert.equal(result.fact_acceptance,false);
});
test('stale reading prevents calls and malformed shortlist prevents the checker',{skip:!available},async()=>{
 const f=fixture();let calls=0;
 await assert.rejects(answerCombinedQuestion({...f,expected_index_id:'stale',generate:async()=>{calls++;}}),/revision changed/);
 assert.equal(calls,0);
 await assert.rejects(answerCombinedQuestion({...f,expected_index_id:f.index.index_id,generate:async()=>{calls++;return {results:[]};}}));
 assert.equal(calls,1);
});
test('source-only answer does not inherit an event from nearby retrieved facts',{skip:!available},async()=>{
 const f=fixture();for(const c of f.answer.answers[0].claims)for(const citation of c.citations)citation.record_ids=[];
 const result=await answerCombinedQuestion({...f,expected_index_id:f.index.index_id,
   generate:async({stage})=>structuredClone(stage==='SHORTLIST'?f.short:f.answer)});
 assert(result.claims.every(c=>c.owner_event_ids.length===0&&c.supporting_record_refs.length===0));
 assert(result.sources.every(p=>p.role==='QUOTED_SOURCE'));
});
test('a non-catalogue question uses the same path without expected answers',{skip:!available},async()=>{
 const f=fixture(),question='What made waiting for a higher Party 1 offer risky on September 21?';
 const result=await answerCombinedQuestion({...f,question,expected_index_id:f.index.index_id,
   generate:async({stage,request})=>{
     assert.equal(request.questions[0].question,question);
     // Synthetic test adaptation of saved evidence, not a new native model run.
     return structuredClone(stage==='SHORTLIST'?f.short:f.answer);
   }});
 assert.equal(result.question,question);
});
test('retained provider response cannot change retrieval after validation',{skip:!available},async()=>{
 const f=fixture(),original=structuredClone(f.short.results[0]);
 const result=await answerCombinedQuestion({...f,expected_index_id:f.index.index_id,
   generate:async({stage})=>{
     if(stage==='SHORTLIST')return f.short;
     f.short.results[0].fact_ids=['invented-after-validation'];
     f.short.results[0].passage_ids=[];
     return f.answer;
   }});
 assert.deepEqual(result.retrieval.fact_ids,original.fact_ids);
 assert.deepEqual(result.retrieval.passage_ids,original.passage_ids);
});
test('independent scope check withholds exhaustive prose despite valid quotations',{skip:!available},async()=>{
 const f=fixture(),stages=[];
 f.answer.answers[0].claims[0].text='There were exactly three Party 1 proposals in the complete Background.';
 f.answer.answers[0].limitations=['No other Party 1 proposals occurred.'];
 const result=await require('../lib/server/combined-question-answer').answerCombinedQuestion({...f,expected_index_id:f.index.index_id,
  generate:async({stage,request})=>{
   stages.push(stage);
   if(stage==='QUESTION_SCOPE')return {request_id:request.request_id,scope:'SELECTED_EVIDENCE',unit_definition:null,rationale:'A specific decision.'};
   if(stage==='ANSWER_SCOPE'){
    assert(request.claims.some(c=>c.text.includes('exactly three')));
    assert.deepEqual(request.limitations,['No other Party 1 proposals occurred.']);
    return {request_id:request.request_id,selected_scope_safe:false,reason:'An exhaustive total is not supported by selected passages.'};
   }
   return structuredClone(stage==='SHORTLIST'?f.short:f.answer);
  }});
 assert.deepEqual(stages,['QUESTION_SCOPE','SHORTLIST','ANSWER_CHECK','ANSWER_SCOPE']);
 assert.equal(result.status,'INSUFFICIENT_EVIDENCE');assert.deepEqual(result.claims,[]);assert.deepEqual(result.sources,[]);
});
