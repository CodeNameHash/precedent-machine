'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const prepared=require('../lib/server/prepared-process-summary');
const {createRegisteredCombinedReadingDemandHandler}=require('../lib/server/registered-combined-reading-api');

const selection={selection_kind:'COMBINED_READING',registration_key:'documents-safety',
  transaction_id:'1'.repeat(64),reading_revision:'2'.repeat(64)};
const binding={...selection,registration_id:'registered-combined-reading:'+'3'.repeat(64),
  binding_id:'registered-combined-reading-binding:'+'4'.repeat(64),
  preview_id:'combined-lawyer-reading-preview:'+'5'.repeat(64),
  fact_account_id:'combined-fact-account:'+'6'.repeat(64),
  event_account_id:'combined-event-account:'+'7'.repeat(64),
  source_account_id:'ordinary-chronological-account:'+'8'.repeat(64),
  layout_id:'combined-lawyer-reading-layout:'+'9'.repeat(64),
  source_index_id:'combined-lawyer-reading-source-index:'+'a'.repeat(64)};
const eventId='occurrence:'+'b'.repeat(64);
const detailBinding={reading_revision:selection.reading_revision,
  fact_account_id:binding.fact_account_id,event_account_id:binding.event_account_id,
  source_account_id:binding.source_account_id,layout_id:binding.layout_id,
  source_index_id:binding.source_index_id};

function fixture(key='test') {
  const event={id:eventId,date:{start:'2025-01-01'},source_units:[0],
    card:{kind:'proposal',title:'Merger Agreement draft',points:[]},detail_scope:'PROCESS_VIEW',
    preparedDetail:{schema:'combined-event-detail/1',event:{event_id:eventId},binding:{
      reading_revision:selection.reading_revision,fact_account_id:binding.fact_account_id}}};
  const page={dealName:'Target / Bidder',binding,preview:{revision:selection.reading_revision,
    draft:{events:[event]},sourceUnits:[],demand:{preview_id:binding.preview_id}}};
  const process={schema:'storylines-lawyer-reading-demand/1.0.0',revision:selection.reading_revision,
    preview_id:binding.preview_id,mode:'view',view:'process',event_ids:[eventId],
    events:[structuredClone(event)],detail_scope:'PROCESS_VIEW',registration_id:binding.registration_id,
    binding_id:binding.binding_id};
  const documents={schema:'storylines-lawyer-reading-demand/1.0.0',revision:selection.reading_revision,
    preview_id:binding.preview_id,mode:'view',view:'documents',event_ids:[eventId],events:[{
      ...structuredClone(event),preparedDetail:{schema:'combined-event-detail/1',event:{event_id:eventId},
        binding:structuredClone(detailBinding)}}],registration_id:binding.registration_id,binding_id:binding.binding_id};
  return {schema:prepared.SCHEMA,key,selection,source_hashes:{'server-data/source.gz':'a'.repeat(64)},
    page,process,documents};
}

function assertRejected(value) {
  assert.throws(()=>prepared.validateSummary(value,selection),/PREPARED_PROCESS_/);
}

function response() {
  return {headers:{},statusCode:200,setHeader(key,value){this.headers[key]=value;},
    status(value){this.statusCode=value;return this;},json(value){this.value=value;return this;}};
}

function demandQuery(extra={}) {
  return {...selection,mode:'view',view:'documents',revision:selection.reading_revision,
    preview_id:binding.preview_id,...extra};
}

test('prepared Documents cache binds every event to the page source and detail identities',()=>{
  const original=fixture();
  for(const mutate of [
    value=>value.documents.events[0].id='occurrence:'+'c'.repeat(64),
    value=>value.documents.events[0].source_units=[1],
    value=>value.documents.events[0].card.title='Unbound document',
    value=>value.documents.events[0].preparedDetail.binding.source_index_id='wrong',
    value=>value.documents.revision='d'.repeat(64),
    value=>value.documents.preview_id='combined-lawyer-reading-preview:'+'e'.repeat(64),
    value=>value.documents.registration_id='registered-combined-reading:'+'f'.repeat(64),
    value=>value.documents.binding_id='registered-combined-reading-binding:'+'0'.repeat(64),
  ]) {
    const value=structuredClone(original);mutate(value);assertRejected(value);
  }
});

test('Inphi Documents cache accepts only a points subset, never changed terms',()=>{
  const value=fixture('inphi');
  value.page.preview.draft.events[0].card.points=[{label:'Initial price',value:'$100'}];
  value.process.events[0].card.points=[];
  value.documents.events[0].card.points=[{label:'Initial price',value:'$100'}];
  prepared.validateSummary(value,selection);
  value.documents.events[0].card.title='Changed term';
  assertRejected(value);
});

test('Documents demand returns only a matching prepared response and refuses stale selectors',async()=>{
  const value=fixture();let runtimeReads=0;
  const handler=createRegisteredCombinedReadingDemandHandler({environment:()=>({NODE_ENV:'development'}),
    authenticate(){},processLoader(){return {process:value.process,documents:value.documents};},
    runtimeProvider(){runtimeReads++;return {demand:async()=>({fallback:true})};}});
  let res=response();await handler({method:'GET',query:demandQuery()},res);
  assert.equal(res.statusCode,200);assert.deepEqual(res.value,value.documents);assert.equal(runtimeReads,0);
  for(const extra of [{revision:'1'.repeat(64)},{preview_id:'combined-lawyer-reading-preview:'+'1'.repeat(64)}]){
    res=response();await handler({method:'GET',query:demandQuery(extra)},res);
    assert.equal(res.statusCode,409);assert.equal(runtimeReads,0);
  }
});

test('installed Documents caches preserve the compiler response for every reading',async()=>{
  const {index,files}=await require('../scripts/compile-process-summaries.cjs').compileAll();
  for(const entry of index.entries){
    const compiled=JSON.parse(files.get(entry.path));
    const loaded=prepared.loadPreparedProcessSummary(entry.selection);
    assert(loaded,entry.key+' prepared summary is unavailable');
    assert.deepEqual(loaded.documents,compiled.documents,entry.key+' Documents response changed');
  }
});
