'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {prepareExistingDealRepair}=require('../scripts/experiments/import-existing-deal-repair.cjs');
const directory='.extract-runs/secureworks-combined-reuse-20261017-v2';
const product='.extract-runs/combined-product-secureworks-20261017';
const available=fs.existsSync(product+'/recorded-import.json');
function prepare() {
  const receipt=JSON.parse(fs.readFileSync(product+'/recorded-import.json'));
  const store=createFilePhase1AStore({directory:path.resolve(product,'analysis'),readOnly:true});
  return {input:JSON.parse(fs.readFileSync(directory+'/inputs.json')),directory,role:'repair-source-58-65',
    repair:JSON.parse(fs.readFileSync(directory+'/repair-58-65-inputs.json')),
    base_snapshot:store.getSnapshot(receipt.analysis_snapshot_id),
    recorded_model_runs:store.listModelRuns(receipt.analysis_run_id)};
}
test('three signer fixes retain original values and separate actual repair provenance',{skip:!available},()=>{
  const input=prepare(),before=JSON.stringify(input.base_snapshot),p=prepareExistingDealRepair(input);
  assert.equal(p.corrections.length,3);assert.equal(p.selections.length,3);
  assert.equal(JSON.stringify(input.base_snapshot),before);
  assert.equal(p.snapshot.candidates.length,296);
  assert.equal(p.snapshot.revisions.length,input.base_snapshot.revisions.length+3);
  assert.equal(p.provider_calls,0);assert.equal(p.fact_acceptance,false);
  for(const selection of p.selections){
    const prior=input.base_snapshot.revisions.find(row=>row.revision_id===selection.prior_revision_id);
    const current=p.snapshot.revisions.find(row=>row.revision_id===selection.selected_revision_id);
    assert.deepEqual(current.proposed_value,{...prior.proposed_value,parties:['Dell']});
    assert.equal(current.candidate_id,prior.candidate_id);
    assert.equal(current.review_state,'PROPOSED');
  }
  assert.equal(p.repair_model_run.response.output.operations.length,3);
  assert.equal(p.snapshot.model_runs.length,15);
});
test('repair cannot bind to another original result',{skip:!available},()=>{
  const input=prepare();input.repair.original_result_sha256='changed';
  assert.throws(()=>prepareExistingDealRepair(input),/TARGET_CHANGED/);
});
test('saved repair replay matches unsaved replay and rejects changed saved bodies',{skip:!available},()=>{
  const input=prepare(),saved=prepareExistingDealRepair(input);
  const withoutRepair={...input,recorded_model_runs:input.recorded_model_runs.filter(
    run=>run.model_run_id!==saved.repair_model_run.model_run_id)};
  assert.deepEqual(prepareExistingDealRepair(withoutRepair),saved);
  const changed=structuredClone(saved.repair_model_run);
  changed.response.parameters.original_final_sha256='changed';
  assert.throws(()=>prepareExistingDealRepair({...withoutRepair,
    recorded_model_runs:[...withoutRepair.recorded_model_runs,changed]}),/Saved repair changed/);
});
