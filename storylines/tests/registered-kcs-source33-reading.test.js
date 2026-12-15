'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const available=fs.existsSync('lib/server/registered-kcs-source33-reading.js')&&fs.existsSync('.extract-runs/kcs-source33-compiled-20261019/compiled.json');
test('source33 standalone activities add a separate local reader and preserve the existing KCS reader',{skip:!available},async()=>{
 const {registration,artifact}=require('../lib/server/registered-kcs-source33-reading');
 const old=require('../lib/server/registered-kcs-march16-reading').registration;
 const api=require('../lib/server/registered-combined-reading-runtime');
 assert.deepEqual(api.registeredReadingForRevision(old.reading_revision),old);
 assert.deepEqual(api.registeredReadingForRevision(registration.reading_revision),registration);
 const runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration),page=await runtime.readPage(selection),prior=await runtime.readPage(api.selectionOf(old));
 const normalise=value=>typeof value==='string'&&value.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(value)?value.map(normalise):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,normalise(item)])):value;
 assert.equal(page.preview.draft.events.length,180);assert.deepEqual(normalise(page.preview.draft.events),normalise(prior.preview.draft.events));
 const rows=page.preview.viewSelections.standalone_activities;assert.equal(rows.length,4);
 for(const row of rows){assert.deepEqual(row.source_units,[33]);assert.equal(row.reported_count,null);assert.equal(row.count_qualifier,'UNKNOWN');assert(!Object.hasOwn(row,'event_id'));assert(!Object.hasOwn(row,'document_id'));}
 for(const [view,count]of Object.entries({process:3,documents:9,advisers:9})){assert.equal(page.preview.viewSelections[view].length,count);await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});}
 const source=await runtime.demand(selection,{mode:'sources',revision:registration.reading_revision,preview_id:registration.preview_id,index:['33']});
 assert(JSON.stringify(source).includes('January 22 and 23, 2021'));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);
 assert.equal(metadata.recordCount,506);assert.equal(metadata.passageCount,99);
 for(const phrase of ['periodically','due diligence requests']){const result=await search.search(selection,{index:metadata.indexId,q:phrase,mode:'passages'});assert(JSON.stringify(result).includes(phrase));}
 for(const privateTerm of ['draft_correction_input','classification_review','source-quoted-aggregate-correction/1','selection-index.json'])assert(!JSON.stringify(page).includes(privateTerm));
 assert(fs.existsSync(artifact.compiled.path));
});
