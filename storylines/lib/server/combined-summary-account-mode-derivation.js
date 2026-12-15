'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const api=require('./combined-reading-account-summary');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=()=>{throw Error('SUMMARY_ACCOUNT_MODE_DERIVATION_INVALID');};
function deriveAccountModeOutput({original_request,original_scope,original_output,original_failure,request,scope}={}){
  if(original_request?.instruction_version!=='BOARD_CLARITY_V1'||request?.instruction_version!=='ACCOUNT_CLARITY_V1'
    ||original_failure?.request_id!==original_request.request_id||original_failure.error!=='COMBINED_ACCOUNT_SUMMARY_BOARD_ONLY_EDIT_REQUIRED'
    ||!equal(original_scope?.event_ids,scope?.event_ids))fail();
  const invariant=({request_id,instruction_version,instructions,...rest})=>rest;
  if(!equal(invariant(original_request),invariant(request)))fail();
  let refusal;
  try{api.validateCombinedReadingAccountSummaryScopeOutput(original_output,original_request,original_scope);}catch(error){refusal=error.message;}
  if(refusal!=='COMBINED_ACCOUNT_SUMMARY_BOARD_ONLY_EDIT_REQUIRED')fail();
  const output={...structuredClone(original_output),request_id:request.request_id,scope_id:scope.scope_id};
  const validation=api.validateCombinedReadingAccountSummaryScopeOutput(output,request,scope);
  const body={schema:'combined-summary-account-mode-derivation/1',original_request_id:original_request.request_id,
    request_id:request.request_id,original_request_sha256:hash(original_request),request_sha256:hash(request),
    original_scope_sha256:hash(original_scope),scope_sha256:hash(scope),original_output_sha256:hash(original_output),
    output_sha256:hash(output),original_failure_sha256:hash(original_failure),original_refusal:refusal,
    changed_fields:['/request_id','/scope_id'],new_provider_calls:0,original_request_complied:false,
    fact_acceptance:false,human_review_state:'NOT_REVIEWED',source_review_required:true};
  return {output,validation,receipt:{...body,derivation_id:contentId('combined-summary-account-mode-derivation',body)}};
}
module.exports={deriveAccountModeOutput};
