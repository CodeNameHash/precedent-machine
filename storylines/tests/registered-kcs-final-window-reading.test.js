'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registration,artifact}=require('../lib/server/registered-kcs-final-window-reading');
const api=require('../lib/server/registered-combined-reading-runtime');
test('Final-window KCS registration preserves earlier readers and exact search mappings',()=>{
 const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const name of ['registered-kcs-reading','registered-kcs-may8-reading','registered-kcs-next-reading','registered-kcs-sept2-reading','registered-kcs-activity-reading','registered-kcs-may21-reading','registered-kcs-march3-reading','registered-kcs-final-window-reading']){const r=require('../lib/server/'+name).registration;assert.deepEqual(api.registeredReadingForRevision(r.reading_revision),r);assert.equal(mappings.filter(m=>m.registration_id===r.registration_id&&m.reading_revision===r.reading_revision).length,1);}
});
test('Final-window reader keeps exact acceptance prerequisites,180 events and full views',{skip:!require('node:fs').existsSync(artifact.compiled.path)},async()=>{
 const runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,180);assert.equal(page.preview.draft.events.reduce((n,e)=>n+require('../lib/storylines/lawyer-reading-draft').cardWords(e.card),0),2400);
 for(const [view,count]of Object.entries({process:3,documents:9,advisers:9})){assert.equal(page.preview.viewSelections[view].length,count);await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});}
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:cdb920479f6fd07dca7699ff49f2b0e1b17432893d7efbf9050f9812e67acf5e');assert(event);assert(JSON.stringify(event.card).includes('Conditions apply.'));assert(!event.reading_limitations?.length);
 const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:event.id});const text=JSON.stringify(detail);assert(text.includes('before 5:00 p.m. Eastern Time on September 20, 2021'));assert(text.includes('no later than 11:59 p.m. Eastern Time on September 12, 2021'));assert(text.includes('superior proposal'));assert(text.includes('intention to terminate the CN agreement'));assert(text.includes('night of September 11'));assert(text.includes('dated September 12'));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.recordCount,497);assert.equal(metadata.passageCount,99);
 for(const mode of [undefined,'passages']){const result=await search.search(selection,{index:metadata.indexId,q:'September 20',...(mode?{mode}:{})});assert.match(JSON.stringify(result),/September 20/);}
 await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'September 20'}),/INDEX_CHANGED/);
 assert(!JSON.stringify(page).includes('correction_input_policy'));assert(!JSON.stringify(page).includes('draft-correction-private-store'));assert(!JSON.stringify(page).includes('selection-index.json'));assert(!JSON.stringify(page).includes('draft-correction-selection/1'));
});
