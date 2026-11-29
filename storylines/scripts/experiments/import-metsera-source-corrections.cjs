'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {appendAutomatedSourceCorrections,createAutomatedDraftRevisionSelections,
  verifyAutomatedSourceCorrectionModelRuns}=require('../../lib/storylines/automated-source-correction');
const {verifyFullBackgroundRecordedResult}=require('./read-full-background-results.cjs');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const BASE='analysis-snapshot:66e941d10252bd55650da915348907f227dcaf80b0acd0588664cfba76df1136';
const ROLES=['repair-source-8-13','repair-source-14-21','repair-source-52-58','repair-calculation-52-58','repair-source-30-37'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareMetseraSourceCorrections({roles=ROLES,append=false}={}) {
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true});
  const base=store.getSnapshot(BASE);
  if(!base)throw Error('CORRECTION_IMPORT_BASE_MISSING');
  const input_bytes=fs.readFileSync(path.join(DIRECTORY,'inputs.json')),inputs=JSON.parse(input_bytes);
  const originalRuns=store.listModelRuns(base.analysis_run_id),runs=[],snapshots=[],checkedResults=[];
  let current=append?store.getSnapshot(store.getRun(base.analysis_run_id).analysis_snapshot_id):base;
  const starting_snapshot_id=current.analysis_snapshot_id;
  for(const role of roles) {
    const read=suffix=>fs.readFileSync(path.join(DIRECTORY,role+suffix),'utf8');
    const reservation=JSON.parse(read('.reservation.json')),transport=JSON.parse(read('.transport.json'));
    const checked=verifyFullBackgroundRecordedResult({input_bytes,role,request_bytes:read('.request.json'),
      reservation,transport,final:read('.final.txt'),result:JSON.parse(read('.result.json'))});
    const request=checked.request,window=inputs.windows.find(row=>row.id===request.window_id);
    if(!window||window.reuse)throw Error('CORRECTION_IMPORT_WINDOW_INVALID');
    const originalModel=originalRuns.filter(run=>isDeepStrictEqual(
      Object.fromEntries(Object.entries(run.request).filter(([key])=>key!=='request_digest')),request.source_request));
    if(originalModel.length!==1)throw Error('CORRECTION_IMPORT_ORIGINAL_MODEL_MISSING');
    const invocation=JSON.parse(read('.invocation.json'));
    const repair_model_run=createCompletedModelRunRecord({analysis_run_id:base.analysis_run_id,
      purpose:request.purpose,request,response:{provider:'codex-cli',model:invocation.settings.model,
        parameters:{reasoning_effort:invocation.settings.reasoning,recorded_import:true,
          actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',original_request_sha256:reservation.request_sha256,
          original_final_sha256:hash(read('.final.txt')),original_result_sha256:hash(read('.result.json'))},
        output:checked.parsed.output,usage:checked.parsed.usage,diagnostics:checked.parsed.diagnostics},
      prompt_template_digest:contentId('recorded-repair-prompt',request.instructions),
      extraction_profile_version:base.extraction_profile.version,
      source_unit_digest:contentId('recorded-repair-source',request.source_request),
      started_at_ms:Date.parse(reservation.started_at),
      completed_at_ms:Date.parse(reservation.started_at)+transport.elapsed_ms});
    const normalisation_groups=request.original_output.group_outputs.map((group,index)=>({
      structural_group_id:group.structural_group_id,normalisation_manifest:window.section_manifest,
      source_units:request.source_request.groups[index].source_units.map(unit=>base.source_units.find(row=>row.source_unit_id===unit.source_unit_id)),
      prior_context:groupRequest(inputs,window.id,index,request.original_output.group_outputs.slice(0,index).map(row=>row.output)).prior_context,
      original_model_run_id:originalModel[0].model_run_id}));
    const target_bindings=request.allowed_targets.map(target=>{
      const raw=request.original_output.group_outputs.find(group=>group.structural_group_id===target.structural_group_id)
        .output.candidates.find(candidate=>candidate.candidate_ref===target.candidate_ref);
      const matches=base.candidates.filter(candidate=>candidate.route_provenance?.structural_group_id===target.structural_group_id
        &&candidate.source_unit_id===raw.source_unit_id&&candidate.concept_id===raw.concept_id
        &&candidate.evidence.quotation===raw.quotation&&isDeepStrictEqual(candidate.value[target.field],raw.value[target.field]));
      if(matches.length!==1)throw Error('CORRECTION_IMPORT_CANDIDATE_AMBIGUOUS');
      const candidate=matches[0],revisions=base.revisions.filter(row=>row.candidate_id===candidate.candidate_id);
      if(revisions.length!==1)throw Error('CORRECTION_IMPORT_BASE_REVISION_AMBIGUOUS');
      const currentRevisions=current.revisions.filter(row=>row.candidate_id===candidate.candidate_id);
      const parents=new Set(currentRevisions.map(row=>row.prior_revision_id));
      const leaves=currentRevisions.filter(row=>!parents.has(row.revision_id));
      if(leaves.length!==1)throw Error('CORRECTION_IMPORT_CURRENT_REVISION_AMBIGUOUS');
      return {...target,candidate_id:candidate.candidate_id,selected_revision_id:leaves[0].revision_id};
    });
    const repair_result=Object.fromEntries(['expanded','audit','fact_acceptance','human'].map(key=>[key,checked[key]]));
    const appended=appendAutomatedSourceCorrections({base_snapshot:base,current_snapshot:current,
      repair_model_run,repair_result,normalisation_groups,target_bindings,recorded_model_runs:[...originalRuns,...runs]});
    current=appended.snapshot;runs.push(repair_model_run);snapshots.push(current);
    checkedResults.push({role,request_sha256:reservation.request_sha256,result_sha256:hash(read('.result.json')),
      correction_ids:appended.corrections.map(row=>row.automated_source_correction_id)});
  }
  verifyAutomatedSourceCorrectionModelRuns(current,[...originalRuns,...runs]);
  const selections=createAutomatedDraftRevisionSelections({base_snapshot:base,current_snapshot:current,
    selections:current.revisions.filter(row=>row.automated_source_correction_id
      &&!current.revisions.some(child=>child.prior_revision_id===row.revision_id)).map(row=>({
      candidate_id:row.candidate_id,prior_revision_id:row.prior_revision_id,selected_revision_id:row.revision_id,
      automated_source_correction_id:row.automated_source_correction_id}))});
  return {base,starting_snapshot_id,snapshot:current,snapshots,model_runs:runs,selections,checked_results:checkedResults};
}

if(require.main===module) {
  const append=process.argv[2]==='--append-subject';
  const result=prepareMetseraSourceCorrections(append?{roles:['repair-subject-30-37'],append:true}:{});
  const summary={base_snapshot_id:result.base.analysis_snapshot_id,snapshot_id:result.snapshot.analysis_snapshot_id,
    repaired_records:result.selections.length,recorded_calls:result.model_runs.length,provider_calls:0,
    fact_acceptance:false,human_review:false};
  if(process.argv[2]==='--save'||append) {
    const filename=path.join(PRODUCT,append?'automated-source-correction-selection-v2.json':'automated-source-correction-selection.json');
    if(fs.existsSync(filename))throw Error('CORRECTION_IMPORT_SELECTION_EXISTS');
    const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis')});
    const run=store.getRun(result.base.analysis_run_id);
    if(run.analysis_snapshot_id!==result.starting_snapshot_id)throw Error('CORRECTION_IMPORT_RUN_CHANGED');
    result.model_runs.forEach(row=>store.putModelRun(row));
    result.snapshots.forEach(row=>store.putSnapshot(row));
    saveExclusive(filename,{...summary,selections:result.selections,checked_results:result.checked_results});
    store.updateRun(result.base.analysis_run_id,'ready',{analysis_snapshot_id:result.snapshot.analysis_snapshot_id});
  } else if(process.argv.length>2)throw Error('CORRECTION_IMPORT_ARGUMENT_INVALID');
  console.log(JSON.stringify({...summary,saved:process.argv[2]==='--save'||append}));
}
module.exports={prepareMetseraSourceCorrections};
