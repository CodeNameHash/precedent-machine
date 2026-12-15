'use strict';

const path=require('node:path');
const {createSavedStorylineReadScopeReader}=require('./storyline-read-scope');
const {createFilePhase1AStore}=require('../storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../storylines/ordinary-background-record-scope');
const {createCombinedFactAccount}=require('./combined-fact-account');

async function readSavedCombinedFactAccount({directory,read_scope:scope,reviewStore,model_assessments=[],
  automated_source_correction_selections=[]}) {
  if(typeof window!=='undefined')throw Error('COMBINED_FACT_ACCOUNT_SERVER_ONLY');
  if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('COMBINED_FACT_ACCOUNT_DIRECTORY_REQUIRED');
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore});
  const projection=await reader.read(scope);
  const analysis=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const snapshot=analysis.getSnapshot(projection.analysis_snapshot_id);
  // Human-review evidence must come from the saved store, never a request body or model output.
  const review_entry=projection.scope_kind==='STORYLINE_RELEASE'
    ?await reviewStore.readByStorylineReleaseId(projection.read_scope.storyline_release_id):null;
  const source=loadLocalSourceBundle({directory});
  return createCombinedFactAccount({read_scope:projection,snapshot,review_entry,
    ...(snapshot.candidate_proof_processing!==undefined?{candidate_proof_context:
      require('./saved-candidate-proof-context').loadSavedCandidateProofContext({directory,snapshot})}:{}),
    ...(snapshot.source_scope
      ?{background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot})}
      :{ordered_background_directory:directory}),
    canonical_bytes:source.readCanonicalBytes(),
    evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0}),model_assessments,
    automated_source_correction_selections});
}

module.exports={readSavedCombinedFactAccount};
