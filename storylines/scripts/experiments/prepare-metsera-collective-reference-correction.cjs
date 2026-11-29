'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {appendRecordedReferenceCorrection}=require('../../lib/storylines/recorded-reference-correction');
const {createAutomatedDraftRevisionSelections}=require('../../lib/storylines/automated-source-correction');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {DIRECTORY}=require('./run-metsera-aug11-grouping.cjs');
const ROOT=path.resolve(__dirname,'../..'),PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const OUTPUT=path.join(ROOT,'.extract-runs/collective-reference-correction-metsera-20260913');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=name=>fs.readFileSync(path.join(DIRECTORY,name)),read=name=>JSON.parse(bytes(name));
function prepareCollectiveReferenceCorrection() {
  const frozen=read('frozen.json'),reservation=read('reservation.json'),transport=read('transport.json'),audit=read('independent-source-audit.json');
  for(const [name,key] of [['request.json','request_sha256'],['model-request.json','model_request_sha256'],['reference-binding.json','reference_binding_sha256'],['basis.json','basis_sha256'],['expected-cases.json','evaluation_sha256']])
    if(hash(bytes(name))!==frozen[key])throw Error('COLLECTIVE_CORRECTION_RECORDED_INPUT_CHANGED');
  if(reservation.frozen_sha256!==hash(bytes('frozen.json'))||reservation.request_sha256!==frozen.request_sha256
    ||frozen.authorised_calls!==1||reservation.authorised_calls!==1||transport.exitCode!==0)throw Error('COLLECTIVE_CORRECTION_CALL_INVALID');
  const final=bytes('final.txt').toString(),parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  if(!equal(parsed,read('parsed.json')))throw Error('COLLECTIVE_CORRECTION_RAW_OUTPUT_CHANGED');
  const request=read('request.json'),basis=read('basis.json');
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true});
  const runId='analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2';
  const current=store.getSnapshot(store.getRun(runId).analysis_snapshot_id);
  if(current.analysis_snapshot_id!==basis.fact_account.source_binding.analysis_snapshot_id)throw Error('COLLECTIVE_CORRECTION_CURRENT_SNAPSHOT_CHANGED');
  const base=store.getSnapshot(current.automated_source_corrections[0].base_analysis_snapshot_id);
  const resolution=audit.reference_resolutions.find(row=>row.evidence.some(q=>q.record_id==='candidate:1ebe17af13ff53d678f7a8368cef7ba4d5fc61e6dd96f92e74822b448083f03d'));
  if(!resolution||audit.request_id!==request.request_id||audit.reviewer_kind!=='AGENT_SOURCE_REVIEW'||audit.fact_acceptance!==false)throw Error('COLLECTIVE_CORRECTION_SOURCE_REVIEW_INVALID');
  const model=createCompletedModelRunRecord({analysis_run_id:runId,purpose:'recorded-source-grouping-reference-proposal',request:read('model-request.json'),
    response:{provider:'codex-cli',model:frozen.settings.model,parameters:{reasoning_effort:frozen.settings.reasoning,recorded_import:true,
      actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',original_request_sha256:frozen.model_request_sha256,
      original_final_sha256:hash(bytes('final.txt')),original_raw_output:true},output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('recorded-grouping-prompt',request.instructions),extraction_profile_version:current.extraction_profile.version,
    source_unit_digest:contentId('recorded-grouping-source',request.source_units),started_at_ms:Date.parse(reservation.started_at),completed_at_ms:Date.parse(reservation.started_at)+transport.elapsed_ms});
  const provenance={schema:'recorded-grouping-reference-correction-proof/1',request,reference_binding:read('reference-binding.json'),raw_output:parsed.output,
    resolution_id:resolution.resolution_id,source_review:resolution,source_review_artifact_sha256:hash(bytes('independent-source-audit.json')),
    parent_fact_account_id:basis.fact_account.account_id,parent_analysis_snapshot_id:current.analysis_snapshot_id,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const existingRuns=store.listModelRuns(runId).filter(row=>current.model_runs.some(saved=>saved.model_run_id===row.model_run_id));
  const prepared=appendRecordedReferenceCorrection({base_snapshot:base,current_snapshot:current,fact_account:basis.fact_account,recorded_model_run:model,provenance,recorded_model_runs:existingRuns});
  const selections=createAutomatedDraftRevisionSelections({base_snapshot:base,current_snapshot:prepared.snapshot,
    selections:prepared.snapshot.revisions.filter(row=>row.automated_source_correction_id&&!prepared.snapshot.revisions.some(child=>child.prior_revision_id===row.revision_id))
      .map(row=>({candidate_id:row.candidate_id,prior_revision_id:row.prior_revision_id,selected_revision_id:row.revision_id,automated_source_correction_id:row.automated_source_correction_id}))});
  return {...prepared,proposed_selections:selections,starting_snapshot_id:current.analysis_snapshot_id,
    reference_audit:{field:prepared.correction.field,prior_revision_id:prepared.revision.prior_revision_id,proposed_revision_id:prepared.revision.revision_id,
      expected_value:prepared.correction.expected_value,replacement_value:prepared.correction.replacement_value,
      resolution_id:resolution.resolution_id,original_unresolved_reference_id:resolution.unresolved_reference_id,original_record_retained:true,
      original_unresolved_issue_retained:true,changed_fields:['member_bid_references'],human_review:'NOT_REVIEWED',fact_acceptance:false},
    recorded_call_provenance:{directory:DIRECTORY,request_sha256:frozen.request_sha256,model_request_sha256:frozen.model_request_sha256,
      raw_final_sha256:hash(bytes('final.txt')),source_audit_sha256:hash(bytes('independent-source-audit.json')),actual_prior_calls:1,new_provider_calls:0},
    selected:false,selected_preview_unchanged:true};
}
function savePrepared(prepared) {
  if(fs.existsSync(OUTPUT))throw Error('COLLECTIVE_CORRECTION_ALREADY_PREPARED');fs.mkdirSync(OUTPUT,{mode:0o700});
  for(const [name,value] of [['proposed-snapshot.json',prepared.snapshot],['recorded-model-run.json',prepared.recorded_model_run],
    ['proposed-selections.json',prepared.proposed_selections],['reference-change-audit.json',prepared.reference_audit]])saveExclusive(path.join(OUTPUT,name),value);
  saveExclusive(path.join(OUTPUT,'preparation.json'),{schema:'metsera-collective-reference-correction-preparation/1',state:'PREPARED_NOT_SELECTED',
    starting_snapshot_id:prepared.starting_snapshot_id,proposed_snapshot_id:prepared.snapshot.analysis_snapshot_id,correction_id:prepared.correction.automated_source_correction_id,
    proposed_revision_id:prepared.revision.revision_id,recorded_call_provenance:prepared.recorded_call_provenance,
    files:['proposed-snapshot.json','recorded-model-run.json','proposed-selections.json','reference-change-audit.json'].map(name=>({name,sha256:hash(fs.readFileSync(path.join(OUTPUT,name)))})),
    module_sha256:hash(fs.readFileSync(require.resolve('../../lib/storylines/recorded-reference-correction'))),provider_calls:0,selected:false,human_review:false,fact_acceptance:false});
  return {directory:OUTPUT,starting_snapshot_id:prepared.starting_snapshot_id,proposed_snapshot_id:prepared.snapshot.analysis_snapshot_id,
    proposed_revision_id:prepared.revision.revision_id,changed_fields:prepared.reference_audit.changed_fields,state:'PREPARED_NOT_SELECTED',provider_calls:0};
}
module.exports={prepareCollectiveReferenceCorrection,savePrepared,OUTPUT};
if(require.main===module){if(process.argv.length>3||(process.argv[2]&&process.argv[2]!=='--save'))throw Error('Use no arguments or --save.');
  try{const p=prepareCollectiveReferenceCorrection();console.log(JSON.stringify(process.argv[2]==='--save'?savePrepared(p):{proposed_snapshot_id:p.snapshot.analysis_snapshot_id,proposed_revision_id:p.revision.revision_id,state:p.state,selections:p.proposed_selections.length,provider_calls:0}));}catch(e){console.error(e.stack);process.exitCode=1;}}
