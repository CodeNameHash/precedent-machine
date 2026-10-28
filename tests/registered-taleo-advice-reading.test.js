'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-taleo-advice-reviewed-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Taleo advice reader preserves both earlier registered readers',()=>{
 for(const name of ['registered-taleo-reading','registered-taleo-advice-reading']){const old=require('../lib/server/'+name).registration;assert.notEqual(old.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);}
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
});
test('Taleo exact reporting quotation has a separate reader with matching search and preserved old revisions',async t=>{
 const next=require('../lib/server/registered-taleo-reported-quotation-reading');
 assert.deepEqual(registeredReadingForRevision(next.registration.reading_revision),next.registration);
 assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
 if(!fs.existsSync(path.join(__dirname,'..',next.artifact.compiled.path))){t.skip('Private compiled source package absent');return;}
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(next.registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,61);assert.equal(require('../scripts/experiments/measure-reading-presentation.cjs').measure(page.preview).rendered_text_words,2157);
 const detail=await runtime.demand(selection,{revision:next.registration.reading_revision,preview_id:next.registration.preview_id,mode:'events',event_id:'occurrence:9af533a976a8dfd098815609dd9693b6e20a1e0001f3eab93f09e053bae7060f'});
 assert(JSON.stringify(detail).includes('Oracle’s verbal commitment to work expeditiously'));
 const event=detail.events.find(e=>e.id==='occurrence:9af533a976a8dfd098815609dd9693b6e20a1e0001f3eab93f09e053bae7060f');
 assert(event.detail.discussion.some(r=>r.text.startsWith('Representatives of Qatalyst Partners then reviewed its price negotiations')));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();assert.equal((await search.metadata(selection)).passageCount,40);
});
test('saved Taleo advice reader preserves reported-only wording, reviewed views, full sources and concise cards',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,61);assert.equal(page.preview.draft.events.filter(e=>e.timeline_visibility==='DETAIL_ONLY').length,3);
 assert.equal(require('../scripts/experiments/measure-reading-presentation.cjs').measure(page.preview).rendered_text_words,2157);
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:9af533a976a8dfd098815609dd9693b6e20a1e0001f3eab93f09e053bae7060f');
 assert(event.card.determinations.some(r=>r.text==='Wilson Sonsini reviewed the Board’s fiduciary duties concerning exclusivity and Oracle’s proposal terms.'));
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 const detail=await runtime.demand(selection,{...query,mode:'events',event_id:event.id});
 assert(!JSON.stringify(detail).includes('incomplete disclosure classification'));
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();assert.equal((await search.metadata(selection)).passageCount,40);
});
