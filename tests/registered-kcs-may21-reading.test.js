'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registration,artifact}=require('../lib/server/registered-kcs-may21-reading');
const api=require('../lib/server/registered-combined-reading-runtime');
test('May21 KCS registration preserves earlier readers and exact search mappings',()=>{
 const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const name of ['registered-kcs-reading','registered-kcs-may8-reading','registered-kcs-next-reading','registered-kcs-sept2-reading','registered-kcs-activity-reading','registered-kcs-may21-reading']){const r=require('../lib/server/'+name).registration;assert.deepEqual(api.registeredReadingForRevision(r.reading_revision),r);assert.equal(mappings.filter(m=>m.registration_id===r.registration_id&&m.reading_revision===r.reading_revision).length,1);}
});
test('May21 reader keeps oral morning and written same-date timing,180 events and full views',{skip:!require('node:fs').existsSync(artifact.compiled.path)},async()=>{
 const runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,180);assert.equal(page.preview.draft.events.reduce((n,e)=>n+require('../lib/storylines/lawyer-reading-draft').cardWords(e.card),0),2400);
 for(const [view,count]of Object.entries({process:3,documents:9,advisers:9})){assert.equal(page.preview.viewSelections[view].length,count);await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});}
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:442336900892d64fca789684c269d8184a2e96109062fefa74f8a6a9aaf23fa1');assert(event);assert(JSON.stringify(event.card).includes('$700m to CPRL'));
 const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:event.id});const text=JSON.stringify(detail);assert(/oral/i.test(text));assert(/written|writing/i.test(text));assert(/same date/i.test(text));
 const metadata=await require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime().metadata(selection);assert.equal(metadata.recordCount,493);assert.equal(metadata.passageCount,99);
 assert(!JSON.stringify(page).includes('correction_input_policy'));assert(!JSON.stringify(page).includes('draft-correction-selection/1'));
});
