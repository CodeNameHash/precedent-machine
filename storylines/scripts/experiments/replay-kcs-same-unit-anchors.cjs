'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {REPLAY_VERSION,createRecordedSameUnitAnchorReplayer}=require('../../lib/storylines/recorded-same-unit-anchor-replay');
const replayRecordedSameUnitAnchors=createRecordedSameUnitAnchorReplayer({trustedBindings:{kcs:{
  request_sha256:'ebefaf152bef59c495488852445a9c5976f091a86b818c94828cf7d3eb776f2d',
  request_digest:'model-request:4148c80371f633d48005ff3fc8d2ac00fca2793ce9f545e3c6f6410e70f9b503',
  response_sha256:'c5f8923385a23decac0ffa86c5e04d89b7a7813db33223ca57080e84486ffb83',
  source_review_sha256:'306ef1d9e0a109c4504e97af117468ffb64fc18d2c7e2803c66dbadafdf3c515',
  authority_sha256:'df824616dcb1c49f6b809b5e16c704f13a5a885fd54d39295a5162fdcf81d101',
  invocation_sha256:'918c86043ed881781b8e049c4fb85f50662531aa1f8f8621f5ff75fffb31997d',
  journal_sha256:'bf5f77e3024b9e830e891326a0ef208c8b8cfc61ae24220cb30acd768d9f0702',
  provider_prompt_sha256:'76c615aeadf57ee42c0ae5dab5a3fe3020becde0444c45747d3eccd937f8b4a6',
  frozen_packet_sha256:'8af3f85db91e96cfe6828a5f2d85ba4668bf866df81ab6fcea27c4539bd27ad2'
}}});
const root=path.resolve(__dirname,'../..');
const paths={requestBytes:'.extract-runs/kcs-qts-context-support-development-20261018-v2/kcs.request.json',
  responseBytes:'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/response.json',
  sourceReviewBytes:'.extract-runs/kcs-qts-context-support-development-execution-20261018/source-review.json',
  authorityBytes:'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/authority.json',
  invocationBytes:'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/invocation.json',
  journalBytes:'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/responses/b90bab785735a559579988c2c6df400227257c0ffc2c0ed57569919c2164dc4d.json'};
function prepare(){
const bytes=Object.fromEntries(Object.entries(paths).map(([key,file])=>[key,fs.readFileSync(path.join(root,file))]));
const receipt=replayRecordedSameUnitAnchors({version:REPLAY_VERSION,caseId:'kcs',...bytes});
assert.deepEqual(receipt.changes.map(row=>row.owner_index),[4,5,6,7]);
assert.deepEqual(receipt.derived_unresolved_owner_indices,[]);
assert.equal(receipt.source_review,'FAIL');
assert.equal(receipt.original_overall_result,'BOUNDED_DEVELOPMENT_CHECK_FAILED');
for(const [key,file]of Object.entries(paths))assert.deepEqual(fs.readFileSync(path.join(root,file)),bytes[key]);
const old=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/offline-anchor-replay-v1.json')));
for(const key of ['changes','derived_proposals','derived_values','source_review','source_review_findings','original_overall_result'])
  assert.deepEqual(receipt[key],old[key]);
return receipt;
}
module.exports={prepare,replayRecordedSameUnitAnchors};
if(require.main===module){
const receipt=prepare();
const output=path.join(root,'.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/offline-anchor-replay-v2.json');
fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({output,changed_links:receipt.changes.length,source_review:receipt.source_review,model_calls:0}));
}
