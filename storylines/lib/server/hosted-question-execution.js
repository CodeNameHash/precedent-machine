'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {answerCombinedQuestion}=require('./combined-question-answer');
function checkIndex(index,expected){
 const {index_id,...body}=index;
 assert.equal(index_id,expected,'Search revision changed');
 assert.equal(index_id,contentId('combined-search-index',body),'Search index changed');
}
async function executeQuestion({index,question,generate}){
 checkIndex(index,index.index_id);
 const transcript=[];
 const answer=await answerCombinedQuestion({index,expected_index_id:index.index_id,question,generate:async({stage,request})=>{
  assert(transcript.length<4,'Question call limit exceeded');
  const output=structuredClone(await generate({stage,request}));
  transcript.push({stage,request_hash:contentId('hosted-question-stage',request),output});return structuredClone(output);
 }});
 return {answer,transcript};
}
async function verifyExecution({index,question,answer,transcript}){
 checkIndex(index,index.index_id);assert(Array.isArray(transcript)&&transcript.length>=1&&transcript.length<=4);
 let position=0;
 const replay=await answerCombinedQuestion({index,expected_index_id:index.index_id,question,generate:async({stage,request})=>{
  const row=transcript[position++];assert(row);assert.equal(row.stage,stage);assert.equal(row.request_hash,contentId('hosted-question-stage',request));
  return structuredClone(row.output);
 }});
 assert.equal(position,transcript.length);assert.deepEqual(replay,answer,'Saved answer differs from checked evidence');
}
module.exports={checkIndex,executeQuestion,verifyExecution};
