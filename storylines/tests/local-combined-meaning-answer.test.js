'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLocalMeaningAnswerHandler}=require('../lib/server/local-combined-meaning-answer');
const revision='a'.repeat(64),index='index';
const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:'c'.repeat(64),reading_revision:revision};
const {contentId}=require('../lib/storylines/phase0-analysis');
function normalAnswer(){const body={schema:'combined-search-answer/1',delivery:{selection},lineage:{current_index_id:index,current_preview_revision:revision},findings:[]};
  return {...body,answer_id:contentId('combined-search-answer',body)};}
const request=()=>({method:'GET',socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:3024',origin:'http://127.0.0.1:3024','x-storylines-local-search':'1'},query:{revision,index,example:'board-proposal-reasons'}});
async function send(req,environment='development'){
  let called=false;const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  await createLocalMeaningAnswerHandler({environment:()=>environment,resolve:r=>r===revision?{selection,indexId:index}:null,
    runtimeProvider:()=>({answer:async()=>{called=true;return normalAnswer();}})})(req,res);
  return {...res,called};
}
test('local saved example requires loopback, exact Host/Origin and header, never production',async()=>{
  assert.equal((await send(request())).code,200);
  for(const mutate of [r=>{r.socket.remoteAddress='8.8.8.8';},r=>{r.headers.host='example.com';},r=>{r.headers.origin='http://example.com';},r=>{delete r.headers['x-storylines-local-search'];}]){
    const req=request();mutate(req);const res=await send(req);assert.equal(res.code,404);assert.equal(res.called,false);
  }
  const prod=await send(request(),'production');assert.equal(prod.code,404);assert.equal(prod.called,false);
});
test('local links retain the normal answer identity and require its exact registered selection and URLs',()=>{
  const {toLocalMeaningAnswer}=require('../lib/server/local-combined-meaning-answer');
  const normal=normalAnswer(),event_id='occurrence:'+'1'.repeat(64);
  const link={event_id,href:require('../lib/server/registered-combined-reading-search').normalEventLink(selection,event_id)};
  const claim={owning_events:[link],context_events:[link]};
  normal.findings=[{owning_event:link,decision:claim,proposal:claim,reasons:[claim],conditions:[claim],qualifications:[],related_communications:[]}];
  delete normal.answer_id;normal.answer_id=contentId('combined-search-answer',normal);
  const before=structuredClone(normal),value=toLocalMeaningAnswer({answer:normal,selection,indexId:index});
  assert.equal(value.local_delivery.normal_answer_id,normal.answer_id);assert.notEqual(value.answer_id,normal.answer_id);
  assert.deepEqual(normal,before);
  const href=value.findings[0].reasons[0].context_events[0].href;
  assert(href.startsWith('/storylines/admin/prototype/lawyer-timeline?'));assert(href.includes('revision='+revision));assert(!href.includes('latest'));
  assert.throws(()=>toLocalMeaningAnswer({answer:normal,selection:{...selection,reading_revision:'d'.repeat(64)},indexId:index}),/BINDING/);
  const wrong=structuredClone(normal);wrong.findings[0].owning_event.href='/another-route';delete wrong.answer_id;wrong.answer_id=contentId('combined-search-answer',wrong);
  assert.throws(()=>toLocalMeaningAnswer({answer:wrong,selection,indexId:index}),/LINK/);
});
test('local saved example has no latest fallback and rejects arbitrary queries, wrong versions and writes',async()=>{
  for(const mutate of [r=>{delete r.query.revision;},r=>{r.query.q='Different question';},r=>{r.query.example='anything';}]){
    const req=request();mutate(req);const res=await send(req);assert.equal(res.code,400);assert.equal(res.called,false);
  }
  const wrong=request();wrong.query.revision='b'.repeat(64);assert.equal((await send(wrong)).code,404);
  const stale=request();stale.query.index='changed';assert.equal((await send(stale)).code,409);
  const post=request();post.method='POST';assert.equal((await send(post)).code,405);
});
test('existing3024 server loads the saved answer from the repository, not the bundled route directory',{
  skip:process.env.METSERA_LOCAL_HTTP_TEST!=='1'
},async()=>{
  const query=new URLSearchParams({revision:'5d25b8d9accf133656257968a9f475d0ed4919c12accd10132af637da11261fd',
    index:'combined-search-index:1eb4079a1a5ee8e26f73b35b24509c9072990aac66d1d82d79128ee789531020',example:'board-proposal-reasons'});
  const response=await fetch('http://127.0.0.1:3024/api/storylines/local-combined-meaning-answer?'+query,
    {headers:{'X-Storylines-Local-Search':'1'},signal:AbortSignal.timeout(30000)});
  assert.equal(response.status,200);const answer=await response.json();
  assert.equal(answer.findings.length,7);assert.deepEqual(answer.withheld_findings.map(row=>row.id),['m003']);
  assert.equal(answer.delivery.provider_calls,0);
});
