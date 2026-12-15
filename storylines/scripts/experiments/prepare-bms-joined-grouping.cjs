'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createCombinedFactAccount,createSupplementFactAccount}=require('../../lib/server/combined-fact-account');
const {classifyOrdinaryBackgroundRecordScope,classifyOrdinarySupplementRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {joinVerifiedSourceAccounts}=require('../../lib/server/combined-source-collection');
const {prepareCombinedGroupingPlan,approveOversizeSourceComponents}=require('../../lib/server/combined-event-grouping-plan');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {readRecordedCall}=require('./read-existing-deal-extraction.cjs');

async function loadComponent({productDirectory,input,outlineDirectory,savedReadScope=null},supplement){
  const directory=path.resolve(productDirectory),source=loadLocalSourceBundle({directory});
  const imported=JSON.parse(fs.readFileSync(path.join(directory,'recorded-import.json')));
  const selectionFile=path.join(directory,'automated-source-correction-selection.json');
  const selection=!fs.existsSync(selectionFile)?{snapshot_id:(savedReadScope||imported).analysis_snapshot_id,selections:[]}
    :JSON.parse(fs.readFileSync(selectionFile));
  if(selection.selections.length)assert.equal(selection.base_snapshot_id,imported.analysis_snapshot_id,'Correction base snapshot changed');
  const receipt=savedReadScope||{...imported,analysis_snapshot_id:selection.snapshot_id};
  assert.equal(selection.snapshot_id,receipt.analysis_snapshot_id,'Selected component snapshot changed');
  const selections=selection.selections;
  const pinnedSnapshot={analysis_run_id:receipt.analysis_run_id,analysis_snapshot_id:receipt.analysis_snapshot_id};
  const reader=createSavedStorylineReadScopeReader({directory,pinnedSnapshot,reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope={analysis_run_id:receipt.analysis_run_id},read_scope=await reader.read(scope);
  const snapshot=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true}).getSnapshot(receipt.analysis_snapshot_id);
  assert.equal(source.bundle.bundle_id,input.source_bundle_id);
  assert.deepEqual(input.source_units.map(({index,...unit})=>unit),source.bundle.source_units);
  const canonical_bytes=source.readCanonicalBytes();
  const classify=supplement?classifyOrdinarySupplementRecordScope:classifyOrdinaryBackgroundRecordScope;
  const create=supplement?createSupplementFactAccount:createCombinedFactAccount;
  const fact_account=create({snapshot,read_scope,canonical_bytes,background_scope:classify({analysis_snapshot:snapshot}),
    evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0}),automated_source_correction_selections:selections});
  const source_account=projectOrdinaryChronologicalAccount(read_scope,{automated_source_correction_selections:selections});
  const outline=readRecordedCall({directory:outlineDirectory,role:'source-outline',input});
  return {fact_account,source_account,snapshot,canonical_bytes,source_outline:outline.outline,
    outline_result_sha256:outline.result_sha256,source_bundle_id:source.bundle.bundle_id};
}

async function prepareJoinedGrouping({base,supplement,limits,approvedOversizeSourceComponents=null}){
  const components=await Promise.all([loadComponent(base,false),loadComponent(supplement,true)]);
  const joined=joinVerifiedSourceAccounts(components),candidates=new Map(components.flatMap(row=>row.snapshot.candidates).map(row=>[row.candidate_id,row]));
  let offset=0;
  const outlineEvents=components.flatMap((component,componentIndex)=>{
    const events=component.source_outline.events.map(row=>({...row,id:`source-${componentIndex}:${row.id}`,
      source_units:row.source_units.map(index=>index+offset)}));
    offset+=component.snapshot.source_units.length;return events;
  });
  const comparisonContexts=supplementComparisonContexts(joined.source_units,components[0].snapshot.source_units.length);
  const basis={fact_account:joined.fact_account,source_account:joined.source_account,snapshot:joined.snapshot,
    source_units:joined.source_units,record_origins:joined.fact_account.records.map(row=>({record_ref:row.record_ref,
      source_unit_id:candidates.get(row.record_ref.record_id).source_unit_id})),
    structural_groups:components.flatMap(row=>row.snapshot.section_manifest.structural_groups),
    unresolved_references:components.flatMap(row=>row.snapshot.unresolved_references),
    source_outline:{events:[...outlineEvents,...comparisonContexts]},source_components:components.map(row=>({source_bundle_id:row.source_bundle_id,
      outline_result_sha256:row.outline_result_sha256})),
    supplement_coverage:'SELECTED_SUPPLEMENT_RANGE_INCLUDED_NOT_WHOLE_FILING',provider_calls:0};
  const reference_limitations=buildCombinedReferenceLimitations({...basis,canonical_bytes:joined.canonical_bytes});
  let plan=prepareCombinedGroupingPlan({...basis,...(limits?{limits}:{})});
  if(approvedOversizeSourceComponents!==null)plan=approveOversizeSourceComponents(plan,approvedOversizeSourceComponents);
  return {basis,plan,reference_limitations,canonical_bytes:joined.canonical_bytes};
}

function supplementComparisonContexts(units,baseCount){
  const base=units.slice(0,baseCount);
  return units.slice(baseCount).flatMap(unit=>{
    // A long unique shared opening supplies comparison context, never event identity or ownership.
    if(unit.text.length<120)return [];
    const matches=base.filter(row=>row.text.startsWith(unit.text.slice(0,120)));
    if(matches.length!==1)return [];
    return [{id:`supplement-comparison:${unit.source_unit_id}`,source_units:[matches[0].index,unit.index],
      relationship_state:'SHARED_SOURCE_OPENING_REQUIRES_SOURCE_COMPARISON_NOT_IDENTITY'}];
  });
}

async function freezeJoinedGrouping({config,packet_index,prior_grouping_file=null}){
  const prepared=await prepareConfiguredJoinedGrouping(config);
  const {basis,plan,reference_limitations,canonical_bytes}=prepared;
  assert.deepEqual(JSON.parse(fs.readFileSync(path.resolve(config.output_directory,'basis.json'))),basis,'Saved joined basis changed');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.resolve(config.output_directory,'plan.json'))),plan,'Saved joined plan changed');
  const root=path.resolve(__dirname,'../..');
  const policies=require('../../lib/storylines/meeting-reference-policy');
  const meeting_reference_policy=config.meeting_reference_policy??policies.MEETING_REFERENCE_POLICY;
  assert([policies.MEETING_REFERENCE_POLICY,policies.VERIFIED_MEETING_REFERENCE_POLICY].includes(meeting_reference_policy));
  const result=await require('./run-metsera-grouping-packet.cjs').freeze({root,packet_index,prior_grouping_file,
    base_directory:path.resolve(config.output_directory,'packets'),provider_profile:'SOL_HIGH',activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',
    meeting_reference_policy,
    planBuilder:()=>plan,limitationsBuilder:()=>reference_limitations,
    loadInputs:async()=>({...basis,canonical_bytes,source_snapshots:basis.snapshot,
      source_units:basis.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
      // The packet runner only reads these two planning fields. Actual snapshots remain separately verified above.
      snapshot:{section_manifest:{structural_groups:basis.structural_groups},unresolved_references:basis.unresolved_references},
      provenance:{source_collection:basis.fact_account.source_collection_provenance,
        source_components:basis.source_components,provider_calls:0}})});
  return result;
}
async function prepareConfiguredJoinedGrouping(config){
  if(!config.joined_source_config)return prepareJoinedGrouping(config);
  const {loaded,canonical_bytes}=await require('./prepare-existing-deal-reading.cjs').loadGroupingInputs(config);
  return {...loaded,canonical_bytes,reference_limitations:buildCombinedReferenceLimitations({...loaded.basis,canonical_bytes})};
}
module.exports={loadComponent,prepareJoinedGrouping,prepareConfiguredJoinedGrouping,freezeJoinedGrouping,supplementComparisonContexts};
if(require.main===module){
  const [action,configFile,packetIndex,prior,...extra]=process.argv.slice(2);
  assert(['prepare','freeze'].includes(action)&&configFile&&!extra.length,'Use prepare CONFIG or freeze CONFIG INDEX [PRIOR]');
  const config=JSON.parse(fs.readFileSync(configFile));
  (action==='prepare'?prepareConfiguredJoinedGrouping(config).then(prepared=>{
    assert(packetIndex===undefined&&prior===undefined);
    const directory=path.resolve(config.output_directory);
    assert(directory.startsWith(path.resolve('.extract-runs')+path.sep)&&!fs.existsSync(directory));
    fs.mkdirSync(directory,{mode:0o700});
    const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
    saveExclusive(path.join(directory,'basis.json'),prepared.basis);
    saveExclusive(path.join(directory,'plan.json'),prepared.plan);
    return {output_directory:directory,records:prepared.basis.fact_account.records.length,
      sources:prepared.basis.source_units.length,packets:prepared.plan.packets.length,provider_calls:0};
  }):freezeJoinedGrouping({config,packet_index:Number(packetIndex),prior_grouping_file:prior||null}))
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
