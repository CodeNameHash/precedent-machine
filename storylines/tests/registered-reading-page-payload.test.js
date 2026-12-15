'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readingPagePreview,resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page');
const {compactReadingDraft,restoreReadingDraft,compactReadingPreview,restoreReadingPreview}=require('../lib/storylines/reading-page-payload');

test('only the exact empty detail shape is compacted and restored without mutation',()=>{
  const empty={discussion:[],advice:[],decisions:[],terms:[],follow_up:[]};
  const draft={events:[{id:'empty',detail:empty},{id:'fact',detail:{...empty,terms:[{text:'Qualified fact'}]}},
    {id:'extension',detail:{...empty,extra:[]}}]};
  const before=structuredClone(draft),packed=compactReadingDraft(draft);
  assert.equal(packed.events[0].detail,null);
  assert.deepEqual(packed.events.slice(1),draft.events.slice(1));
  assert.deepEqual(restoreReadingDraft(JSON.parse(JSON.stringify(packed))),draft);
  assert.deepEqual(draft,before);
});

test('rehydration preserves every non-empty section and leaves absent or extended shapes untouched',()=>{
  const empty={discussion:[],advice:[],decisions:[],terms:[],follow_up:[]};
  const events=Object.keys(empty).map(key=>({id:key,detail:{...empty,[key]:[{text:'Only if the condition is met',source_units:[3],record_ids:['source-bound-claim']}]}}));
  events.push({id:'missing'}, {id:'partial',detail:{discussion:[]}}, {id:'extended',detail:{...empty,qualification:'Not unconditional'}});
  const draft={events},before=structuredClone(draft),packed=compactReadingDraft(draft);
  for(let index=0;index<events.length;index++)assert.strictEqual(packed.events[index],events[index]);
  assert.deepEqual(restoreReadingDraft(JSON.parse(JSON.stringify(packed))),before);
  assert.deepEqual(draft,before);
});

test('page projection preserves complete cards and demand data without server-only accounts',()=>{
  const preview={draft:{events:[{id:'event',card:{title:'Visible',points:[{text:'Qualified',record_ids:['claim'],source_units:[1]}]}}]},
    sourceUnits:[],revision:'revision',viewSelections:{advisers:[]},viewIssues:[],
    demand:{schema:'demand',preview_id:'preview',source_count:2},
    presentation:{events:{event:{kind:'board',facts:['visible']},empty:null},proposal_history:{rows:['kept']}},
    sourceAccountId:'server-source',factAccountId:'server-facts',eventAccountId:'server-events',layoutId:'server-layout',previewId:'server-preview'};
  const before=structuredClone(preview),projected=readingPagePreview(preview);
  assert.deepEqual(projected.draft,preview.draft);assert.deepEqual(projected.demand,preview.demand);
  assert.deepEqual(projected.viewSelections,preview.viewSelections);
  assert.deepEqual(projected.presentation,{events:{event:preview.presentation.events.event},proposal_history:{rows:['kept']}});
  assert.deepEqual(preview,before);
  for(const key of ['sourceAccountId','factAccountId','eventAccountId','layoutId','previewId'])assert(!Object.hasOwn(projected,key));
});

test('projected page retains exact demand, note and navigation bindings',async()=>{
  const selection={selection_kind:'COMBINED_READING',registration_key:'test-reading',transaction_id:'a'.repeat(64),reading_revision:'b'.repeat(64)};
  const binding={transaction_id:selection.transaction_id,registration_id:'registered-combined-reading:'+'c'.repeat(64),
    binding_id:'registered-combined-reading-binding:'+'d'.repeat(64),event_ids:['large-server-only-list']};
  const preview={draft:{events:[]},sourceUnits:[],revision:selection.reading_revision,demand:{preview_id:'combined-lawyer-reading-preview:'+'e'.repeat(64),source_count:1}};
  const {transaction_id:dealId,...query}=selection;
  const result=await resolveRegisteredCombinedReadingPage({req:{method:'GET'},res:{setHeader(){}},params:{dealId},
    query:{dealId,...query},env:{NODE_ENV:'development'}},{authenticate:()=>true,runtimeProvider:()=>({readPage:async()=>({preview,binding})})});
  const page=restoreReadingPreview(result.props.registeredCombinedReading);
  assert.deepEqual(page.binding,{transaction_id:dealId});assert.deepEqual(page.draft,preview.draft);
  for(const target of [page.demand,page.notes]){
    assert.equal(target.registration_id,binding.registration_id);assert.equal(target.binding_id,binding.binding_id);
    assert.deepEqual(target.request_context,selection);
  }
  assert.equal(page.demand.preview_id,preview.demand.preview_id);assert.equal(page.demand.source_count,1);
  assert.deepEqual(page.route.query,query);
  assert.doesNotThrow(()=>require('../lib/client/lawyer-reading-demand-client').createLawyerReadingDemandClient({
    revision:page.revision,previewId:page.demand.preview_id,endpoint:page.demand.endpoint,requestContext:page.demand.request_context,
    registrationId:page.demand.registration_id,bindingId:page.demand.binding_id}));
});

test('compiled Inphi page stays below the page-data limit without changing any visible card',async()=>{
  const {registration,artifact}=require('../lib/server/registered-inphi-reviewed-connected-reading');
  const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const {withInphiPresentationDemand}=require('../lib/server/inphi-reader-presentation');
  const compiled=require('../lib/server/inphi-compiled-reading').loadInphiCompiledReading();
  const runtime=withInphiPresentationDemand(createRegisteredCombinedReadingRuntime({registrations:[registration],
    artifacts:{[registration.registration_id]:artifact},resolver:compiled.resolver,initialPage:compiled.readPage}));
  const selection=selectionOf(registration),original=await runtime.readPage(selection);
  const {transaction_id:dealId,...query}=selection;
  const result=await resolveRegisteredCombinedReadingPage({req:{method:'GET'},res:{setHeader(){}},params:{dealId},
    query:{dealId,...query,view:'timeline'},env:{VERCEL_ENV:'preview'}},{authenticate:()=>true,runtimeProvider:()=>runtime});
  const page=restoreReadingPreview(result.props.registeredCombinedReading);
  assert.equal(page.draft.events.length,106);
  assert.deepEqual(restoreReadingDraft(page.draft),original.preview.draft);
  assert.deepEqual(page.viewSelections,original.preview.viewSelections);
  for(const [id,value] of Object.entries(original.preview.presentation.events)){
    if(value!==null)assert.deepEqual(page.presentation.events[id],value);
    else assert.equal(page.presentation.events[id],undefined);
  }
  // Leave space for Next's route metadata and escaping around the unchanged visible copy.
  assert(Buffer.byteLength(JSON.stringify(result.props))<127000);
  const demandQuery={revision:page.revision,preview_id:page.demand.preview_id};
  const event=await runtime.demand(page.demand.request_context,{...demandQuery,mode:'events',event_id:page.draft.events[0].id});
  const source=await runtime.demand(page.demand.request_context,{...demandQuery,mode:'sources',index:'0'});
  assert.equal(event.events[0].id,page.draft.events[0].id);
  assert(Object.values(event.events[0].detail).some(rows=>rows.length>0));
  assert(source.source_units[0].text.length>0);
  assert.equal(page.demand.binding_id,original.binding.binding_id);
  assert.equal(page.demand.registration_id,original.binding.registration_id);
});

test('large preview string tables restore keys, quotations, reserved markers and non-empty detail exactly',()=>{
  const detail={discussion:[{text:'Only if the stated condition applies',record_ids:['candidate:'+ 'a'.repeat(64)]}],advice:[],decisions:[],terms:[],follow_up:[]};
  const item=JSON.parse('{"__proto__":"source text","~0":"~0","~~original":"~~original"}');
  const original={draft:{events:Array.from({length:900},(_,i)=>({id:'occurrence:'+String(i).padStart(64,'0'),
    card:{title:'Repeated title',points:[{text:'A disclosed condition, not an unconditional offer.'}]},detail,item,
    unicode:'£25.00, café, ≥',empty:null,flag:false,value:0}))},demand:{revision:'a'.repeat(64)}};
  const before=structuredClone(original),packed=compactReadingPreview(original);
  assert(packed.packedPreview);
  assert(Buffer.byteLength(JSON.stringify(packed))<Buffer.byteLength(JSON.stringify(original)));
  assert.deepEqual(restoreReadingPreview(JSON.parse(JSON.stringify(packed))),before);
  assert.deepEqual(original,before);
  assert.equal({}.source_text,undefined);
  for(const reference of ['~999999','~-1','~01','~bad reference']){
    assert.throws(()=>restoreReadingPreview({packedPreview:{schema:'reading-preview-strings/1',strings:['known'],value:{text:reference}}}),/REFERENCE_INVALID/);
  }
  assert.throws(()=>restoreReadingPreview({packedPreview:{schema:'changed',strings:[],value:{}}}),/STRINGS_INVALID/);
  assert.strictEqual(compactReadingPreview({small:'unchanged'}).small,'unchanged');
});

test('every catalogue page stays below the initial-data threshold and restores all reading fields and bindings',async()=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const catalogue=await loadCompletedDealCatalogue();
  assert(catalogue.deals.some(row=>row.key==='metsera'));
  assert(catalogue.deals.some(row=>row.key==='secureworks'));
  for(const deal of catalogue.deals){
    assert.equal(deal.state,'ready');
    const runtime=await readingRuntimeForSelection(deal.selection),original=await runtime.readPage(deal.selection);
    const {transaction_id:dealId,...query}=deal.selection;
    const result=await resolveRegisteredCombinedReadingPage({req:{method:'GET'},res:{setHeader(){}},params:{dealId},
      query:{dealId,...query,view:'timeline'},env:{VERCEL_ENV:'preview'}},{authenticate:()=>true,runtimeProvider:()=>runtime});
    const page=restoreReadingPreview(JSON.parse(JSON.stringify(result.props.registeredCombinedReading)));
    const expected=readingPagePreview(original.preview);
    assert.deepEqual(restoreReadingDraft(page.draft),original.preview.draft,deal.key);
    for(const key of Object.keys(expected).filter(key=>key!=='demand'))assert.deepEqual(page[key],expected[key],deal.key+': '+key);
    for(const key of Object.keys(expected.demand))assert.deepEqual(page.demand[key],expected.demand[key]);
    assert.deepEqual(page.demand.request_context,deal.selection);
    assert.equal(page.demand.binding_id,original.binding.binding_id);
    assert.equal(page.notes.registration_id,original.binding.registration_id);
    assert(Buffer.byteLength(JSON.stringify(result.props))<127000,deal.key+' initial page data');
    const input={revision:page.revision,preview_id:page.demand.preview_id};
    const detail=await runtime.demand(deal.selection,{...input,mode:'events',event_id:page.draft.events[0].id});
    const source=await runtime.demand(deal.selection,{...input,mode:'sources',index:'0'});
    assert.equal(detail.events[0].id,page.draft.events[0].id);
    assert(Object.values(detail.events[0].detail).some(rows=>rows.length>0),deal.key+' full detail');
    assert(source.source_units[0].text.length>0,deal.key+' source');
  }
});
