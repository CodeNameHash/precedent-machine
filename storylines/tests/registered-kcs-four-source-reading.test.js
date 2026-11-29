'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const available=fs.existsSync('.extract-runs/kcs-four-source-compiled-20261019/compiled.json');
test('four KCS source corrections retain old reader, every card and seven source-only activities',{skip:!available},async()=>{
 const {registration,artifact}=require('../lib/server/registered-kcs-four-source-reading'),old=require('../lib/server/registered-kcs-three-details-reading').registration;
 const api=require('../lib/server/registered-combined-reading-runtime'),runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration);
 assert.deepEqual(api.registeredReadingForRevision(old.reading_revision),old);assert.deepEqual(api.registeredReadingForRevision(registration.reading_revision),registration);
 const page=await runtime.readPage(selection),prior=await runtime.readPage(api.selectionOf(old)),normalise=value=>typeof value==='string'&&value.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(value)?value.map(normalise):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,normalise(item)])):value;
 assert.equal(page.preview.draft.events.length,180);assert.deepEqual(normalise(page.preview.draft.events.map(e=>e.card)),normalise(prior.preview.draft.events.map(e=>e.card)));
 const changed='occurrence:469de2ee1673299bac3f6c2bcbd2d264c50711ab3a7370f9231e7bfb0ca85328';
 assert.deepEqual(normalise(page.preview.draft.events.filter(e=>e.id!==changed)),normalise(prior.preview.draft.events.filter(e=>e.id!==changed)));
 assert.equal(page.preview.viewSelections.standalone_activities.length,7);assert.deepEqual(page.preview.viewSelections.process,prior.preview.viewSelections.process);
 for(const [view,count]of Object.entries({process:3,documents:9,advisers:9}))assert.equal(page.preview.viewSelections[view].length,count);
 const compiled=JSON.parse(fs.readFileSync(artifact.compiled.path)),event=compiled.event_details.find(e=>e.event.event_id===changed),text=JSON.stringify(event);
 assert(text.includes('Representatives of Morgan Stanley and BofA Securities also provided'));assert(!text.includes('their substance is not disclosed'));assert(!text.includes('this extraction omission remains unresolved'));
 for(const term of ['classification_review','proposal_source_context_reviews','original_held_record','membership_quotation_derivations','retained_later_revision_ids'])assert(!JSON.stringify(compiled.preview).includes(term));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.recordCount,512);assert.equal(metadata.passageCount,99);
 const result=await search.search(selection,{index:metadata.indexId,q:'requested enhancements',mode:'passages'});assert(JSON.stringify(result).includes('Wachtell Lipton'));
});
