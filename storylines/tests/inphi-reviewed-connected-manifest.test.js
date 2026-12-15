'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture:baseFixture}=require('./helpers/inphi-connected-view-fixture');
const {createInphiConnectedViewWorklist}=require('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
const sourceReview=require('../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const decisionSave=require('../scripts/experiments/save-inphi-connected-view-reviewed-decision.cjs');
const harness=require('./helpers/inphi-reviewed-connected-manifest-harness');
const sha=value=>createHash('sha256').update(value).digest('hex'),json=value=>Buffer.from(JSON.stringify(value));
function saveCommitted(root,directory,{basisBytes,readingBytes,worklistBytes,receipt}){
  const target=path.join(root,directory);fs.mkdirSync(target,{recursive:true});
  fs.writeFileSync(path.join(target,'basis.json'),basisBytes);fs.writeFileSync(path.join(target,'reading.json'),readingBytes);
  fs.writeFileSync(path.join(target,'connected-view-worklist.json'),worklistBytes);fs.writeFileSync(path.join(target,'receipt.json'),json(receipt));
}
function resealReceipt({basisBytes,readingBytes,worklistBytes,inventoryBytes,outputDirectory='.extract-runs/raw-v2'}){
  const basis=JSON.parse(basisBytes),reading=JSON.parse(readingBytes),worklist=JSON.parse(worklistBytes);
  const oldHash='f'.repeat(64),oldId='inphi-connected-view-worklist:'+'e'.repeat(64);
  const body={schema:'inphi-raw-worklist-reseal/1',parent:{directory:'.extract-runs/raw-v1',files:{'basis.json':sha(basisBytes),
    'connected-view-worklist.json':oldHash,'reading.json':sha(readingBytes)},worklist_id:oldId},
    manifest:{file:basis.draft_correction_context_binding.manifest_file,sha256:basis.generation_manifest_sha256},
    inventory:{file:'docs/handoff/inventory.json',sha256:sha(inventoryBytes)},output_directory:outputDirectory,
    files:{'basis.json':sha(basisBytes),'reading.json':sha(readingBytes),'connected-view-worklist.json':sha(worklistBytes)},
    correction_context_binding:basis.draft_correction_context_binding,reading_revision:reading.revision,
    fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    parent_worklist_id:oldId,worklist_id:worklist.worklist_id,actual_generated_claim_count:worklist.actual_generated_claim_count,
    worklist_counts:Object.fromEntries(['process','documents','advisers'].map(view=>[view,{candidates:worklist[view].candidates.length,
      unsupported:worklist[view].unsupported.length}])),provider_calls:0,generation_assembly_performed:false,
    basis_reused_byte_for_byte:true,reading_reused_byte_for_byte:true,fact_acceptance:false,registration_performed:false,
    inputs_preserved:true,immutable:true};
  return {...body,receipt_id:contentId('inphi-raw-worklist-reseal',body)};
}
function decisionFile(worklist){
  const decision=(view,candidate)=>({item_id:sourceReview.itemId(worklist.worklist_id,view,candidate),state:'UNRESOLVED',
    rationale:'The cited source does not resolve this candidate.',reviewed_evidence_span_ids:view==='process'
      ?candidate.identity.evidence_span_ids:view==='documents'?candidate.evidence_span_ids:candidate.work_evidence_span_ids});
  return{schema:sourceReview.SCHEMA,worklist_id:worklist.worklist_id,fact_account_id:worklist.fact_account_id,
    event_account_id:worklist.event_account_id,reading_revision:worklist.reading_revision,reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false,decisions:Object.fromEntries(['process','documents','advisers']
      .map(view=>[view,worklist[view].candidates.map(candidate=>decision(view,candidate))]))};
}
function fixture(){
  const value=baseFixture({validSnapshot:true}),inventoryBytes=json(value.inventory),manifest={schema:'inphi-final-assembly-preflight-manifest/1',marker:'test',
    connected_view_inventory:{file:'docs/handoff/inventory.json',sha256:sha(inventoryBytes)}},manifestBytes=json(manifest),
    selectionIds=Array.from({length:6},(_,index)=>`selection:${index}`),snapshot=value.basis.source_origin_snapshot;
  const binding={schema:'inphi-raw-correction-context-binding/1',manifest_file:'.extract-runs/test/manifest.json',manifest_sha256:sha(manifestBytes),
    selection_ids:selectionIds,analysis_snapshot_id:snapshot.analysis_snapshot_id};
  const basis={...value.basis,generation_manifest_sha256:sha(manifestBytes),draft_correction_context_binding:binding};
  const worklist=createInphiConnectedViewWorklist({basis,reading:value.reading,inventory:value.inventory}),source_review=decisionFile(worklist);
  const basisBytes=json(basis),readingBytes=json(value.reading),worklistBytes=json(worklist),receipt={schema:'inphi-raw-full-reading-assembly/1',
    output_directory:'.extract-runs/raw-v1',
    files:{'basis.json':sha(basisBytes),'reading.json':sha(readingBytes),'connected-view-worklist.json':sha(worklistBytes)},
    reading_revision:value.reading.revision,fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    counts:{facts:337,events:106,owned:325,unassigned:12,held:4,batches:12},worklist_id:worklist.worklist_id,
    provider_calls:0,fact_acceptance:false,connected_views_applied:false,display_preferences_applied:false,search_prepared:false,
    registration_performed:false};
  const preferences=Array.from({length:15},(_,index)=>({anchor:{record_id:`candidate:${String(index).padStart(64,'0')}`},member_record_refs:[{record_id:`candidate:${String(index).padStart(64,'0')}`}],timeline_visibility:'DETAIL_ONLY',reason:'Retain detail.'}));
  const preparation={display_preference_plan:{status:'NOT_APPLIED_REQUIRES_EXACT_READING_AND_LAYOUT',preferences}};
  const registration={schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'inphi-final-local',
    transaction_id:'1'.repeat(64),analysis_run_id:snapshot.analysis_run_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,
    source_bundle_id:'local-source-bundle:'+'4'.repeat(64)};
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-reviewed-input-')));
  saveCommitted(root,'.extract-runs/raw-v1',{basisBytes,readingBytes,worklistBytes,receipt});
  const input={repository_root:root,raw_receipt_schema:'inphi-raw-full-reading-assembly/1',raw_output_directory:'.extract-runs/raw-v1',basis_bytes:basisBytes,reading_bytes:readingBytes,worklist_bytes:worklistBytes,
    raw_assembly_receipt_bytes:json(receipt),inventory_bytes:inventoryBytes,source_review_bytes:json(source_review),preparation_bytes:json(preparation),
    source_units_bytes:json(value.source_units),background_snapshot_bytes:json(snapshot),canonical_bytes_bytes:value.canonical_bytes,
    registration_input_bytes:json(registration),correction_manifest_bytes:manifestBytes,correction_context_binding_bytes:json(binding)};
  const reconstruct=async()=>({context:null,selection_ids:selectionIds,fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,snapshot,provider_calls:0,writes:0});
  return{input,reconstruct,worklist,binding};
}
test('prepares exact pinned inputs, selections and 15 preferences without serialising private correction buffers',async()=>{
  const value=fixture(),prepared=await harness.prepareForTest(value.input,value.reconstruct);
  assert.equal(prepared.manifest.schema,harness.SCHEMA);assert.equal(Object.keys(prepared.manifest.pins).length,15);
  assert.equal(prepared.receipt.provider_calls,0);assert.equal(prepared.receipt.writes,0);
  assert.equal(JSON.parse(prepared.files['preferences.json']).length,15);
  assert.equal(prepared.files['basis.json'].includes(Buffer.from('not serialised')),false);
  assert.equal(prepared.manifest.pins.correction_manifest,value.binding.manifest_sha256);
});
test('accepts a fully pinned raw-worklist successor receipt',async()=>{
  const value=fixture(),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-lineage-parent-')));
  try{const parent=path.join(root,'.extract-runs/raw-v1');fs.mkdirSync(parent,{recursive:true});
  const receipt=resealReceipt({basisBytes:value.input.basis_bytes,
    readingBytes:value.input.reading_bytes,worklistBytes:value.input.worklist_bytes,inventoryBytes:value.input.inventory_bytes});
  const parentWorklist={...value.worklist};delete parentWorklist.worklist_id;
  parentWorklist.process={...parentWorklist.process,unsupported:[...parentWorklist.process.unsupported,{view:'process',code:'OLD',record_ref:null,detail:{},state:'REVIEW_REQUIRED'}]};
  parentWorklist.unsupported_count+=1;parentWorklist.worklist_id=contentId('inphi-connected-view-worklist',(({worklist_id,...body})=>body)(parentWorklist));
  fs.writeFileSync(path.join(parent,'connected-view-worklist.json'),json(parentWorklist));receipt.parent.files['connected-view-worklist.json']=sha(json(parentWorklist));
  receipt.parent.worklist_id=parentWorklist.worklist_id;receipt.parent_worklist_id=parentWorklist.worklist_id;delete receipt.receipt_id;
  receipt.receipt_id=contentId('inphi-raw-worklist-reseal',receipt);value.input.raw_assembly_receipt_bytes=json(receipt);
  saveCommitted(root,'.extract-runs/raw-v2',{basisBytes:value.input.basis_bytes,readingBytes:value.input.reading_bytes,
    worklistBytes:value.input.worklist_bytes,receipt});
  value.input.raw_receipt_schema='inphi-raw-worklist-reseal/1';value.input.raw_output_directory='.extract-runs/raw-v2';value.input.repository_root=root;
  const prepared=await harness.prepareForTest(value.input,value.reconstruct);
  assert.equal(prepared.manifest.pins.raw_assembly_receipt,sha(value.input.raw_assembly_receipt_bytes));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('rejects paired forged parent worklist hash and content identity',async()=>{
  const value=fixture(),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-lineage-forged-')));
  try{const parent=path.join(root,'.extract-runs/raw-v1');fs.mkdirSync(parent,{recursive:true});
    const actual={...value.worklist};delete actual.worklist_id;actual.process={...actual.process,unsupported:[...actual.process.unsupported,
      {view:'process',code:'ACTUAL',record_ref:null,detail:{},state:'REVIEW_REQUIRED'}]};actual.unsupported_count+=1;
    actual.worklist_id=contentId('inphi-connected-view-worklist',actual);fs.writeFileSync(path.join(parent,'connected-view-worklist.json'),json(actual));
    const forged={...actual};delete forged.worklist_id;forged.process={...forged.process,unsupported:[...forged.process.unsupported,
      {view:'process',code:'FORGED',record_ref:null,detail:{},state:'REVIEW_REQUIRED'}]};forged.unsupported_count+=1;
    forged.worklist_id=contentId('inphi-connected-view-worklist',forged);
    const receipt=resealReceipt({basisBytes:value.input.basis_bytes,readingBytes:value.input.reading_bytes,
      worklistBytes:value.input.worklist_bytes,inventoryBytes:value.input.inventory_bytes});
    receipt.parent.files['connected-view-worklist.json']=sha(json(forged));receipt.parent.worklist_id=forged.worklist_id;
    receipt.parent_worklist_id=forged.worklist_id;delete receipt.receipt_id;receipt.receipt_id=contentId('inphi-raw-worklist-reseal',receipt);
    saveCommitted(root,'.extract-runs/raw-v2',{basisBytes:value.input.basis_bytes,readingBytes:value.input.reading_bytes,
      worklistBytes:value.input.worklist_bytes,receipt});
    value.input.raw_assembly_receipt_bytes=json(receipt);value.input.raw_receipt_schema='inphi-raw-worklist-reseal/1';
    value.input.raw_output_directory='.extract-runs/raw-v2';value.input.repository_root=root;
    await assert.rejects(harness.prepareForTest(value.input,value.reconstruct),/RAW_RECEIPT_INVALID/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('rejects a successor inventory path changed under the same hash',async()=>{
  const value=fixture(),receipt=resealReceipt({basisBytes:value.input.basis_bytes,readingBytes:value.input.reading_bytes,
    worklistBytes:value.input.worklist_bytes,inventoryBytes:value.input.inventory_bytes});
  receipt.inventory.file='docs/handoff/other-inventory.json';delete receipt.receipt_id;
  receipt.receipt_id=contentId('inphi-raw-worklist-reseal',receipt);value.input.raw_assembly_receipt_bytes=json(receipt);
  value.input.raw_receipt_schema='inphi-raw-worklist-reseal/1';value.input.raw_output_directory='.extract-runs/raw-v2';
  await assert.rejects(harness.prepareForTest(value.input,value.reconstruct),/RAW_RECEIPT_INVALID/);
});
test('rejects a legacy receipt relabelled under the trusted successor discriminator',async()=>{
  const value=fixture();value.input.raw_receipt_schema='inphi-raw-worklist-reseal/1';
  await assert.rejects(harness.prepareForTest(value.input,value.reconstruct),/RAW_RECEIPT_VERSION_INVALID/);
});
test('rejects legacy receipt extensions and a changed trusted output directory',async()=>{
  const extended=fixture(),receipt=JSON.parse(extended.input.raw_assembly_receipt_bytes);receipt.untrusted=true;
  extended.input.raw_assembly_receipt_bytes=json(receipt);
  await assert.rejects(harness.prepareForTest(extended.input,extended.reconstruct),/RAW_RECEIPT_INVALID/);
  const moved=fixture();moved.input.raw_output_directory='.extract-runs/other';
  await assert.rejects(harness.prepareForTest(moved.input,moved.reconstruct),/RAW_RECEIPT_INVALID/);
});
test('rejects changed correction bytes, a stale worklist and a changed preference count',async()=>{
  const changed=fixture();changed.input.correction_manifest_bytes=json({changed:true});
  await assert.rejects(harness.prepareForTest(changed.input,changed.reconstruct),/(RAW_RECEIPT_INVALID|CORRECTION_CONTEXT_INVALID)/);
  const stale=fixture(),parsed=JSON.parse(stale.input.worklist_bytes);parsed.process.candidates=[];stale.input.worklist_bytes=json(parsed);
  const receipt=JSON.parse(stale.input.raw_assembly_receipt_bytes);receipt.files['connected-view-worklist.json']=sha(stale.input.worklist_bytes);
  stale.input.raw_assembly_receipt_bytes=json(receipt);await assert.rejects(harness.prepareForTest(stale.input,stale.reconstruct),/(RAW_RECEIPT_INVALID|WORKLIST_INVALID)/);
  const short=fixture(),preparation=JSON.parse(short.input.preparation_bytes);preparation.display_preference_plan.preferences.pop();
  short.input.preparation_bytes=json(preparation);await assert.rejects(harness.prepareForTest(short.input,short.reconstruct),/PREFERENCES_INVALID/);
});
test('rejects changed or reordered source units and a changed cold snapshot',async()=>{
  for(const mutate of [row=>{row.text='Changed text';},row=>{row.index=1;},row=>{row.document_id='document:'+'5'.repeat(64);},
    row=>{row.start_byte=1;row.text='ourceText';}]){
    const changed=fixture(),units=JSON.parse(changed.input.source_units_bytes);mutate(units[0]);changed.input.source_units_bytes=json(units);
    await assert.rejects(harness.prepareForTest(changed.input,changed.reconstruct),/SOURCE_INPUT_INVALID/);
  }
  const snapshot=fixture(),original=snapshot.reconstruct;snapshot.reconstruct=async()=>{
    const result=await original();return{...result,snapshot:{...result.snapshot,analysis_run_id:'analysis-run:'+'6'.repeat(64)}};};
  await assert.rejects(harness.prepareForTest(snapshot.input,snapshot.reconstruct),/CORRECTION_CONTEXT_INVALID/);
  const source=fixture(),load=source.reconstruct;source.reconstruct=async()=>({...await load(),source_account_id:'ordinary-chronological-account:'+'0'.repeat(64)});
  assert.equal(Object.hasOwn(JSON.parse(source.input.basis_bytes).source_account,'source_account_id'),false);
  await assert.rejects(harness.prepareForTest(source.input,source.reconstruct),/CORRECTION_CONTEXT_INVALID/);
});
test('requires exact raw-basis cold snapshot equality and a read-only cold load',async()=>{
  const changed=fixture(),basis=JSON.parse(changed.input.basis_bytes);basis.source_origin_snapshot={...basis.source_origin_snapshot,
    analysis_run_id:'analysis-run:'+'0'.repeat(64)};changed.input.basis_bytes=json(basis);const receipt=JSON.parse(changed.input.raw_assembly_receipt_bytes);
  receipt.files['basis.json']=sha(changed.input.basis_bytes);changed.input.raw_assembly_receipt_bytes=json(receipt);
  fs.writeFileSync(path.join(changed.input.repository_root,changed.input.raw_output_directory,'basis.json'),changed.input.basis_bytes);
  fs.writeFileSync(path.join(changed.input.repository_root,changed.input.raw_output_directory,'receipt.json'),changed.input.raw_assembly_receipt_bytes);
  await assert.rejects(harness.prepareForTest(changed.input,changed.reconstruct),/CORRECTION_CONTEXT_INVALID/);
  for(const field of ['provider_calls','writes']){const value=fixture(),load=value.reconstruct;value.reconstruct=async()=>({...await load(),[field]:1});
    await assert.rejects(harness.prepareForTest(value.input,value.reconstruct),/CORRECTION_CONTEXT_INVALID/);}
});
test('exclusive save publishes a new immutable directory and refuses overwrite',async t=>{
  const value=fixture(),prepared=await harness.prepareForTest(value.input,value.reconstruct),parent=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'inphi-reviewed-manifest-'));
  t.after(()=>{const saved=path.join(parent,'saved');if(fs.existsSync(saved))fs.chmodSync(saved,0o700);fs.rmSync(parent,{recursive:true,force:true});});
  const directory=path.join(parent,'saved');
  const saved=harness.saveInphiReviewedConnectedReadingManifest({directory,prepared});assert.equal(saved.manifest_id,prepared.manifest.manifest_id);
  assert(fs.existsSync(path.join(directory,'input-manifest.json')));
  assert.throws(()=>harness.saveInphiReviewedConnectedReadingManifest({directory,prepared}),/OUTPUT_INVALID/);
});
test('exclusive save verifies hashes, modes, symlink parents and cleans partial failures',async t=>{
  const value=fixture(),prepared=await harness.prepareForTest(value.input,value.reconstruct),parent=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'inphi-reviewed-manifest-hardening-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'saved'),saved=harness.saveInphiReviewedConnectedReadingManifest({directory,prepared});
  const manifestFile=path.join(directory,'input-manifest.json');
  assert.equal(sha(fs.readFileSync(manifestFile)),prepared.receipt.input_manifest_sha256);
  assert.equal(fs.statSync(directory).mode&0o777,0o500);assert.equal(fs.statSync(manifestFile).mode&0o777,0o400);
  fs.chmodSync(directory,0o700);
  const realParent=path.join(parent,'real');fs.mkdirSync(realParent);const linkedParent=path.join(parent,'linked');fs.symlinkSync(realParent,linkedParent);
  assert.throws(()=>harness.saveInphiReviewedConnectedReadingManifest({directory:path.join(linkedParent,'saved'),prepared}),/OUTPUT_INVALID/);
  const broken={...prepared,files:{...prepared.files,'bad/name.json':Buffer.from('{}')}};const partial=path.join(parent,'partial');
  assert.throws(()=>harness.saveInphiReviewedConnectedReadingManifest({directory:partial,prepared:broken}),/OUTPUT_INVALID/);
  assert.equal(fs.existsSync(partial),false);
});
test('manifest commit marker is last and mid-publish cleanup removes only owned files',async()=>{
  const value=fixture(),prepared=await harness.prepareForTest(value.input,value.reconstruct),parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-manifest-partial-'))),
    directory=path.join(parent,'saved'),original=fs.openSync;let observed=false;
  fs.openSync=function(file,...args){if(path.dirname(String(file))===directory&&path.basename(String(file))==='save-receipt.json'){
    assert.equal(fs.existsSync(path.join(directory,'save-receipt.json')),false);assert.equal(fs.existsSync(path.join(directory,'input-manifest.json')),true);
    observed=true;throw Error('TEST_MANIFEST_MID_PUBLISH');}return original.call(this,file,...args);};
  try{assert.throws(()=>harness.saveInphiReviewedConnectedReadingManifest({directory,prepared}),/TEST_MANIFEST_MID_PUBLISH/);
    assert.equal(observed,true);assert.equal(fs.existsSync(directory),false);}finally{fs.openSync=original;fs.rmSync(parent,{recursive:true,force:true});}
});
test('manifest cleanup preserves a foreign replacement inode',async()=>{
  const value=fixture(),prepared=await harness.prepareForTest(value.input,value.reconstruct),parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-manifest-foreign-'))),
    directory=path.join(parent,'saved'),original=fs.openSync,foreign=Buffer.from('foreign manifest');
  fs.openSync=function(file,...args){if(path.dirname(String(file))===directory&&path.basename(String(file))==='save-receipt.json'){
    const target=path.join(directory,'input-manifest.json');// Hold the original inode with a link outside the directory so Linux cannot reuse its number for the replacement.
    fs.linkSync(target,path.join(parent,'held-original-manifest'));fs.unlinkSync(target);const descriptor=original.call(fs,target,
      fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY,0o400);try{fs.writeSync(descriptor,foreign);}finally{fs.closeSync(descriptor);}
    throw Error('TEST_MANIFEST_FOREIGN');}return original.call(this,file,...args);};
  try{assert.throws(()=>harness.saveInphiReviewedConnectedReadingManifest({directory,prepared}),/TEST_MANIFEST_FOREIGN/);
    assert.deepEqual(fs.readFileSync(path.join(directory,'input-manifest.json')),foreign);assert.equal(fs.existsSync(path.join(directory,'save-receipt.json')),false);
  }finally{fs.openSync=original;fs.chmodSync(directory,0o700);fs.rmSync(parent,{recursive:true,force:true});}
});
test('production export has no dependency override surface',()=>{
  const production=require('../scripts/experiments/prepare-inphi-reviewed-connected-reading-manifest.cjs');
  assert.deepEqual(Object.keys(production).sort(),['SCHEMA','prepareAndSaveFixedInphiReviewedConnectedReadingManifest',
    'prepareInphiReviewedConnectedReadingManifest','saveInphiReviewedConnectedReadingManifest']);
});
test('fixed production wrapper refuses caller-selected input paths before reading them',async()=>{
  const production=require('../scripts/experiments/prepare-inphi-reviewed-connected-reading-manifest.cjs'),root=fs.realpathSync(os.tmpdir());
  await assert.rejects(production.prepareAndSaveFixedInphiReviewedConnectedReadingManifest({root,
    raw_directory:'.extract-runs/forged'}),/FIXED_INPUT_INVALID/);
});
test('fixed production wrapper loads exact paths and publishes the recreated 15-pin manifest',async t=>{
  const value=fixture(),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-fixed-manifest-'))),extract=path.join(root,'.extract-runs');
  t.after(()=>{for(const name of ['inphi-connected-view-source-review-20261027-v1','inphi-reviewed-connected-reading-input-20261027-v1']){
    const directory=path.join(extract,name);if(fs.existsSync(directory))fs.chmodSync(directory,0o700);}fs.rmSync(root,{recursive:true,force:true});});
  const inventoryFile='docs/handoff/inventory.json',preparationFile='.extract-runs/preparation/preparation.json',
    manifestFile='.extract-runs/inphi-final-reading-input-manifest-20261027-v1/manifest.json',inventoryBytes=value.input.inventory_bytes,
    preparationBytes=value.input.preparation_bytes,manifest={schema:'inphi-final-assembly-preflight-manifest/1',
      connected_view_inventory:{file:inventoryFile,sha256:sha(inventoryBytes)},preparation:{file:preparationFile,sha256:sha(preparationBytes)},
      correction:{source_directory:'.extract-runs/source'}},manifestBytes=json(manifest),snapshot=JSON.parse(value.input.background_snapshot_bytes),
    binding={...value.binding,manifest_file:manifestFile,manifest_sha256:sha(manifestBytes)},originalBasis=JSON.parse(value.input.basis_bytes),
    basis={...originalBasis,generation_manifest_sha256:sha(manifestBytes),draft_correction_context_binding:binding};
  const reading=JSON.parse(value.input.reading_bytes),worklist=createInphiConnectedViewWorklist({basis,reading,inventory:JSON.parse(inventoryBytes)}),
    basisBytes=json(basis),readingBytes=json(reading),worklistBytes=json(worklist);
  fs.mkdirSync(path.join(root,'docs/handoff'),{recursive:true});fs.writeFileSync(path.join(root,inventoryFile),inventoryBytes);
  fs.mkdirSync(path.dirname(path.join(root,preparationFile)),{recursive:true});fs.writeFileSync(path.join(root,preparationFile),preparationBytes);
  fs.mkdirSync(path.dirname(path.join(root,manifestFile)),{recursive:true});fs.writeFileSync(path.join(root,manifestFile),manifestBytes);
  const parent={...worklist};delete parent.worklist_id;parent.process={...parent.process,unsupported:[...parent.process.unsupported,
    {view:'process',code:'PARENT_ONLY',record_ref:null,detail:{},state:'REVIEW_REQUIRED'}]};parent.unsupported_count+=1;
  parent.worklist_id=contentId('inphi-connected-view-worklist',parent);
  const parentDirectory=path.join(extract,'raw-v1');fs.mkdirSync(parentDirectory,{recursive:true});fs.writeFileSync(path.join(parentDirectory,'connected-view-worklist.json'),json(parent));
  const rawDirectory='.extract-runs/inphi-raw-full-reading-20261027-v2',receipt=resealReceipt({basisBytes,readingBytes,worklistBytes,
    inventoryBytes,outputDirectory:rawDirectory});receipt.manifest.file=manifestFile;receipt.manifest.sha256=sha(manifestBytes);
  receipt.correction_context_binding=binding;receipt.parent.files['connected-view-worklist.json']=sha(json(parent));receipt.parent.worklist_id=parent.worklist_id;
  receipt.parent_worklist_id=parent.worklist_id;delete receipt.receipt_id;receipt.receipt_id=contentId('inphi-raw-worklist-reseal',receipt);
  saveCommitted(root,rawDirectory,{basisBytes,readingBytes,worklistBytes,receipt});
  const source_review=decisionFile(worklist),selections=sourceReview.prepareInphiConnectedViewSourceReviews({basis,reading,
    worklist,inventory:JSON.parse(inventoryBytes),source_review,source_units:JSON.parse(value.input.source_units_bytes),canonical_bytes:value.input.canonical_bytes_bytes});
  fs.mkdirSync(extract,{recursive:true});decisionSave.saveInphiConnectedViewReviewedDecision({directory:path.join(extract,
    'inphi-connected-view-source-review-20261027-v1'),prepared:{source_review,selections,verification:{basis,reading,worklist,
      inventory:JSON.parse(inventoryBytes),source_units:JSON.parse(value.input.source_units_bytes),canonical_bytes:value.input.canonical_bytes_bytes}}});
  const result=await harness.prepareFixedForTest({root},value.reconstruct,()=>({bundle:{bundle_id:'local-source-bundle:'+'4'.repeat(64)},
    readCanonicalBytes:()=>Buffer.from(value.input.canonical_bytes_bytes)}));
  assert.equal(result.save_receipt.provider_calls,0);assert.equal(result.save_receipt.immutable,true);
  const saved=JSON.parse(fs.readFileSync(path.join(extract,'inphi-reviewed-connected-reading-input-20261027-v1','input-manifest.json')));
  assert.equal(Object.keys(saved.pins).length,15);assert.equal(saved.raw_output_directory,rawDirectory);
});
