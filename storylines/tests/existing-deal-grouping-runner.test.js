'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {verifyFreeze}=require('../scripts/experiments/run-metsera-grouping-packet.cjs');
const base=path.resolve('.extract-runs/secureworks-grouping-20261017/packets');
const id='combined-event-grouping-request:7120aac44a92a213078a1aed7056442c2c188e4967bc90f808777447af4a525a';
const directory=path.join(base,id),available=fs.existsSync(path.join(directory,'frozen.json'));
test('freeze forwards the exact selected audit while legacy omission remains null',async()=>{
  const dependency=require.resolve('../scripts/experiments/prepare-existing-deal-grouping.cjs');
  const runner=require.resolve('../scripts/experiments/run-existing-deal-grouping.cjs');
  const original=require(dependency),cached=require.cache[runner];let captured;
  require.cache[dependency].exports={...original,prepareExistingDealGrouping:async input=>{captured=input;throw Error('STOP_BEFORE_FILES');}};
  delete require.cache[runner];
  try{
    const {freezeExisting}=require(runner),config={product_directory:path.resolve('.extract-runs/uncreated-audit-forwarding-product'),
      output_directory:path.resolve('.extract-runs/uncreated-audit-forwarding-output'),input_file:path.resolve('package.json'),
      outline_directory:'unused',saved_read_scope:{analysis_run_id:'r',analysis_snapshot_id:'s'}};
    const selected_audit={schema:'packaged-source-audit-selection/1',receipt_sha256:'a'.repeat(64)};
    const grouping_limits={max_owned_source_units:9,max_owned_records:32,max_model_request_bytes:120000};
    await assert.rejects(freezeExisting({config:{...config,selected_audit,grouping_limits},packet_index:0}),/STOP_BEFORE_FILES/);
    assert.deepEqual(captured.selectedAudit,selected_audit);
    assert.deepEqual(captured.groupingLimits,grouping_limits);
    await assert.rejects(freezeExisting({config,packet_index:0}),/STOP_BEFORE_FILES/);
    assert.equal(captured.selectedAudit,null);assert.equal(captured.groupingLimits,null);
  }finally{require.cache[dependency].exports=original;delete require.cache[runner];if(cached)require.cache[runner]=cached;}
});
test('existing-deal grouping binds real original and corrected selections without Metsera identity',{skip:!available},()=>{
  const checked=verifyFreeze(directory,{require_current_code:false});
  assert.equal(checked.request.owned_record_ids.length,20);
  assert.equal(checked.frozen.successor_selection_provenance.changed_record_ids.length,3);
  assert.match(checked.frozen.selection_file,/secureworks-grouping-20261017\/selection-proof\/selections.json$/);
  assert.equal(checked.packet_input.fact_account.records.length,296);
  assert.equal(checked.packet_input.source_units.length,121);
  const original=JSON.parse(fs.readFileSync(path.join(directory,'selection-parent_snapshot.json')));
  const current=JSON.parse(fs.readFileSync(path.join(directory,'selection-snapshot.json')));
  const selected=JSON.parse(fs.readFileSync(path.join(directory,'selection-selections.json')));
  assert.deepEqual(original.candidates,current.candidates);
  for(const choice of selected)assert.deepEqual(current.revisions.find(r=>r.revision_id===choice.selected_revision_id).proposed_value.parties,['Dell']);
});
test('altered frozen selection proof is refused',{skip:!available},t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'existing-grouping-test-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const copy=path.join(temporary,id);fs.cpSync(directory,copy,{recursive:true});
  fs.writeFileSync(path.join(copy,'selection-selections.json'),'[]');
  assert.throws(()=>verifyFreeze(copy,{require_current_code:false}),/FROZEN_INPUT_CHANGED/);
});
test('reviewed packet replays exact assembly and refuses changed review targets',{skip:!fs.existsSync(path.join(directory,'reviewed-preparation.json'))},()=>{
  const {assemble}=require('../scripts/experiments/assemble-existing-deal-grouping.cjs');
  const review=JSON.parse(fs.readFileSync(path.resolve('.extract-runs/secureworks-grouping-20261017/packet-0-review-input.json')));
  const result=assemble({directory,review});
  assert.deepEqual(result.preparation,JSON.parse(fs.readFileSync(path.join(directory,'reviewed-preparation.json'))));
  assert.equal(result.preparation.event_account.events.length,8);
  assert.throws(()=>assemble({directory,review:{...review,request_id:'wrong'}}));
  const changed=structuredClone(review);changed.decisions[0].decision_id='wrong';
  assert.throws(()=>assemble({directory,review:changed}),/Unknown review decision/);
});
