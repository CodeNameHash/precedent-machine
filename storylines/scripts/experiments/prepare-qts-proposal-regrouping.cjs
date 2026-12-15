'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 const input=path.resolve('.extract-runs/qts-derived-views-preview-20261019/basis.json'),bytes=fs.readFileSync(input);
 const reviewFile=path.resolve('.extract-runs/qts-may12-regrouped-reading-20261019/review.json'),reviewBytes=fs.readFileSync(reviewFile),review=JSON.parse(reviewBytes);
 const loaded=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(JSON.parse(bytes));
 const result=require('../../lib/server/combined-reading-proposal-regrouping').applyReviewedProposalRegrouping({basis:loaded.basis,review,expected_review_id:review.review_id});
 for(const record of result.basis.account_summary_records||[]){
  const application=result.basis.account_summary_applications.find(a=>a.request_id===record.request.request_id);
  require('../../lib/server/combined-reading-account-summary').validateAppliedCombinedReadingAccountSummary({basis:result.basis,application,...record});
 }
 loaded.verify();assert.equal(sha(fs.readFileSync(input)),sha(bytes));assert.equal(sha(fs.readFileSync(reviewFile)),sha(reviewBytes));
 const directory=path.resolve('.extract-runs/qts-may12-regrouped-reading-20261019-v2');fs.mkdirSync(directory,{mode:0o700});
 const basis={...result.basis};delete basis.draft_correction_input;
 const receipt={schema:'qts-may12-regrouped-reading/2',input_hashes:{[input]:sha(bytes),[reviewFile]:sha(reviewBytes),...loaded.input_hashes},events:result.reading.draft.events.length,provider_calls:0,fact_acceptance:false,publication:false};
 for(const [name,value]of Object.entries({'basis.json':basis,'reading.json':result.reading,'review.json':review,'regrouping-receipt.json':result.receipt,'receipt.json':receipt}))fs.writeFileSync(path.join(directory,name),JSON.stringify(value),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({directory,revision:result.reading.revision,events:receipt.events,card:result.reading.draft.events.find(e=>e.id===review.owner_event_id).card}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
