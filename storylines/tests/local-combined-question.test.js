'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLocalQuestionHandler}=require('../lib/server/local-combined-question');
const revision='a'.repeat(64),index='combined-search-index:'+'b'.repeat(64),job_id='combined-question-job:'+'c'.repeat(64);
function req(method='POST'){return {method,headers:{host:'127.0.0.1:3024',origin:'http://127.0.0.1:3024','content-type':'application/json','x-storylines-local-search':'1'},socket:{remoteAddress:'127.0.0.1'},query:method==='GET'?{revision,index,job_id}:{},body:{revision,index,question:'Why was this rejected?'}};}
async function call(handler,request){const res={setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};await handler(request,res);return res;}
function setup(){let submits=0,reads=0,loads=0;return {counts:()=>({submits,reads,loads}),handler:createLocalQuestionHandler({environment:()=> 'development',resolve:()=>({indexId:index}),load:async()=>{loads++;return {prepared:{index:{index_id:index}}};},runtime:()=>({submit(){submits++;return {state:'RUNNING',job_id};},read(){reads++;return {state:'COMPLETE',job_id};}})})};}
test('POST submits once; GET only reads',async()=>{
 const s=setup();assert.equal((await call(s.handler,req())).code,202);assert.equal((await call(s.handler,req('GET'))).code,200);
 assert.deepEqual(s.counts(),{submits:1,reads:1,loads:2});
});
test('external, cross-origin, invalid and stale inputs cannot submit',async()=>{
 for(const change of [r=>r.socket.remoteAddress='10.0.0.1',r=>r.headers.origin='https://elsewhere.test',r=>r.body.retry=true,r=>r.body.index='combined-search-index:'+'d'.repeat(64),r=>r.body.question='x']){
  const s=setup(),r=req();change(r);assert((await call(s.handler,r)).code>=400);assert.equal(s.counts().submits,0);
 }
});
test('production is unavailable',async()=>{
 const h=createLocalQuestionHandler({environment:()=> 'production',runtime:()=>{throw Error('must not load');}});
 assert.equal((await call(h,req())).code,404);
});
test('changed loaded index cannot reach the job service',async()=>{
 let calls=0;const h=createLocalQuestionHandler({environment:()=> 'development',resolve:()=>({indexId:index}),
   load:async()=>({prepared:{index:{index_id:'changed'}}}),runtime:()=>{calls++;}});
 assert.equal((await call(h,req())).code,409);assert.equal(calls,0);
});
