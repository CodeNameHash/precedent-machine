'use strict';
const {contentId}=require('./phase0-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');
const {reviseSectionContextSupportRequest}=require('./phase1a-context-support-prompt');

const TEXT="Use only current text and supplied prior context, never future text. Propose atomic facts with exact current quotations. If any field detail relies on prior text, cite eligible PRIOR_CONTEXT spans; otherwise use CURRENT_EVIDENCE. CONTEXT_ONLY cannot support fields. Separate report time from underlying event time. SOURCE_ANCHOR must exactly copy the target candidate's full quotation, not a substring. Missing support or targets must remain uncertain with unresolved references. Retain supported facts. Do not accept legal meaning.";

function reviseSectionFieldSupportRequest(parent, { measurementOnly = false } = {}) {
  if(typeof measurementOnly!=='boolean')throw Error('FIELD_SUPPORT_MEASUREMENT_OPTION_INVALID');
  const previous=reviseSectionContextSupportRequest(parent);
  const prompt={template_id:parent.prompt_template.template_id,version:'1.2.0',text:TEXT};
  const request=structuredClone(parent);
  request.prompt_template={...prompt,digest:contentId('prompt-template',prompt)};
  request.request_digest=modelRequestDigest(request);
  const limit=parent.extraction_profile?.limits?.max_extraction_request_bytes;
  if(!Number.isSafeInteger(limit)||limit<=0||(!measurementOnly&&Buffer.byteLength(JSON.stringify(request))>limit))
    throw Error('FIELD_SUPPORT_REQUEST_LIMIT_EXCEEDED');
  const receipt={schema:'storylines-field-support-prompt-revision/1.0.0',
    parent_request_digest:parent.request_digest,request_digest:request.request_digest,
    parent_prompt_digest:parent.prompt_template.digest,
    prior_development_prompt_digest:previous.request.prompt_template.digest,prompt_digest:request.prompt_template.digest,
    changed_fields:['prompt_template','request_digest'],source_and_context:'UNCHANGED',
    extraction_profile:'UNCHANGED',output_contract:'UNCHANGED',default_prompt:'UNCHANGED',
    request_bytes:Buffer.byteLength(JSON.stringify(request)),request_limit_bytes:limit,
    provider_calls:0,model_repair_proved:false,human_acceptance:false};
  return {request,receipt:{...receipt,receipt_id:contentId('field-support-prompt-revision',receipt)}};
}
module.exports={reviseSectionFieldSupportRequest};
