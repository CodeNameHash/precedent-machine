'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createJob,claimJob,finishJob,validateJob}=require('./hosted-combined-question-job');
const {checkIndex,executeQuestion,verifyExecution}=require('./hosted-question-execution');
function createHostedQuestionService({store,searchRuntime,hostId,clock=()=>new Date().toISOString()}){
  async function verify(request){
    const metadata=await searchRuntime.metadata(request.selection);
    assert.equal(metadata.indexId,request.index_id,'Search revision changed');
    assert.equal(metadata.registrationId,request.registration_id,'Registration changed');
    assert.equal(metadata.bindingId,request.binding_id,'Reading binding changed');
    return metadata;
  }
  async function read({job_id,selection,index_id,reviewer_id}){
    const job=await store.get(job_id);assert(job,'Unknown question');validateJob(job);
    assert.equal(job.job_id,job_id,'Unknown question');
    assert.equal(job.request.reviewer_id,reviewer_id,'Unknown question');
    assert.deepEqual(job.request.selection,selection,'Reading revision changed');
    assert.equal(job.request.index_id,index_id,'Search revision changed');await verify(job.request);
    if(job.state==='COMPLETE'){
      const input=await searchRuntime.questionInput(selection);
      checkIndex(input.index,index_id);
      await verifyExecution({index:input.index,question:job.request.question,answer:job.answer,transcript:job.transcript});
    }
    return job;
  }
  async function submit({selection,index_id,question,reviewer_id}){
    const metadata=await searchRuntime.metadata(selection);
    assert.equal(metadata.indexId,index_id,'Search revision changed');
    const saved=await store.create(createJob({selection,registration_id:metadata.registrationId,binding_id:metadata.bindingId,
      index_id,question,reviewer_id,host_id:hostId,pipeline:'combined-question-answer/2'},clock()));
    return read({job_id:saved.job_id,selection,index_id,reviewer_id});
  }
  return {submit,read};
}
function createHostedQuestionWorker({store,hostId,workerId,loadInput,generator,saveExecution=async()=>{},clock=()=>new Date().toISOString(),token=randomUUID}){
  let active=false;
  async function runOne(){
    if(active)return {state:'BUSY'};active=true;
    try{
      const queued=(await store.listQueued({hostId,limit:1}))[0];if(!queued)return {state:'IDLE'};
      validateJob(queued);assert.equal(queued.request.host_id,hostId);
      const claimed=claimJob(queued,{token:token(),worker_id:workerId},clock());
      if(!await store.compareAndSwap(queued,claimed))return {state:'CLAIM_LOST'};
      let outcome;
      try{
        const input=await loadInput(claimed.request);
        assert.equal(input.index.index_id,claimed.request.index_id,'Search revision changed');
        assert.equal(input.registration_id,claimed.request.registration_id,'Registration changed');
        assert.equal(input.binding_id,claimed.request.binding_id,'Reading binding changed');
        assert.equal(input.reading_revision,claimed.request.selection.reading_revision,'Reading revision changed');
        checkIndex(input.index,claimed.request.index_id);
        const generate=await generator(structuredClone(claimed));
        const result=await executeQuestion({index:structuredClone(input.index),question:claimed.request.question,generate});
        await saveExecution(structuredClone(claimed),structuredClone(result));
        outcome=finishJob(claimed,{token:claimed.claim.token,...result},clock());
      }catch{
        outcome=finishJob(claimed,{token:claimed.claim.token,failure_code:'QUESTION_EXECUTION_UNCERTAIN',recovery:true},clock());
      }
      if(!await store.compareAndSwap(claimed,outcome))return {state:'SAVE_UNCERTAIN',job_id:claimed.job_id};
      return {state:outcome.state,job_id:claimed.job_id};
    }finally{active=false;}
  }
  return {runOne};
}
async function recoverSavedExecution({store,job_id,execution,loadInput,clock=()=>new Date().toISOString()}){
 const job=await store.get(job_id);validateJob(job);assert.equal(job.job_id,job_id);
 assert.equal(job.state,'RUNNING','Only interrupted running jobs can be recovered');
 assert.equal(execution.job_id,job_id);assert.equal(execution.claim_token,job.claim.token);
 const input=await loadInput(job.request);
 assert.equal(input.registration_id,job.request.registration_id);assert.equal(input.binding_id,job.request.binding_id);
 assert.equal(input.reading_revision,job.request.selection.reading_revision);checkIndex(input.index,job.request.index_id);
 await verifyExecution({index:input.index,question:job.request.question,answer:execution.answer,transcript:execution.transcript});
 const next=finishJob(job,{token:job.claim.token,answer:execution.answer,transcript:execution.transcript},clock());
 return store.compareAndSwap(job,next);
}
module.exports={createHostedQuestionService,createHostedQuestionWorker,recoverSavedExecution};
