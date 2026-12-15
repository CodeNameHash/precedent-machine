'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createJob,claimJob,finishJob,validateJob,validateTransition}=require('../lib/server/hosted-combined-question-job');
const {createHostedQuestionService,createHostedQuestionWorker,recoverSavedExecution}=require('../lib/server/hosted-combined-question-service');
const hash='a'.repeat(64),now='2026-10-18T16:00:00.000Z';
const indexBody={background_passages:[],records:[],events:[]};
const index={...indexBody,index_id:contentId('combined-search-index',indexBody)};
const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:hash,reading_revision:hash};
const request={selection,registration_id:`registered-combined-reading:${hash}`,binding_id:`registered-combined-reading-binding:${hash}`,index_id:index.index_id,question:'Why was this offer rejected?',reviewer_id:'reviewer',host_id:'local',pipeline:'combined-question-answer/2'};
function memoryStore(){
 const jobs=new Map();
 return {jobs,async create(job){if(!jobs.has(job.job_id))jobs.set(job.job_id,structuredClone(job));return structuredClone(jobs.get(job.job_id));},
 async get(id){return structuredClone(jobs.get(id)||null);},
 async listQueued({hostId,limit}){return structuredClone([...jobs.values()].filter(j=>j.state==='QUEUED'&&j.request.host_id===hostId).slice(0,limit));},
 async compareAndSwap(previous,next){validateTransition(previous,next);if(jobs.get(previous.job_id)?.version!==previous.version)return null;jobs.set(next.job_id,structuredClone(next));return structuredClone(next);}};
}
function result(){const body={schema:'combined-question-answer/1',index_id:request.index_id,question:request.question,fact_acceptance:false,human_review:'NOT_REVIEWED'};return {...body,answer_id:contentId('combined-question-answer',body)};}
function worker(store,onCall,extra={}){return createHostedQuestionWorker({store,hostId:'local',workerId:'worker',clock:()=>now,loadInput:async()=>({index,registration_id:request.registration_id,binding_id:request.binding_id,reading_revision:hash}),generator:()=>async({request:input})=>{await onCall();return {request_id:input.request_id,scope:'NEEDS_DEFINITION',unit_definition:null,rationale:'Specify which offer.'};},...extra});}
test('question identity isolates reviewers and versions; terminal states cannot restart',()=>{
 const job=createJob(request,now);
 assert.notEqual(createJob({...request,reviewer_id:'other'},now).job_id,job.job_id);
 assert.notEqual(createJob({...request,selection:{...selection,reading_revision:'b'.repeat(64)}},now).job_id,job.job_id);
 const running=claimJob(job,{token:'00000000-0000-4000-8000-000000000000',worker_id:'worker'},now);
 const complete=finishJob(running,{token:running.claim.token,answer:result(),transcript:[{stage:'test'}]},now);
 validateTransition(job,running);validateTransition(running,complete);
 assert.throws(()=>claimJob(complete,{token:running.claim.token,worker_id:'worker'},now));
 assert.throws(()=>validateJob({...complete,answer:{...complete.answer,question:'Altered'}}));
 assert.throws(()=>finishJob(running,{token:'wrong',answer:result()},now));
});
test('two workers race for one question and only the winner executes',async()=>{
 const store=memoryStore();await store.create(createJob(request,now));let calls=0;
 const answer=async()=>{calls++;return result();};
 const outcomes=await Promise.all([worker(store,answer).runOne(),worker(store,answer).runOne()]);
 assert.equal(calls,1);assert.deepEqual(outcomes.map(x=>x.state).sort(),['CLAIM_LOST','COMPLETE']);
 assert.equal((await worker(store,answer).runOne()).state,'IDLE');assert.equal(calls,1);
});
test('uncertain execution is retained and never automatically retried after restart',async()=>{
 const store=memoryStore();await store.create(createJob(request,now));let calls=0;
 const answer=async()=>{calls++;throw Error('connection lost');};
 assert.equal((await worker(store,answer).runOne()).state,'RECOVERY_REQUIRED');
 assert.equal((await worker(store,answer).runOne()).state,'IDLE');assert.equal(calls,1);
});
test('wrong source version stops before model execution',async()=>{
 const store=memoryStore();await store.create(createJob(request,now));let calls=0;
 const outcome=await worker(store,async()=>{calls++;return result();},{loadInput:async()=>({index:{index_id:'wrong'}})}).runOne();
 assert.equal(outcome.state,'RECOVERY_REQUIRED');assert.equal(calls,0);
});
test('submission and reads never execute; reads verify ownership and current binding',async()=>{
 const store=memoryStore();let metadata={indexId:request.index_id,registrationId:request.registration_id,bindingId:request.binding_id};
 const service=createHostedQuestionService({store,hostId:'local',clock:()=>now,searchRuntime:{metadata:async()=>metadata}});
 const input={selection,index_id:request.index_id,question:request.question,reviewer_id:'reviewer'};
 const first=await service.submit(input),again=await service.submit(input);
 assert.equal(first.job_id,again.job_id);assert.equal(store.jobs.size,1);
 const read={job_id:first.job_id,selection,index_id:request.index_id,reviewer_id:'reviewer'};
 assert.equal((await service.read(read)).state,'QUEUED');
 await assert.rejects(service.read({...read,reviewer_id:'other'}),/Unknown question/);
 await assert.rejects(service.read({...read,selection:{...selection,reading_revision:'b'.repeat(64)}}),/revision changed/);
 metadata={...metadata,bindingId:'changed'};
 await assert.rejects(service.read(read),/binding changed/);
});
test('saved answer is replayed through evidence checks without model calls',async()=>{
 const store=memoryStore();const queued=await store.create(createJob(request,now));let calls=0;
 await worker(store,async()=>{calls++;}).runOne();
 const service=createHostedQuestionService({store,hostId:'local',searchRuntime:{
  metadata:async()=>({indexId:request.index_id,registrationId:request.registration_id,bindingId:request.binding_id}),
  questionInput:async()=>({index})}});
 const input={job_id:queued.job_id,selection,index_id:request.index_id,reviewer_id:'reviewer'};
 assert.equal((await service.read(input)).answer.status,'INSUFFICIENT_EVIDENCE');assert.equal(calls,1);
 const altered=store.jobs.get(queued.job_id);
 const {answer_id,...body}=altered.answer;
 body.claims=[{text:'Exactly 999 proposals were made.',citations:[]}];
 altered.answer={...body,answer_id:contentId('combined-question-answer',body)};
 await assert.rejects(service.read(input),/differs from checked evidence/);
 await assert.rejects(service.submit({selection,index_id:request.index_id,question:request.question,reviewer_id:'reviewer'}),/differs from checked evidence/);
 assert.equal(calls,1);
});
test('changed index bytes cannot execute even with the original ID',async()=>{
 const store=memoryStore();await store.create(createJob(request,now));let calls=0;
 const outcome=await worker(store,async()=>{calls++;},{loadInput:async()=>({index:{...index,events:[{event_id:'forged'}]},registration_id:request.registration_id,binding_id:request.binding_id,reading_revision:hash})}).runOne();
 assert.equal(outcome.state,'RECOVERY_REQUIRED');assert.equal(calls,0);
});
test('lost completion save is recoverable from checked local evidence without another model call',async()=>{
 const store=memoryStore(),job=await store.create(createJob(request,now));let calls=0,execution;
 const cas=store.compareAndSwap;
 store.compareAndSwap=async(previous,next)=>next.state==='COMPLETE'?null:cas(previous,next);
 const outcome=await worker(store,async()=>{calls++;},{saveExecution:async(claimed,result)=>{execution={job_id:claimed.job_id,claim_token:claimed.claim.token,...result};}}).runOne();
 assert.equal(outcome.state,'SAVE_UNCERTAIN');assert.equal((await store.get(job.job_id)).state,'RUNNING');
 assert.equal((await worker(store,async()=>{calls++;}).runOne()).state,'IDLE');
 store.compareAndSwap=cas;
 const recovered=await recoverSavedExecution({store,job_id:job.job_id,execution,clock:()=>now,loadInput:async()=>({index,registration_id:request.registration_id,binding_id:request.binding_id,reading_revision:hash})});
 assert.equal(recovered.state,'COMPLETE');assert.equal(calls,1);
});
test('death after claim does not requeue or execute on worker restart',async()=>{
 const store=memoryStore(),job=await store.create(createJob(request,now));
 await store.compareAndSwap(job,claimJob(job,{token:'00000000-0000-4000-8000-000000000000',worker_id:'dead'},now));
 assert.equal((await worker(store,()=>{throw Error('must not execute');}).runOne()).state,'IDLE');
 assert.equal((await store.get(job.job_id)).state,'RUNNING');
});
