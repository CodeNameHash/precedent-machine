'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const profile = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
const oldText = "Use only current text and supplied prior context, never future text. Propose atomic facts with exact current quotations. If any field detail relies on prior text, cite eligible PRIOR_CONTEXT spans; otherwise use CURRENT_EVIDENCE. CONTEXT_ONLY cannot support fields. Separate report time from underlying event time. SOURCE_ANCHOR must exactly copy the target candidate's full quotation, not a substring. Missing support or targets must remain uncertain with unresolved references. Retain supported facts. Do not accept legal meaning. Preserve literal currency notation in every currency field, including calculation inputs and results: keep '$' as '$'. Do not infer USD from '$'; use USD only when the supplied source explicitly identifies U.S. dollars. Apply the same source precision to other currency symbols. This does not change missing-support, uncertainty or unresolved-reference rules for any field.";
function parent() {
  const prompt = { template_id: 'storylines-ordered-section-source-unit', version: '1.3.0', text: oldText };
  const request = { purpose: 'source-unit-extraction', extraction_profile: profile,
    source_unit: { text: 'Buyer made a proposal.' }, section_context: { candidates: [] },
    prompt_template: { ...prompt, digest: contentId('prompt-template', prompt) } };
  request.request_digest = modelRequestDigest(request);
  return request;
}
test('1.4 adds general source-grounded relationship and role-origin instructions without rewriting1.3', () => {
  const { reviseSectionRelationshipSupportRequest: revise } = require('../lib/storylines/phase1a-relationship-support-prompt');
  const input = parent(), before = structuredClone(input), { request, receipt } = revise(input);
  assert.equal(input.prompt_template.digest, 'prompt-template:06923b31a9860afd26e398f1e865cf97bc425077baa78f860b2046fe68fad68f');
  assert.deepEqual(input, before);
  assert.deepEqual({ ...request, prompt_template: input.prompt_template, request_digest: input.request_digest }, input);
  assert.equal(request.prompt_template.version, '1.4.0');
  assert(request.prompt_template.text.startsWith(oldText + ' '));
  for (const text of ['explicitly links', 'full quotation', 'same passage', 'earlier speaker-role passage',
    'PRIOR_CONTEXT', 'party name also appears']) assert(request.prompt_template.text.includes(text));
  assert(!/Blackstone|QTS|Tiffany|Belloni|19%|75\.00/.test(request.prompt_template.text));
  assert.equal(request.request_digest, modelRequestDigest(request));
  assert.equal(receipt.provider_calls, 0); assert.equal(receipt.human_acceptance, false);
  assert.deepEqual(revise(input), { request, receipt });
});
test('1.4 refuses changed parent, stale bytes, unsupported options and oversize request', () => {
  const { reviseSectionRelationshipSupportRequest: revise } = require('../lib/storylines/phase1a-relationship-support-prompt');
  const stale = parent(); stale.source_unit.text += 'changed';
  assert.throws(() => revise(stale), /REQUEST_BINDING_INVALID/);
  const changed = parent(); changed.prompt_template.text += 'changed';
  const { digest, ...body } = changed.prompt_template;
  changed.prompt_template.digest = contentId('prompt-template', body); changed.request_digest = modelRequestDigest(changed);
  assert.throws(() => revise(changed), /PARENT_REQUIRED/);
  assert.throws(() => revise(parent(), { measurementOnly: 'yes' }), /MEASUREMENT_OPTION_INVALID/);
  const small = structuredClone(parent()); small.extraction_profile.limits.max_extraction_request_bytes = 1;
  small.request_digest = modelRequestDigest(small);
  assert.throws(() => revise(small), /REQUEST_LIMIT_EXCEEDED/);
  assert(revise(small, { measurementOnly: true }).receipt.request_bytes > 1);
});
test('ordinary engine explicitly selects1.4 with persistent source evidence and cold replay, leaving1.3 exact', async () => {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  for (const [selectedProfile, version] of [[profile, '1.3.0'], [profile, '1.4.0'],
    [require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE, '1.4.0']]) {
    const f = createOrderedSectionFixture(), sourceCore = createOrderedSectionSourceCore(f), store = createMemoryPhase1AStore();
    const requests = [], provider = createModelProvider({ provider: 'synthetic', model: 'prompt-test', complete: async request => {
      requests.push(structuredClone(request));
      return request.purpose === 'section-reconciliation' ? { resolved_reference_ids: [], clarifications: [], links: [] }
        : { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
    const unit = f.source_units[0], selection = { version: 'storylines-persistent-source-evidence/1.0.0', sources: [{
      transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
      ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, unit[key]])) }] };
    const engine = createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: selectedProfile });
    const start = await engine.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
      extraction_profile_id: selectedProfile.profile_id, idempotency_key: 'prompt-' + version, ordered_section: f.orderedSection,
      extraction_prompt_version: version, persistent_source_evidence: selection });
    const result = await engine.resumeStorylineAnalysis(start.analysis_run_id);
    assert.equal(result.status, 'ready', JSON.stringify(store.getRun(start.analysis_run_id).failure));
    const extraction = requests.filter(request => request.purpose === 'source-unit-extraction');
    assert.equal(extraction.length, f.source_units.length);
    assert(extraction.every(request => request.prompt_template.version === version));
    if (version === '1.3.0') assert(extraction.every(request => request.prompt_template.text === oldText));
    else assert(extraction.every(request => request.prompt_template.text.includes('earlier speaker-role passage')));
    let rendered;
    const native = require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({ transport: async input => {
      rendered = input.stdin; throw Error('OFFLINE_CAPTURE');
    } });
    await assert.rejects(native.complete(extraction[0]), /OFFLINE_CAPTURE/);
    assert(rendered.includes(version === '1.4.0' ? 'earlier speaker-role passage' : "keep '$' as '$'"));
    const records = structuredClone(store.listModelRuns(start.analysis_run_id));
    const cold = createPhase1AAnalysis({ sourceCore, store, extractionProfile: selectedProfile,
      provider: createModelProvider({ provider: 'synthetic', model: 'prompt-test', complete: async () => { throw Error('NO_CALL'); } }) });
    assert.equal((await cold.resumeStorylineAnalysis(start.analysis_run_id)).analysis_snapshot_id, result.analysis_snapshot_id);
    assert.deepEqual(store.listModelRuns(start.analysis_run_id), records);
  }
});
