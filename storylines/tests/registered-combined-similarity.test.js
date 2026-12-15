'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
const {METSERA_COMBINED_READING_DOCUMENTS_20261017:registration,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const {buildSemanticPackage}=require('../lib/server/combined-semantic-retrieval');
const {createSemanticEncoderIdentity,encodeSemanticVector,createSemanticQueryVector}=require('../lib/storylines/ordinary-analysis-semantic-search');
const index=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
test('registered similarity binds cached-only requests and links to the exact reader; malformed queries never load vectors',async()=>{
  const encoder=createSemanticEncoderIdentity({model:'test-only-no-provider-call',dimensions:2});
  const semanticPackage=await buildSemanticPackage({index,provider:{encoder,async encode(texts){return texts.map(text=>({text,
    text_sha256:crypto.createHash('sha256').update(text).digest('hex'),encoder_identity_digest:encoder.encoder_identity_digest,
    vector:encodeSemanticVector([1,1],encoder)}));}}});
  let loads=0;
  const runtime=createRegisteredCombinedReadingSearchRuntime({loadSemanticPackage:async id=>{loads++;assert.equal(id,index.index_id);return semanticPackage;},
    loadCachedQueryVector:async({text})=>createSemanticQueryVector({text,encoder,vector:[1,0]})});
  const selection=selectionOf(registration),query={mode:'similar',index:index.index_id,q:'Board reasons',kind:'SAVED_FACT',limit:'3'};
  const result=await runtime.search(selection,query);
  assert.equal(result.results.length,3);assert.equal(result.registration_id,registration.registration_id);
  assert(result.results.every(row=>!row.owner_event_id||row.preview_link.includes('reading_revision='+registration.reading_revision)));
  const passages=await runtime.search(selection,{...query,kind:'BACKGROUND_PASSAGE'});
  assert(passages.results.every(row=>row.preview_link===null&&row.text&&row.source_unit_id));
  const before=loads;
  for(const changes of [{index:'stale'},{party:'Pfizer'},{q:'x'},{kind:'UNSUPPORTED'},{limit:'0'},{limit:'2.5'},{limit:['3']},{cursor:''},{model:'override'}]){
    await assert.rejects(runtime.search(selection,{...query,...changes}),/QUERY_INVALID|INDEX_CHANGED/);
  }
  assert.equal(loads,before);
  await assert.rejects(runtime.search({...selection,reading_revision:'f'.repeat(64)},query));
  assert.equal(loads,before);
});
