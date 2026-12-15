'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {ownedProposalHistory:prepare}=require('../lib/server/owned-proposal-history-presentation');
function fixture(){
 const body={binding:{reading_revision:'revision'},event:{event_id:'call'},fallback:{owned_records:[{concept_id:'bid.proposal',status:'STATED',value:{bidder:'Buyer',consideration:'$152 per share, 25% cash and 75% stock'},references:[{owner_event_id:'call',record_ref:{record_id:'bid',concept_id:'bid.proposal'},evidence_span_ids:['proof'],source_indices:[3]}]}]},evidence_bank:[{evidence_span_id:'proof'}]};
 const detail={detail_id:contentId('combined-event-detail',body),...body};
 return{preview:{revision:'revision',draft:{events:[{id:'call',card:{kind:'event'}}]}},details:[detail],selection:{schema:'owned-proposal-history-selection/1',reading_revision:'revision',entries:[{event_id:'call',detail_id:detail.detail_id,record_id:'bid'}]}};
}
test('owned typed bid is shown under bidder without changing the contact card or calculating amounts',()=>{
 const x=fixture(),before=structuredClone(x),result=prepare(x);assert.deepEqual(x,before);
 assert.equal(result.entries[0].party,'Buyer');assert.equal(result.entries[0].terms[0].text,'$152 per share, 25% cash and 75% stock');assert.deepEqual(result.entries[0].values,[]);
});
test('stale, held, foreign ownership, missing evidence and multiple bids refuse',()=>{
 for(const mutate of [x=>x.selection.reading_revision='old',x=>x.details[0].fallback.owned_records[0].status='HELD',
  x=>x.details[0].fallback.owned_records[0].references[0].owner_event_id='foreign',x=>x.details[0].evidence_bank=[],
  x=>x.details[0].fallback.owned_records.push(structuredClone(x.details[0].fallback.owned_records[0]))]){
  const x=fixture();mutate(x);const {detail_id,...b}=x.details[0];x.details[0].detail_id=contentId('combined-event-detail',b);x.selection.entries[0].detail_id=x.details[0].detail_id;assert.throws(()=>prepare(x));
 }
});
test('stated binding qualifications and conditions stay literal',()=>{
 const x=fixture();Object.assign(x.details[0].fallback.owned_records[0].value,{source_binding_characterisation:'Non-binding',conditions:['Subject to diligence','Subject to financing']});
 const {detail_id,...body}=x.details[0];x.details[0].detail_id=contentId('combined-event-detail',body);x.selection.entries[0].detail_id=x.details[0].detail_id;
 assert.deepEqual(prepare(x).entries[0].terms.slice(1).map(t=>t.text),['Non-binding','Subject to diligence','Subject to financing']);
});
test('actual Inphi contact exposes the exact Marvell offer without a second event',async t=>{
 const fs=require('node:fs'),path=require('node:path'),file=path.resolve(__dirname,'../.extract-runs/inphi-bid-attached-compiled-20261019/compiled.json');
 if(!fs.existsSync(file))return t.skip('Private Inphi reader unavailable');
 const {registration,artifact}=require('../lib/server/registered-inphi-bid-attached-reading');
 const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
 const runtime=createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..'),registrations:[registration],artifacts:{[registration.registration_id]:artifact}});
 const page=await runtime.readPage(selectionOf(registration)),entries=page.preview.presentation.proposal_history.entries;
 assert.equal(page.preview.draft.events.length,99);assert.equal(entries.length,1);assert.equal(entries[0].party,'Marvell');
 assert.equal(entries[0].terms[0].text,'$152.00 per share for all outstanding Inphi Shares, 25% in cash and 75% in shares of stock');
 assert.equal(page.preview.draft.events.find(e=>e.id===entries[0].event_id).card.kind,'event');
});
