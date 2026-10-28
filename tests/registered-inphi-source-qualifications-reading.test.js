'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-inphi-source-qualifications-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Inphi qualifications reader preserves its predecessor and exact revision lookup',()=>{
 const old=require('../lib/server/registered-inphi-bid-attached-reading').registration;
 assert.notEqual(old.reading_revision,registration.reading_revision);
 assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('saved Inphi qualifications keep separate outreach, owned bid and source search',
 {skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,99);
 const byId=id=>page.preview.draft.events.find(e=>e.id==='occurrence:'+id);
 assert(JSON.stringify(byId('cfdfd6266610f92e6ad95e139bd810f4c3460ea0a8ae7ad418d9fc2911d3aba7')).includes('No price or other specific terms'));
 assert.match(JSON.stringify(byId('72f771c8d75db3016a879c7e2a8f4be687dac4ee6cf15261be8df162b8ca7f95')),/decline/i);
 assert.match(JSON.stringify(byId('78e6d63714ceeedbf1bf67d4a418496a2b8cacb65734a75cec8213abf2e1717c')),/those other parties unlikely/);
 const compiled=JSON.parse(fs.readFileSync(path.join(__dirname,'..',artifact.compiled.path)));
 const owned=require('../lib/server/owned-proposal-history-presentation').ownedProposalHistory({preview:compiled.preview,details:compiled.event_details,selection:artifact.ownedProposalHistory});
 assert.match(JSON.stringify(owned),/152/);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);
 assert.equal(metadata.passageCount,76);
 const facts=await search.search(selection,{index:metadata.indexId,q:'specific terms'}),raw=await search.search(selection,{index:metadata.indexId,mode:'passages',q:'specific terms'});
 assert.match(JSON.stringify(facts),/specific terms/i);assert.match(JSON.stringify(raw),/specific terms/i);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);
 await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'specific terms'}),/INDEX_CHANGED/);
});
