'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-kcs-activity-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('Communication activity KCS registration is additive with exact current and prior search mappings',()=>{
 const versions=['registered-kcs-reading','registered-kcs-may8-reading','registered-kcs-next-reading','registered-kcs-sept2-reading','registered-kcs-activity-reading'].map(n=>require('../lib/server/'+n).registration);
 assert.equal(new Set(versions.map(r=>r.reading_revision)).size,5);const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const row of versions){assert.deepEqual(registeredReadingForRevision(row.reading_revision),row);assert.equal(mappings.filter(x=>x.registration_id===row.registration_id&&x.reading_revision===row.reading_revision).length,1);}
});
test('Communication activity reader preserves180 events and exposes exact separate views within budget',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,180);const {cardWords}=require('../lib/storylines/lawyer-reading-draft');assert.equal(page.preview.draft.events.reduce((n,e)=>n+cardWords(e.card),0),2398);
 for(const [view,count]of Object.entries({documents:9,process:3,advisers:9})){assert.equal(page.preview.viewSelections[view].length,count);await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});}
 const event=page.preview.draft.events.find(e=>e.id.includes('53cf238'));assert(JSON.stringify(event).includes('Board favoured CPRL discussions about mutually beneficial commercial opportunities.'));assert(JSON.stringify(event).includes('long-range plan'));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.recordCount,491);assert.equal(metadata.passageCount,99);
 const {index}=await search.questionInput(selection);assert.equal(index.events.length,180);const activity=index.records.find(r=>r.record_ref.concept_id==='process.aggregate_activity' && r.value.known_participants.includes('Mr. Creel'));assert(activity);assert.equal(activity.owner_event_id,null);assert.equal(activity.value.reported_count,null);assert.deepEqual(activity.explicit_dates,[]);
 const basis=require('../.extract-runs/kcs-sept2-activity-preview-20261019/basis.json'),reading=require('../.extract-runs/kcs-sept2-activity-preview-20261019/reading.json');assert.deepEqual(reading.layout,basis.layout);assert.equal(reading.layout.layout_id,reading.layout_id);
});
