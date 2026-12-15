'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-centerview-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Centerview reader keeps the previous negotiation reader available',()=>{const prior=require('../lib/server/registered-tiffany-negotiation-reading').registration;assert.notEqual(prior.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(prior.reading_revision),prior);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);});
test('Centerview opinion keeps oral and subsequent written delivery distinct with exact exclusions',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);assert.equal(page.preview.draft.events.length,192);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};const detail=await runtime.demand(selection,{...query,mode:'events',event_id:'occurrence:046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333'});
 const text=JSON.stringify(detail);assert.match(text,/subsequently confirmed by delivery/);assert.match(text,/other than excluded shares/);assert.match(text,/other than Parent and its affiliates/);assert.match(text,/limitations on its scope of review/);
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333');assert.match(JSON.stringify(event.card),/Centerview opined/);assert.doesNotMatch(JSON.stringify(event),/owned member/);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,145);
 for(const mode of [undefined,'passages'])assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'excluded shares',...(mode?{mode}:{})})),/excluded shares/i);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'Centerview'}),/INDEX_CHANGED/);
});
