'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-oct28-detail-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Tiffany October28 reader preserves the previous reader',()=>{
 const old=require('../lib/server/registered-tiffany-meeting-discussion-reading').registration;
 assert.notEqual(old.reading_revision,registration.reading_revision);
 assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('saved October28 detail retains all events, source passages and separate source search',
 {skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,192);
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:595c8108dde9be75977f020e75d093de393dafeccb142d7b64592195271070c1');
 assert.notEqual(event.card.kind,'board');
 assert.match(JSON.stringify(event),/macroeconomic environment, luxury sector, trading multiples and market perceptions/);
 assert.doesNotMatch(JSON.stringify(event),/remainder of the week/);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 const detail=await runtime.demand(selection,{...query,mode:'events',event_id:event.id});
 assert.match(JSON.stringify(detail),/Bogliolo/);
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);
 assert.equal(metadata.passageCount,145);
 for(const mode of [undefined,'passages'])assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'trading multiples',...(mode?{mode}:{})})),/trading multiples/i);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);
 await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'trading multiples'}),/INDEX_CHANGED/);
});
