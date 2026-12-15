'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createFilePhase1AStore}=require('../storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../storylines/local-source-bundle');
function loadSavedCandidateProofContext({directory,run,snapshot}){
 if(typeof window!=='undefined')throw Error('CANDIDATE_PROOF_SERVER_ONLY');
 if(!snapshot?.candidate_proof_processing)throw Error('CANDIDATE_PROOF_PROCESSING_REQUIRED');
 const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
 const saved=store.getRun(snapshot.analysis_run_id);
 assert.deepEqual(store.getSnapshot(snapshot.analysis_snapshot_id),snapshot);
 if(run)assert.deepEqual(run,saved);
 run=saved;
 if(!run?.unit_results){
  const file=path.join(directory,'analysis/registered-full-run.json'),stat=fs.lstatSync(file);
  assert(stat.isFile()&&!stat.isSymbolicLink()&&fs.realpathSync(file)===file&&stat.size<=64*1024*1024);
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  let bytes;try{const opened=fs.fstatSync(fd);assert.equal(opened.ino,stat.ino);assert.equal(opened.dev,stat.dev);
   bytes=fs.readFileSync(fd);assert.equal(bytes.length,stat.size);}finally{fs.closeSync(fd);}
  run=JSON.parse(bytes);
  for(const [key,value]of Object.entries(saved))assert.deepEqual(run[key],value);
 }
 const loaded=loadLocalSourceBundle({directory});
 assert.equal(run.source_bundle_id,loaded.bundle.bundle_id);
 assert.equal(run.transaction_id,loaded.bundle.transaction_id);
 assert.equal(run.admission_set_id,loaded.bundle.admission_set_id);
 assert.deepEqual(run.ordered_section,loaded.bundle.ordered_section);
 const context={run,snapshot,modelRuns:store.listModelRuns(run.analysis_run_id),
  sourceUnits:loaded.bundle.source_units,canonicalBytes:loaded.readCanonicalBytes(),
  documents:[loaded.document],sourceGaps:loaded.bundle.source_gaps};
 require('../storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing(context);
 return context;
}
module.exports={loadSavedCandidateProofContext};
