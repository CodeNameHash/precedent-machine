'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {executeQuestion,verifyExecution}=require('../lib/server/hosted-question-execution');
const {contentId}=require('../lib/storylines/phase0-analysis');
test('recorded Metsera answer replays exact sources and rejects altered claims, owners and quotes',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
 const read=p=>JSON.parse(fs.readFileSync(p));
 const index=read('.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
 const short=read('.extract-runs/combined-cli-shortlist-20261017/parsed.json').output.results.find(r=>r.question_id==='R10');
 const checked=read('.extract-runs/combined-question-check-20261017/parsed.json').output.answers.find(r=>r.question_id==='R10');
 const question=read('.extract-runs/combined-question-check-20261017/request.json').questions.find(r=>r.id==='R10').question;
 let calls=0;
 const result=await executeQuestion({index,question,generate:async({stage,request})=>{
  calls++;
  if(stage==='QUESTION_SCOPE')return {request_id:request.request_id,scope:'SELECTED_EVIDENCE',unit_definition:null,rationale:'Specified decision.'};
  if(stage==='ANSWER_SCOPE')return {request_id:request.request_id,selected_scope_safe:true,reason:'Specified decision only.'};
  return structuredClone(stage==='SHORTLIST'?{results:[{...short,question_id:'question'}]}:{answers:[{...checked,question_id:'question'}]});
 }});
 await verifyExecution({index,question,...result});assert.equal(calls,4);assert(result.answer.claims.length>0);
 for(const change of [a=>a.claims[0].text='Exactly 999 offers.',a=>a.claims[0].owner_event_ids=['invented'],a=>a.claims[0].citations[0].quotation='Invented quotation.']){
  const answer=structuredClone(result.answer);change(answer);const {answer_id,...body}=answer;answer.answer_id=contentId('combined-question-answer',body);
  await assert.rejects(verifyExecution({index,question,...result,answer}));
 }
 const transcript=structuredClone(result.transcript);
 transcript.find(row=>row.stage==='ANSWER_CHECK').output.answers[0].claims[0].citations[0].quotation='Invented quotation.';
 await assert.rejects(verifyExecution({index,question,...result,transcript}));
 assert.equal(calls,4);
});
