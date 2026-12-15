'use strict';
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const PARENT_DIGEST = 'prompt-template:06923b31a9860afd26e398f1e865cf97bc425077baa78f860b2046fe68fad68f';
const RULES = 'When the source explicitly links a reported price, consideration or premium result to a uniquely identified proposal, preserve that relationship in related_event_references. For a proposal returned in this same response, use SOURCE_ANCHOR with the target proposal candidate\'s exact full quotation. For a supplied prior candidate, use its checked candidate and evidence identifiers. Do not infer a relationship merely because facts occur in the same passage or have matching numbers, dates or parties. If the source relationship is ambiguous or the target is unavailable, retain the supported result and report the unresolved reference, without inventing a link. When bidder or other party attribution depends on an earlier speaker-role passage, mark that field PRIOR_CONTEXT and cite the exact eligible earlier evidence_span_id, even if the party name also appears elsewhere in the current passage. A current mention alone does not prove which party the speaker represents. If no supplied evidence establishes that role, keep the attribution unknown and unresolved. These instructions do not establish semantic support or acceptance.';

function reviseSectionRelationshipSupportRequest(parent, { measurementOnly = false } = {}) {
  if (typeof measurementOnly !== 'boolean') throw Error('RELATIONSHIP_SUPPORT_MEASUREMENT_OPTION_INVALID');
  if (!parent || parent.request_digest !== modelRequestDigest(parent)) throw Error('RELATIONSHIP_SUPPORT_REQUEST_BINDING_INVALID');
  const { digest, ...prompt } = parent.prompt_template || {};
  if (digest !== contentId('prompt-template', prompt)) throw Error('RELATIONSHIP_SUPPORT_PROMPT_BINDING_INVALID');
  if (parent.purpose !== 'source-unit-extraction' || prompt.template_id !== 'storylines-ordered-section-source-unit'
    || prompt.version !== '1.3.0' || digest !== PARENT_DIGEST) throw Error('RELATIONSHIP_SUPPORT_PARENT_REQUIRED');
  const revised = { ...prompt, version: '1.4.0', text: prompt.text + ' ' + RULES };
  const request = structuredClone(parent);
  request.prompt_template = { ...revised, digest: contentId('prompt-template', revised) };
  request.request_digest = modelRequestDigest(request);
  const limit = parent.extraction_profile?.limits?.max_extraction_request_bytes;
  const bytes = Buffer.byteLength(JSON.stringify(request));
  if (!Number.isSafeInteger(limit) || limit <= 0 || (!measurementOnly && bytes > limit)) {
    throw Error('RELATIONSHIP_SUPPORT_REQUEST_LIMIT_EXCEEDED');
  }
  const receipt = { schema: 'storylines-relationship-support-prompt-revision/1.0.0',
    parent_request_digest: parent.request_digest, request_digest: request.request_digest,
    parent_prompt_digest: digest, prompt_digest: request.prompt_template.digest,
    changed_fields: ['prompt_template', 'request_digest'], source_and_context: 'UNCHANGED',
    extraction_profile: 'UNCHANGED', output_contract: 'UNCHANGED', default_prompt: 'UNCHANGED',
    request_bytes: bytes, request_limit_bytes: limit, provider_calls: 0, model_repair_proved: false, human_acceptance: false };
  return { request, receipt: { ...receipt, receipt_id: contentId('relationship-support-prompt-revision', receipt) } };
}
module.exports = { reviseSectionRelationshipSupportRequest };
