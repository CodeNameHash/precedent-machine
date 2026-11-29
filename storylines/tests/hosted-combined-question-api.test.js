'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHostedQuestionHandler}=require('../lib/server/hosted-combined-question-api');
const hash='a'.repeat(64),job_id='hosted-combined-question-job:'+hash;
const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:hash,reading_revision:hash};
function request(method='POST'){const input={...selection,index:'combined-search-index:'+hash,...(method==='POST'?{question:'Why this offer?'}:{job_id})};return {method,headers:{host:'example.test',origin:'https://example.test','x-forwarded-proto':'https','content-type':'application/json'},query:method==='POST'?{}:input,body:method==='POST'?input:undefined};}
async function call(handler,req){const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};await handler(req,res);return res;}
function setup(options={}){let submits=0,reads=0;const job={job_id,state:'QUEUED',request:{question:'Why this offer?',reviewer_id:'secret'},claim:{token:'secret'},answer:null,failure_code:null};return {counts:()=>({submits,reads}),handler:createHostedQuestionHandler({environment:()=>({VERCEL_ENV:'preview',STORYLINES_HOSTED_QUESTIONS_ENABLED:'1'}),authenticate:()=>({reviewer_id:'reviewer'}),runtimeProvider:()=>({submit:async input=>{assert.equal(input.reviewer_id,'reviewer');submits++;return job;},read:async()=>{reads++;return job;}}),...options})};}
test('authenticated submit and read are separate and private fields are omitted',async()=>{
 const s=setup();assert.equal((await call(s.handler,request())).code,202);
 const read=await call(s.handler,request('GET'));assert.equal(read.code,202);
 assert.deepEqual(s.counts(),{submits:1,reads:1});assert(!JSON.stringify(read.body).includes('secret'));
});
test('disabled, production and unauthenticated requests cannot access service',async()=>{
 for(const options of [{environment:()=>({VERCEL_ENV:'preview'})},{environment:()=>({VERCEL_ENV:'production',STORYLINES_HOSTED_QUESTIONS_ENABLED:'1'})},{authenticate:()=>{throw Error('unauthorised');}}]){
  const s=setup(options);assert((await call(s.handler,request())).code>=400);assert.deepEqual(s.counts(),{submits:0,reads:0});
 }
});
test('cross-origin and extra or malformed fields never submit',async()=>{
 for(const change of [r=>r.headers.origin='https://other.test',r=>r.body.reviewer_id='forged',r=>r.body.retry=true,r=>r.body.question='x',r=>r.body.reading_revision='bad']){
  const s=setup(),req=request();change(req);assert((await call(s.handler,req)).code>=400);assert.equal(s.counts().submits,0);
 }
});
test('stale claimed execution is shown as unknown, never as confirmed running',async()=>{
 const s=setup({clock:()=>Date.parse('2026-10-18T17:00:00Z'),runtimeProvider:()=>({read:async()=>({job_id,state:'RUNNING',claim:{started_at:'2026-10-18T16:00:00Z'},request:{question:'Why this offer?'},answer:null,failure_code:null})})});
 const response=await call(s.handler,request('GET'));
 assert.equal(response.code,200);assert.equal(response.body.state,'PENDING');
});
