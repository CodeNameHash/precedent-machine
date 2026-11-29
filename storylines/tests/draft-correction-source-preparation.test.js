'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareDraftCorrectionSelection}=require('../lib/server/draft-correction-selection');
const {prepareDraftCorrectionSource,saveDraftCorrectionSource}=require('../scripts/experiments/prepare-draft-correction-source.cjs');
test('missing explicit selected audit refuses before candidate or source preparation',async()=>{
  await assert.rejects(()=>prepareDraftCorrectionSource({product_directory:__dirname,selections:[],source_review_ids:[]}));
});
test('actual QTS correction preparation retains unrelated negative holds and resets successor checks',async t=>{
  const root=path.resolve(__dirname,'..'),repair=path.join(root,'.extract-runs/qts-ordered-source-repair-20261019'),
    verification=path.join(root,'.extract-runs/qts-selected-audit-package-verification-20261019.json');
  if(!fs.existsSync(verification)||!fs.existsSync(path.join(repair,'source-review.json'))){t.skip('Private QTS inputs unavailable');return;}
  const read=name=>JSON.parse(fs.readFileSync(path.join(repair,name))),review=read('source-review.json'),snapshot=read('input.json').snapshot;
  const reviewId=contentId('draft-correction-source-review',review),selection=prepareDraftCorrectionSelection({snapshot,
    correction:read('correction.json'),source_review:review,expected_review_id:reviewId});
  const config={product_directory:path.join(root,'.extract-runs/qts-selected-audit-source-package-20261019'),
    selections:[selection],source_review_ids:[reviewId],selected_audit:JSON.parse(fs.readFileSync(verification)).selectedAudit};
  const result=await prepareDraftCorrectionSource(config);
  assert.equal(result.receipt.original_negative_hold_count,28);assert.equal(result.receipt.retained_negative_hold_count,27);
  assert.equal(result.receipt.corrected_original_hold_count,1);assert.equal(result.receipt.provider_calls,0);
  assert.equal(result.application.fact_account.records.filter(row=>row.draft_correction_lineage).length,2);
  for(const row of result.application.fact_account.records.filter(row=>row.draft_correction_lineage)){
    assert.equal(row.checks.model.state,'NOT_CHECKED');assert.equal(row.checks.human.state,'NOT_REVIEWED');
  }
  await assert.rejects(()=>prepareDraftCorrectionSource({...config,selected_audit:{...config.selected_audit,receipt_sha256:'0'.repeat(64)}}));
});
test('saved QTS corrected grouping packets cover exact source and records without releasing negative holds',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3');
  if(!fs.existsSync(path.join(directory,'packets.json'))){t.skip('Private QTS grouping preparation unavailable');return;}
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json'))),basis=read('basis'),packets=read('packets'),plan=read('plan');
  assert.equal(packets.length,11);
  const ids=packets.flatMap(row=>row.request.owned_record_ids);
  assert.equal(new Set(ids).size,ids.length);assert.deepEqual([...ids].sort(),basis.fact_account.records.map(row=>row.record_ref.record_id).sort());
  assert.equal(plan.coverage.source_unit_count,74);
  const held=basis.fact_account.records.filter(row=>['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state));assert.equal(held.length,27);
  for(const row of held){const packet=packets.find(p=>p.request.owned_record_ids.includes(row.record_ref.record_id));
    assert.equal(packet.request.records.find(r=>r.record_ref.record_id===row.record_ref.record_id).required_unresolved,true);}
  for(const packet of packets){
    assert(packet.encoded_bytes<120000);
    for(const row of packet.request.records)assert.deepEqual(row.value,basis.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id).record.value);
    for(const alias of packet.request.selected_reference_successors){
      const selected=basis.fact_account.records.find(row=>row.record_ref.record_id===alias.selected_record_id);
      assert.equal(selected.draft_correction_lineage.original_record_ref.record_id,alias.original_record_id);
      assert.equal(selected.record_ref.concept_id,selected.draft_correction_lineage.original_record_ref.concept_id);
    }
  }
});
test('changed input bytes during preparation refuse before destination creation',async t=>{
  const root=path.resolve(__dirname,'..'),file=path.join(root,'.extract-runs/qts-draft-correction-source-config-20261019.json');
  if(!fs.existsSync(file)){t.skip('Private QTS correction configuration unavailable');return;}
  const config=JSON.parse(fs.readFileSync(file));config.output_directory=path.join(root,'.extract-runs/qts-preparation-mutation-test-'+process.pid);
  assert.equal(fs.existsSync(config.output_directory),false);
  const original=fs.readFileSync;let reads=0;
  fs.readFileSync=function(name,...args){
    const result=original.call(this,name,...args);
    if(name===config.correction_file&&++reads===3)return Buffer.concat([result,Buffer.from(' ')]);
    return result;
  };
  try{await assert.rejects(()=>saveDraftCorrectionSource(config));assert.equal(reads,3);}
  finally{fs.readFileSync=original;}
  assert.equal(fs.existsSync(config.output_directory),false);
});
