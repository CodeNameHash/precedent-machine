'use strict';

const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {loadMetseraGroupingInputs}=require('./plan-metsera-event-grouping.cjs');
const {importCombinedSemanticReview}=require('../../lib/server/combined-semantic-review');
const {prepare,run}=require('./run-combined-reading-generation.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const FINAL_BOARD='occurrence:1997a72e8b581fa2ec107f2b852a4cb9ac5b78439c092df090396834afe4182f';
const FIRST_BOARD='occurrence:7cd4bc65394fb71c2d431bc766ce0639c04ee468b2e8c1ae7ce71ac4744d57c2';
const directoryFor=kind=>{
  if(!['final-board','closing-actions'].includes(kind))throw Error('UNKNOWN_CLOSING_GROUP');
  return path.join(ROOT,`.extract-runs/combined-reading-${kind}-20260914-verified-context`);
};

async function prepareClosingBatch(kind) {
  const directory=directoryFor(kind);
  const account=await prepareMetseraEventAccount({include_reference_limitations:true});
  const closing=account.declared.filter(event=>event.source_indices.some(index=>index>=83));
  if(closing.length!==7||!closing.some(event=>event.event_id===FIRST_BOARD)
    ||!closing.some(event=>event.event_id===FINAL_BOARD))throw Error('CLOSING_SCOPE_CHANGED');
  const event_ids=closing.filter(event=>kind==='final-board'?event.event_id===FINAL_BOARD
    :![FIRST_BOARD,FINAL_BOARD].includes(event.event_id)).map(event=>event.event_id);
  if(event_ids.length!==(kind==='final-board'?1:5))throw Error('CLOSING_GROUP_CHANGED');
  const input=await loadMetseraGroupingInputs();
  if(input.fact_account.account_id!==account.fact_account.account_id)throw Error('CLOSING_ACCOUNT_CHANGED');
  const source_context_groups=input.source_outline.events.map(event=>({id:event.id,source_indices:event.source_units}));
  const artifact_bytes=fs.readFileSync(path.join(ROOT,'.extract-runs/extraction-full-background-20260913/source-semantic-holds.json'));
  const artifact=JSON.parse(artifact_bytes),needed=new Set(artifact.holds.map(row=>row.record.window_id));
  const recorded_results=artifact.result_files.filter(row=>needed.has(row.window_id)).map(row=>{
    const file=path.resolve(ROOT,row.file);
    if(!file.startsWith(path.join(ROOT,'.extract-runs')+path.sep))throw Error('HOLD_PATH_INVALID');
    return {window_id:row.window_id,bytes:fs.readFileSync(file)};
  });
  const semantic_review=importCombinedSemanticReview({...input,artifact_bytes,
    expected_artifact_sha256:createHash('sha256').update(artifact_bytes).digest('hex'),recorded_results});
  const prepared=await prepare({directory,event_ids,pack_references:true,source_context_groups,semantic_review});
  saveExclusive(path.join(directory,'context-preparation.json'),{source_outline:input.provenance,
    semantic_review_id:semantic_review.review_id,outline_summaries_supplied:false,
    supersedes_uncalled_preparation:path.join(ROOT,`.extract-runs/combined-reading-${kind}-20260914-complete-context`)});
  const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json'),'utf8'));
  saveExclusive(path.join(directory,'source-expectations.json'),{
    schema:'combined-closing-source-expectations/1',request_id:request.request_id,
    frozen_before_call:true,provided_to_model:false,fact_acceptance:false,human_review:false,
    cases:kind==='final-board'?[
      {source_indices:[89],meaning:'Final meeting is separate from the earlier meeting and intervening Pfizer contact. Management, Paul Weiss, Goldman Sachs and Guggenheim attendance is explicit.'},
      {source_indices:[90],meaning:'Retain no realistic prospect of a Party 1 increase and risk of losing Pfizer through delay even if an increase were possible.'},
      {source_indices:[91],meaning:'Keep both analyses and both fairness opinions distinct, including opinion dates, delivery forms, qualifications, financial scope and Pfizer/affiliate exclusion.'},
      {source_indices:[92],meaning:'Retain all five unanimous resolutions. Approval and recommendation are not completed signing.'}
    ]:[
      {source_indices:[83],meaning:'BofA letter execution does not establish service commencement or receipt of its closing-contingent $10m fee. Retain expenses, indemnity and express non-engagement/non-delivery of a fairness opinion.'},
      {source_indices:[88],meaning:'Metsera requested the increase, Pfizer made the improved proposal between meetings. $47.50 cash plus up to $22.50 cash CVR is not guaranteed $70.'},
      {source_indices:[88],meaning:'Goldman $54.66 and Guggenheim $54.76 are risk-adjusted values, not offer prices. Approximate 64% premium uses these compared with September19 close.'},
      {source_indices:[88],meaning:'Retain announcement on or around September22 and possible Pfizer unwillingness thereafter, not an unconditional expiry.'},
      {source_indices:[93],meaning:'Two agreement executions retain distinct signatory sets, relative timing after final meeting, and no invented exact date or order between agreements.'},
      {source_indices:[94],meaning:'Announcement is September22 before market opening, separate from approval and signing.'}
    ]
  });
  return prepared;
}

if(require.main===module){
  const [action,kind]=process.argv.slice(2);
  (action==='prepare'?prepareClosingBatch(kind):action==='run'?run({directory:directoryFor(kind)}):Promise.reject(Error('Use prepare/run final-board/closing-actions')))
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
module.exports={prepareClosingBatch,directoryFor,FIRST_BOARD,FINAL_BOARD};
