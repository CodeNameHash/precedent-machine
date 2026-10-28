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

const { reviseSectionRelationshipSupportRequest } = require('../lib/storylines/phase1a-relationship-support-prompt');
const { reviseSectionJointAttributionRequest: revise } = require('../lib/storylines/phase1a-joint-attribution-prompt');
test('explicit1.5 preserves exact1.4 source and adds other-speaker and distinct-activity rules', () => {
  const old = reviseSectionRelationshipSupportRequest(parent()).request, before = structuredClone(old);
  assert.equal(old.prompt_template.digest, 'prompt-template:72d0288efa3389209244c4ddbe39b8a69225847fef507fc57b75e97665376b4a');
  const { request, receipt } = revise(old);
  assert.deepEqual(old, before);
  assert.deepEqual({ ...request, prompt_template: old.prompt_template, request_digest: old.request_digest }, old);
  assert.equal(request.prompt_template.version, '1.5.0');
  assert(request.prompt_template.text.startsWith(old.prompt_template.text + ' '));
  for (const phrase of ['joint_attributors [B], never [A, B]', 'supplied source establishes',
    'Do not infer aliases', 'all source-attributed participants', 'separately stated analyses',
    'do not merge them merely', 'unresolved attribution']) assert(request.prompt_template.text.includes(phrase), phrase);
  assert.equal(receipt.default_prompt, 'UNCHANGED'); assert.equal(receipt.provider_calls, 0);
  assert.equal(request.request_digest, modelRequestDigest(request));
  assert.deepEqual(revise(old), { request, receipt });
  assert(!/QTS|Taleo|Morgan Stanley|Jefferies/.test(request.prompt_template.text));
});
test('1.5 refuses changed parent, stale source, unsupported option and overflow without truncation', () => {
  const old = reviseSectionRelationshipSupportRequest(parent()).request;
  const stale = structuredClone(old); stale.source_unit.text += 'changed';
  assert.throws(() => revise(stale), /REQUEST_BINDING_INVALID/);
  const changed = structuredClone(old); changed.prompt_template.text += 'changed';
  const { digest, ...body } = changed.prompt_template;
  changed.prompt_template.digest = contentId('prompt-template', body);
  changed.request_digest = modelRequestDigest(changed);
  assert.throws(() => revise(changed), /PARENT_REQUIRED/);
  assert.throws(() => revise(old, { measurementOnly: 'yes' }), /MEASUREMENT_OPTION_INVALID/);
  const small = structuredClone(old); small.extraction_profile.limits.max_extraction_request_bytes = 1;
  small.request_digest = modelRequestDigest(small);
  assert.throws(() => revise(small), /REQUEST_LIMIT_EXCEEDED/);
  assert(revise(small, { measurementOnly: true }).receipt.request_bytes > 1);
});
test('fresh1.5 engine supports exact roles and proof option, native capture and checked cold replay', async () => {
  const h = require('./helpers/phase1c-ordered-section-fixture');
  const engine = require('../lib/storylines/phase1a-analysis');
  const selectedProfile = require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  for (const version of ['1.4.0', '1.5.0']) {
    const f = h.createOrderedSectionFixture(), sourceCore = h.createOrderedSectionSourceCore(f);
    const store = engine.createMemoryPhase1AStore(), requests = [];
    const provider = createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'joint-prompt',
      complete: async request => {
        requests.push(structuredClone(request));
        return request.purpose === 'section-reconciliation' ? { resolved_reference_ids: [], clarifications: [], links: [] }
          : { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
      } });
    const unit = f.source_units[0];
    const selection = { version: 'storylines-persistent-source-evidence/1.0.0', sources: [{
      transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
      ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, unit[k]]))
    }] };
    const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: selectedProfile });
    const start = await analysis.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
      extraction_profile_id: selectedProfile.profile_id, idempotency_key: 'joint-' + version,
      ordered_section: f.orderedSection, extraction_prompt_version: version, persistent_source_evidence: selection,
      candidate_proof_processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' } });
    const result = await analysis.resumeStorylineAnalysis(start.analysis_run_id);
    assert.equal(result.status, 'ready', JSON.stringify(store.getRun(start.analysis_run_id).failure));
    const extraction = requests.filter(row => row.purpose === 'source-unit-extraction');
    assert.equal(extraction.length, 3); assert(extraction.every(row => row.prompt_template.version === version));
    assert.equal(extraction[0].prompt_template.text.includes('joint_attributors [B]'), version === '1.5.0');
    let rendered;
    const native = require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
      transport: async input => { rendered = input.stdin; throw Error('OFFLINE_CAPTURE'); } });
    await assert.rejects(native.complete(extraction[0]), /OFFLINE_CAPTURE/);
    assert(rendered.includes(version));
    const run = store.getRun(start.analysis_run_id), records = store.listModelRuns(start.analysis_run_id);
    const snapshot = store.getSnapshot(result.analysis_snapshot_id);
    require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing({
      run, snapshot, modelRuns: records, sourceUnits: f.source_units, canonicalBytes: f.bytes,
      documents: [f.document], sourceGaps: [] });
    const cold = engine.createPhase1AAnalysis({ sourceCore, store, extractionProfile: selectedProfile,
      provider: createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'joint-prompt',
        complete: async () => { throw Error('NO_CALL'); } }) });
    assert.equal((await cold.resumeStorylineAnalysis(start.analysis_run_id)).analysis_snapshot_id, result.analysis_snapshot_id);
    assert.deepEqual(store.listModelRuns(start.analysis_run_id), records);
    const forged = structuredClone(run); forged.extraction_prompt_version = version === '1.5.0' ? '1.4.0' : '1.5.0';
    store.updateRun(run.analysis_run_id, run.status, forged);
    await assert.rejects(cold.resumeStorylineAnalysis(run.analysis_run_id), /BINDING_INVALID/);
  }
});
