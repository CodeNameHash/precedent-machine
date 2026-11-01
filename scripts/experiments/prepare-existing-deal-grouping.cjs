'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {classifyOrdinaryBackgroundRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {prepareCombinedGroupingPlan,approveOversizeSourceComponents}=require('../../lib/server/combined-event-grouping-plan');
const {readRecordedCall}=require('./read-existing-deal-extraction.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');

async function prepareExistingDealGrouping({productDirectory,input,outlineDirectory,savedReadScope=null,selectedAudit=null,
  groupingLimits=null,approvedOversizeSourceComponents=null}) {
  const product=path.resolve(productDirectory);
  const store=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  if(savedReadScope)assert.deepEqual(Object.keys(savedReadScope).sort(),['analysis_run_id','analysis_snapshot_id']);
  const receipt=savedReadScope||JSON.parse(fs.readFileSync(path.join(product,'recorded-import.json')));
  const selection=savedReadScope?{snapshot_id:savedReadScope.analysis_snapshot_id,selections:[]}
    :JSON.parse(fs.readFileSync(path.join(product,'automated-source-correction-selection.json')));
  const run=store.getRun(receipt.analysis_run_id);
  assert.equal(run.analysis_snapshot_id,selection.snapshot_id);
  const reader=createSavedStorylineReadScopeReader({directory:product,reviewStore:{readByStorylineReleaseId:async()=>null},
    pinnedSnapshot:{analysis_run_id:run.analysis_run_id,analysis_snapshot_id:selection.snapshot_id}});
  const read_scope=await reader.read({analysis_run_id:run.analysis_run_id});
  const snapshot=store.getSnapshot(selection.snapshot_id),source=loadLocalSourceBundle({directory:product});
  assert.equal(source.bundle.bundle_id,input.source_bundle_id);
  assert.deepEqual(input.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
    source.bundle.source_units.map(({source_unit_id,text},index)=>({index,source_unit_id,text})));
  const source_account=projectOrdinaryChronologicalAccount(read_scope,{automated_source_correction_selections:selection.selections});
  const factInput={snapshot,read_scope,
    ...(snapshot.source_scope?{background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot})}
      :{ordered_background_directory:product}),canonical_bytes:source.readCanonicalBytes(),
    evidence_catalog:await reader.readAllEvidence({analysis_run_id:run.analysis_run_id},{before_bytes:0,after_bytes:0}),
    automated_source_correction_selections:selection.selections};
  let fact_account=createCombinedFactAccount(factInput),source_audit_holds=null;
  if(selectedAudit!==null){
    source_audit_holds=require('../../lib/server/combined-source-audit-holds').prepareSavedSourceAuditHolds({
      snapshot,directory:product,selectedAudit,source_account,fact_account});
    fact_account=createCombinedFactAccount({...factInput,model_assessments:source_audit_holds.model_assessments});
  }
  const outline=readRecordedCall({directory:outlineDirectory,role:'source-outline',input});
  const source_units=input.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text}));
  const candidates=new Map(snapshot.candidates.map(row=>[row.candidate_id,row]));
  const record_origins=fact_account.records.map(row=>({record_ref:row.record_ref,
    source_unit_id:candidates.get(row.record_ref.record_id).source_unit_id}));
  let structural_groups=snapshot.section_manifest.structural_groups;
  if(!structural_groups) {
    const section=source.bundle.ordered_section;
    const projected=createStructuralRangeProjector({document:source.document,
      canonicalBytes:source.readCanonicalBytes(),rawBytes:source.readRawBytes()})
      .projectExactRangeWithStructuralGroups({startByte:section.start_byte,endByte:section.end_byte});
    assert.deepEqual(projected.sourceUnits.map(({source_unit_id})=>source_unit_id),
      source_units.map(({source_unit_id})=>source_unit_id));
    structural_groups=projected.structuralGroups;
  }
  const basis={fact_account,source_account,source_units,record_origins,snapshot,
    source_outline:outline.outline,outline_result_sha256:outline.result_sha256,
    ...(source_audit_holds?{source_audit_holds,selected_audit:structuredClone(selectedAudit)}:{}),
    ...(!snapshot.section_manifest.structural_groups?{structural_groups}: {})};
  let plan=prepareCombinedGroupingPlan({...basis,structural_groups,
    unresolved_references:snapshot.unresolved_references,...(groupingLimits?{limits:groupingLimits}:{})});
  if(approvedOversizeSourceComponents!==null)plan=approveOversizeSourceComponents(plan,approvedOversizeSourceComponents);
  return {basis,plan};
}
module.exports={prepareExistingDealGrouping};
if(require.main===module) {
  const read=file=>JSON.parse(fs.readFileSync(file));
  const config=read(process.argv[2]);
  prepareExistingDealGrouping({productDirectory:config.product_directory,input:read(config.input_file),
    outlineDirectory:config.outline_directory,savedReadScope:config.saved_read_scope||null,selectedAudit:config.selected_audit||null,
    groupingLimits:config.grouping_limits||null,
    approvedOversizeSourceComponents:config.approved_oversize_source_components||null}).then(({basis,plan})=>{
    if(process.argv[3]==='--save') {
      const destination=path.resolve(config.output_directory);
      assert(destination.startsWith(path.resolve('.extract-runs')+path.sep)&&!fs.existsSync(destination));
      fs.mkdirSync(destination,{mode:0o700});
      saveExclusive(path.join(destination,'basis.json'),basis);saveExclusive(path.join(destination,'plan.json'),plan);
    } else assert.equal(process.argv[3],undefined);
    console.log(JSON.stringify({fact_account_id:basis.fact_account.account_id,records:basis.fact_account.records.length,
      coverage:plan.coverage,packets:plan.packets.map(({packet_id,state,owned_source_indices,owned_record_count,model_input_bytes})=>
        ({packet_id,state,owned_source_indices,owned_record_count,model_input_bytes})),provider_calls:0}));
  }).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
