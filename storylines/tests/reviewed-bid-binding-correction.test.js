'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyReviewedBidBindingCorrection:apply}=require('../lib/server/reviewed-bid-binding-correction');
const configFile='.extract-runs/jnj-momenta-grouping-config-20261101.json';
const available=fs.existsSync(configFile);let fixture;
async function input(){
  if(!fixture){const config=JSON.parse(fs.readFileSync(configFile));delete config.bid_binding_correction_review_file;
    const preparation_file=config.output_directory+'/packets/combined-event-grouping-request:3859000cf1b2e28b137c910544bd293b12664e9cf07cc4d809816108a9ebe02a/reviewed-preparation.json';
    const x=await require('../scripts/experiments/prepare-existing-deal-reading.cjs').audit({config,preparation_file});
    fixture={snapshot:x.loaded.basis.snapshot,fact_account:x.loaded.basis.fact_account,source_account:x.loaded.basis.source_account,
      preparation:x.preparation,outcomes:x.outcomes,steps:x.steps,canonical_bytes:x.canonical_bytes,
      review:JSON.parse(fs.readFileSync('.extract-runs/jnj-momenta-final-bid-binding-review-20261101.json'))};
  }
  return fixture;
}
test('one-field source correction replays original grouping and keeps every unrelated hold',{skip:!available},async()=>{
  const x=await input(),before=JSON.stringify(x),result=apply(x),id=x.review.record_ref.record_id;
  assert.equal(JSON.stringify(x),before);assert.deepEqual(apply(x),result);
  assert.equal(result.receipt.changed_selected_fields,1);assert.equal(result.receipt.changed_original_candidates,0);
  assert.equal(result.receipt.changed_original_grouping_decisions,0);assert.equal(result.receipt.fact_acceptance,false);
  const old=x.fact_account.records.find(r=>r.record_ref.record_id===id),next=result.fact_account.records.find(r=>r.record_ref.record_id===id);
  assert.deepEqual(next.record.value,{...old.record.value,source_binding_characterisation:null});
  assert.notEqual(next.record_ref.selected_revision_id,old.record_ref.selected_revision_id);
  for(const row of x.fact_account.records){const newRow=result.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id);
    assert.deepEqual(newRow.checks,row.checks);if(row.record_ref.record_id!==id)assert.deepEqual(newRow.record,row.record);}
  for(const outcome of x.outcomes.filter(row=>row.record_ref.record_id!==id))
    assert.deepEqual(result.outcomes.find(row=>row.record_ref.record_id===outcome.record_ref.record_id),outcome);
  assert.deepEqual(result.preparation.withheld_context_edges,x.preparation.withheld_context_edges);
  assert.equal(result.preparation.event_account.events.length,x.preparation.event_account.events.length+1);
  assert.equal(result.receipt.restored_member_record_ids.length,3);
  const proposals=result.preparation.event_account.events.filter(event=>event.anchor.record_ref.concept_id==='bid.proposal').map(event=>{
    const fact=result.fact_account.records.find(row=>row.record_ref.record_id===event.anchor.record_ref.record_id),v=fact.record.value;
    return {id:event.event_id,date:{precision:'DAY',start:new Date(v.proposal_date).toISOString().slice(0,10)},
      card:{party:v.bidder,terms:[{label:'Consideration',text:v.consideration,source_units:[40],record_ids:[fact.record_ref.record_id]}]}};
  });
  const stats=require('../lib/storylines/process-bid-movement').bidderMovement({events:proposals,bidderEvents:proposals,parties:['Parent'],targetName:'Company'})[0];
  assert.equal(stats.latest.value,52.5);assert.equal(stats.first.value,50);assert.equal(stats.increases.length,2);
  assert.equal(stats.change.delta,2.5);assert.equal(stats.change.percent,5);
});
test('changed fields, quotation, parent, review hold and saved receipt are refused',{skip:!available},async()=>{
  const base=await input();
  for(const mutate of [
    x=>x.review.replacement_value='binding',x=>x.review.field='consideration',
    x=>x.review.evidence[0].quotation+=' altered',x=>x.review.expected_value='other',
    x=>x.review.preparation_id='other',x=>x.review.record_ref.selected_revision_id='other',
    x=>x.outcomes.find(row=>row.record_ref.record_id===x.review.record_ref.record_id).review_state='SUPPORTED',
    x=>x.steps.find(s=>s.output.decisions.some(r=>r.record_id===x.review.record_ref.record_id)).output.decisions
      .find(r=>r.record_id===x.review.record_ref.record_id).disposition='CONTEXT',
  ]){const x=structuredClone({...base,canonical_bytes:null});x.canonical_bytes=Buffer.from(base.canonical_bytes);mutate(x);
    const {review_id,...body}=x.review;x.review.review_id=contentId('reviewed-bid-binding-correction',body);assert.throws(()=>apply(x));}
  const result=apply(base),changed=structuredClone(result);changed.receipt.restored_member_record_ids=[];
  assert.notDeepEqual(apply(base),changed);
});
