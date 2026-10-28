'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {audit,requireComplete,assertFilesUnchanged}=require('./prepare-existing-deal-reading.cjs');
const {applyReviewedSeparation}=require('../../lib/server/combined-grouping-reviewed-separation');
const {prepareCombinedReadingBatches}=require('../../lib/server/combined-reading-batches');
const {classifyRecordDispositions}=require('./audit-metsera-grouping-coverage.cjs');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const sha=x=>createHash('sha256').update(x).digest('hex');
const executionFiles=[__filename,require.resolve('./run-separated-deal-reading.cjs'),
  require.resolve('./prepare-existing-deal-reading.cjs'),require.resolve('../../lib/server/combined-grouping-reviewed-separation'),
  require.resolve('../../lib/server/combined-reading-batches')];
const executionHashes=()=>Object.fromEntries(executionFiles.map(file=>[path.relative(ROOT,file),sha(fs.readFileSync(file))]));
function read(filename){
  const file=path.resolve(ROOT,filename);assert(file.startsWith(LOCAL+path.sep));
  assert.equal(fs.realpathSync(file),file);const stat=fs.statSync(file);
  assert(stat.isFile()&&stat.size<=16*1024*1024);const bytes=fs.readFileSync(file);
  return {file,sha256:sha(bytes),value:JSON.parse(bytes)};
}
async function prepare({config,preparation_file,review_file,limits={whole_account_budget:'LAWYER_READING_2400_15000_V1'}}){
  config=structuredClone(config);limits=structuredClone(limits);const execution_hashes=executionHashes();
  const selected=read(review_file),original=await audit({config,preparation_file});
  requireComplete(original.coverage,original.loaded.plan.packets.length);
  const amended=applyReviewedSeparation({fact_account:original.loaded.basis.fact_account,
    source_account:original.loaded.basis.source_account,source_units:original.input.source_units,
    canonical_bytes:original.canonical_bytes,prior_preparation:original.preparation,
    prior_preparation_sha256:original.final.sha256,prior_outcomes:original.outcomes,review:selected.value,
    reference_limitations:original.final.packet_input.reference_limitations,
    semantic_review:original.final.packet_input.semantic_review||null});
  const batches=prepareCombinedReadingBatches({fact_account:original.loaded.basis.fact_account,
    source_account:original.loaded.basis.source_account,event_account:amended.preparation.event_account,
    canonical_bytes:original.canonical_bytes,source_units:original.input.source_units,
    source_context_groups:original.loaded.basis.source_outline.events.map(event=>({id:event.id,source_indices:event.source_units})),
    reference_limitations:original.final.packet_input.reference_limitations,
    semantic_review:original.final.packet_input.semantic_review||null},limits);
  assert.equal(batches.blocked.length,0,'Reading batch blocked');
  const eventIds=batches.requests.flatMap(request=>request.event_ids);
  assert.equal(new Set(eventIds).size,eventIds.length);
  assert.deepEqual([...eventIds].sort(),amended.preparation.event_account.events.map(event=>event.event_id).sort());
  assertFilesUnchanged(original.files);assert.equal(read(review_file).sha256,selected.sha256,'Review changed');
  assert.deepEqual(executionHashes(),execution_hashes,'Preparation code changed');
  const coverage=classifyRecordDispositions({selected_records:original.loaded.basis.fact_account.records,
    planned_record_ids:original.loaded.plan.packets.flatMap(packet=>packet.input.owned_record_ids),
    events:amended.preparation.event_account.events,outcomes:amended.outcomes});
  const body={schema:'reviewed-separated-grouping-reading-basis/1',original_preparation_id:original.preparation.preparation_id,
    separated_inputs:{config,preparation_file,review_file},execution_hashes,
    original_preparation_sha256:original.final.sha256,review_file:path.relative(ROOT,selected.file),review_sha256:selected.sha256,
    review_id:selected.value.review_id,amendment_id:amended.receipt.amendment_id,
    preparation_id:amended.preparation.preparation_id,event_account_id:amended.preparation.event_account.event_account_id,
    fact_account_id:original.loaded.basis.fact_account.account_id,batch_plan_id:batches.batch_plan_id,
    limits,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {state:'PREPARED_NO_CALL',binding:{...body,binding_id:contentId('reviewed-separated-grouping-reading-basis',body)},
    original_coverage:original.coverage,coverage,preparation:amended.preparation,amendment:amended.receipt,
    packet_input:original.final.packet_input,outcomes:amended.outcomes,requests:batches.requests,provider_calls:0};
}
module.exports={prepare};
if(require.main===module){
  const [configFile,preparation_file,review_file,...extra]=process.argv.slice(2);
  assert(configFile&&preparation_file&&review_file&&!extra.length);
  prepare({config:read(configFile).value,preparation_file,review_file}).then(result=>console.log(JSON.stringify({
    state:result.state,binding:result.binding,coverage:{...result.coverage,records:undefined},amendment:result.amendment,
    requests:result.requests.map(row=>({request_id:row.request_id,event_ids:row.event_ids})),provider_calls:0})))
    .catch(error=>{console.error(error.stack);process.exitCode=1;});
}
