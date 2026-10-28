'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const HEX=/^[a-f0-9]{64}$/;
const ID=prefix=>new RegExp('^'+prefix+':[a-f0-9]{64}$');
const SAFE=/^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,127}$/;
const SCHEMA='hosted-combined-question-job/1';
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
function timestamp(value){assert.equal(new Date(value).toISOString(),value,'Invalid job timestamp');}
function validateRequest(request){
  assert(exact(request,['selection','registration_id','binding_id','index_id','question','reviewer_id','host_id','pipeline']), 'Invalid question request');
  assert(exact(request.selection,['selection_kind','registration_key','transaction_id','reading_revision']));
  assert.equal(request.selection.selection_kind,'COMBINED_READING');
  assert(SAFE.test(request.selection.registration_key)&&HEX.test(request.selection.transaction_id)&&HEX.test(request.selection.reading_revision));
  assert(ID('registered-combined-reading').test(request.registration_id));
  assert(ID('registered-combined-reading-binding').test(request.binding_id));
  assert(ID('combined-search-index').test(request.index_id));
  assert(typeof request.question==='string'&&request.question.trim().length>=3&&request.question.length<=512);
  assert(SAFE.test(request.reviewer_id)&&SAFE.test(request.host_id));
  assert.equal(request.pipeline,'combined-question-answer/2');
}
function validateJob(job){
  assert(exact(job,['schema','job_id','request','state','version','created_at','updated_at','claim','answer','transcript','failure_code']));
  assert(job.state==='COMPLETE'?Array.isArray(job.transcript)&&job.transcript.length>=1&&job.transcript.length<=4:job.transcript===null);
  assert.equal(job.schema,SCHEMA);validateRequest(job.request);
  assert.equal(job.job_id,contentId('hosted-combined-question-job',{schema:SCHEMA,request:job.request}));
  assert(Number.isSafeInteger(job.version)&&job.version>=0);timestamp(job.created_at);timestamp(job.updated_at);
  assert(job.updated_at>=job.created_at);
  if(job.state==='QUEUED')assert(job.version===0&&job.claim===null&&job.answer===null&&job.failure_code===null);
  else{
    assert(exact(job.claim,['token','worker_id','started_at']));
    assert(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(job.claim.token)&&SAFE.test(job.claim.worker_id));timestamp(job.claim.started_at);
    assert(job.claim.started_at>=job.created_at&&job.claim.started_at<=job.updated_at);
    if(job.state==='RUNNING')assert(job.version===1&&job.answer===null&&job.failure_code===null);
    else if(job.state==='COMPLETE'){
      assert(job.version===2&&job.failure_code===null&&job.answer);
      const {answer_id,...body}=job.answer;
      assert.equal(answer_id,contentId('combined-question-answer',body));
      assert.equal(body.index_id,job.request.index_id);assert.equal(body.question,job.request.question);
      assert.equal(body.schema,'combined-question-answer/1');assert.equal(body.fact_acceptance,false);
      assert.equal(body.human_review,'NOT_REVIEWED');
    }else{
      assert(['FAILED','RECOVERY_REQUIRED'].includes(job.state));
      assert(job.version===2&&job.answer===null&&/^[A-Z][A-Z0-9_]{0,79}$/.test(job.failure_code));
    }
  }
  assert(Buffer.byteLength(JSON.stringify(job))<=1500000,'Question result exceeds storage limit');
  return job;
}
function createJob(request,now=new Date().toISOString()){
  validateRequest(request);const body={schema:SCHEMA,request:structuredClone(request)};
  return validateJob({...body,job_id:contentId('hosted-combined-question-job',body),state:'QUEUED',version:0,
    created_at:now,updated_at:now,claim:null,answer:null,transcript:null,failure_code:null});
}
function claimJob(job,{token,worker_id},now=new Date().toISOString()){
  validateJob(job);assert.equal(job.state,'QUEUED');
  return validateJob({...structuredClone(job),state:'RUNNING',version:1,updated_at:now,
    claim:{token,worker_id,started_at:now}});
}
function finishJob(job,{token,answer=null,transcript=null,failure_code=null,recovery=false},now=new Date().toISOString()){
  validateJob(job);assert.equal(job.state,'RUNNING');assert.equal(job.claim.token,token);
  assert(!!answer!==!!failure_code);
  return validateJob({...structuredClone(job),state:answer?'COMPLETE':recovery?'RECOVERY_REQUIRED':'FAILED',version:2,
    updated_at:now,answer:structuredClone(answer),transcript:structuredClone(transcript),failure_code});
}
function validateTransition(previous,next){
  validateJob(previous);validateJob(next);
  assert.equal(next.job_id,previous.job_id);assert.deepEqual(next.request,previous.request);
  assert.equal(next.created_at,previous.created_at);assert(next.updated_at>=previous.updated_at);
  assert.equal(next.version,previous.version+1);
  assert(previous.state==='QUEUED'&&next.state==='RUNNING'||previous.state==='RUNNING'&&['COMPLETE','FAILED','RECOVERY_REQUIRED'].includes(next.state));
  if(previous.claim)assert.deepEqual(next.claim,previous.claim);
}
module.exports={createJob,claimJob,finishJob,validateJob,validateRequest,validateTransition};
