'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-kcs-may8-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('May8 KCS reader is additive and keeps the prior reader and search identity',()=>{
 const old=require('../lib/server/registered-kcs-reading').registration;
 assert.notEqual(old.reading_revision,registration.reading_revision);
 assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
 const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const row of [old,registration])assert.equal(mappings.filter(x=>x.registration_id===row.registration_id).length,1);
});
test('saved May8 KCS reader retains all details, four proposed enhancements and99 original passages',
 {skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,178);
 const saved=JSON.parse(fs.readFileSync(path.join(__dirname,'..',artifact.compiled.path)));
 const cards=preview=>preview.draft.events.map(({id,card,date,source_units,timeline_visibility})=>({id,card,date,source_units,timeline_visibility}));
 assert.deepEqual(cards(page.preview),cards(saved.preview));
 const measured=require('../scripts/experiments/measure-reading-presentation.cjs').measure(page.preview);
 assert.equal(measured.stored_card_words,2255);
 assert.equal(measured.rendered_text_words,2444);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 const detail=await runtime.demand(selection,{...query,mode:'events',event_id:'occurrence:2358364fbacb24b06881db5a6ecb415c3b2171196f8d1033a32c20385527d8d7'});
 const text=JSON.stringify(detail);for(const value of ['1.059','$1.0 billion to $2.0 billion','$700.0 million','retention programme and severance','May 13'])assert(text.includes(value),value);
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
 const metadata=await search.metadata(selection);assert.equal(metadata.passageCount,99);assert.equal(metadata.recordCount,482);
});
