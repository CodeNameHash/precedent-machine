'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createHash } = require('node:crypto');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const runner = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { renderCandidateSourceAuditPrompt: render } = require('../lib/storylines/candidate-source-audit-prompt');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const profile = audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE;
const sha = text => createHash('sha256').update(text).digest('hex');
const basic = (selected, prompt) => ({ request: { purpose: 'candidate-source-audit',
  contract_version: selected.contract_version, source_audit_profile: selected, prompt, candidates: [], source_units: [] },
  output_contract_version: 'synthetic', output_contract: {}, source_audit_mode: 'PHASE2_CONCEPT_FIT',
  field_support_json_pointers: {}, target_value_schemas: {}, target_concept_semantics: {}, value_schema_guidance: 'Synthetic.' });

test('existing 2.1 and 2.6 prompt bytes remain pinned; 2.7 adds only explicit prose guidance', () => {
  for (const [selected, expected] of [
    [audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, '1d6059cb516261b12563a934fe3f25f39836ac692ab784f606720f378ae7691c'],
    [audit.PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE, '483cfa2a62c6239971364171037d417cd867c77cdf18463bbfead639fef33532']
  ]) assert.equal(sha(render(basic(selected, runner.SOURCE_AUDIT_PROMPT))), expected);
  const input = basic(profile, audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT);
  const before = JSON.stringify(input);
  const prompt = render(input);
  assert(prompt.startsWith(audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT.instruction + '\n'));
  assert(prompt.includes('mark the whole field UNSUPPORTED'));
  assert(prompt.includes('Preserve uncertainty, qualifications, non-disclosure and incompleteness when the source itself states them'));
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(profile.limits, audit.PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE.limits);
  assert.equal(profile.selector_version, audit.PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE.selector_version);
});

test('mixed, missing or edited profile/prompt pairs refuse', () => {
  for (const input of [
    basic(profile, runner.SOURCE_AUDIT_PROMPT),
    basic(audit.PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE, audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT),
    basic(profile, { ...audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT, instruction: 'changed' }),
    basic({ ...profile, limits: { ...profile.limits, max_candidates_per_batch: 7 } }, audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT),
    basic(profile, undefined),
    { ...basic(profile, audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT), source_audit_mode: 'DIRECT_REFERENCES' }
  ]) assert.throws(() => render(input), /SOURCE_AUDIT_PROSE_SUPPORT_PROMPT_PAIR_INVALID/);
});

test('prose guidance preserves source-stated uncertainty and mixed text without automatic sanitisation', () => {
  for (const text of [
    'The Board said that discussions might not produce a transaction.',
    'The Company held an interest, but the supplied description is cut off.'
  ]) {
    const input = basic(profile, audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT);
    input.request.candidates = [{ value: { description: text } }];
    input.request.source_units = [{ text: 'The Board said that discussions might not produce a transaction.' }];
    const prompt = render(input);
    assert.deepEqual(JSON.parse(prompt.split('REQUEST_JSON:')[1]), input.request);
    assert(prompt.includes('Do not delete words by pattern'));
  }
});

async function fixture() {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const source = createOrderedSectionFixture({ paragraphCount: 7 });
  const extraction = createModelProvider({ provider: 'synthetic', model: 'no-call', complete: async request => ({
    candidates: [{ concept_id: 'contact.event', quotation: request.source_unit.text, value: {
      contact_date: null, relative_time: null, actors: ['Company'], contact_form: null,
      subject: request.source_unit.text, conditions: [], related_event_references: [] },
    field_evidence: Object.fromEntries(['contact_date', 'relative_time', 'actors', 'contact_form',
      'subject', 'conditions', 'related_event_references'].map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['contact.event'] }
  }) });
  const engine = require('../lib/storylines/phase1a-analysis').createPhase1AAnalysis({
    sourceCore: createOrderedSectionSourceCore(source), extractionProfile: PHASE2_PROCESS_PROFILE, provider: extraction });
  const started = await engine.startStorylineAnalysis({ transaction_id: source.transactionId,
    admission_set_id: source.admissionSetId, extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    idempotency_key: 'prose-support-synthetic-extraction', ordered_section: source.orderedSection });
  await engine.resumeStorylineAnalysis(started.analysis_run_id);
  const run = engine.store.getRun(started.analysis_run_id);
  const snapshot = engine.store.getSnapshot(run.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, 7);
  return { analysis_snapshot: snapshot, original_model_records: engine.store.listModelRuns(run.analysis_run_id)
    .filter(row => row.status === 'COMPLETED' && row.purpose === 'source-unit-extraction'), profile };
}

test('2.7 synthetic run pauses, resumes and cold reopens; native renderer matches full runner sizing', async () => {
  const input = await fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-prose-profile-')));
  const store = () => createFileCandidateSourceAuditStore({ directory });
  const requests = [];
  const provider = createModelProvider({ provider: 'synthetic', model: 'no-call', parameters: {
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => {
    requests.push(request);
    return { audit_batch_id: request.audit_batch_id, target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(json_pointer => ({
          json_pointer, origin: 'UNSUPPORTED', citations: [] })),
        source_findings: [], concept_fit: { state: 'UNCERTAIN', reason: 'Synthetic findings, not a semantic evaluation.',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] };
  } });
  const args = { ...input, provider, idempotency_key: 'prose-support-synthetic-audit' };
  const paused = await runner.runCandidateSourceAudit({ ...args, store: store(), max_model_calls: 1 });
  assert.equal(paused.status, 'partial', JSON.stringify(paused));
  const bytes = fs.readFileSync(path.join(directory, 'candidate-source-audit.json'));
  await assert.rejects(runner.runCandidateSourceAudit({ ...args, store: store(), original_model_records: undefined }),
    /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'candidate-source-audit.json')), bytes);
  const result = await runner.runCandidateSourceAudit({ ...args, store: store() });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(provider.callCount, 2);
  assert.equal(result.audit.coverage.field_support_state, 'PARTIAL');
  assert.deepEqual(runner.readCandidateSourceAuditResult({ ...args, store: store() }).audit, result.audit);
  const altered = structuredClone(input.original_model_records);
  altered[0].response_digest = 'changed';
  assert.throws(() => runner.readCandidateSourceAuditResult({ ...args, store: store(), original_model_records: altered }),
    /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
  const batches = audit.planCandidateSourceAuditBatches({ ...input,
    target_candidate_ids: input.analysis_snapshot.candidates.map(row => row.candidate_id),
    rendered_prompt_byte_count: batch => runner.candidateSourceAuditRenderedPromptByteCount({ ...input, batch }) });
  let captured;
  const native = require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
    journal: null, transport: async call => { captured = call.stdin; throw new Error('SYNTHETIC_CAPTURE_ONLY'); } });
  await assert.rejects(native.complete(requests[0]), /SYNTHETIC_CAPTURE_ONLY/);
  assert.equal(captured, render({ request: requests[0],
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT,
    source_audit_mode: 'PHASE2_CONCEPT_FIT',
    field_support_json_pointers: format.fieldSupportPointerGuidance(requests[0].candidates),
    target_value_schemas: format.targetValueSchemaGuidance(requests[0].candidates, PHASE2_PROCESS_PROFILE),
    target_concept_semantics: format.targetConceptSemanticsGuidance(requests[0].candidates, PHASE2_PROCESS_PROFILE),
    value_schema_guidance: runner.sourceAuditValueGuidanceForProcessProfile(PHASE2_PROCESS_PROFILE) }));
  assert.equal(Buffer.byteLength(captured), runner.candidateSourceAuditRenderedPromptByteCount({ ...input, batch: batches[0] }));
  assert(captured.startsWith(audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT.instruction + '\n'));
  assert.deepEqual(JSON.parse(captured.split('REQUEST_JSON:')[1]), requests[0]);
  const mixed = { ...requests[0], prompt: runner.SOURCE_AUDIT_PROMPT };
  const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
  mixed.request_digest = modelRequestDigest(mixed);
  captured = undefined;
  await assert.rejects(native.complete(mixed), /SOURCE_AUDIT_PROSE_SUPPORT_PROMPT_PAIR_INVALID/);
  assert.equal(captured, undefined);
  fs.rmSync(directory, { recursive: true });
});
