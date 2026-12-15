'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyCapacityRecovery } = require('../lib/storylines/source-capacity-recovery-verification');
const { createCapacityRecoveryController } = require('../lib/storylines/source-capacity-recovery-controller');
const oldProfile = require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const profile = require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;
const processing = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex');

async function fixture({ pauseEvery = null } = {}) {
  const h = require('./helpers/phase1c-ordered-section-fixture'), f = h.createOrderedSectionFixture();
  const text = 'Buyer offered $75 per share, representing a 22% premium to closing price and a 20.5% premium to VWAP and included a dividend.';
  const texts = [text, 'Morgan Stanley and Jefferies provided regular updates regarding the process to the Company.', 'The parties continued discussions.'];
  f.bytes = Buffer.from(texts.join('\n')); let offset = 0;
  f.source_units = f.source_units.map((unit, index) => {
    const next = { ...unit, text: texts[index], start_byte: offset, end_byte: offset + Buffer.byteLength(texts[index]),
      text_sha256: sha(texts[index]) }; offset = next.end_byte + 1; return next;
  });
  f.document.canonical_sha256 = sha(f.bytes);
  f.document.canonical_byte_derivation.canonical_byte_length = f.bytes.length;
  f.orderedSection.end_byte = f.bytes.length;
  f.orderedSection.structural_segments = f.source_units.slice(0, -1).map(unit => ({
    kind: 'separator', start_byte: unit.end_byte, end_byte: unit.end_byte + 1, text_sha256: sha('\n') }));
  const bid = { concept_id: 'bid.proposal', quotation: text, value: { bidder: 'Buyer', target: 'Target',
    proposal_date: 'May 12, 2021', consideration: '$75 per share', source_binding_characterisation: null } };
  const premium = held => ({ concept_id: 'process.consideration_calculation', quotation: text, value: {
    calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
    result_amount: held ? '20.5' : '22', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [{ kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: text }],
    reported_result_text: text,
    reported_result_clause: held ? 'a 20.5% premium to VWAP' : 'Buyer offered $75 per share, representing a 22% premium to closing price',
    reported_comparison_text: held ? 'VWAP' : 'closing price' } });
  const candidates = [bid, premium(false), premium(true)];
  for (const candidate of candidates) candidate.field_evidence = Object.fromEntries(Object.keys(candidate.value)
    .map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
  const output = { candidates, unresolved_references: Array.from({ length: 28 }, (_, index) => ({
    reference_text: index + ' ' + 'unresolved '.repeat(80), quotation: text })),
  proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal', 'process.consideration_calculation'] } };
  const sourceCore = h.createOrderedSectionSourceCore(f), originalStore = engine.createMemoryPhase1AStore();
  const originalProvider = createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'historical',
    complete: async request => { assert.equal(request.sequence_index, 0); return output; } });
  const originalEngine = engine.createPhase1AAnalysis({ sourceCore, store: originalStore,
    provider: originalProvider, extractionProfile: oldProfile });
  const first = f.source_units[0];
  const start = await originalEngine.startStorylineAnalysis({ transaction_id: f.transactionId,
    admission_set_id: f.admissionSetId, extraction_profile_id: oldProfile.profile_id,
    idempotency_key: 'portable-capacity-history', ordered_section: f.orderedSection,
    extraction_prompt_version: '1.4.0', candidate_proof_processing: processing,
    persistent_source_evidence: { version: 'storylines-persistent-source-evidence/1.0.0', sources: [{
      transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
      ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, first[key]])) }] } });
  await originalEngine.resumeStorylineAnalysis(start.analysis_run_id);
  const originalRun = structuredClone(originalStore.getRun(start.analysis_run_id));
  assert.equal(originalRun.failure.message, 'PERSISTENT_SOURCE_EVIDENCE_MANDATORY_CONTEXT_BOUND_EXCEEDED');
  assert.equal(originalRun.completed_source_unit_ids.length, 1);
  originalRun.completed_source_unit_ids = []; originalRun.unit_results = {};
  const originalModelRuns = originalStore.listModelRuns(start.analysis_run_id), calls = [];
  let batchCalls = pauseEvery || 0;
  const continuationProvider = createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'continuation',
    complete: async request => {
      if (pauseEvery !== null && batchCalls >= pauseEvery) throw Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
      batchCalls++;
      calls.push(structuredClone(request));
      if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
      assert(request.sequence_index >= 1);
      if (request.sequence_index === 1) {
        const value = { advice_date: null, relative_time: null, adviser: 'Morgan Stanley',
          recipient: 'Company', subject: 'Regular process updates', disclosed_substance: null,
          meeting_reference: null, substance_disclosure: 'ADVICE_REPORTED_ONLY',
          occurrence_scope: 'RECURRING_ACTIVITY', attribution_mode: 'JOINT_ATTRIBUTION',
          joint_attributors: ['Morgan Stanley', 'Jefferies'] };
        return { candidates: [{ concept_id: 'adviser.advice', value, quotation: texts[1],
          field_evidence: Object.fromEntries(Object.keys(value).map(key =>
            [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
          unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['adviser.advice'] } };
      }
      return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const controller = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore,
    boundary: 1, continuationProvider });
  const store = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider: controller.provider, extractionProfile: profile });
  const next = await analysis.startStorylineAnalysis(controller.startInput);
  let result = await analysis.resumeStorylineAnalysis(next.analysis_run_id), pauses = 0;
  while (result.status !== 'ready' && pauseEvery !== null && pauses < 10) {
    if (store.getRun(next.analysis_run_id).failure.message === 'CLARIFIED_PROCESS_VALUE_INVALID:adviser.advice') break;
    assert.equal(store.getRun(next.analysis_run_id).failure.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
    pauses++; batchCalls = 0;
    const coldController = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore,
      boundary: 1, continuationProvider });
    const cold = engine.createPhase1AAnalysis({ sourceCore, store, provider: coldController.provider, extractionProfile: profile });
    result = await cold.resumeStorylineAnalysis(next.analysis_run_id);
  }
  const repairParentRun = structuredClone(store.getRun(next.analysis_run_id));
  const repairParentModelRuns = structuredClone(store.listModelRuns(next.analysis_run_id));
  assert.equal(repairParentRun.failure.message, 'CLARIFIED_PROCESS_VALUE_INVALID:adviser.advice');
  const original = repairParentModelRuns.find(row => row.status === 'COMPLETED' && row.request.sequence_index === 1);
  const repair = require('../lib/storylines/joint-attribution-response-repair');
  const request = repair.prepareJointAttributionRepair({ original_model_run: original, targets: [{
    candidate_index: 0, adviser: 'Morgan Stanley', duplicate_joint_label: 'Morgan Stanley', source_quotation: texts[1] }] });
  const correction = { provider: 'SYNTHETIC_OFFLINE', model: 'repair', parameters: {}, usage: {
    input_tokens: 1, output_tokens: 1, cost_usd: 0 }, output: { request_id: request.request_id,
    decisions: [{ ...request.targets[0], status: 'SAME_ADVISER', explanation: 'The source names the same adviser.' }] } };
  const derived = engine.createCompletedModelRunRecord({ ...original,
    response: repair.applyJointAttributionRepair({ original_model_run: original, request,
      correction_response: correction }).response,
    started_at_ms: original.completed_at_ms + 1, completed_at_ms: original.completed_at_ms + 2 });
  store.putModelRun(derived);
  store.updateRun(next.analysis_run_id, repairParentRun.status, { extraction_response_repairs: [{
    original_model_run_id: original.model_run_id, derived_model_run_id: derived.model_run_id }] });
  result = await analysis.resumeStorylineAnalysis(next.analysis_run_id);
  while (result.status !== 'ready' && pauseEvery !== null && pauses < 20) {
    assert.equal(store.getRun(next.analysis_run_id).failure.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
    pauses++; batchCalls = 0;
    const coldController = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore,
      boundary: 1, continuationProvider });
    const cold = engine.createPhase1AAnalysis({ sourceCore, store, provider: coldController.provider, extractionProfile: profile });
    result = await cold.resumeStorylineAnalysis(next.analysis_run_id);
  }
  const run = store.getRun(next.analysis_run_id);
  assert.equal(run.status, 'ready', JSON.stringify(run.failure));
  return { originalRun, originalModelRuns, sourceCore, boundary: 1, run,
    snapshot: store.getSnapshot(result.analysis_snapshot_id), modelRuns: store.listModelRuns(run.analysis_run_id),
    preparationReceipt: controller.preparation, calls, pauses, repairParentRun, repairParentModelRuns };
}


const { verifyRepairedCapacityRecovery, prepareRepairedCapacityRecoveryProofContext,
  readCapacityRecoveryProofHolds } = require('../lib/storylines/source-capacity-recovery-verification');
test('repaired capacity audit requires a live verified token and semantic support cannot release the numeric hold', async () => {
  const input = await fixture();
  const api = require('../lib/storylines/source-capacity-recovery-verification');
  const { context, verification } = await api.prepareRepairedCapacityRecoveryProofContext(input);
  const audit = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const schema = require('../lib/storylines/phase1c-candidate-source-audit');
  const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
  const args = { analysis_snapshot: input.snapshot,
    store: require('../lib/storylines/phase1c-candidate-source-audit-store').createMemoryCandidateSourceAuditStore(),
    idempotency_key: 'capacity-audit-token', max_model_calls: 0,
    profile: require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE,
    provider: { complete() { throw Error('NO_MODEL_CALL'); } } };
  for (const invalid of [
    { snapshot: input.snapshot, capacity_recovery_verification: verification.receipt },
    JSON.parse(JSON.stringify(context)),
    { ...context, extra: true }
  ]) await assert.rejects(audit.runCandidateSourceAudit({ ...args, candidate_proof_context: invalid }),
    /CAPACITY_PROOF_CONTEXT/);
  await audit.runCandidateSourceAudit({ ...args, candidate_proof_context: context });
  const partial = audit.readCandidateSourceAuditResult({ ...args, candidate_proof_context: context });
  assert.deepEqual(partial.candidate_proof_holds, verification.holds);
  const provider = createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'supported-assertion',
    parameters: { output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: schema.candidateSourceAuditValuePointers(candidate.value).map(pointer => ({
          json_pointer: pointer, origin: 'CANDIDATE_QUOTATION',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
        source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'Synthetic support assertion.',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] }) });
  await audit.runCandidateSourceAudit({ ...args, provider, max_model_calls: 10, candidate_proof_context: context });
  const ready = audit.readCandidateSourceAuditResult({ ...args, candidate_proof_context: context });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.candidate_proof_holds, verification.holds);
  assert.equal(JSON.stringify(ready).includes('VERIFIED_CAPACITY_RECOVERY_PROOF_CONTEXT'), false);
  const reopened = await api.prepareRepairedCapacityRecoveryProofContext(input);
  assert.deepEqual(audit.readCandidateSourceAuditResult({ ...args, candidate_proof_context: reopened.context }), ready);
  const changed = { ...context, snapshot: structuredClone(context.snapshot) };
  changed.snapshot.candidates[0].value.extra = 'changed';
  assert.throws(() => api.readCapacityRecoveryProofHolds({ snapshot: changed.snapshot, context: changed }),
    /SNAPSHOT_CHANGED/);
  const mutable = { ...input, snapshot: structuredClone(input.snapshot) };
  const pending = api.prepareRepairedCapacityRecoveryProofContext(mutable);
  mutable.snapshot.factual_output = ['changed during verification'];
  const isolated = await pending;
  assert.deepEqual(isolated.context.snapshot, input.snapshot);
  assert.throws(() => api.readCapacityRecoveryProofHolds({ snapshot: mutable.snapshot,
    context: { ...isolated.context, snapshot: mutable.snapshot } }), /SNAPSHOT_CHANGED/);
});



test('explicit repaired capacity reconstructs failed parent, selected repair and held premium', async () => {
  const input = await fixture();
  await assert.rejects(verifyCapacityRecovery(input), /INVENTORY_CHANGED/);
  const checked = await verifyRepairedCapacityRecovery(input);
  assert.equal(checked.receipt.schema, 'source-capacity-recovery-verification/3');
  assert.equal(checked.holds.length, 1);
  const continuation = await require('../lib/storylines/source-capacity-repaired-continuation')
    .prepareRepairedCapacityContinuation({ ...input,
      derivedModelRun: input.modelRuns.find(row => row.response?.provider === 'EXTRACTION_REPAIR_DERIVED') });
  assert.equal(continuation.receipt.provider_calls, 0);
  assert.equal(continuation.firstRequest.sequence_index, 2);
  const prepared = await prepareRepairedCapacityRecoveryProofContext(input);
  assert.deepEqual(readCapacityRecoveryProofHolds({ snapshot: input.snapshot, context: prepared.context }), checked.holds);
  assert.throws(() => readCapacityRecoveryProofHolds({ snapshot: input.snapshot,
    context: structuredClone(prepared.context) }), /UNVERIFIED/);
});

test('repaired capacity refuses altered parent, raw response, selection, extra records and snapshot', async () => {
  const input = await fixture();
  const mutations = [
    x => { x.repairParentRun.transaction_id = 'foreign'; },
    x => { x.repairParentModelRuns.pop(); },
    x => { x.run.extraction_response_repairs[0].original_model_run_id = 'foreign'; },
    x => { x.run.extraction_response_repairs = []; },
    x => { x.snapshot.candidates[0].value.bidder = 'invented'; },
    x => { const row = x.modelRuns.find(r => r.response?.provider === 'EXTRACTION_REPAIR_DERIVED');
      row.response.output.candidates[0].value.joint_attributors = []; },
    x => { const row = x.modelRuns.find(r => r.response?.provider === 'EXTRACTION_REPAIR_DERIVED');
      x.modelRuns.push(engine.createCompletedModelRunRecord({ ...row,
        response: { ...row.response, model: 'unselected' } })); },
    x => { const row = x.modelRuns.find(r => r.status === 'COMPLETED' && r.request.sequence_index === 1
        && r.response.provider !== 'EXTRACTION_REPAIR_DERIVED');
      x.modelRuns.push(engine.createCompletedModelRunRecord({ ...row,
        response: { ...row.response, model: 'second-original' } })); }
  ];
  for (const mutate of mutations) {
    const changed = { ...structuredClone(Object.fromEntries(Object.entries(input).filter(([k]) => k !== 'sourceCore'))),
      sourceCore: input.sourceCore };
    mutate(changed);
    await assert.rejects(verifyRepairedCapacityRecovery(changed));
  }
});

test('repaired capacity retains failed planned pauses before and after selected correction', async () => {
  const input = await fixture({ pauseEvery: 1 });
  assert(input.repairParentModelRuns.some(row => row.status === 'FAILED'));
  assert(input.modelRuns.filter(row => row.status === 'FAILED').length >
    input.repairParentModelRuns.filter(row => row.status === 'FAILED').length);
  const checked = await verifyRepairedCapacityRecovery(input);
  assert.equal(checked.holds.length, 1);
  const continuation = await require('../lib/storylines/source-capacity-repaired-continuation')
    .prepareRepairedCapacityContinuation({ ...input,
      derivedModelRun: input.modelRuns.find(row => row.response?.provider === 'EXTRACTION_REPAIR_DERIVED') });
  assert.equal(continuation.firstRequest.sequence_index, 2);
});
