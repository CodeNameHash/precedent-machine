'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {createHostedQuestionStore}=require('../lib/server/hosted-combined-question-store');
const {createJob,claimJob}=require('../lib/server/hosted-combined-question-job');
const {createHostedQuestionService,createHostedQuestionWorker}=require('../lib/server/hosted-combined-question-service');
const {createHostedQuestionHandler}=require('../lib/server/hosted-combined-question-api');
const table='storyline_combined_question_jobs';
function client(db){return {from(name){assert.equal(name,table);let mode='select',row,limit=25;const filters=[];
 const query={select(value){assert.equal(value,'state');return query;},eq(key,value){assert(['job_id','version','host_id','status'].includes(key));filters.push([key,value]);return query;},
 order(key,options){assert.equal(key,'created_at');assert.equal(options.ascending,true);return query;},limit(n){limit=n;return query;},
 insert(value){mode='insert';row=value;return query;},update(value){mode='update';row=value;return query;},
 async execute(single){try{let values=[],sql;
  if(mode==='insert'){const keys=Object.keys(row);values=Object.values(row);sql=`insert into ${table} (${keys.join(',')}) values (${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning state`;}
  else {const where=filters.map(([key,value])=>{values.push(value);return `${key}=$${values.length}`;}).join(' and ');
   if(mode==='update'){const assignments=Object.entries(row).map(([key,value])=>{values.push(value);return `${key}=$${values.length}`;});sql=`update ${table} set ${assignments.join(',')} where ${where} returning state`;}
   else {values.push(limit);sql=`select state from ${table} where ${where} order by created_at limit $${values.length}`;}}
  const rows=(await db.query(sql,values)).rows;return {data:single?(rows[0]||null):rows,error:null};
 }catch(error){return {data:null,error};}},single(){return query.execute(true);},maybeSingle(){return query.execute(true);},then(resolve,reject){return query.execute(false).then(resolve,reject);}};return query;}};}
test('real database denies browser access and atomically claims each question once',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon,authenticated,service_role;');
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261018161612_combined_question_jobs.sql'),'utf8'));
 for(const role of ['anon','authenticated','service_role']){
  const row=(await db.query("select has_table_privilege($1,$2,'select') as read,has_table_privilege($1,$2,'delete') as remove",[role,table])).rows[0];
  assert.deepEqual(row,{read:role==='service_role',remove:false});
 }
 await db.exec('set role anon');await assert.rejects(db.query(`select * from ${table}`),/permission denied/);await db.exec('reset role; set role service_role');
 const h='a'.repeat(64),request={selection:{selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:h,reading_revision:h},registration_id:'registered-combined-reading:'+h,binding_id:'registered-combined-reading-binding:'+h,index_id:'combined-search-index:'+h,question:'Why this offer?',reviewer_id:'reviewer',host_id:'local',pipeline:'combined-question-answer/2'};
 const store=createHostedQuestionStore({client:client(db)}),job=createJob(request);
 assert.deepEqual(await store.create(job),job);assert.deepEqual(await store.create(job),job);
 assert.equal((await store.listQueued({hostId:'local'})).length,1);
 const first=claimJob(job,{token:'00000000-0000-4000-8000-000000000000',worker_id:'first'});
 const second=claimJob(job,{token:'00000000-0000-4000-8000-000000000001',worker_id:'second'});
 const claimed=await Promise.all([store.compareAndSwap(job,first),store.compareAndSwap(job,second)]);
 assert.equal(claimed.filter(Boolean).length,1);assert.deepEqual(await store.listQueued({hostId:'local'}),[]);
 assert.equal((await store.get(job.job_id)).state,'RUNNING');
 await assert.rejects(db.query(`update ${table} set state='{}'::jsonb`),/check constraint/);
});
test('authenticated question survives database reopen with checked Metsera sources and no repeat execution',async t=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261018161612_combined_question_jobs.sql'),'utf8'));
 await db.exec('set role service_role');
 const read=p=>JSON.parse(fs.readFileSync(p));
 const index=read('.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
 const short=read('.extract-runs/combined-cli-shortlist-20261017/parsed.json').output.results.find(r=>r.question_id==='R10');
 const checked=read('.extract-runs/combined-question-check-20261017/parsed.json').output.answers.find(r=>r.question_id==='R10');
 const question=read('.extract-runs/combined-question-check-20261017/request.json').questions.find(r=>r.id==='R10').question;
 const h='a'.repeat(64),selection={selection_kind:'COMBINED_READING',registration_key:'test-metsera',transaction_id:h,reading_revision:h};
 const metadata={indexId:index.index_id,registrationId:'registered-combined-reading:'+h,bindingId:'registered-combined-reading-binding:'+h};
 const input={index,registration_id:metadata.registrationId,binding_id:metadata.bindingId,reading_revision:h};
 const searchRuntime={metadata:async selected=>{assert.deepEqual(selected,selection);return metadata;},questionInput:async()=>input};
 const store=()=>createHostedQuestionStore({client:client(db)});
 const handler=createHostedQuestionHandler({environment:()=>({VERCEL_ENV:'preview',STORYLINES_HOSTED_QUESTIONS_ENABLED:'1'}),
  authenticate:req=>{if(req.headers.authorization!=='test-reviewer')throw Error('Unauthorised');return {reviewer_id:'reviewer'};},
  runtimeProvider:()=>createHostedQuestionService({store:store(),searchRuntime,hostId:'local'})});
 async function call(method,fields,authorised=true){
  const req={method,headers:{host:'example.test',origin:'https://example.test','x-forwarded-proto':'https','content-type':'application/json',authorization:authorised?'test-reviewer':''},query:method==='GET'?fields:{},body:method==='POST'?fields:undefined};
  const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  await handler(req,res);return res;
 }
 const submission={...selection,index:index.index_id,question};
 assert.equal((await call('POST',submission,false)).code,401);
 const queued=await call('POST',submission);assert.equal(queued.code,202);assert.equal(queued.body.state,'QUEUED');
 const lookup={...selection,index:index.index_id,job_id:queued.body.job_id};
 assert.equal((await call('GET',lookup)).body.state,'QUEUED');
 let calls=0;
 const worker=createHostedQuestionWorker({store:store(),hostId:'local',workerId:'local',loadInput:async()=>input,
  generator:()=>async({stage,request})=>{calls++;
   if(stage==='QUESTION_SCOPE')return {request_id:request.request_id,scope:'SELECTED_EVIDENCE',unit_definition:null,rationale:'Specified decision.'};
   if(stage==='ANSWER_SCOPE')return {request_id:request.request_id,selected_scope_safe:true,reason:'Specified decision only.'};
   return structuredClone(stage==='SHORTLIST'?{results:[{...short,question_id:'question'}]}:{answers:[{...checked,question_id:'question'}]});
  }});
 assert.equal((await worker.runOne()).state,'COMPLETE');assert.equal(calls,4);
 const reopened=await call('GET',lookup);assert.equal(reopened.code,200);assert.equal(reopened.body.state,'COMPLETE');
 assert(reopened.body.answer.sources.length>0);assert(reopened.body.answer.claims.every(claim=>claim.citations.length>0));
 assert.equal(reopened.body.transcript,undefined);assert.equal(reopened.body.claim,undefined);
 assert.deepEqual((await call('POST',submission)).body.answer,reopened.body.answer);
 assert.equal((await worker.runOne()).state,'IDLE');assert.equal(calls,4);
 assert.equal((await call('GET',{...lookup,reading_revision:'b'.repeat(64)})).code,409);
 const original=await store().get(queued.body.job_id),altered=structuredClone(original);
 altered.answer.claims[0].owner_event_ids=['invented'];
 const {answer_id,...body}=altered.answer;
 altered.answer.answer_id=require('../lib/storylines/phase0-analysis').contentId('combined-question-answer',body);
 await db.query(`update ${table} set state=$1 where job_id=$2`,[altered,original.job_id]);
 assert.equal((await call('GET',lookup)).code,503);assert.equal(calls,4);
});
