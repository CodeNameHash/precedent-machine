'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {prepareCombinedReadingBatches}=require('../../lib/server/combined-reading-batches');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {prepare,run}=require('./run-combined-reading-generation.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..');
const directory=path.join(root,'.extract-runs/combined-reading-generation-opening-batch-20260913');
const hash=value=>createHash('sha256').update(value).digest('hex');

async function prepareOpeningBatch() {
  const account=await prepareMetseraEventAccount();
  const batches=prepareCombinedReadingBatches({...account,canonical_bytes:loadLocalSourceBundle({
    directory:path.join(root,'.extract-runs/combined-product-metsera-20260913')}).readCanonicalBytes()});
  const priorFile=path.join(root,'.extract-runs/combined-reading-generation-20260913/request.json');
  const prior=JSON.parse(fs.readFileSync(priorFile));
  const event_ids=batches.requests[0].event_ids.filter(id=>!prior.event_ids.includes(id));
  if(event_ids.length!==10)throw Error('OPENING_BATCH_SELECTION_CHANGED');
  const prepared=await prepare({event_ids,directory,pack_references:true});
  const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json')));
  const expectations={schema:'combined-opening-batch-source-expectations/1',request_id:request.request_id,
    source_indices:[0,1,2,3],frozen_before_call:true,provided_to_model:false,
    cases:[
      {id:'ongoing-review',meaning:'Ongoing strategic review and periodic conversations have no invented start date, transaction commitment or completed sale.'},
      {id:'counterparties',meaning:'Between 2024 and September 2025, discussions included Pfizer and Parties 1 to 6. This is not a claim that each was continuously active for the full period.'},
      {id:'nda-signings',meaning:'Six selected confidentiality agreements retain their own parties and exact signing dates. Party 1 is excluded from this call because its earlier generated result is retained.'},
      {id:'standstill',meaning:'The source expressly says none of these agreements contained standstill provisions. State this briefly and do not infer other undisclosed terms.'},
      {id:'diligence',meaning:'Certain diligence materials followed each agreement. Do not infer the same exact date, full data-room access or independent support for a different transaction.'},
      {id:'board-updates',meaning:'The Board received the January 23 Party 1 proposal and then regular updates. Do not turn receipt or ongoing updates into a separate Board meeting or approval.'}
    ],prior_request_sha256:hash(fs.readFileSync(priorFile)),
    batch_plan_id:batches.batch_plan_id,fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
  saveExclusive(path.join(directory,'source-expectations.json'),expectations);
  return {...prepared,source_expectations_sha256:hash(JSON.stringify(expectations))};
}
if(require.main===module) {
  const action=process.argv[2];
  (action==='prepare'?prepareOpeningBatch():action==='run'?run({directory}):Promise.reject(Error('Use prepare or run')))
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
module.exports={prepareOpeningBatch,directory};
