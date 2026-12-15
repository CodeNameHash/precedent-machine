'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {preparePaymentCorrection}=require('../scripts/experiments/import-metsera-board-payment-correction.cjs');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const root=path.resolve(__dirname,'..');
const available=fs.existsSync(path.join(root,'.extract-runs/combined-board-payment-repair-20260913/result.json'));
test('recorded CVR payment correction preserves original candidates, prior corrections and every other field',
  {skip:available?false:'Private recorded experiment is not present.'},()=>{
    const prepared=preparePaymentCorrection();
    const store=createFilePhase1AStore({directory:path.join(root,'.extract-runs/combined-product-metsera-20260913/analysis'),readOnly:true});
    const parent=store.getSnapshot(prepared.starting_snapshot_id);
    assert.deepEqual(prepared.snapshot.candidates,parent.candidates);
    const added=prepared.snapshot.revisions.filter(row=>!parent.revisions.some(prior=>prior.revision_id===row.revision_id));
    assert.equal(added.length,1);
    const previous=parent.revisions.find(row=>row.revision_id===added[0].prior_revision_id);
    assert.equal(added[0].proposed_value.description,previous.proposed_value.description.replace(
      'holders would not receive CVRs','the CVRs would not be paid to holders of Metsera common stock'));
    const omitDescription=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='description'));
    assert.deepEqual(omitDescription(added[0].proposed_value),omitDescription(previous.proposed_value));
    assert.equal(prepared.selections.length,6);
    assert.deepEqual(prepared.snapshot.revisions.filter(row=>row.revision_id!==added[0].revision_id),parent.revisions);
    assert.equal(prepared.model_run.response.parameters.recorded_import,true);
  });
