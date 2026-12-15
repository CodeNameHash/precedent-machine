'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyReviewedGroupingOwnershipAmendment:apply}=require('../lib/server/combined-grouping-ownership-amendment');
const reviewFile='.extract-runs/bms-mirati-oct7-ownership-review-20261110.json';
const configFile='.extract-runs/bms-mirati-joined-grouping-config-20261110.json';
const preparation='.extract-runs/bms-mirati-joined-grouping-sol-20261110/packets/combined-event-grouping-request:6cc5a01066e890b129182a7aa7fd1d6c92baeb466790235e64eebd9015b2c63c/reviewed-preparation.json';
let cached;
function input(){
  if(!cached)cached=(async()=>{
    const config=JSON.parse(fs.readFileSync(configFile));
    const x=await require('../scripts/experiments/prepare-existing-deal-reading.cjs').audit({config,preparation_file:preparation});
    return {fact_account:x.loaded.basis.fact_account,source_account:x.loaded.basis.source_account,
      source_units:x.input.source_units,canonical_bytes:x.canonical_bytes,prior_preparation:x.final.preparation,
      prior_preparation_sha256:x.final.sha256,prior_outcomes:x.outcomes,reference_limitations:x.final.packet_input.reference_limitations,
      review:JSON.parse(fs.readFileSync(reviewFile))};
  })();
  return cached;
}
const skip=!fs.existsSync(reviewFile);
test('joined Mirati direction attaches only to October 7 while preserving both sources and every other event',{skip},async()=>{
  const x=await input(),before=JSON.stringify([x.fact_account,x.source_account,x.prior_preparation]),r=apply(x);
  assert.equal(x.canonical_bytes.size,2);assert.equal(x.fact_account.records.length,375);
  assert.equal(JSON.stringify([x.fact_account,x.source_account,x.prior_preparation]),before);
  assert.equal(r.preparation.event_account.events.length,142);assert.equal(r.receipt.history.length,1);
  assert.equal(r.receipt.selected_fact_mutations,0);assert.equal(r.receipt.provider_calls,0);
  const change=x.review.changes[0],event=r.preparation.event_account.events.find(e=>e.anchor.record_ref.record_id===change.owner.record_id);
  assert(event.members.some(m=>m.record_ref.record_id===change.member.record_id));
  assert.equal(r.outcomes.find(o=>o.record_ref.record_id===change.member.record_id).disposition,'OWNED');
  for(const e of r.preparation.event_account.events)if(e.event_id!==event.event_id)
    assert.deepEqual(e,x.prior_preparation.event_account.events.find(old=>old.event_id===e.event_id));
});
test('joined review rejects a base-only account, foreign coordinates, missing document, wrong date and changed parent',{skip},async()=>{
  const original=await input();
  const reseal=x=>{delete x.review.review_id;x.review.review_id=contentId('combined-grouping-ownership-review',x.review);};
  const mutations=[
    x=>{x.review.fact_account_id=x.fact_account.source_collection_provenance?.components?.[0]?.fact_account_id||'combined-fact-account:'+'0'.repeat(64);reseal(x);},
    x=>{x.review.changes[0].evidence[0].source_unit_id=x.source_units.find(u=>u.index===113).source_unit_id;reseal(x);},
    x=>x.canonical_bytes.delete([...x.canonical_bytes.keys()][1]),
    x=>x.canonical_bytes.set([...x.canonical_bytes.keys()][1],Buffer.from('changed supplement')),
    x=>{[x.source_units[0],x.source_units[1]]=[x.source_units[1],x.source_units[0]];},
    x=>{const other=x.prior_preparation.event_account.events.find(e=>e.event_id==='occurrence:729680ba49e47af58a56277c7b58468b93a39abeeebe2de77a22a9a76b96ca72');
      x.review.changes[0].owner=other.anchor.record_ref;
      const span=x.fact_account.evidence_catalog.find(e=>e.evidence_span_id===other.anchor.evidence_span_ids[0]);
      x.review.changes[0].evidence[1]={record_id:other.anchor.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation};reseal(x);},
    x=>x.prior_preparation_sha256='0'.repeat(64),
    x=>{x.review.changes[0].prior_outcome.disposition='CONTEXT';reseal(x);},
  ];
  for(const mutate of mutations){const x=structuredClone(original);x.canonical_bytes=new Map([...original.canonical_bytes].map(([k,v])=>[k,Buffer.from(v)]));
    mutate(x);assert.throws(()=>apply(x),mutate.toString());}
});
