'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const directory='.extract-runs/combined-context-product-successor-20260914/';

test('saved800d uses authenticated normal reader, search and event routes with exact immutable bindings',async(t)=>{
  if (skipWithoutLocalRun(t, directory+'registration.json')) return;
  const registration=JSON.parse(fs.readFileSync(directory+'registration.json'));
  const mapping=JSON.parse(fs.readFileSync(directory+'search-binding.json'));
  const rr=require('../lib/server/registered-combined-reading-runtime');
  const sr=require('../lib/server/registered-combined-reading-search');
  assert.deepEqual(rr.METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914,registration);
  assert.deepEqual(sr.DEFAULT_SEARCH_BINDINGS.find(row=>row.registration_id===registration.registration_id),mapping);
  assert.equal(sr.DEFAULT_SEARCH_BINDINGS[0].registration_id,rr.METSERA_COMBINED_READING_V4.registration_id);
  assert.equal(sr.DEFAULT_SEARCH_BINDINGS[1].registration_id,rr.METSERA_COMBINED_READING_FINAL_20260914.registration_id);
  const selection=rr.selectionOf(registration),secret='fixture-only-not-real-secret-123';
  const env={NODE_ENV:'development',STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([{login:'reader',reviewer_id:'fixture-reader',secret}])};
  const context={env,req:{headers:{authorization:'Basic '+Buffer.from('reader:'+secret).toString('base64')}},
    res:{setHeader(){}},params:{dealId:registration.transaction_id},query:{dealId:registration.transaction_id,
      selection_kind:selection.selection_kind,registration_key:selection.registration_key,reading_revision:selection.reading_revision}};
  const page=require('../lib/server/registered-combined-reading-page').resolveRegisteredCombinedReadingPage;
  const reading=await page(context);assert.equal(reading.props.registeredCombinedReading.revision,registration.reading_revision);
  const {filterBoardAttendance,selectEvents}=require('../lib/storylines/lawyer-reading-views');
  const events=reading.props.registeredCombinedReading.draft.events;
  const attended=filterBoardAttendance(events,'Goldman');
  assert.deepEqual(attended.map(row=>row.id),[
    'occurrence:f2cd0458f22257bdc0fdff0dcf7b03965b455020ad804f8c4d5f10bf9331f112',
    'occurrence:deb9a5e581564ffe09d84d78d0e94db47c0ed2103750e10629d30f862b432f90',
    'occurrence:1997a72e8b581fa2ec107f2b852a4cb9ac5b78439c092df090396834afe4182f'
  ]);
  const full=JSON.parse(fs.readFileSync(`${rr.PREVIEW_DIRECTORY}/${registration.reading_revision}.json`));
  const mentions=selectEvents(full.draft.events,{view:'board',query:'Goldman'});
  assert.equal(mentions.length,4);
  assert.deepEqual(filterBoardAttendance(mentions,'Goldman').map(row=>row.id),attended.map(row=>row.id));
  assert.equal(filterBoardAttendance(events,'Paul, Weiss').length,15);
  const runtime=rr.createRegisteredCombinedReadingRuntime();
  const feedbackId='occurrence:920b5d4a288a3046411736b4aed797f865fe176e70cdaa81c2e511c6be7507a9';
  const boardId='occurrence:dfe645d55d7a2ef3219f009771585c6534c03eab31d031e8258f8a83329de9d2';
  const details=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,
    preview_id:registration.preview_id,event_id:[feedbackId,boardId]});
  const feedback=details.events.find(row=>row.id===feedbackId).preparedDetail;
  const board=details.events.find(row=>row.id===boardId).preparedDetail;
  const inbound=feedback.inbound_relationships.find(row=>row.source_event_id===boardId);
  assert.equal(inbound.target_event_id,feedbackId);
  assert.deepEqual(inbound.proof,board.related_events.find(row=>row.event.event_id===feedbackId).proof);
  assert.equal(inbound.proof.owner_event_id,boardId);
  assert.deepEqual(inbound.proof.references.map(row=>row.source_indices),[[67],[67]]);
  assert.deepEqual(feedback.related_events,[]);
  assert.match(reading.props.registeredCombinedReading.demand.endpoint,/^\/api\/storylines\/registered-/);
  const metadata=(await page({...context,query:{...context.query,view:'search'}})).props.registeredCombinedSearch.metadata;
  assert.equal(metadata.indexId,mapping.index_id);assert.equal(metadata.preparationId,mapping.preparation_id);
  const results=await sr.registeredCombinedReadingSearchRuntime().search(selection,{q:'fairness',index:metadata.indexId});
  const owner=results.results.find(row=>row.kind==='OWNER_EVENT');assert(owner);
  assert.match(owner.preview_link,/^\/storylines\/deals\//);assert.doesNotMatch(owner.preview_link,/prototype|latest/);
  const opened=await page({...context,query:{...context.query,view:'timeline',event:owner.id}});
  assert.equal(opened.props.registeredCombinedReading.initialEventId,owner.id);
  const wrong=await page({...context,query:{...context.query,reading_revision:'a'.repeat(64)}});assert.equal(wrong.notFound,true);
  const noAuth={...context,res:{setHeader(){}},req:{headers:{}}};await page(noAuth);assert.equal(noAuth.res.statusCode,401);
  assert.deepEqual(await page({...context,env:{...env,VERCEL_ENV:'production'}}),{notFound:true});
});
