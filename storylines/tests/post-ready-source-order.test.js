'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {applyOrder}=require('../scripts/experiments/apply-post-ready-source-order.cjs');
const root=path.resolve(__dirname,'..'),directory=path.join(root,'.extract-runs/jnj-momenta-reading-source-corrected-20261101');
test('reviewed same-date source ordering changes no facts, claims, dates or citations and refuses changed proof',{skip:!fs.existsSync(directory)},()=>{
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
  const input={reading:read('reading'),basis:read('basis'),source_units:read('source-units'),
    canonical_bytes:require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,'.extract-runs/jnj-momenta-product-sol-20261101')}).readCanonicalBytes(),
    review:JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/jnj-momenta-source-order-review-20261101.json')))};
  const before=JSON.stringify([input.reading,input.basis,input.review]),result=applyOrder(input);
  assert.equal(JSON.stringify([input.reading,input.basis,input.review]),before);
  assert.deepEqual(result.basis.fact_account,input.basis.fact_account);assert.deepEqual(result.basis.event_account,input.basis.event_account);
  assert.deepEqual(result.reading.draft.events.filter(e=>e.date.start==='2020-08-08').map(e=>e.id),input.review.events.map(e=>e.event_id));
  for(const mutate of [x=>{x.review.events.reverse();},x=>{x.review.events[0].quotation+=' changed';},
    x=>{x.review.events[0].source_index=41;},x=>{x.review.events[0].record_ref.selected_revision_id='changed';},
    x=>{x.review.events.pop();},x=>{x.review.parent_revision='changed';}]){
    const changed=structuredClone(input);changed.canonical_bytes=input.canonical_bytes;mutate(changed);assert.throws(()=>applyOrder(changed));
  }
});
