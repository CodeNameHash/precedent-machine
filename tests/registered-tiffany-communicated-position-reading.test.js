'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-communicated-position-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('communicated-position registration preserves the previous Tiffany reader',()=>{
 const previous=require('../lib/server/registered-tiffany-activity-periods-reading').registration;
 assert.notEqual(registration.reading_revision,previous.reading_revision);
 assert.deepEqual(registeredReadingForRevision(previous.reading_revision),previous);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('communicated-position reader serves the checked account and exact search binding',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,194);
 const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:'occurrence:94453074d96c9fe90db0ecbf398e0a2ccf240ed970fc944271d78cf16c043f0c'});
 const publicText=JSON.stringify({page,detail});
 assert.match(publicText,/The linked source describes a conditional inquiry, not a confirmed offer/);
 assert.match(publicText,/Farah required a higher price for diligence/);
 assert.match(publicText,/insufficient for exclusivity or sale/);
 for(const key of ['correction_private_store','private_store_directory','reviewer_kind','input_hashes'])assert(!publicText.includes('"'+key+'"'),key);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);
 assert.equal(metadata.passageCount,145);
 assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'higher price'})),/due diligence/);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);
 await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'higher price'}),/INDEX_CHANGED/);
});
