'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-negotiation-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Tiffany negotiation reader preserves its original October28 reader',()=>{
 const old=require('../lib/server/registered-tiffany-oct28-detail-reading').registration;assert.notEqual(old.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('Tiffany negotiation summaries preserve dividend and litigation qualifications without a new offer',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);assert.equal(page.preview.draft.events.length,192);
 const october=page.preview.draft.events.find(e=>e.id==='occurrence:867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e'),november=page.preview.draft.events.find(e=>e.id==='occurrence:eeec7d309da9960f1304491de688d6a0a1b6bfde6ba7ddf1fd9b6d1c41ab615a');
 assert.match(JSON.stringify(october.card),/fourth-quarter dividend/);assert.match(JSON.stringify(october.card),/continuing litigation/);assert.match(JSON.stringify(november.card),/no exclusivity/);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};const detail=await runtime.demand(selection,{...query,mode:'events',event_id:october.id});assert.match(JSON.stringify(detail),/paired with/);assert.doesNotMatch(JSON.stringify(detail),/Record ref0227/);
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,145);
 for(const mode of [undefined,'passages'])assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'fourth-quarter dividend',...(mode?{mode}:{})})),/fourth-quarter dividend/i);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'dividend'}),/INDEX_CHANGED/);
});
