'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-meeting-discussion-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Tiffany discussion reader is additive and preserves its prior reader',()=>{
 const old=require('../lib/server/registered-tiffany-repaired-reading').registration;
 assert.notEqual(old.reading_revision,registration.reading_revision);
 assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('saved Tiffany discussion reader keeps counsel and management roles distinct and all145 passages',
 {skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,192);
 const saved=JSON.parse(fs.readFileSync(path.join(__dirname,'..',artifact.compiled.path)));
 const cards=preview=>preview.draft.events.map(({id,card,date,source_units,timeline_visibility})=>({id,card,date,source_units,timeline_visibility}));
 assert.deepEqual(cards(page.preview),cards(saved.preview));
 const measured=require('../scripts/experiments/measure-reading-presentation.cjs').measure(page.preview);
 assert.equal(measured.stored_card_words,2166);assert.equal(measured.rendered_text_words,2190);
 const event=page.preview.draft.events.find(x=>x.id==='occurrence:33aa41e62ce21aa569cda7c78a7e36e010337a1fff1cc6c00d36023e696aa73e');
 assert(event.card.determinations[0].text.startsWith('With outside counsel, the Board discussed'));
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 const detail=await runtime.demand(selection,{...query,mode:'events',event_id:event.id});
 assert(JSON.stringify(detail).includes('With management and outside counsel, the Board discussed potential financial advisers'));
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
 assert.equal((await search.metadata(selection)).passageCount,145);
});
