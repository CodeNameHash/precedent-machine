'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const sha=value=>require('node:crypto').createHash('sha256').update(value).digest('hex');
const {verifyFrozenCodeBytes}=require('../scripts/experiments/immutable-observation-code-map.cjs');
test('immutable code mapping ignores changed live bytes but refuses altered frozen bytes and unsafe maps',t=>{
  const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'immutable-code-test-')));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const live=path.join(directory,'live.js'),frozen=path.join(directory,'frozen.js');
  fs.writeFileSync(live,'module.exports="original"');fs.copyFileSync(live,frozen);
  const input={files:{[live]:sha(fs.readFileSync(live))},mapping:{[live]:frozen}};
  fs.writeFileSync(live,'module.exports="changed"');
  assert.doesNotThrow(()=>verifyFrozenCodeBytes(input));
  assert.throws(()=>verifyFrozenCodeBytes({...input,mapping:{[live]:live}}),/HISTORICAL_BYTES_CHANGED/);
  assert.throws(()=>verifyFrozenCodeBytes({...input,mapping:{}}),/HISTORICAL_MAP_INVENTORY_CHANGED/);
  const link=path.join(directory,'link.js');fs.symlinkSync(frozen,link);
  assert.throws(()=>verifyFrozenCodeBytes({...input,mapping:{[live]:link}}),/HISTORICAL_MAP_SYMLINK/);
  assert.throws(()=>verifyFrozenCodeBytes({...input,mapping:{[live]:path.join(directory,'unused')+'/../frozen.js'}}));
  fs.writeFileSync(frozen,'module.exports="tampered"');
  assert.throws(()=>verifyFrozenCodeBytes(input),/HISTORICAL_BYTES_CHANGED/);
});
test('separate validator snapshot preserves recorded bytes when downstream runtime differs',t=>{
  const api=require('../scripts/experiments/immutable-observation-code-map.cjs');
  const runtime=require('../scripts/experiments/local-observation-reading-runtime.cjs');
  const root=path.resolve(__dirname,'..');
  const directory=fs.realpathSync(fs.mkdtempSync(path.join(root,'.extract-runs/validator-snapshot-test-')));
  const runtimeDirectory=directory+'-runtime';
  t.after(()=>{fs.rmSync(directory,{recursive:true,force:true});fs.rmSync(runtimeDirectory,{recursive:true,force:true});});
  let downstreamRuntime=runtime.freezeObservationReadingRuntime({directory:runtimeDirectory});
  const runtimeFile=path.join(runtimeDirectory,'reading-runtime.json');
  const runtimeReceipt=JSON.parse(fs.readFileSync(runtimeFile));
  const shared=fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')));
  const files={};
  for(const [name,digest]of Object.entries(runtimeReceipt.files)){
    if(name.startsWith('lib/'))files[path.join(root,name)]=digest;
    else if(name.startsWith('node_modules/@precedent-machine/shared-source-core/'))
      files[path.join(shared,name.slice('node_modules/@precedent-machine/shared-source-core/'.length))]=digest;
  }
  files[process.execPath]=runtimeReceipt.node.sha256;
  const name='lib/server/combined-event-account.js';
  for(const item of [name,'scripts/experiments/prepare-local-ordinary-package-grouping.cjs']){
    fs.appendFileSync(path.join(runtimeDirectory,item),'\n// Distinct synthetic downstream copy.\n');
    runtimeReceipt.files[item]=sha(fs.readFileSync(path.join(runtimeDirectory,item)));
  }
  fs.writeFileSync(runtimeFile,JSON.stringify(runtimeReceipt)+'\n');
  downstreamRuntime={directory:runtimeDirectory,sha256:sha(fs.readFileSync(runtimeFile))};
  const receipt={outputDirectory:directory,downstreamRuntime,observation_validator_files:files,
    utility_sha256:sha(fs.readFileSync(path.join(root,'scripts/experiments/prepare-local-ordinary-package-grouping.cjs'))),
    downstream_adapter_sha256:sha(fs.readFileSync(path.join(runtimeDirectory,'scripts/experiments/local-observation-reading-runtime.cjs'))),
    observation_importer_sha256:files[path.join(root,'lib/server/combined-observation-holds.js')]};
  const groupingFile=path.join(directory,'receipt.json');fs.writeFileSync(groupingFile,JSON.stringify(receipt));
  const grouping={directory,receiptSha256:sha(fs.readFileSync(groupingFile))};
  assert.throws(()=>api.prepareCodeMap(receipt),/HISTORICAL_HASH_CHANGED/);
  const snapshot=api.freezeValidatorSnapshot({grouping,directory:path.join(directory,'snapshot')});
  assert.equal(JSON.parse(fs.readFileSync(path.join(snapshot.directory,'receipt.json'))).schema,
    'historical-observation-validator-snapshot/2');
  const state=api.prepareCodeMap(receipt,snapshot);
  assert.deepEqual(state.files,files);
  assert.equal(sha(fs.readFileSync(state.mapping[path.join(root,name)])),files[path.join(root,name)]);
  const snapshotFile=state.mapping[path.join(root,name)],original=fs.readFileSync(snapshotFile);
  fs.writeFileSync(snapshotFile,'tampered');
  assert.throws(()=>api.verifyCodeMap(state),/HISTORICAL_BYTES_CHANGED/);
  fs.writeFileSync(snapshotFile,original);
  const extra=path.join(snapshot.directory,'extra');fs.writeFileSync(extra,'extra');
  assert.throws(()=>api.verifyCodeMap(state),/HISTORICAL_SNAPSHOT_EXTRA_FILES/);fs.unlinkSync(extra);
  const bytes=fs.readFileSync(groupingFile);
  fs.appendFileSync(groupingFile,' ');
  assert.throws(()=>api.verifyCodeMap(state),/HISTORICAL_GROUPING_CHANGED/);fs.writeFileSync(groupingFile,bytes);
  for(const field of ['utility_sha256','downstream_adapter_sha256','observation_importer_sha256']){
    fs.writeFileSync(groupingFile,JSON.stringify({...receipt,[field]:'0'.repeat(64)}));
    assert.throws(()=>api.freezeValidatorSnapshot({grouping:{directory,receiptSha256:sha(fs.readFileSync(groupingFile))},
      directory:path.join(directory,field)}),field==='observation_importer_sha256'
      ?/HISTORICAL_IMPORTER_CHANGED/:/HISTORICAL_EXACT_BYTES_UNAVAILABLE/);
    fs.writeFileSync(groupingFile,bytes);
  }
  for(const name of ['prepare-local-ordinary-package-grouping.cjs','local-observation-reading-runtime.cjs']){
    const file=path.join(snapshot.directory,'scripts/experiments',name),bytes=fs.readFileSync(file);
    fs.appendFileSync(file,'\n');
    assert.throws(()=>api.verifyCodeMap(state),/HISTORICAL_BYTES_CHANGED/);fs.writeFileSync(file,bytes);
  }
  const changed=structuredClone(state);delete changed.files[path.join(root,name)];
  assert.throws(()=>api.verifyCodeMap(changed),/HISTORICAL_SNAPSHOT_INVENTORY_CHANGED/);
  assert.doesNotThrow(()=>api.verifyCodeMap(state));
});
