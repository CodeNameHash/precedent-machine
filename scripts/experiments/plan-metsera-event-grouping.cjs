'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {classifyOrdinaryBackgroundRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {prepareCombinedGroupingPlan}=require('../../lib/server/combined-event-grouping-plan');
const ROOT=path.resolve(__dirname,'../..'),PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const RUN='analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function loadMetseraGroupingInputs({selection_file='automated-source-correction-selection-v3.json'}={}) {
  if(!/^automated-source-correction-selection-v[1-9][0-9]*\.json$/.test(selection_file)) {
    throw Error('GROUPING_SELECTION_VERSION_INVALID');
  }
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true});
  const selectionFile=path.join(PRODUCT,selection_file);
  if(!fs.existsSync(selectionFile))throw Error('GROUPING_SELECTION_VERSION_MISSING');
  const selectionBytes=fs.readFileSync(selectionFile);
  const version=JSON.parse(selectionBytes),selections=version.selections,read_scope={analysis_run_id:RUN},reviewStore={readByStorylineReleaseId:async()=>null};
  const pinnedSnapshot={analysis_run_id:RUN,analysis_snapshot_id:version.snapshot_id};
  const reader=createSavedStorylineReadScopeReader({directory:PRODUCT,reviewStore,pinnedSnapshot}),raw=await reader.read(read_scope);
  const snapshot=store.getSnapshot(raw.analysis_snapshot_id);
  const source_account=projectOrdinaryChronologicalAccount(raw,{automated_source_correction_selections:selections});
  const canonical=loadLocalSourceBundle({directory:PRODUCT}).readCanonicalBytes();
  const fact_account=createCombinedFactAccount({snapshot,read_scope:raw,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),canonical_bytes:canonical,
    evidence_catalog:await reader.readAllEvidence(read_scope,{before_bytes:0,after_bytes:0}),automated_source_correction_selections:selections});
  const selectedUnits=new Set(fact_account.source_binding.background_range.source_unit_ids);
  const source_units=snapshot.section_manifest.units.filter(u=>selectedUnits.has(u.source_unit_id)).map((u,index)=>({index,source_unit_id:u.source_unit_id,
    text:canonical.subarray(u.start_byte,u.end_byte).toString('utf8')}));
  const outlineFile=path.join(ROOT,'.extract-runs/extraction-full-background-20260913/source-outline.result.json');
  const outlineRequestFile=path.join(ROOT,'.extract-runs/extraction-full-background-20260913/source-outline.request.json');
  const outlineBytes=fs.readFileSync(outlineFile),outlineRequestBytes=fs.readFileSync(outlineRequestFile),outline=JSON.parse(outlineBytes).output;
  const outlineSources=JSON.parse(outlineRequestBytes).source_units;
  if(outlineSources.length!==source_units.length||outlineSources.some((u,i)=>u.index!==source_units[i].index||u.text!==source_units[i].text))throw Error('GROUPING_OUTLINE_SOURCE_CHANGED');
  const candidates=new Map(snapshot.candidates.map(c=>[c.candidate_id,c]));
  const record_origins=fact_account.records.map(r=>({record_ref:r.record_ref,source_unit_id:candidates.get(r.record_ref.record_id)?.source_unit_id}));
  return {fact_account,source_account,source_units,record_origins,snapshot,canonical_bytes:canonical,source_outline:outline,
    provenance:{analysis_snapshot_id:snapshot.analysis_snapshot_id,selection_file:selectionFile,selection_sha256:hash(selectionBytes),
    outline_file:outlineFile,outline_sha256:hash(outlineBytes),outline_request_sha256:hash(outlineRequestBytes),
    outline_source_binding:'ALL_95_INDEX_AND_TEXT_EXACT_MATCH_NO_OUTLINE_IDS_SUPPLIED',
    outline_use:'DIAGNOSTICS_AND_SOURCE_READ_SCOPE_ONLY_NEVER_MEMBERSHIP_ANSWERS',authored_membership_read:false,provider_calls:0}};
}
async function planMetseraEventGrouping() {
  const input=await loadMetseraGroupingInputs();
  const plan=prepareCombinedGroupingPlan({...input,structural_groups:input.snapshot.section_manifest.structural_groups,
    unresolved_references:input.snapshot.unresolved_references});
  return {plan,provenance:input.provenance};
}
module.exports={planMetseraEventGrouping,loadMetseraGroupingInputs};
if(require.main===module) {
  if(process.argv.length>3||(process.argv[2]&&process.argv[2]!=='--full'))throw Error('Use no arguments or --full.');
  planMetseraEventGrouping().then(result=>console.log(JSON.stringify(process.argv[2]==='--full'?result:{provenance:result.provenance,plan_id:result.plan.plan_id,
    coverage:result.plan.coverage,packets:result.plan.packets.map(({input,...p})=>({...p,
      source_indices:input.source_units.map(u=>u.index),recorded_reference_issues:input.unresolved_references.length})),
    independent_components:result.plan.diagnostics.independent_source_components,
    outline_event_count:result.plan.diagnostics.outline_event_count},null,2))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
