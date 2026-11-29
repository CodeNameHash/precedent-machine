'use strict';
const {contentId}=require('./phase0-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');

const LEGACY_DIGEST='prompt-template:cc4ff7d601e5e69e1b5e5e5f99e5fe52c6747581dc394550efbef4ff403396b1';
const SUPPORT_RULE='CONTEXT_ONLY evidence cannot support field_evidence. Do not relabel unsupported prior facts as CURRENT_EVIDENCE. Use other exact supplied evidence or retain uncertainty and an unresolved reference; do not drop supported facts.';

function reviseSectionContextSupportRequest(parent) {
  if(!parent||parent.request_digest!==modelRequestDigest(parent))throw Error('CONTEXT_SUPPORT_REQUEST_BINDING_INVALID');
  const {digest,...prompt}=parent.prompt_template||{};
  if(digest!==contentId('prompt-template',prompt))throw Error('CONTEXT_SUPPORT_PROMPT_BINDING_INVALID');
  if(parent.purpose!=='source-unit-extraction'||prompt.template_id!=='storylines-ordered-section-source-unit'
    ||prompt.version!=='1.0.0'||digest!==LEGACY_DIGEST)throw Error('CONTEXT_SUPPORT_LEGACY_SECTION_PROMPT_REQUIRED');
  const revisedPrompt={...prompt,version:'1.1.0',text:prompt.text+' '+SUPPORT_RULE};
  const request=structuredClone(parent);
  request.prompt_template={...revisedPrompt,digest:contentId('prompt-template',revisedPrompt)};
  request.request_digest=modelRequestDigest(request);
  const receipt={schema:'storylines-context-support-prompt-revision/1.0.0',
    parent_request_digest:parent.request_digest,request_digest:request.request_digest,
    parent_prompt_digest:digest,prompt_digest:request.prompt_template.digest,
    changed_fields:['prompt_template','request_digest'],source_and_context:'UNCHANGED',
    extraction_profile:'UNCHANGED',output_contract:'UNCHANGED',provider_calls:0,human_acceptance:false};
  return {request,receipt:{...receipt,receipt_id:contentId('context-support-prompt-revision',receipt)}};
}
module.exports={reviseSectionContextSupportRequest};
