'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createCombinedSearchIndex,searchCombinedAccount}=require('../lib/server/combined-search');
const folder='.extract-runs/secureworks-product-chart-20261018';
const present=fs.existsSync(folder+'/basis.json');
function input(){
  const basis=JSON.parse(fs.readFileSync(folder+'/basis.json'));
  const directory=process.cwd()+'/.extract-runs/combined-product-secureworks-20261017';
  const snapshot=require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:directory+'/analysis',readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory}).readCanonicalBytes();
  return {...basis,background_source:{snapshot,canonical_bytes}};
}
test('SecureWorks search retains proposed facts, exact Background and unresolved names without inventing review',{skip:!present},()=>{
  const data=input(),index=createCombinedSearchIndex(data);
  assert.equal(index.events.length,124);assert.equal(index.records.length,296);assert.equal(index.background_passages.length,121);
  assert.equal(index.semantic_review_id,null);assert.equal(index.source_semantics,'NOT_CHECKED');
  assert.equal(index.records.reduce((n,row)=>n+row.reference_limitations.length,0),85);
  assert.equal(index.unbound_reference_limitations.length,3);
  for(const changes of [{party:'Party A'},{concept_id:'adviser.opinion',party:'Piper Sandler',date_from:'2024-10-20',date_to:'2024-10-20'},
    {text:'transitional',party:'Dell'}]){
    const result=searchCombinedAccount({index,expected_index_id:index.index_id,query:{text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null,...changes}});
    assert(result.results.length>0);
  }
  assert.equal(index.records.filter(row=>row.record_ref.concept_id==='adviser.fee').length,0);
  for(const mutate of [
    value=>{value.reference_limitations=null;},
    value=>{value.reference_limitations.items=[];},
    value=>{value.background_source.canonical_bytes=Buffer.from('wrong source');},
    value=>{value.fact_account.records[0].record.value.meeting_date='2024-01-01';}
  ]){
    const changed={...structuredClone(data),background_source:{...data.background_source,canonical_bytes:Buffer.from(data.background_source.canonical_bytes)}};
    mutate(changed);assert.throws(()=>createCombinedSearchIndex(changed),/COMBINED_(?:SEARCH|REFERENCE_LIMITATIONS)_/);
  }
});

test('registered SecureWorks search uses its own sources, title and event links without Metsera answers',{skip:!present},async()=>{
  const readings=require('../lib/server/registered-combined-reading-runtime');
  const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
  const selection=readings.selectionOf(readings.SECUREWORKS_COMBINED_CHART_20261018),runtime=createRegisteredCombinedReadingSearchRuntime();
  const meta=await runtime.metadata(selection);
  assert.equal(meta.dealName,'SecureWorks / Sophos');assert.equal(meta.passageCount,121);assert.equal(meta.recordCount,296);
  assert.equal(meta.savedMeaningAvailable,false);assert.equal(meta.checkedQuestions,undefined);assert.equal(meta.similarityAvailable,undefined);
  const results=await runtime.search(selection,{index:meta.indexId,concept:'adviser.opinion',party:'Piper Sandler',from:'2024-10-20',to:'2024-10-20'});
  assert.equal(results.results.length,1);
  const result=results.results[0];assert(result.preview_link.startsWith('/storylines/deals/'+selection.transaction_id));
  assert(result.preview_link.includes(selection.reading_revision));
  const details=await runtime.search(selection,{index:meta.indexId,mode:'detail',id:result.id});
  assert(details.event.members.some(row=>row.record_ref.concept_id==='adviser.opinion'&&row.value.adviser==='Piper Sandler'));
  const party=await runtime.search(selection,{index:meta.indexId,party:'Party A'});
  assert(party.results.some(row=>row.matched_records.some(record=>record.reference_limitations?.length)));
  const attendance=await runtime.search(selection,{index:meta.indexId,concept:'meeting.attendance',party:'Piper Sandler',from:'2024-10-15',to:'2024-10-15'});
  assert.equal(attendance.results.length,1);assert.equal(attendance.results[0].id,'occurrence:4f800821e85e893f108b2f44ad07185e1d455e2ed2733476b3dbf6eeffaf27ff');
  const numeric=await runtime.search(selection,{index:meta.indexId,value_min:'8.50',value_max:'8.50',value_kind:'RESULT',value_unit:'MONEY',value_currency:'$',value_basis:'PER_SHARE'});
  assert.equal(numeric.results.length,3);assert.equal(numeric.results.filter(row=>row.preview_link===null).length,2);
  const background=await runtime.search(selection,{index:meta.indexId,mode:'passages',q:'transitional'});
  assert.deepEqual(background.results.map(row=>row.source_index),[63,80,91,93,102,105,110,118]);
  assert(background.results.every(row=>row.owner_event_id===null));
  await assert.rejects(runtime.search(selection,{index:'combined-search-index:'+'f'.repeat(64),q:'fairness'}),/INDEX_CHANGED/);
  await assert.rejects(runtime.metadata({...selection,reading_revision:'f'.repeat(64)}));
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {CombinedReadingSearch}=require('../components/storylines/CombinedReadingSearch');
  const html=renderToStaticMarkup(React.createElement(CombinedReadingSearch,{metadata:meta,styles:{}}));
  assert.doesNotMatch(html,/Metsera|Pfizer|Board reasons for rejecting/);
});
