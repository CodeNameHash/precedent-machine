'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-kcs-next-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('next KCS registration preserves both prior readers and one exact search mapping per version',()=>{
 const versions=[require('../lib/server/registered-kcs-reading').registration,require('../lib/server/registered-kcs-may8-reading').registration,registration];
 assert.equal(new Set(versions.map(r=>r.reading_revision)).size,3);
 const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const row of versions){assert.deepEqual(registeredReadingForRevision(row.reading_revision),row);assert.equal(mappings.filter(x=>x.registration_id===row.registration_id&&x.reading_revision===row.reading_revision).length,1);}
});
test('selected KCS reader retains180 events, exact new qualifications, nine document histories and43 search holds',
 {skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,180);
 const {cardWords}=require('../lib/storylines/lawyer-reading-draft');assert.equal(page.preview.draft.events.reduce((n,e)=>n+cardWords(e.card),0),2394);
 assert.equal(page.preview.viewSelections.documents.length,9);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 const detail=await runtime.demand(selection,{...query,mode:'events',event_id:'occurrence:bcc268dc17fa1a96bac8aeb16a6bd41084531ac03da75bca5611788fcf8d34d4'});
 const text=JSON.stringify(detail);for(const phrase of ['directed Ottensmeyer','early-to-mid February','2.445','$78.00','approximately $248.00','Permission to reengage financing partners applied specifically to Party A'])assert(text.includes(phrase),phrase);
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);
 assert.equal(metadata.passageCount,99);assert.equal(metadata.recordCount,489);
 const {index}=await search.questionInput(selection);assert.equal(index.events.length,180);
 for(const prefix of ['57191d72','759724a0'])assert(!index.records.some(r=>JSON.stringify(r.record_ref).includes(prefix)));
 const receipt=require('../.extract-runs/kcs-next-seven-concise-reading-20261019/receipt.json');assert.equal(receipt.reused_event_count,176);assert.equal(receipt.negative_audit_holds,43);assert.equal(receipt.fact_acceptance,false);
});
