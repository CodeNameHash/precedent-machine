'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const m=require('../lib/server/cougar-undated-price-correction'),root=path.resolve(__dirname,'..');
const file=path.join(root,'.extract-runs/jnj-cougar-reading-corrected-sol-20261101/basis.json');
function input(){const directory=path.dirname(file),read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));return {basis:read('basis'),reading:read('reading'),units:read('source-units'),coverage:require('../.extract-runs/jnj-cougar-reading-assembled-sol-20261101/coverage.json'),canonical_bytes:require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,'.extract-runs/jnj-cougar-product-sol-20261101')}).readCanonicalBytes()};}
test('exact Cougar source20 restoration preserves prices and holds only the disputed dates',{skip:!fs.existsSync(file)},()=>{
  const x=input(),result=m.applyCorrection(x);assert(m.verifyAppliedCorrection(result.basis,result.coverage));
  assert(m.verifyCorrection({parent_basis:x.basis,parent_reading:x.reading,parent_coverage:x.coverage,units:x.units,canonical_bytes:x.canonical_bytes,result}));
  for(const item of m.CASES){const before=x.basis.fact_account.records.find(r=>r.record_ref.record_id===item.id),after=result.basis.fact_account.records.find(r=>r.record_ref.record_id===item.id);
    assert.deepEqual(after.record.value,{...before.record.value,proposal_date:null});
    const event=result.reading.draft.events.find(e=>e.id===after.record_ref.occurrence_id);assert.equal(event.date.precision,'UNKNOWN');assert.equal(event.date.start,null);assert(event.source_units.includes(20));
    assert(result.coverage.records.find(r=>r.record_ref.record_id===item.id).field_holds[0].reason);
  }
  assert.equal(result.coverage.counts.UNRESOLVED_HELD,16);assert.equal(result.reading.draft.events.length,143);
});
test('different price, source, date or parent cannot enter this exact correction',{skip:!fs.existsSync(file)},()=>{
  for(const change of [x=>x.basis.fact_account.records.find(r=>r.record_ref.record_id===m.CASES[1].id).record.value.consideration='$29 cash',x=>x.units[20].text+=' revised',x=>x.basis.fact_account.records.find(r=>r.record_ref.record_id===m.CASES[0].id).record.value.proposal_date='October 4, 2008',x=>x.canonical_bytes[63276]=0]){
    const x=input();change(x);assert.throws(()=>m.applyCorrection(x));
  }
});
test('rehashed receipt and successor price/date/hold changes fail replay',{skip:!fs.existsSync(file)},()=>{
  const x=input(),result=m.applyCorrection(x);
  for(const change of [r=>r.basis.fact_account.records.find(f=>f.record_ref.record_id===m.CASES[1].id).record.value.consideration='$29 cash',r=>r.basis.undated_price_correction.fact_acceptance=true,r=>r.coverage.records.find(f=>f.record_ref.record_id===m.CASES[0].id).field_holds=[],r=>r.basis.source_account.uncertain_occurrences.find(o=>o.occurrence_id===r.basis.fact_account.records.find(f=>f.record_ref.record_id===m.CASES[1].id).record_ref.occurrence_id).timing.label='October 22, 2008']){
    const altered=structuredClone(result);change(altered);assert.throws(()=>m.verifyAppliedCorrection(altered.basis,altered.coverage));
    assert.throws(()=>m.verifyCorrection({parent_basis:x.basis,parent_reading:x.reading,parent_coverage:x.coverage,units:x.units,canonical_bytes:x.canonical_bytes,result:altered}));
  }
});
test('package replacement authority is exact to this Cougar predecessor and correction',{skip:!fs.existsSync(file)},()=>{
  const result=m.applyCorrection(input()),selection={selection_kind:'COMBINED_READING',registration_key:'cougar-reviewed-connected-20261101',transaction_id:'9a854a4cb6c7ff219f950793975fb0a23f6b4e72bda49eed97fab8e71bb6a1be'};
  const prior={key:'cougar',receiptSha256:'f815e529a8427af04c22781ccef00f2e03fdffcaa335644ba681177a8186623c',selection:{...selection,reading_revision:'b93a52030ddfdc477113329ecc5b7f38ec6853086a240f9555a71893ca39f06a'}};
  const next={key:'cougar',selection:{...selection,reading_revision:'e2810026044f855ac88bf8399b35daad852aa3b90fce090a9b5d41b7080a49d7'}};
  const args={prior,next,basis:result.basis,coverage:result.coverage};assert(m.verifyPackageSuccessor(args));
  for(const change of [x=>x.prior.receiptSha256='0'.repeat(64),x=>x.next.key='momenta',x=>x.next.selection.reading_revision='0'.repeat(64),x=>x.next.selection.registration_key='other']){const x=structuredClone(args);change(x);assert.throws(()=>m.verifyPackageSuccessor(x));}
});
