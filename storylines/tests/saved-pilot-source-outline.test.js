'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepare,verify,execute}=require('../scripts/experiments/run-saved-pilot-source-outline.cjs');
const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
function fixture(t) {
  const root=fs.mkdtempSync(path.resolve('.extract-runs/outline-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
  const runtimeReviewDirectory=path.join(root,'review'),sourceDirectory=path.join(root,'source');
  const unit={source_unit_id:'unit',text:'Exact source'},binary=path.join(root,'binary');write(binary,'fixture');
  const script=name=>path.join(runtimeReviewDirectory,'runtime/scripts/experiments',name);
  write(script('run-pilot-candidate-review.cjs'),`exports.verify=()=>(${JSON.stringify({binary,binary_sha256:hash('fixture')})});`);
  write(script('prepare-existing-deal-extraction.cjs'),`exports.prepareExistingDeal=()=>({input:{source_units:[${JSON.stringify({...unit,index:0})}]}});`);
  write(script('source-event-skeleton.cjs'),'exports.buildSourceEventSkeletonRequest=input=>({source_units:input.source_units});');
  write(path.join(sourceDirectory,'local-source-bundle.json'),'{}');
  const snapshotFile=path.join(root,'snapshot.json'),baselineFile=path.join(root,'baseline.json');
  write(snapshotFile,JSON.stringify({source_units:[unit]}));write(baselineFile,'{}');
  return {runtimeReviewDirectory,runtimePreparedSha:'fixture',sourceDirectory,snapshotFile,baselineFile,
    destination:path.join(root,'output'),expectedUnits:1};
}
test('outline preparation is zero-call, exact-source bound, and refuses changed frozen inputs',t=>{
  const config=fixture(t),result=prepare(config);
  assert.equal(result.calls,0);assert.equal(result.units,1);
  assert.equal(verify(config.destination,result.frozen_sha256).maximum_calls,1);
  fs.writeFileSync(config.snapshotFile,JSON.stringify({source_units:[]}));
  assert.throws(()=>verify(config.destination,result.frozen_sha256));
});
test('outline refuses a mismatched source population and any prior attempt before provider loading',async t=>{
  const bad=fixture(t);bad.expectedUnits=2;assert.throws(()=>prepare(bad));
  const config=fixture(t),result=prepare(config);
  fs.writeFileSync(path.join(config.destination,'source-outline.reservation.json'),'{}');
  await assert.rejects(execute(config.destination,result.frozen_sha256),/OUTLINE_ALREADY_ATTEMPTED/);
});
test('an exact saved store snapshot can supply source units while the entire store file stays pinned',t=>{
  const config=fixture(t),snapshot=JSON.parse(fs.readFileSync(config.snapshotFile));
  config.snapshotId='snapshot:exact';snapshot.analysis_snapshot_id=config.snapshotId;
  config.snapshotFile=path.join(path.dirname(config.snapshotFile),'analysis','phase1a-analysis.json');
  fs.mkdirSync(path.dirname(config.snapshotFile));fs.writeFileSync(config.snapshotFile,JSON.stringify(snapshot));
  const moduleFile=path.join(config.runtimeReviewDirectory,'runtime/lib/storylines/phase1a-store.js');
  fs.mkdirSync(path.dirname(moduleFile),{recursive:true});
  fs.writeFileSync(moduleFile,'exports.createFilePhase1AStore=({directory,readOnly})=>{if(!readOnly)throw Error();return {getSnapshot:()=>JSON.parse(require("fs").readFileSync(require("path").join(directory,"phase1a-analysis.json")))}};');
  const result=prepare(config);assert.equal(result.units,1);
  fs.appendFileSync(config.snapshotFile,' ');assert.throws(()=>verify(config.destination,result.frozen_sha256));
});
