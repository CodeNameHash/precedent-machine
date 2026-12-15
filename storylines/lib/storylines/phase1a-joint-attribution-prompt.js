'use strict';
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const PARENT_DIGEST = 'prompt-template:72d0288efa3389209244c4ddbe39b8a69225847fef507fc57b75e97665376b4a';
const VERSION = '1.5.0';
const RULES = 'For adviser.advice, joint_attributors lists only the OTHER source-attributed speakers, never the adviser named in adviser. Example: if advisers A and B jointly provided an update, a record with adviser A must list joint_attributors [B], never [A, B]. Exclude representatives of adviser A only when the supplied source establishes that they represent A. Retain every other source-attributed professional adviser or management speaker. Do not infer aliases or representation from similar names; if identity is ambiguous, preserve that uncertainty and report the unresolved attribution rather than guessing. One jointly stated activity must not become duplicate individual-adviser activities merely because several advisers participated. Represent the joint activity while retaining all source-attributed participants. Preserve separately stated analyses, advice or opinions as distinct facts when the source distinguishes them; do not merge them merely because speakers, dates or quotations overlap. These instructions do not establish source support or acceptance.';
function reviseSectionJointAttributionRequest(parent, { measurementOnly = false } = {}) {
  if (typeof measurementOnly !== 'boolean') throw Error('JOINT_ATTRIBUTION_MEASUREMENT_OPTION_INVALID');
  if (!parent || parent.request_digest !== modelRequestDigest(parent)) throw Error('JOINT_ATTRIBUTION_REQUEST_BINDING_INVALID');
  const { digest, ...prompt } = parent.prompt_template || {};
  if (digest !== contentId('prompt-template', prompt)) throw Error('JOINT_ATTRIBUTION_PROMPT_BINDING_INVALID');
  if (parent.purpose !== 'source-unit-extraction' || prompt.template_id !== 'storylines-ordered-section-source-unit'
    || prompt.version !== '1.4.0' || digest !== PARENT_DIGEST) throw Error('JOINT_ATTRIBUTION_PARENT_REQUIRED');
  const revised = { ...prompt, version: VERSION, text: prompt.text + ' ' + RULES };
  const request = structuredClone(parent);
  request.prompt_template = { ...revised, digest: contentId('prompt-template', revised) };
  request.request_digest = modelRequestDigest(request);
  const limit = parent.extraction_profile?.limits?.max_extraction_request_bytes;
  const bytes = Buffer.byteLength(JSON.stringify(request));
  if (!Number.isSafeInteger(limit) || limit <= 0 || (!measurementOnly && bytes > limit))
    throw Error('JOINT_ATTRIBUTION_REQUEST_LIMIT_EXCEEDED');
  const body = { schema: 'storylines-joint-attribution-prompt-revision/1.0.0',
    parent_request_digest: parent.request_digest, request_digest: request.request_digest,
    parent_prompt_digest: digest, prompt_digest: request.prompt_template.digest,
    changed_fields: ['prompt_template', 'request_digest'], source_and_context: 'UNCHANGED',
    extraction_profile: 'UNCHANGED', output_contract: 'UNCHANGED', default_prompt: 'UNCHANGED',
    request_bytes: bytes, request_limit_bytes: limit, provider_calls: 0, model_repair_proved: false, human_acceptance: false };
  return { request, receipt: { ...body, receipt_id: contentId('joint-attribution-prompt-revision', body) } };
}
module.exports = { VERSION, reviseSectionJointAttributionRequest };
