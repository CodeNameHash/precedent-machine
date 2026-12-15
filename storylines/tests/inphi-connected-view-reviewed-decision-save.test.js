'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture}=require('./helpers/inphi-connected-view-fixture');
const {createInphiConnectedViewWorklist}=require('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
const review=require('../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const api=require('../scripts/experiments/save-inphi-connected-view-reviewed-decision.cjs');
const raw=require('../scripts/experiments/assemble-inphi-raw-full-reading.cjs');
const reseal=require('../scripts/experiments/inphi-raw-worklist-reseal.cjs');
const sha=value=>createHash('sha256').update(value).digest('hex');

function prepared(){
  const value=fixture({proposalAnchor:true}),worklist=createInphiConnectedViewWorklist({basis:value.basis,
    reading:value.reading,inventory:value.inventory});
  return api.prepareInphiConnectedViewReviewedDecision({basis:value.basis,reading:value.reading,worklist,
    inventory:value.inventory,source_units:value.source_units,canonical_bytes:value.canonical_bytes});
}

test('normal constructors produce a complete reviewed decision and preserve unsupported rows',()=>{
  const value=prepared(),states=value.source_review.decisions.process.map(row=>row.state);
  assert.deepEqual(states.sort(),['SUPPORTED','UNRESOLVED']);
  assert.equal(value.selections.schema,review.OUTPUT_SCHEMA);
  assert.equal(value.selections.process_review.links.length,1);
  assert.equal(value.selections.unresolved.process.length,1);
  assert.equal(value.selections.preserved_unsupported.process.length,1);
  const {selection_id,...body}=value.selections;
  assert.equal(selection_id,contentId('inphi-connected-view-reviewed-selections',body));
});

test('immutable save publishes content-addressed source review, selections and receipt',t=>{
  const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-reviewed-decision-'))),directory=path.join(parent,'saved');
  t.after(()=>{if(fs.existsSync(directory))fs.chmodSync(directory,0o700);fs.rmSync(parent,{recursive:true,force:true});});
  const value=prepared(),receipt=api.saveInphiConnectedViewReviewedDecision({directory,prepared:value}),{receipt_id,...body}=receipt;
  assert.equal(receipt_id,contentId('inphi-connected-view-reviewed-decision-save',body));
  assert.equal(receipt.files['source-review.json'],sha(fs.readFileSync(path.join(directory,'source-review.json'))));
  assert.equal(receipt.files['selections.json'],sha(fs.readFileSync(path.join(directory,'selections.json'))));
  assert.equal(fs.statSync(directory).mode&0o777,0o500);
  assert.equal(fs.statSync(path.join(directory,'receipt.json')).mode&0o777,0o400);
  assert.throws(()=>api.saveInphiConnectedViewReviewedDecision({directory,prepared:value}),/OUTPUT_INVALID/);
});

test('save rejects a resealed selection and fixed production wrapper rejects path overrides',async()=>{
  const value=prepared(),parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-reviewed-decision-invalid-')));
  try{
    value.selections={...value.selections,selection_id:'inphi-connected-view-reviewed-selections:'+'0'.repeat(64)};
    assert.throws(()=>api.saveInphiConnectedViewReviewedDecision({directory:path.join(parent,'saved'),prepared:value}),/OUTPUT_INVALID/);
    await assert.rejects(api.prepareAndSaveInphiConnectedViewReviewedDecision({root:parent,raw_directory:'.extract-runs/forged'}),/INPUT_INVALID/);
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});
test('save reconstructs selections and rejects an internally valid but inconsistent review pair',()=>{
  const value=prepared(),other=prepared(),candidate=other.source_review.decisions.process.find(row=>row.state==='SUPPORTED');
  candidate.state='UNRESOLVED';candidate.rationale='The duplicate activity is not selected.';
  candidate.reviewed_evidence_span_ids=[...candidate.link.identity.evidence_span_ids,...candidate.link.activity.evidence_span_ids];delete candidate.link;
  other.selections=review.prepareInphiConnectedViewSourceReviews({...other.verification,source_review:other.source_review});
  value.source_review=other.source_review;
  const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-inconsistent-decision-')));
  try{assert.throws(()=>api.saveInphiConnectedViewReviewedDecision({directory:path.join(parent,'saved'),prepared:value}),/OUTPUT_INVALID/);}
  finally{fs.rmSync(parent,{recursive:true,force:true});}
});

test('commit marker is last and a mid-publish failure leaves no readable partial decision',()=>{
  const value=prepared(),parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-partial-decision-'))),directory=path.join(parent,'saved'),
    original=fs.openSync;let observed=false;
  fs.openSync=function(file,...args){if(path.dirname(String(file))===directory&&path.basename(String(file))==='receipt.json'){
    assert.throws(()=>api.readCommittedInphiConnectedViewReviewedDecision({directory}),/COMMITTED_OUTPUT_INVALID/);observed=true;throw Error('TEST_MID_PUBLISH');}
    return original.call(this,file,...args);};
  try{assert.throws(()=>api.saveInphiConnectedViewReviewedDecision({directory,prepared:value}),/TEST_MID_PUBLISH/);assert.equal(observed,true);
    assert.equal(fs.existsSync(directory),false);}finally{fs.openSync=original;fs.rmSync(parent,{recursive:true,force:true});}
});

test('cleanup never deletes a foreign file that replaces an owned output inode',()=>{
  const value=prepared(),parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-foreign-decision-'))),directory=path.join(parent,'saved'),
    original=fs.openSync,foreign=Buffer.from('foreign replacement');let replaced=false;
  fs.openSync=function(file,...args){if(path.dirname(String(file))===directory&&path.basename(String(file))==='receipt.json'){
    const target=path.join(directory,'source-review.json');fs.unlinkSync(target);const descriptor=original.call(fs,target,
      fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY,0o400);try{fs.writeSync(descriptor,foreign);}finally{fs.closeSync(descriptor);}replaced=true;
    throw Error('TEST_FOREIGN_REPLACEMENT');}return original.call(this,file,...args);};
  try{assert.throws(()=>api.saveInphiConnectedViewReviewedDecision({directory,prepared:value}),/TEST_FOREIGN_REPLACEMENT/);assert.equal(replaced,true);
    assert.deepEqual(fs.readFileSync(path.join(directory,'source-review.json')),foreign);
    assert.throws(()=>api.readCommittedInphiConnectedViewReviewedDecision({directory}),/COMMITTED_OUTPUT_INVALID/);
  }finally{fs.openSync=original;if(fs.existsSync(directory))fs.chmodSync(directory,0o700);fs.rmSync(parent,{recursive:true,force:true});}
});

test('fixed wrapper rejects a changed cold snapshot and nonzero cold-load metadata before source use',async()=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-decision-cold-gate-'))),manifestFile=path.join(root,
    '.extract-runs/inphi-final-reading-input-manifest-20261027-v1/manifest.json'),inventoryFile='docs/handoff/inventory.json',
    snapshot={analysis_snapshot_id:'analysis-snapshot:'+'8'.repeat(64)},basis={source_origin_snapshot:snapshot},committed={receipt:{},bytes:{
      'basis.json':Buffer.from(JSON.stringify(basis)),'reading.json':Buffer.from('{}'),'connected-view-worklist.json':Buffer.from('{}')}},
    originalRead=reseal.readCommittedInphiRawDirectory,originalLoad=raw.loadRawInphiCorrectionContext,originalVerify=reseal.verifyInphiRawLineageReceipt;
  fs.mkdirSync(path.dirname(manifestFile),{recursive:true});fs.mkdirSync(path.join(root,'docs/handoff'),{recursive:true});
  fs.writeFileSync(path.join(root,inventoryFile),Buffer.from('{}'));fs.writeFileSync(manifestFile,Buffer.from(JSON.stringify({
    connected_view_inventory:{file:inventoryFile},correction:{source_directory:'.extract-runs/source'}})));
  reseal.readCommittedInphiRawDirectory=()=>committed;reseal.verifyInphiRawLineageReceipt=()=>{};
  try{
    for(const loaded of [{snapshot:{...snapshot,changed:true},provider_calls:0,writes:0},{snapshot,provider_calls:1,writes:0},
      {snapshot,provider_calls:0,writes:1}]){raw.loadRawInphiCorrectionContext=async()=>loaded;
      await assert.rejects(api.prepareAndSaveInphiConnectedViewReviewedDecision({root}),/CORRECTION_CONTEXT_INVALID/);}
  }finally{reseal.readCommittedInphiRawDirectory=originalRead;reseal.verifyInphiRawLineageReceipt=originalVerify;
    raw.loadRawInphiCorrectionContext=originalLoad;fs.rmSync(root,{recursive:true,force:true});}
});
