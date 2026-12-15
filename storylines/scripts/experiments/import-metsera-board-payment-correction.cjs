'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {appendAutomatedSourceCorrections,createAutomatedDraftRevisionSelections,verifyAutomatedSourceCorrectionModelRuns}
  =require('../../lib/storylines/automated-source-correction');
const {applyTargetedSourceRepair}=require('./targeted-source-repair.cjs');
const {readCombinedExtractionResult}=require('./verify-combined-extraction-result.cjs');
const {validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const DIRECTORY=path.join(ROOT,'.extract-runs/combined-board-payment-repair-20260913');
const ORIGINAL=path.join(ROOT,'.extract-runs/extraction-combined-20260913');
const BASE='analysis-snapshot:66e941d10252bd55650da915348907f227dcaf80b0acd0588664cfba76df1136';
const sha=value=>createHash('sha256').update(value).digest('hex');
const read=name=>JSON.parse(fs.readFileSync(path.join(DIRECTORY,name),'utf8'));

function preparePaymentCorrection() {
  const request=read('request.json'),binding=read('binding.json'),reservation=read('reservation.json');
  const transport=read('transport.json'),result=read('result.json'),audit=read('source-audit.json');
  const final=fs.readFileSync(path.join(DIRECTORY,'final.txt'),'utf8');
  for(const [file,expected] of [['request.json',binding.request_sha256],['binding.json',reservation.binding_sha256],
    ['result.json',audit.result_sha256],['final.txt',audit.final_sha256]]) {
    if(sha(fs.readFileSync(path.join(DIRECTORY,file)))!==expected)throw Error('PAYMENT_REPAIR_ARTIFACT_CHANGED');
  }
  if(binding.authorised_calls!==1||binding.fact_acceptance!==false||binding.human_review_state!=='NOT_REVIEWED'
    ||reservation.generation_id!==binding.generation_id||reservation.request_sha256!==binding.request_sha256
    ||transport.exitCode!==0||audit.agent_source_comparison!=='SUPPORTED_NARROW_REPLACEMENT')throw Error('PAYMENT_REPAIR_NOT_CHECKED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  if(!isDeepStrictEqual(parsed.output,result.output))throw Error('PAYMENT_REPAIR_OUTPUT_CHANGED');
  const input=Object.fromEntries(['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]]));
  const repair_result=applyTargetedSourceRepair(input,parsed.output);
  for(const key of ['expanded','audit','fact_acceptance','human'])if(!isDeepStrictEqual(repair_result[key],result[key]))throw Error('PAYMENT_REPAIR_APPLIED_CHANGED');
  const operation=parsed.output.operations[0];
  if(parsed.output.operations.length!==1||operation.field!=='description'||operation.status!=='CHECKED_CHANGE'
    ||operation.replacement_value!==operation.expected_value.replace(audit.original_fragment,audit.replacement_fragment))throw Error('PAYMENT_REPAIR_SCOPE_CHANGED');
  readCombinedExtractionResult({directory:ORIGINAL,windowId:request.window_id,expectedSha256:binding.original_result_sha256});
  const originalBytes=fs.readFileSync(path.join(ORIGINAL,'inputs.json'));
  if(sha(originalBytes)!==binding.source_inputs_sha256)throw Error('PAYMENT_REPAIR_SOURCE_CHANGED');
  const inputs=JSON.parse(originalBytes),window=inputs.windows.find(row=>row.id===request.window_id);
  const normalized=validateCombinedOutput(inputs,request.window_id,repair_result.expanded,batchRequest,validateBatchOutput);
  if(!isDeepStrictEqual(normalized,result.normalized))throw Error('PAYMENT_REPAIR_NORMALISATION_CHANGED');
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true});
  const base=store.getSnapshot(BASE),current=store.getSnapshot(binding.source_binding.analysis_snapshot_id);
  if(current.analysis_snapshot_id!==binding.source_binding.analysis_snapshot_id)throw Error('PAYMENT_REPAIR_PARENT_CHANGED');
  const parentRuns=new Set(current.model_runs.map(row=>row.model_run_id));
  const originalRuns=store.listModelRuns(base.analysis_run_id).filter(row=>parentRuns.has(row.model_run_id));
  const originalModel=originalRuns.filter(run=>isDeepStrictEqual(Object.fromEntries(Object.entries(run.request)
    .filter(([key])=>key!=='request_digest')),request.source_request));
  if(originalModel.length!==1)throw Error('PAYMENT_REPAIR_ORIGINAL_MODEL_MISSING');
  const repair_model_run=createCompletedModelRunRecord({analysis_run_id:base.analysis_run_id,purpose:request.purpose,request,
    response:{provider:'codex-cli',model:binding.settings.model,parameters:{reasoning_effort:binding.settings.reasoning,
      recorded_import:true,actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',original_request_sha256:binding.request_sha256,
      original_final_sha256:sha(final),original_result_sha256:audit.result_sha256},output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('recorded-repair-prompt',request.instructions),extraction_profile_version:base.extraction_profile.version,
    source_unit_digest:contentId('recorded-repair-source',request.source_request),started_at_ms:Date.parse(reservation.started_at),
    completed_at_ms:Date.parse(reservation.started_at)+transport.elapsed_ms});
  const normalisation_groups=request.original_output.group_outputs.map((group,index)=>({structural_group_id:group.structural_group_id,
    normalisation_manifest:window.section_manifest,source_units:request.source_request.groups[index].source_units.map(unit=>base.source_units.find(row=>row.source_unit_id===unit.source_unit_id)),
    prior_context:groupRequest(inputs,window.id,index,request.original_output.group_outputs.slice(0,index).map(row=>row.output)).prior_context,
    original_model_run_id:originalModel[0].model_run_id}));
  const target_bindings=request.allowed_targets.map(target=>({...target,candidate_id:binding.selected_record_ref.record_id,
    selected_revision_id:binding.selected_record_ref.selected_revision_id}));
  const appended=appendAutomatedSourceCorrections({base_snapshot:base,current_snapshot:current,repair_model_run,
    repair_result,normalisation_groups,target_bindings,recorded_model_runs:originalRuns});
  verifyAutomatedSourceCorrectionModelRuns(appended.snapshot,[...originalRuns,repair_model_run]);
  const selections=createAutomatedDraftRevisionSelections({base_snapshot:base,current_snapshot:appended.snapshot,
    selections:appended.snapshot.revisions.filter(row=>row.automated_source_correction_id
      &&!appended.snapshot.revisions.some(child=>child.prior_revision_id===row.revision_id)).map(row=>({candidate_id:row.candidate_id,
      prior_revision_id:row.prior_revision_id,selected_revision_id:row.revision_id,automated_source_correction_id:row.automated_source_correction_id}))});
  return {base,starting_snapshot_id:current.analysis_snapshot_id,snapshot:appended.snapshot,model_run:repair_model_run,selections,
    checked_results:[{role:'board-payment-repair',request_sha256:binding.request_sha256,result_sha256:audit.result_sha256,
      correction_ids:appended.corrections.map(row=>row.automated_source_correction_id)}]};
}
function savePaymentCorrection(result) {
  const filename=path.join(PRODUCT,'automated-source-correction-selection-v3.json');
  if(fs.existsSync(filename))throw Error('PAYMENT_REPAIR_SELECTION_EXISTS');
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis')});
  if(store.getRun(result.base.analysis_run_id).analysis_snapshot_id!==result.starting_snapshot_id)throw Error('PAYMENT_REPAIR_PARENT_CHANGED');
  store.putModelRun(result.model_run);store.putSnapshot(result.snapshot);
  saveExclusive(filename,{base_snapshot_id:result.base.analysis_snapshot_id,snapshot_id:result.snapshot.analysis_snapshot_id,
    repaired_records:result.selections.length,recorded_calls:1,provider_calls:0,fact_acceptance:false,human_review:false,
    selections:result.selections,checked_results:result.checked_results});
  store.updateRun(result.base.analysis_run_id,'ready',{analysis_snapshot_id:result.snapshot.analysis_snapshot_id});
  return {filename,snapshot_id:result.snapshot.analysis_snapshot_id,selections:result.selections.length};
}
if(require.main===module) {
  if(process.argv.length>3||(process.argv[2]&&process.argv[2]!=='--save'))throw Error('PAYMENT_REPAIR_ARGUMENT_INVALID');
  const prepared=preparePaymentCorrection();
  console.log(JSON.stringify(process.argv[2]==='--save'?savePaymentCorrection(prepared):{
    snapshot_id:prepared.snapshot.analysis_snapshot_id,selections:prepared.selections.length,
    changed_record:prepared.checked_results,provider_calls:0,saved:false}));
}
module.exports={preparePaymentCorrection,savePaymentCorrection};
