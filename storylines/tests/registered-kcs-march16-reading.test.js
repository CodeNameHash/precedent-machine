'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {registration,artifact}=require('../lib/server/registered-kcs-march16-reading');
const api=require('../lib/server/registered-combined-reading-runtime');
test('March16 KCS registration preserves all earlier readers and exact search mappings',()=>{
 const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
 for(const name of ['registered-kcs-reading','registered-kcs-may8-reading','registered-kcs-next-reading','registered-kcs-sept2-reading','registered-kcs-activity-reading','registered-kcs-may21-reading','registered-kcs-march3-reading','registered-kcs-final-window-reading','registered-kcs-march16-reading']){const r=require('../lib/server/'+name).registration;assert.deepEqual(api.registeredReadingForRevision(r.reading_revision),r);assert.equal(mappings.filter(m=>m.registration_id===r.registration_id&&m.reading_revision===r.reading_revision).length,1);}
});
test('KCS title-only savings remain source-bound without duplicate Discussion rows',{skip:!fs.existsSync(artifact.compiled.path)},async()=>{
 const runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration);
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
 for(const id of ['2358364fbacb24b06881db5a6ecb415c3b2171196f8d1033a32c20385527d8d7','bcc268dc17fa1a96bac8aeb16a6bd41084531ac03da75bca5611788fcf8d34d4']){
  const result=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:'occurrence:'+id});
  const event=result.events[0],proof=event.preparedDetail.event.display_title,before=JSON.stringify(event);
  assert(event.detail.discussion.some(row=>row.id===proof.claim_id));
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:event.preparedDetail,styles:{},inlineSource:()=>null,onJump(){}}));
  assert(!html.includes('id="lawyer-record-'+proof.claim_id+'"'));assert.equal(JSON.stringify(event),before);
  assert(proof.references.length>0);assert(event.card_sources.title.length>0);
 }
});
test('March16 reader preserves conditional focus, full views and the approved whole-account budget',{skip:!fs.existsSync(artifact.compiled.path)},async()=>{
 const runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,180);assert.equal(page.preview.draft.events.reduce((n,e)=>n+require('../lib/storylines/lawyer-reading-draft').cardWords(e.card),0),2398);
 for(const [view,count]of Object.entries({process:3,documents:9,advisers:9})){assert.equal(page.preview.viewSelections[view].length,count);await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});}
 const event=page.preview.draft.events.find(e=>e.id==='occurrence:d82d03e1b395f6bb3249294b964607ac72fa9af7285051030b225453fb20f46e');assert(event);assert.equal(event.card.title,'Conditional CPRL focus');assert(JSON.stringify(event.card).includes('Board saw little scope for Party A to raise its price; CPRL improvements required.'));
 const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:event.id});const text=JSON.stringify(detail);for(const term of ['0.489','0.5','1.3 billion','superior proposal','Wachtell'])assert(text.includes(term),term);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.recordCount,502);assert.equal(metadata.passageCount,99);
 const result=await search.search(selection,{index:metadata.indexId,q:'March 16',mode:'passages'});assert.match(JSON.stringify(result),/March 16/);
 for(const privateTerm of ['correction_input_policy','draft-correction-private-store','selection-index.json','draft-correction-selection/1'])assert(!JSON.stringify(page).includes(privateTerm));
 const check=JSON.parse(fs.readFileSync('.extract-runs/kcs-march16-reviewed-reading-20261019-v4/unchanged-reading-check.json'));assert.equal(check.unchanged_cards_and_details,177);assert.equal(check.title_only_changes.length,2);
});
