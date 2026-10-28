'use strict';
const {contentId}=require('./phase0-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');

const PARENT_DIGEST='prompt-template:dbe5ab92c850f3c08a419643706663096a89dee47679fb9a3d2e4d2d13e3c8f6';
const CURRENCY_RULE="Preserve literal currency notation in every currency field, including calculation inputs and results: keep '$' as '$'. Do not infer USD from '$'; use USD only when the supplied source explicitly identifies U.S. dollars. Apply the same source precision to other currency symbols. This does not change missing-support, uncertainty or unresolved-reference rules for any field.";

function reviseSectionCurrencySupportRequest(parent, { measurementOnly = false } = {}) {
  if(typeof measurementOnly!=='boolean')throw Error('CURRENCY_SUPPORT_MEASUREMENT_OPTION_INVALID');
  if(!parent||parent.request_digest!==modelRequestDigest(parent))throw Error('CURRENCY_SUPPORT_REQUEST_BINDING_INVALID');
  const {digest,...prompt}=parent.prompt_template||{};
  if(digest!==contentId('prompt-template',prompt))throw Error('CURRENCY_SUPPORT_PROMPT_BINDING_INVALID');
  if(parent.purpose!=='source-unit-extraction'||prompt.template_id!=='storylines-ordered-section-source-unit'
    ||prompt.version!=='1.2.0'||digest!==PARENT_DIGEST)throw Error('CURRENCY_SUPPORT_FIELD_SUPPORT_PARENT_REQUIRED');
  const revisedPrompt={...prompt,version:'1.3.0',text:prompt.text+' '+CURRENCY_RULE};
  const request=structuredClone(parent);
  request.prompt_template={...revisedPrompt,digest:contentId('prompt-template',revisedPrompt)};
  request.request_digest=modelRequestDigest(request);
  const limit=parent.extraction_profile?.limits?.max_extraction_request_bytes;
  const bytes=Buffer.byteLength(JSON.stringify(request));
  if(!Number.isSafeInteger(limit)||limit<=0||(!measurementOnly&&bytes>limit))throw Error('CURRENCY_SUPPORT_REQUEST_LIMIT_EXCEEDED');
  const receipt={schema:'storylines-currency-support-prompt-revision/1.0.0',
    parent_request_digest:parent.request_digest,request_digest:request.request_digest,
    parent_prompt_digest:digest,prompt_digest:request.prompt_template.digest,
    changed_fields:['prompt_template','request_digest'],source_and_context:'UNCHANGED',
    extraction_profile:'UNCHANGED',output_contract:'UNCHANGED',default_prompt:'UNCHANGED',
    request_bytes:bytes,request_limit_bytes:limit,provider_calls:0,model_repair_proved:false,human_acceptance:false};
  return {request,receipt:{...receipt,receipt_id:contentId('currency-support-prompt-revision',receipt)}};
}
module.exports={reviseSectionCurrencySupportRequest};
