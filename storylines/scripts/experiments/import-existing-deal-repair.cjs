'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {appendAutomatedSourceCorrections,createAutomatedDraftRevisionSelections,
  verifyAutomatedSourceCorrectionModelRuns}=require('../../lib/storylines/automated-source-correction');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {prepareRequest}=require('./run-existing-deal-extraction.cjs');
const {applyTargetedSourceRepair}=require('./targeted-source-repair.cjs');
const {verifyRepairModelContext}=require('./targeted-source-repair-model-context.cjs');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareExistingDealRepair({input,directory,role,repair,base_snapshot,current_snapshot=base_snapshot,recorded_model_runs}) {
  const bytes=suffix=>fs.readFileSync(path.join(directory,role+suffix));
  const read=suffix=>JSON.parse(bytes(suffix));
  const request=read('.request.json'),reservation=read('.reservation.json'),transport=read('.transport.json');
  assert.equal(hash(bytes('.request.json')),reservation.request_sha256);
  assert.equal(hash(fs.readFileSync(path.join(directory,'inputs.json'))),reservation.source_inputs_sha256);
  assert.deepEqual(request,prepareRequest(input,role,null,repair));
  const compact=repair.compact_context===true;
  verifyRepairModelContext({request,reservation,compact_context:compact,
    model_request_bytes:compact?bytes('.model-request.json'):undefined});
  assert.equal(transport.exitCode,0);
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',
    nativeFinalResponse:bytes('.final.txt').toString('utf8'),nativeFinalRequired:true});
  assert.deepEqual(parsed,read('.parsed.json'));
  const applied=applyTargetedSourceRepair(Object.fromEntries(
    ['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]])),parsed.output);
  const checked={...parsed,...applied,normalized:validateCombinedOutput(input,request.window_id,applied.expanded,batchRequest,validateBatchOutput),
    original_result_sha256:request.original_result_sha256};
  const result=read('.result.json');
  for(const [key,value] of Object.entries(checked))assert.deepEqual(result[key],value,`Repair ${key} changed`);
  const originals=recorded_model_runs.filter(run=>equal(Object.fromEntries(
    Object.entries(run.request).filter(([key])=>key!=='request_digest')),request.source_request));
  assert.equal(originals.length,1,'One original model call required');
  assert.equal(originals[0].response.parameters.original_result_sha256,request.original_result_sha256);
  const invocation=read('.invocation.json'),started=Date.parse(reservation.started_at);
  assert(Number.isFinite(started)&&Number.isFinite(transport.elapsed_ms));
  const model=createCompletedModelRunRecord({analysis_run_id:base_snapshot.analysis_run_id,purpose:request.purpose,request,
    response:{provider:'codex-cli',model:invocation.settings.model,
      parameters:{reasoning_effort:invocation.settings.reasoning,recorded_import:true,actual_model:null,
        actual_model_basis:'NOT_REPORTED_BY_CLI',original_request_sha256:reservation.request_sha256,
        ...(compact?{model_request_sha256:reservation.model_request_sha256,model_input_scope:reservation.model_input_scope}:{}),
        original_final_sha256:hash(bytes('.final.txt')),original_result_sha256:hash(bytes('.result.json'))},
      output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('recorded-repair-prompt',request.instructions),
    extraction_profile_version:base_snapshot.extraction_profile.version,
    source_unit_digest:contentId('recorded-repair-source',request.source_request),
    started_at_ms:started,completed_at_ms:started+transport.elapsed_ms});
  const window=input.windows.find(row=>row.id===request.window_id);
  const normalisation_groups=request.original_output.group_outputs.map((group,index)=>({
    structural_group_id:group.structural_group_id,normalisation_manifest:window.section_manifest,
    source_units:request.source_request.groups[index].source_units.map(unit=>base_snapshot.source_units.find(row=>row.source_unit_id===unit.source_unit_id)),
    prior_context:groupRequest(input,window.id,index,request.original_output.group_outputs.slice(0,index).map(row=>row.output)).prior_context,
    original_model_run_id:originals[0].model_run_id}));
  const target_bindings=request.allowed_targets.map(target=>{
    const raw=request.original_output.group_outputs.find(group=>group.structural_group_id===target.structural_group_id)
      .output.candidates.find(candidate=>candidate.candidate_ref===target.candidate_ref);
    const matches=base_snapshot.candidates.filter(candidate=>candidate.route_provenance?.structural_group_id===target.structural_group_id
      &&candidate.source_unit_id===raw.source_unit_id&&candidate.concept_id===raw.concept_id
      &&candidate.evidence.quotation===raw.quotation&&equal(candidate.value[target.field],raw.value[target.field]));
    assert.equal(matches.length,1,'One exact original candidate required');
    const candidate=matches[0],revisions=current_snapshot.revisions.filter(row=>row.candidate_id===candidate.candidate_id);
    const parents=new Set(revisions.map(row=>row.prior_revision_id)),leaves=revisions.filter(row=>!parents.has(row.revision_id));
    assert.equal(leaves.length,1,'One current revision required');
    return {...target,candidate_id:candidate.candidate_id,selected_revision_id:leaves[0].revision_id};
  });
  const appended=appendAutomatedSourceCorrections({base_snapshot,current_snapshot,repair_model_run:model,
    repair_result:applied,normalisation_groups,target_bindings,recorded_model_runs});
  const existingRepair=recorded_model_runs.filter(run=>run.model_run_id===model.model_run_id);
  assert(existingRepair.length<=1,'Duplicate recorded repair');
  if(existingRepair.length)assert.deepEqual(existingRepair[0],model,'Saved repair changed');
  verifyAutomatedSourceCorrectionModelRuns(appended.snapshot,
    existingRepair.length?recorded_model_runs:[...recorded_model_runs,model]);
  const selections=createAutomatedDraftRevisionSelections({base_snapshot,current_snapshot:appended.snapshot,
    selections:appended.snapshot.revisions.filter(row=>row.automated_source_correction_id
      &&!appended.snapshot.revisions.some(child=>child.prior_revision_id===row.revision_id)).map(row=>({
      candidate_id:row.candidate_id,prior_revision_id:row.prior_revision_id,selected_revision_id:row.revision_id,
      automated_source_correction_id:row.automated_source_correction_id}))});
  return {...appended,repair_model_run:model,selections,provider_calls:0,fact_acceptance:false};
}
module.exports={prepareExistingDealRepair};
if(require.main===module) {
  if(process.argv.length>4||(process.argv[3]&&process.argv[3]!=='--save'))throw Error('Use config [--save]');
  const read=file=>JSON.parse(fs.readFileSync(file));
  const config=read(process.argv[2]),product=path.resolve(config.product_directory);
  assert(product.startsWith(path.resolve('.extract-runs')+path.sep));
  const store=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const imported=read(path.join(product,'recorded-import.json'));
  const base=store.getSnapshot(imported.analysis_snapshot_id),run=store.getRun(imported.analysis_run_id);
  assert.equal(run.analysis_snapshot_id,base.analysis_snapshot_id,'Base import must remain current');
  const result=prepareExistingDealRepair({input:read(config.input_file),directory:config.directory,role:config.role,
    repair:read(config.repair_file),base_snapshot:base,recorded_model_runs:store.listModelRuns(run.analysis_run_id)});
  const summary={base_snapshot_id:base.analysis_snapshot_id,snapshot_id:result.snapshot.analysis_snapshot_id,
    repaired_records:result.selections.length,recorded_calls:1,provider_calls:0,fact_acceptance:false,human_review:false};
  if(process.argv[3]==='--save') {
    const selectionFile=path.join(product,'automated-source-correction-selection.json');
    assert(!fs.existsSync(selectionFile),'Correction selection already exists');
    const writer=createFilePhase1AStore({directory:path.join(product,'analysis')});
    assert.equal(writer.getRun(run.analysis_run_id).analysis_snapshot_id,base.analysis_snapshot_id);
    writer.putModelRun(result.repair_model_run);writer.putSnapshot(result.snapshot);
    saveExclusive(selectionFile,{...summary,selections:result.selections,
      original_repair_result_sha256:result.repair_model_run.response.parameters.original_result_sha256});
    writer.updateRun(run.analysis_run_id,'ready',{analysis_snapshot_id:result.snapshot.analysis_snapshot_id});
  }
  console.log(JSON.stringify({...summary,saved:process.argv[3]==='--save'}));
}
