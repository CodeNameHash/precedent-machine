'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {registration,artifact}=require('../lib/server/registered-qts-june6-reading');
const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
test('June6 detail retains its prior registered reader',()=>{const prior=require('../lib/server/registered-qts-may14-reading').registration;assert.deepEqual(registeredReadingForRevision(prior.reading_revision),prior);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);});
test('June6 exact detail preserves all cards, honest checks and source-bound search',{skip:!fs.existsSync(path.join(__dirname,'..',artifact.compiled.path))},async()=>{
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..')}),selection=selectionOf(registration),page=await runtime.readPage(selection),prior=require('../lib/server/registered-qts-may14-reading').registration,old=await runtime.readPage(selectionOf(prior));
 const cards=events=>JSON.stringify(events.map(e=>e.card)).replace(/combined-event-claim:[a-f0-9]{64}/g,'BOUND_CLAIM_ID');
 assert.equal(page.preview.draft.events.length,107);assert.equal(cards(page.preview.draft.events),cards(old.preview.draft.events));
 const event='occurrence:4071eb867caf43a628d54e06d06081030a91ad65e190b7f5fe229e04297e6ac6',quote='The board of directors received an update on the status of negotiations of the merger agreement with Blackstone.';
 const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:event});assert.match(JSON.stringify(detail),new RegExp('received an update on the status of negotiations'));
 const compiled=JSON.parse(fs.readFileSync(path.join(__dirname,'..',artifact.compiled.path)));assert(compiled.sources.find(s=>s.index===65).text.includes(quote));
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,74);
 for(const mode of [undefined,'passages'])assert.match(JSON.stringify(await search.search(selection,{index:metadata.indexId,q:'status of negotiations',...(mode?{mode}:{})})),/status of negotiations/);
 await assert.rejects(search.metadata({...selection,reading_revision:'0'.repeat(64)}),/MISMATCH|UNAVAILABLE|INVALID/);await assert.rejects(search.search(selection,{index:'combined-search-index:'+'0'.repeat(64),q:'negotiations'}),/INDEX_CHANGED/);
 const prepared=require('../lib/server/combined-reading-search').loadLocalCombinedSearch(require('../server-data/qts-june6-detail-search-binding.json').preparation_id),basis=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/qts-june6-quotation-preview-20261019-v2/basis.json')));
 const heldRows=[...basis.fact_account.held_records,...basis.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state))];assert.equal(heldRows.length,23);const held=new Set(heldRows.map(r=>r.record_ref.record_id));assert(prepared.index.records.every(r=>!held.has(r.record_ref.record_id)));
 const claim=basis.event_account.events.find(e=>e.event_id===event).claims.at(-1);assert.equal(claim.text,quote);assert.equal(claim.checks.model.state,'NOT_CHECKED');assert.equal(claim.checks.human,'NOT_REVIEWED');
});
