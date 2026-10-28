'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-tiffany-drafting-document-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('document-context reader preserves the preceding November21 registration',()=>{const prior=require('../lib/server/registered-tiffany-nov21-reading').registration;assert.notEqual(prior.reading_revision,registration.reading_revision);assert.deepEqual(registeredReadingForRevision(prior.reading_revision),prior);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);});
test('document-context reader preserves 192 cards and finds both full drafting periods without stale indexes',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection),prior=require('../lib/server/registered-tiffany-nov21-reading').registration,previous=await runtime.readPage(selectionOf(prior));
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.equal(page.preview.viewSelections.documents.filter(d=>d.discussion_contexts?.length).length,2);assert.equal(page.preview.draft.events.length,192);assert.deepEqual(normalise(page.preview.draft.events),normalise(previous.preview.draft.events));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,145);
 for(const q of ['numerous discussions','multiple discussions']){const result=await search.search(selection,{index:metadata.indexId,q});assert.match(JSON.stringify(result),new RegExp(q));const source=await search.search(selection,{index:metadata.indexId,q,mode:'passages'});assert.match(JSON.stringify(source),new RegExp(q));}
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'drafts'}),/INDEX_CHANGED/);
});
