'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x).digest('hex');

test('explicit reviewed Board successor serves exact page event source and search selections without changing default',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-board-detail-consolidated-local-20261027-v1')) return;
  const saved=require('../lib/server/registered-metsera-board-detail-consolidated-reading'),R=require('../lib/server/registered-combined-reading-runtime');
  const directory='.extract-runs/metsera-board-detail-consolidated-local-20261027-v1';
  const receiptBytes=fs.readFileSync(directory+'/receipt.json');assert.equal(sha(receiptBytes),'fabb5fcc656abfe3f41f7836b4c90423e8c78c7baf3e4c2e4db2791fb0c2ea20');
  const receipt=JSON.parse(receiptBytes);assert.deepEqual(saved,require('../'+directory+'/local-registration.json'));
  assert.equal(saved.registration.reading_revision,'353ca0d494d08745017e90cc0413f6300fa73262e328b9d2008bca7248ce5ddf');
  for(const [file,hash]of Object.entries(receipt.files))assert.equal(sha(fs.readFileSync(directory+'/'+file)),hash);
  const runtime=R.createRegisteredCombinedReadingRuntime({registrations:[saved.registration],artifacts:{[saved.registration.registration_id]:saved.artifact}});
  const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[saved.search]});
  const selection=R.selectionOf(saved.registration),page=await runtime.readPage(selection);assert.equal(page.preview.draft.events.length,119);
  const eventId='occurrence:45333f0b39f8098f8103e0bd1be7f285866ad08ae8fbd1348d59695d5675091e',query={revision:selection.reading_revision,preview_id:saved.registration.preview_id};
  const events=await runtime.demand(selection,{...query,mode:'events',event_id:eventId});assert.equal(events.events[0].id,eventId);
  assert(events.events[0].card_support.length===2);assert(events.events[0].presentation.detail_reviews.adviceListReview);
  const sources=await runtime.demand(selection,{...query,mode:'sources',index:'19'});assert.equal(sources.source_units[0].index,19);
  const meta=await search.metadata(selection);assert.equal(meta.indexId,require('../server-data/metsera-board-valuations-search-binding.json').index_id);
  const results=await search.search(selection,{index:meta.indexId,q:'Party 2'});assert(results.results.length>0);
  for(const row of results.results.filter(r=>r.preview_link)){const url=new URL(row.preview_link,'http://localhost');assert.equal(url.searchParams.get('registration_key'),selection.registration_key);assert.equal(url.searchParams.get('reading_revision'),selection.reading_revision);}
  const original=R.METSERA_BOARD_VALUATIONS_20261018;
  for(const bad of [{...selection,reading_revision:original.reading_revision},{...selection,registration_key:original.registration_key},{...selection,transaction_id:'0'.repeat(64)}]){await assert.rejects(runtime.readPage(bad));await assert.rejects(search.metadata(bad));}
  for(const mode of [{mode:'events',event_id:eventId},{mode:'sources',index:'19'}])for(const bad of [{revision:original.reading_revision},{preview_id:original.preview_id}])await assert.rejects(runtime.demand(selection,{...query,...mode,...bad}),/REVISION_CHANGED/);
  assert.equal(require('../lib/server/current-private-readings').CURRENT_PRIVATE_READINGS.find(r=>r.registration.transaction_id===selection.transaction_id).registration.reading_revision,original.reading_revision);
  const response=()=>({statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}}),env={NODE_ENV:'development'};
  const pageHandler=require('../lib/server/registered-combined-reading-page').resolveRegisteredCombinedReadingPage;
  const {transaction_id,...selectors}=selection;
  for(const view of ['timeline','board','proposals','process','documents','advisers','background','search']){const result=await pageHandler({req:{},res:response(),params:{dealId:transaction_id},query:{dealId:transaction_id,...selectors,view},env},{authenticate:()=>true,runtimeProvider:()=>runtime,searchRuntimeProvider:()=>search});assert.equal(result.props.registeredCombinedUnavailable,null);}
  const handler=require('../lib/server/registered-combined-reading-api').createRegisteredCombinedReadingDemandHandler({environment:()=>env,authenticate:()=>true,runtimeProvider:()=>runtime});
  for(const extra of [{mode:'events',event_id:eventId},{mode:'sources',index:'19'}])for(const bad of [false,true]){const res=response();await handler({method:'GET',query:{...selection,...query,...extra,...(bad?{revision:original.reading_revision}:{})}},res);assert.equal(res.statusCode,bad?409:200);}
  const searchHandler=require('../lib/server/registered-combined-reading-search-api').createRegisteredCombinedReadingSearchHandler({environment:()=>env,authenticate:()=>true,runtimeProvider:()=>search});
  for(const bad of [false,true]){const res=response();await searchHandler({method:'GET',query:{...selection,index:meta.indexId,q:'Party 2',...(bad?{reading_revision:original.reading_revision}:{})}},res);assert.equal(res.statusCode,bad?404:200);}
});

test('default route registries resolve the explicit Board successor without replacing current reading',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-board-detail-consolidated-local-20261027-v1')) return;
  const R=require('../lib/server/registered-combined-reading-runtime'),saved=require('../lib/server/registered-metsera-board-detail-consolidated-reading');
  const runtime=R.createRegisteredCombinedReadingRuntime(),search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime}),selection=R.selectionOf(saved.registration);
  const page=await runtime.readPage(selection);assert.equal(page.preview.revision,saved.registration.reading_revision);
  const eventId='occurrence:45333f0b39f8098f8103e0bd1be7f285866ad08ae8fbd1348d59695d5675091e',query={revision:selection.reading_revision,preview_id:saved.registration.preview_id};
  assert.equal((await runtime.demand(selection,{...query,mode:'events',event_id:eventId})).events[0].id,eventId);
  assert.equal((await runtime.demand(selection,{...query,mode:'sources',index:'19'})).source_units[0].index,19);
  const meta=await search.metadata(selection),results=await search.search(selection,{index:meta.indexId,q:'Party 2'});assert(results.results.length>0);
  const old=R.METSERA_BOARD_VALUATIONS_20261018;assert.equal((await runtime.readPage(R.selectionOf(old))).preview.revision,old.reading_revision);
  assert.equal(require('../lib/server/current-private-readings').CURRENT_PRIVATE_READINGS.find(r=>r.registration.transaction_id===selection.transaction_id).registration.reading_revision,old.reading_revision);
  for(const bad of [{...selection,reading_revision:old.reading_revision},{...selection,registration_key:old.registration_key}]){await assert.rejects(runtime.readPage(bad));await assert.rejects(search.metadata(bad));}
});
