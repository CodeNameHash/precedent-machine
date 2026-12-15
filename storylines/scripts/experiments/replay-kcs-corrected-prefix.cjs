'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {saveLocalSourceBundle,loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {runLocalStorylineAnalysis}=require('../../lib/storylines/local-analysis-runner');
const {createSourcePrefixReplayProvider}=require('../../lib/storylines/source-prefix-replay');
const root=path.resolve(__dirname,'../..'),oldDir=path.join(root,'.extract-runs/kcs-instruction13-bound-continuation-20261019');
const destination=path.join(root,'.extract-runs/kcs-corrected-prefix-replay-20261019-v4');
const hash=b=>createHash('sha256').update(b).digest('hex');
async function main(){
  assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
  const corrected=loadLocalSourceBundle({directory:path.join(root,'.extract-runs/kcs-background-v15-20261019')}).bundle;
  const oldBundle=JSON.parse(fs.readFileSync(path.join(oldDir,'local-source-bundle.json')));
  assert.deepEqual(corrected.source_units,oldBundle.source_units.slice(0,99));
  const oldStore=createFilePhase1AStore({directory:path.join(oldDir,'analysis'),readOnly:true});
  const original=oldStore.listRuns()[0],models=oldStore.listModelRuns(original.analysis_run_id);
  assert.equal(original.completed_source_unit_ids.length,23);
  const originalRunHash=hash(JSON.stringify(original));
  saveLocalSourceBundle({directory:destination,bundle:corrected});
  const profile=JSON.parse(fs.readFileSync(path.join(oldDir,'profile.json')));
  fs.writeFileSync(path.join(destination,'profile.json'),JSON.stringify(profile),{flag:'wx',mode:0o600});
  const receipts=[];let result;
  const replay=createSourcePrefixReplayProvider({originalRun:original,originalUnits:oldBundle.source_units,
    originalModelRuns:models,currentUnits:corrected.source_units});
  try{result=await runLocalStorylineAnalysis({directory:destination,extractionProfile:profile,extractionPromptVersion:'1.3.0',maxModelCalls:23,
    provider:{...replay,get replayCallCount(){return replay.replayCallCount;},
      complete:async request=>{
        const index=request.sequence_index;assert.equal(index,receipts.length);assert(index<23);
        const response=await replay.complete(request);
        receipts.push(response.parameters);return response;
      }}});
  }finally{
    assert.equal(hash(JSON.stringify(oldStore.getRun(original.analysis_run_id))),originalRunHash);
    fs.writeFileSync(path.join(destination,'replay-proof.json'),JSON.stringify({schema:'kcs-corrected-prefix-replay/1',
      original_run_id:original.analysis_run_id,original_run_sha256:originalRunHash,original_bundle_id:oldBundle.bundle_id,
      corrected_bundle_id:corrected.bundle_id,receipts,result,live_calls:0,human_acceptance:false},null,2),{flag:'wx',mode:0o600});
  }
  console.log(JSON.stringify({destination,result,replayed_responses:receipts.length,live_calls:0}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
