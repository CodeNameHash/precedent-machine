'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-activity-periods-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('activity-period reader retains its document-only predecessor',()=>{const prior=require('../lib/server/registered-tiffany-drafting-document-reading').registration;assert.notEqual(prior.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(prior.reading_revision),prior);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);});
test('activity periods preserve all cards, document links and process lanes, with checked search revision',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection),prior=require('../lib/server/registered-tiffany-drafting-document-reading').registration,previous=await runtime.readPage(selectionOf(prior));
 const current=page.preview,old=previous.preview;assert.equal(current.draft.events.length,192);assert.deepEqual(current.draft,old.draft);assert.deepEqual(current.viewSelections.documents,old.viewSelections.documents);
 assert.equal(current.viewSelections.activity_periods.length,2);assert.deepEqual(current.viewSelections.activity_periods,current.viewSelections.documents.flatMap(row=>row.discussion_contexts||[]));
 const {activity_periods,...views}=current.viewSelections;assert.equal(activity_periods.length,2);for(const key of Object.keys(views).filter(key=>key!=='draft_revision'))assert.deepEqual(views[key],old.viewSelections[key]);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,145);
 for(const q of ['numerous discussions','multiple discussions']){assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q})),new RegExp(q));assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q,mode:'passages'})),new RegExp(q));}
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'drafts'}),/INDEX_CHANGED/);
});
