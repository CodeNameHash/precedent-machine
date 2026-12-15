'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const Module=require('node:module');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture:baseFixture}=require('./helpers/inphi-connected-view-fixture');

const target=require.resolve('../scripts/experiments/inphi-raw-worklist-reseal.cjs');
const rawFile=require.resolve('../scripts/experiments/assemble-inphi-raw-full-reading.cjs');
const preflightFile=require.resolve('../scripts/experiments/inphi-final-assembly-preflight.cjs');
const worklistFile=require.resolve('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
const realRaw=require(rawFile),realPreflight=require(preflightFile),realWorklist=require(worklistFile);
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value));

function load({createWorklist=realWorklist.createInphiConnectedViewWorklist,loadContext,inventoryCapture,fsOverride}={}){
  const original=Module._load;
  Module._load=function(request,parent,isMain){
    if(parent?.filename===target){
      if(request==='node:fs'&&fsOverride)return fsOverride;
      const resolved=Module._resolveFilename(request,parent,isMain);
      if(resolved===rawFile)return {...realRaw,loadRawInphiCorrectionContext:loadContext,
        captureInputInventories:inventoryCapture||(()=>({sealed:true}))};
      if(resolved===preflightFile)return {...realPreflight,validateManifest() {}};
      if(resolved===worklistFile)return {...realWorklist,createInphiConnectedViewWorklist:createWorklist};
    }
    return original.apply(this,arguments);
  };
  delete require.cache[target];
  try{return require(target);}finally{Module._load=original;delete require.cache[target];}
}

function fixture(t,{changeDuringCreate=false,raceOutput=false,observeMidCopy=false,failMidCopy=false}={}){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-worklist-reseal-')));
  t.after(()=>{const output=path.join(root,'.extract-runs/v2');if(fs.existsSync(output))fs.chmodSync(output,0o700);
    fs.rmSync(root,{recursive:true,force:true});});
  fs.mkdirSync(path.join(root,'.extract-runs/parent'),{recursive:true});
  fs.mkdirSync(path.join(root,'.extract-runs/manifest'));
  fs.mkdirSync(path.join(root,'docs/handoff'),{recursive:true});
  const value=baseFixture(),inventoryBytes=json(value.inventory),inventoryFile='docs/handoff/inventory.json';
  fs.writeFileSync(path.join(root,inventoryFile),inventoryBytes);
  const manifest={schema:'inphi-final-assembly-preflight-manifest/1',connected_view_inventory:{file:inventoryFile,sha256:sha(inventoryBytes)}};
  const manifestBytes=json(manifest),manifestFile='.extract-runs/manifest/manifest.json';
  fs.writeFileSync(path.join(root,manifestFile),manifestBytes);
  const binding={schema:'inphi-raw-correction-context-binding/1',manifest_file:manifestFile,manifest_sha256:sha(manifestBytes),
    selection_ids:Array.from({length:6},(_,index)=>`selection:${index}`),analysis_snapshot_id:'analysis-snapshot:'+'1'.repeat(64)};
  const basis={...value.basis,generation_manifest_sha256:sha(manifestBytes),draft_correction_context_binding:binding};
  const oldWorklist=realWorklist.createInphiConnectedViewWorklist({basis,reading:value.reading,inventory:value.inventory});
  const parent=path.join(root,'.extract-runs/parent');
  fs.writeFileSync(path.join(parent,'basis.json'),json(basis));fs.writeFileSync(path.join(parent,'reading.json'),json(value.reading));
  fs.writeFileSync(path.join(parent,'connected-view-worklist.json'),json(oldWorklist));
  let providerCalls=0,generationCalls=0;
  const createWorklist=input=>{
    if(changeDuringCreate)fs.appendFileSync(path.join(parent,'reading.json'),' ');
    const current=realWorklist.createInphiConnectedViewWorklist(input),{worklist_id,...body}=current;
    body.process.unsupported.push({view:'process',code:'NEW_CURRENT_RULE',record_ref:null,detail:{},state:'REVIEW_REQUIRED'});
    body.unsupported_count+=1;
    return {...body,worklist_id:contentId('inphi-connected-view-worklist',body)};
  };
  let raced=false,observed=false,moduleApi,syncCount=0;const fsOverride={...fs,mkdirSync(target,options){
    if(raceOutput&&!raced&&String(target)===path.join(root,'.extract-runs/v2')){raced=true;
      fs.unlinkSync(`${target}.lock`);fs.writeFileSync(`${target}.lock`,'foreign lock',{flag:'wx'});
      fs.mkdirSync(target,{mode:0o700});fs.writeFileSync(path.join(target,'racer.txt'),'foreign output',{flag:'wx'});}
    return fs.mkdirSync(target,options);
  },fsyncSync(descriptor){const result=fs.fsyncSync(descriptor);syncCount+=1;
    if(observeMidCopy&&!observed&&syncCount===4){
      observed=true;assert.throws(()=>moduleApi.readCommittedInphiRawDirectory({repositoryRoot:root,
        expectedOutputDirectory:'.extract-runs/v2',expectedReceiptSchema:'inphi-raw-worklist-reseal/1'}),/COMMITTED_OUTPUT_INVALID/);
      if(failMidCopy)throw Error('SYNTHETIC_MID_COPY_FAILURE');}
    return result;
  }};
  const api=load({createWorklist,loadContext:async({basis:selected})=>({basis:selected,context:{},snapshot:{},
    manifest_sha256:binding.manifest_sha256,selection_ids:binding.selection_ids,provider_calls:providerCalls,writes:0}),
    fsOverride:raceOutput||observeMidCopy?fsOverride:undefined});moduleApi=api;
  return {root,parent,basis,reading:value.reading,oldWorklist,manifestFile,api,
    getCalls:()=>({providerCalls,generationCalls}),wasObserved:()=>observed};
}

test('publishes an atomic successor with byte-identical basis and reading and only a rebuilt worklist',async t=>{
  const f=fixture(t),beforeBasis=fs.readFileSync(path.join(f.parent,'basis.json')),beforeReading=fs.readFileSync(path.join(f.parent,'reading.json'));
  const receipt=await f.api.resealInphiRawConnectedViewWorklist({root:f.root,parent_directory:'.extract-runs/parent',
    manifest_file:f.manifestFile,output_directory:'.extract-runs/v2'}),output=path.join(f.root,'.extract-runs/v2');
  assert.deepEqual(fs.readdirSync(output).sort(),['basis.json','connected-view-worklist.json','reading.json','receipt.json']);
  assert.deepEqual(fs.readFileSync(path.join(output,'basis.json')),beforeBasis);
  assert.deepEqual(fs.readFileSync(path.join(output,'reading.json')),beforeReading);
  assert.equal(receipt.schema,'inphi-raw-worklist-reseal/1');assert.equal(receipt.generation_assembly_performed,false);
  assert.equal(receipt.provider_calls,0);assert.equal(receipt.inputs_preserved,true);assert.equal(receipt.immutable,true);
  assert.equal(receipt.parent_worklist_id,f.oldWorklist.worklist_id);assert.notEqual(receipt.worklist_id,f.oldWorklist.worklist_id);
  assert.equal(receipt.files['basis.json'],receipt.parent.files['basis.json']);
  assert.equal(receipt.files['reading.json'],receipt.parent.files['reading.json']);
  assert.notEqual(receipt.files['connected-view-worklist.json'],receipt.parent.files['connected-view-worklist.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output,'receipt.json'))),receipt);
  assert.deepEqual(f.getCalls(),{providerCalls:0,generationCalls:0});
  assert.equal(fs.statSync(output).mode&0o777,0o500);
});

test('refuses any parent mutation and publishes no partial successor',async t=>{
  const f=fixture(t,{changeDuringCreate:true});
  await assert.rejects(f.api.resealInphiRawConnectedViewWorklist({root:f.root,parent_directory:'.extract-runs/parent',
    manifest_file:f.manifestFile,output_directory:'.extract-runs/v2'}),/INPUTS_CHANGED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/v2')),false);
  assert.equal(fs.readdirSync(path.join(f.root,'.extract-runs')).some(name=>name.startsWith('.v2.tmp-')),false);
});

test('refuses changed manifest and inventory pins before output',async t=>{
  const first=fixture(t);fs.appendFileSync(path.join(first.root,first.manifestFile),' ');
  await assert.rejects(first.api.resealInphiRawConnectedViewWorklist({root:first.root,parent_directory:'.extract-runs/parent',
    manifest_file:first.manifestFile,output_directory:'.extract-runs/v2'}),/MANIFEST_BINDING_INVALID/);
  const second=fixture(t);fs.appendFileSync(path.join(second.root,'docs/handoff/inventory.json'),' ');
  await assert.rejects(second.api.resealInphiRawConnectedViewWorklist({root:second.root,parent_directory:'.extract-runs/parent',
    manifest_file:second.manifestFile,output_directory:'.extract-runs/v2'}),/INVENTORY_CHANGED/);
});

test('refuses overwrite, parent overlap and symlink parent inputs',async t=>{
  const first=fixture(t);fs.mkdirSync(path.join(first.root,'.extract-runs/v2'));
  await assert.rejects(first.api.resealInphiRawConnectedViewWorklist({root:first.root,parent_directory:'.extract-runs/parent',
    manifest_file:first.manifestFile,output_directory:'.extract-runs/v2'}),/OUTPUT_PATH_INVALID/);
  const second=fixture(t);
  await assert.rejects(second.api.resealInphiRawConnectedViewWorklist({root:second.root,parent_directory:'.extract-runs/parent',
    manifest_file:second.manifestFile,output_directory:'.extract-runs/parent/nested'}),/OUTPUT_PATH_INVALID|OUTPUT_OVERLAPS_PARENT/);
  const third=fixture(t),link=path.join(third.root,'.extract-runs/linked');fs.symlinkSync('parent',link);
  await assert.rejects(third.api.resealInphiRawConnectedViewWorklist({root:third.root,parent_directory:'.extract-runs/linked',
    manifest_file:third.manifestFile,output_directory:'.extract-runs/v2'}),/PATH_NOT_REGULAR/);
});

test('does not replace a raced target and preserves a foreign replacement lock',async t=>{
  const f=fixture(t,{raceOutput:true}),target=path.join(f.root,'.extract-runs/v2');
  await assert.rejects(f.api.resealInphiRawConnectedViewWorklist({root:f.root,parent_directory:'.extract-runs/parent',
    manifest_file:f.manifestFile,output_directory:'.extract-runs/v2'}),/OUTPUT_RACED/);
  assert.deepEqual(fs.readdirSync(target),['racer.txt']);assert.equal(fs.readFileSync(path.join(target,'racer.txt'),'utf8'),'foreign output');
  assert.equal(fs.readFileSync(`${target}.lock`,'utf8'),'foreign lock');
  assert.equal(fs.readdirSync(path.dirname(target)).some(name=>name.startsWith('.v2.tmp-')),false);
});

test('does not let a reader accept the output before the receipt commit marker exists',async t=>{
  const f=fixture(t,{observeMidCopy:true});
  const receipt=await f.api.resealInphiRawConnectedViewWorklist({root:f.root,parent_directory:'.extract-runs/parent',
    manifest_file:f.manifestFile,output_directory:'.extract-runs/v2'});
  assert.equal(f.wasObserved(),true);const committed=f.api.readCommittedInphiRawDirectory({repositoryRoot:f.root,
    expectedOutputDirectory:'.extract-runs/v2',expectedReceiptSchema:'inphi-raw-worklist-reseal/1'});
  assert.deepEqual(committed.receipt,receipt);
});

test('removes its owned partial directory after a mid-copy failure',async t=>{
  const f=fixture(t,{observeMidCopy:true,failMidCopy:true}),target=path.join(f.root,'.extract-runs/v2');
  await assert.rejects(f.api.resealInphiRawConnectedViewWorklist({root:f.root,parent_directory:'.extract-runs/parent',
    manifest_file:f.manifestFile,output_directory:'.extract-runs/v2'}),/SYNTHETIC_MID_COPY_FAILURE/);
  assert.equal(f.wasObserved(),true);assert.equal(fs.existsSync(target),false);assert.equal(fs.existsSync(`${target}.lock`),false);
  assert.equal(fs.readdirSync(path.dirname(target)).some(name=>name.startsWith('.v2.tmp-')),false);
});

test('production export has no dependency override or generation surface',()=>{
  const production=require('../scripts/experiments/inphi-raw-worklist-reseal.cjs');
  assert.deepEqual(Object.keys(production).sort(),['SCHEMA','readCommittedInphiRawDirectory','resealInphiRawConnectedViewWorklist',
    'verifyInphiLegacyRawReceipt','verifyInphiRawLineageReceipt']);
  assert.doesNotMatch(fs.readFileSync(target,'utf8'),/createCombinedGeneratedReading|providerFactory/);
});
