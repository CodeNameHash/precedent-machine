'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createLawyerReadingDemandClient}=require('../lib/client/lawyer-reading-demand-client');

const revision='1'.repeat(64),previewId='combined-lawyer-reading-preview:'+'2'.repeat(64),eventId='occurrence:'+'3'.repeat(64);
function reply(value,{ok=true,status=200,headers={}}={}) {
  const text=JSON.stringify(value);return {ok,status,headers:{get:name=>headers[name.toLowerCase()]??null},text:async()=>text};
}
const common=mode=>({schema:'storylines-lawyer-reading-demand/1.0.0',revision,preview_id:previewId,mode});

test('client maps exact revision-bound event, source, view and search requests',async()=>{
  const calls=[],fetcher=async(url,options)=>{calls.push({url,options});const mode=new URL(url,'http://local').searchParams.get('mode');
    if(mode==='events')return reply({...common(mode),events:[{id:eventId}]});
    if(mode==='sources')return reply({...common(mode),all:false,source_units:[{index:4,text:'Exact source.'}]});
    if(mode==='view')return reply({...common(mode),view:'documents',event_ids:[eventId]});
    return reply({...common(mode),query:{view:'timeline',kind:'all',q:'full detail'},event_ids:[eventId],detail_matches:[]});};
  const client=createLawyerReadingDemandClient({revision,previewId,fetcher});
  assert.deepEqual((await client.events([eventId])).map(row=>row.id),[eventId]);
  assert.deepEqual(await client.sources([4]),[{index:4,text:'Exact source.'}]);
  assert.deepEqual(await client.view('documents'),[eventId]);
  assert.deepEqual((await client.search({view:'timeline',kind:'all',q:'full detail'})).eventIds,[eventId]);
  for(const call of calls) {
    const url=new URL(call.url,'http://local');assert.equal(url.pathname,'/api/storylines/lawyer-reading-demand');
    assert.equal(url.searchParams.get('revision'),revision);assert.equal(url.searchParams.get('preview_id'),previewId);
    assert.equal(call.options.method,'GET');assert.equal(call.options.cache,'no-store');
    assert.equal(call.options.credentials,'same-origin');
    assert.equal(call.options.headers['X-Storylines-Local-Reading'],'1');
  }
  assert.deepEqual(new URL(calls[0].url,'http://local').searchParams.getAll('event_id'),[eventId]);
});

test('registered client sends and verifies the exact combined reading binding',async()=>{
  const registrationId='registered-combined-reading:'+'4'.repeat(64);
  const bindingId='registered-combined-reading-binding:'+'5'.repeat(64);
  const requestContext={selection_kind:'COMBINED_READING',registration_key:'metsera-combined-reading-v4',
    transaction_id:'6'.repeat(64),reading_revision:revision};
  let call;
  const client=createLawyerReadingDemandClient({revision,previewId,
    endpoint:'/api/storylines/registered-combined-reading-demand',requestContext,
    registrationId,bindingId,fetcher:async(url,options)=>{call={url,options};return reply({
      ...common('events'),registration_id:registrationId,binding_id:bindingId,
      events:[{id:eventId}]});}});
  assert.deepEqual((await client.events([eventId])).map(row=>row.id),[eventId]);
  const url=new URL(call.url,'http://local');
  for(const [key,value] of Object.entries(requestContext))assert.equal(url.searchParams.get(key),value);
  assert.equal(url.pathname,'/api/storylines/registered-combined-reading-demand');
  assert.deepEqual(call.options.headers,{});
  await assert.rejects(createLawyerReadingDemandClient({revision,previewId,
    endpoint:'/api/storylines/registered-combined-reading-demand',requestContext,
    registrationId,bindingId,fetcher:async()=>reply({...common('events'),
      registration_id:registrationId,binding_id:'registered-combined-reading-binding:'+'0'.repeat(64),
      events:[{id:eventId}]})}).events([eventId]),/invalid/i);
  assert.throws(()=>createLawyerReadingDemandClient({revision,previewId,
    endpoint:'/api/storylines/registered-combined-reading-demand',
    requestContext:{...requestContext,reading_revision:'0'.repeat(64)},
    registrationId,bindingId}),/invalid/i);
});

test('client refuses rebound identities, reordered events, malformed JSON and oversized bodies',async()=>{
  const run=fetcher=>createLawyerReadingDemandClient({revision,previewId,fetcher}).events([eventId]);
  await assert.rejects(run(async()=>reply({...common('events'),revision:'9'.repeat(64),events:[{id:eventId}]})),/invalid/i);
  await assert.rejects(run(async()=>reply({...common('events'),events:[{id:'occurrence:'+'4'.repeat(64)}]})),/invalid/i);
  await assert.rejects(run(async()=>({ok:true,headers:{get(){return null;}},text:async()=>'{'})),/invalid/i);
  await assert.rejects(run(async()=>({ok:true,headers:{get(){return '2000001';}},text:async()=>''})),/display limit/i);
  await assert.rejects(run(async()=>reply({error:'Saved detail unavailable.'},{ok:false,status:503})),/Saved detail unavailable/);
});

test('client stops an oversized streamed response before buffering the whole body',async()=>{
  let reads=0,cancelled=false;const chunk=new Uint8Array(1100000);
  const fetcher=async()=>({ok:true,headers:{get(){return null;}},body:{getReader(){return {
    async read(){reads++;return reads<=2?{done:false,value:chunk}:{done:true};},async cancel(){cancelled=true;}
  };}}});
  await assert.rejects(createLawyerReadingDemandClient({revision,previewId,fetcher}).events([eventId]),/display limit/i);
  assert.equal(reads,2);assert.equal(cancelled,true);
});

test('prepared detail cannot borrow another event or reading version',async()=>{
  const detail={schema:'combined-event-detail/1',event:{event_id:eventId},binding:{reading_revision:revision}};
  const run=preparedDetail=>createLawyerReadingDemandClient({revision,previewId,
    fetcher:async()=>reply({...common('events'),events:[{id:eventId,preparedDetail}]})}).events([eventId]);
  assert.deepEqual((await run(detail))[0].preparedDetail,detail);
  await assert.rejects(run({...detail,event:{event_id:'occurrence:'+'8'.repeat(64)}}),/invalid/i);
  await assert.rejects(run({...detail,binding:{reading_revision:'8'.repeat(64)}}),/invalid/i);
  await assert.rejects(run({...detail,schema:'unknown'}),/invalid/i);
});

test('browser demand dependency graph has no Node-only or server runtime dependency',()=>{
  const root=path.join(__dirname,'..'),start=path.join(root,'lib/client/lawyer-reading-demand-client.js');
  const seen=new Set(),queue=[start];
  while(queue.length) {
    const file=queue.pop();if(seen.has(file))continue;seen.add(file);
    const source=fs.readFileSync(file,'utf8');
    assert.doesNotMatch(source,/require\(['"]node:/);assert.doesNotMatch(source,/\bBuffer\b/);
    assert.equal(file.includes(path.join('lib','server')),false);
    for(const match of source.matchAll(/require\(['"](\.\.?\/[^'"]+)['"]\)/g)) {
      let dependency=path.resolve(path.dirname(file),match[1]);if(!path.extname(dependency))dependency+='.js';
      queue.push(dependency);
    }
  }
  assert(seen.has(path.join(root,'lib/storylines/lawyer-reading-demand-contract.js')));
});
