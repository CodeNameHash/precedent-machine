'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {appendBoundedSourceAddition,verifyBoundedSourceAdditions,rebindAdditionDraftSelections}=require('../../lib/storylines/bounded-source-addition');
const {verifyAutomatedSourceCorrectionModelRuns}=require('../../lib/storylines/automated-source-correction');
const {prepareAddition,validateAddition}=require('./run-bounded-source-addition.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
async function run(config,save=false){
  const preparationConfig=read(config.addition_config),directory=path.resolve(preparationConfig.output_directory);
  const prepared=read(path.join(directory,'prepared.json')),reservation=read(path.join(directory,'reservation.json'));
  assert.deepEqual(prepared,prepareAddition(preparationConfig),'ADDITION_PREPARATION_CHANGED');
  assert.equal(hash(JSON.stringify(prepared.request)),reservation.request_sha256);
  const transport=read(path.join(directory,'transport.json'));assert.equal(transport.exitCode,0);
  const final=fs.readFileSync(path.join(directory,'final.txt'),'utf8');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  assert.deepEqual(parsed,read(path.join(directory,'parsed.json')));
  assert.deepEqual({...parsed,...validateAddition(prepared,parsed.output),fact_acceptance:false},read(path.join(directory,'result.json')));
  const audit=read(config.source_review_file);
  assert.equal(audit.result_sha256,hash(fs.readFileSync(path.join(directory,'result.json'))),'ADDITION_REVIEW_CHANGED');
  assert(audit.findings.every(row=>row.state==='SOURCE_SUPPORTED'));
  assert.deepEqual(audit.findings.map(row=>row.source_index),preparationConfig.source_indices);
  const product=path.resolve(config.product_directory);assert(product.startsWith(path.resolve('.extract-runs')+path.sep));
  const store=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const run=store.getRun(config.analysis_run_id);assert.equal(run.analysis_snapshot_id,config.parent_snapshot_id,'ADDITION_PARENT_CHANGED');
  const snapshot=store.getSnapshot(config.parent_snapshot_id);
  const invocation=read(path.join(directory,'invocation.json'));
  assert.equal(invocation.settings.model,'gpt-5.6-sol');assert.equal(invocation.settings.reasoning,'high');
  const model=createCompletedModelRunRecord({analysis_run_id:run.analysis_run_id,purpose:prepared.request.purpose,request:prepared.request,
    response:{provider:'codex-cli',model:invocation.settings.model,parameters:{reasoning_effort:invocation.settings.reasoning,
      recorded_import:true,original_request_sha256:reservation.request_sha256,original_final_sha256:hash(final),
      original_result_sha256:audit.result_sha256},output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('bounded-addition-prompt',prepared.request.instructions),extraction_profile_version:snapshot.extraction_profile.version,
    source_unit_digest:contentId('bounded-addition-source',prepared.request.groups),started_at_ms:reservation.started_at_ms,
    completed_at_ms:reservation.started_at_ms+transport.elapsed_ms});
  const next=appendBoundedSourceAddition({snapshot,prepared,model_run:model});
  verifyAutomatedSourceCorrectionModelRuns(next,[...store.listModelRuns(run.analysis_run_id),model]);
  const priorSelection=read(path.join(product,'automated-source-correction-selection.json'));
  assert.equal(priorSelection.snapshot_id,snapshot.analysis_snapshot_id);
  const selections=rebindAdditionDraftSelections({base_snapshot:store.getSnapshot(priorSelection.base_snapshot_id),parent_snapshot:snapshot,
    addition_snapshot:next,prepared,model_run:model,selections:priorSelection.selections});
  const receipt={analysis_run_id:run.analysis_run_id,parent_snapshot_id:snapshot.analysis_snapshot_id,snapshot_id:next.analysis_snapshot_id,
    added_candidate_ids:next.bounded_source_additions.at(-1).added_candidate_ids,source_review:structuredClone(audit),fact_acceptance:false};
  if(save){
    const destination=path.resolve(config.output_product_directory);
    assert(destination.startsWith(path.resolve('.extract-runs')+path.sep)&&!fs.existsSync(destination));
    fs.cpSync(product,destination,{recursive:true,errorOnExist:true,force:false,
      filter:source=>source!==path.join(product,'automated-source-correction-selection.json')});
    const writer=createFilePhase1AStore({directory:path.join(destination,'analysis')});
    const receiptFile=path.join(destination,'bounded-source-addition-selection.json');
    writer.putModelRun(model);writer.putSnapshot(next);
    await verifyBoundedSourceAdditions(next,writer);
    saveExclusive(receiptFile,receipt);
    saveExclusive(path.join(destination,'automated-source-correction-selection.json'),{...priorSelection,snapshot_id:next.analysis_snapshot_id,
      selections,bounded_addition_id:next.bounded_source_additions.at(-1).addition_id});
    writer.updateRun(run.analysis_run_id,'ready',{analysis_snapshot_id:next.analysis_snapshot_id});
  }
  console.log(JSON.stringify({...receipt,source_review:undefined,saved:save}));return {snapshot:next,model,receipt};
}
module.exports={run};
if(require.main===module){assert(!process.argv[3]||process.argv[3]==='--save');run(read(process.argv[2]),process.argv[3]==='--save').catch(error=>{console.error(error.stack);process.exitCode=1;});}
