'use strict';

const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {createGeneratedSamplePreview}=require('../../lib/server/generated-reading-preview');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,SHARED_PREVIEW_LATEST_RELATIVE_PATH}=require('../../lib/server/lawyer-reading-preview');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {FIRST_BOARD,FINAL_BOARD}=require('./run-combined-reading-closing-batch.cjs');
const ROOT=path.resolve(__dirname,'../..');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

async function buildClosingPreview() {
  const inputs=[];
  function read(folder,file) {
    const relative=path.join('.extract-runs',folder,file),bytes=fs.readFileSync(path.join(ROOT,relative));
    inputs.push({path:relative,sha256:hash(bytes)});
    return {value:JSON.parse(bytes),sha256:hash(bytes)};
  }
  const firstFolder='combined-reading-generation-first-board-corrected-20260913';
  const repairFolder='combined-reading-first-board-summary-repair-20260913';
  const firstRequest=read(firstFolder,'request.json'),firstOutput=read(repairFolder,'generation.successor.json');
  const firstAudit=read(repairFolder,'source-audit.json');
  if(firstAudit.value.successor_sha256!==firstOutput.sha256||firstAudit.value.event_id!==FIRST_BOARD
    ||firstAudit.value.agent_source_review!=='TARGETED_SUMMARY_MEANINGS_SUPPORTED')throw Error('FIRST_BOARD_AUDIT_CHANGED');
  const generations=[{request:firstRequest.value,output:firstOutput.value}];
  const audits=[firstAudit.value];
  let semantic_review;
  for(const kind of ['final-board','closing-actions']) {
    const folder=`combined-reading-${kind}-20260914-verified-context`;
    const request=read(folder,'request.json'),result=read(folder,'generation.result.json');
    const expectations=read(folder,'source-expectations.json'),audit=read(folder,'source-review.json');
    if(audit.value.request_sha256!==request.sha256||audit.value.result_sha256!==result.sha256
      ||audit.value.expectations_sha256!==expectations.sha256||audit.value.request_id!==request.value.request_id
      ||audit.value.source_semantic_result!=='NO_MATERIAL_ERROR_OR_OMISSION_FOUND'
      ||!isDeepStrictEqual(audit.value.event_ids,request.value.event_ids)
      ||!expectations.value.frozen_before_call||expectations.value.provided_to_model)throw Error('CLOSING_SOURCE_AUDIT_CHANGED');
    const review={...request.value.semantic_review_binding.review_body,review_id:request.value.semantic_review_binding.review_id};
    if(semantic_review&&!isDeepStrictEqual(semantic_review,review))throw Error('CLOSING_REVIEW_CHANGED');
    semantic_review=review;
    generations.push({request:request.value,output:result.value.output});audits.push(audit.value);
  }
  const account=await prepareMetseraEventAccount({include_reference_limitations:true});
  const canonical=loadLocalSourceBundle({directory:path.join(ROOT,'.extract-runs/combined-product-metsera-20260913')}).readCanonicalBytes();
  if(hash(canonical)!==account.fact_account.source_binding.canonical_sha256)throw Error('CLOSING_SOURCE_CHANGED');
  for(const unit of account.source_units)if(!Buffer.from(unit.text).equals(canonical.subarray(unit.start_byte,unit.end_byte)))throw Error('CLOSING_SOURCE_CHANGED');
  for(const {request} of generations)for(const unit of request.source_units) {
    const current=account.source_units[unit.index];
    if(!current||['source_unit_id','text','start_byte','end_byte'].some(key=>unit[key]!==current[key]))throw Error('CLOSING_REQUEST_SOURCE_CHANGED');
  }
  const reading=createCombinedGeneratedReading({...account,semantic_review,generations});
  const expected=account.declared.filter(event=>event.source_indices.some(index=>index>=83)).map(event=>event.event_id).sort();
  if(expected.length!==7||!expected.includes(FIRST_BOARD)||!expected.includes(FINAL_BOARD)
    ||!isDeepStrictEqual(reading.draft.events.map(event=>event.id).sort(),expected))throw Error('CLOSING_SEQUENCE_INCOMPLETE');
  const preview=createGeneratedSamplePreview({reading,source_units:account.source_units});
  const basis={source_account:account.source_account,fact_account:account.fact_account,event_account:reading.event_account,
    source_index:reading.source_index,layout:reading.layout,reference_limitations:account.reference_limitations,semantic_review,
    generated_preview_inputs:inputs,generation_lineage:reading.generation_lineage,source_audits:audits,
    generated_preview_status:preview.preview_status,registration:'IMMUTABLE_ALTERNATE_ONLY_NO_SELECTION',
    source_semantics:'SEPARATE_RECORDED_AGENT_SOURCE_AUDITS',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {preview,basis,reading,generations};
}

async function register({save=false}={}) {
  const before=fs.readFileSync(path.join(ROOT,SHARED_PREVIEW_LATEST_RELATIVE_PATH));
  const {preview,basis}=await buildClosingPreview();
  if(save) {
    saveSharedReadingPreview({directory:ROOT,preview,basis});
    const loaded=await loadLawyerReadingPreview({directory:ROOT,source:'shared',revision:preview.revision});
    if(loaded.issues.length||!isDeepStrictEqual(loaded.draft,preview.draft))throw Error('CLOSING_PREVIEW_REOPEN_FAILED');
  }
  if(!fs.readFileSync(path.join(ROOT,SHARED_PREVIEW_LATEST_RELATIVE_PATH)).equals(before))throw Error('CLOSING_SELECTION_CHANGED');
  return {saved:save,revision:preview.revision,coverage:preview.preview_status,
    limitations:preview.draft.events.reduce((sum,event)=>sum+event.reading_limitations.length,0),
    href:`/storylines/admin/prototype/lawyer-timeline?source=shared&revision=${preview.revision}`,selection_sha256:hash(before)};
}
if(require.main===module)register({save:process.argv.includes('--save')}).then(value=>console.log(JSON.stringify(value)))
  .catch(error=>{console.error(error);process.exitCode=1;});
module.exports={buildClosingPreview,register};
