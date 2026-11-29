'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-nov3-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('November 3 reader retains both earlier Tiffany readers',()=>{for(const name of ['centerview','negotiation']){const prior=require('../lib/server/registered-tiffany-'+name+'-reading').registration;assert.notEqual(prior.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(prior.reading_revision),prior);}assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);});
test('November 3 rejection preserves continued talks and one jointly attributed adviser point',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);assert.equal(page.preview.draft.events.length,192);
 const id='occurrence:0b38cfffbb4560a642716ab024698141c62b4f4dd660160aed2abcd70c2451fd',event=page.preview.draft.events.find(e=>e.id===id),card=JSON.stringify(event.card);
 assert.match(card,/reject/i);assert.match(card,/further|continued/i);assert.match(card,/Centerview and Goldman Sachs/);assert.equal((card.match(/no credible inbound/g)||[]).length,1);
 const detail=await runtime.demand(selection,{revision:registration.reading_revision,preview_id:registration.preview_id,mode:'events',event_id:id});const text=JSON.stringify(detail);assert.match(text,/portions/);assert.match(text,/instructed/i);assert.match(text,/likely|unlikely/);assert.doesNotMatch(card,/withdrew|withdrawal/);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,145);
 assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'credible inbound'})),/credible inbound/i);
 assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'private equity',mode:'passages'})),/private equity/i);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'credible inbound'}),/INDEX_CHANGED/);
});
