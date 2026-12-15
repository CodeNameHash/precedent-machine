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
  const texts = [text, 'The Board considered the offer.', 'The parties continued discussions.'];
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
  let batchCalls = 0;
  const continuationProvider = createModelProvider({ provider: 'SYNTHETIC_OFFLINE', model: 'continuation',
    complete: async request => {
      if (pauseEvery !== null && batchCalls >= pauseEvery) throw Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
      batchCalls++;
      calls.push(structuredClone(request));
      if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
      assert(request.sequence_index >= 1);
      return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const controller = await createCapacityRecoveryController({ originalRun, originalModelRuns, sourceCore,
    boundary: 1, continuationProvider });
  const store = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore, store, provider: controller.provider, extractionProfile: profile });
  const next = await analysis.startStorylineAnalysis(controller.startInput);
  let result = await analysis.resumeStorylineAnalysis(next.analysis_run_id), pauses = 0;
  while (result.status !== 'ready' && pauseEvery !== null && pauses < 10) {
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
    preparationReceipt: controller.preparation, calls, pauses };
}

test('capacity verifier rebuilds exact prefix, continuation and held proof without transport', async () => {
  const input = await fixture(), before = JSON.stringify(input);
  const result = await verifyCapacityRecovery(input);
  assert.equal(result.receipt.provider_calls, 0);
  assert.equal(result.receipt.source_unit_count, 3);
  assert.equal(result.decisions.length, 2); assert.equal(result.holds.length, 1);
  assert.equal(result.holds[0].independent_of_semantic_audit, true);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(input.calls.filter(request => request.purpose === 'source-unit-extraction')
    .map(request => request.sequence_index), [1, 2]);
});

test('capacity verifier preserves repeated planned pauses across cold batches and refuses changed failed history', async () => {
  const input = await fixture({ pauseEvery: 2 });
  assert(input.pauses >= 2);
  const failures = input.modelRuns.filter(record => record.status === 'FAILED');
  assert.equal(failures.length, input.pauses);
  const checked = await verifyCapacityRecovery(input);
  assert.equal(checked.holds.length, 1); assert.equal(checked.receipt.provider_calls, 0);
  for (const mutate of [
    row => { row.error = 'TRANSPORT_FAILED'; },
    row => { row.request.source_unit = { source_unit_id: 'foreign' }; },
    row => { row.elapsed_ms++; },
    row => { row.attempt++; },
    row => { row.extra = 'unbound'; }
  ]) {
    const changed = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
    changed.sourceCore = input.sourceCore;
    mutate(changed.modelRuns.find(record => record.status === 'FAILED'));
    await assert.rejects(verifyCapacityRecovery(changed));
  }
  const resealed = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
  resealed.sourceCore = input.sourceCore;
  const failure = resealed.modelRuns.find(record => record.status === 'FAILED');
  failure.error = 'TRANSPORT_FAILED';
  failure.model_run_id = contentId('model-run', Object.fromEntries([
    'analysis_run_id', 'purpose', 'request_digest', 'prompt_template_digest', 'extraction_profile_version',
    'source_unit_digest', 'status', 'error', 'attempt'].map(key => [key, failure[key]])));
  await assert.rejects(verifyCapacityRecovery(resealed), /UNEXPECTED_FAILURE/);
});

test('capacity audit requires a live verified token and semantic support cannot release the numeric hold', async () => {
  const input = await fixture();
  const api = require('../lib/storylines/source-capacity-recovery-verification');
  const { context, verification } = await api.prepareCapacityRecoveryProofContext(input);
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
  const reopened = await api.prepareCapacityRecoveryProofContext(input);
  assert.deepEqual(audit.readCandidateSourceAuditResult({ ...args, candidate_proof_context: reopened.context }), ready);
  const changed = { ...context, snapshot: structuredClone(context.snapshot) };
  changed.snapshot.candidates[0].value.extra = 'changed';
  assert.throws(() => api.readCapacityRecoveryProofHolds({ snapshot: changed.snapshot, context: changed }),
    /SNAPSHOT_CHANGED/);
  const mutable = { ...input, snapshot: structuredClone(input.snapshot) };
  const pending = api.prepareCapacityRecoveryProofContext(mutable);
  mutable.snapshot.factual_output = ['changed during verification'];
  const isolated = await pending;
  assert.deepEqual(isolated.context.snapshot, input.snapshot);
  assert.throws(() => api.readCapacityRecoveryProofHolds({ snapshot: mutable.snapshot,
    context: { ...isolated.context, snapshot: mutable.snapshot } }), /SNAPSHOT_CHANGED/);
});

test('capacity verifier refuses changed original, recipe, result, source, inventory and snapshot', async () => {
  const input = await fixture();
  for (const mutate of [
    x => { x.originalModelRuns[0].response.output.candidates[0].value.consideration = '$76'; },
    x => { x.preparationReceipt.boundary++; },
    x => { x.modelRuns[0].response.parameters.recipe.current_prefix_digest = 'forged'; },
    x => { x.run.unit_results[x.run.completed_source_unit_ids[0]].candidates[0].value.result_amount = '99'; },
    x => { x.modelRuns.pop(); },
    x => { x.snapshot.trust_envelope = { acceptance: true }; },
    x => { x.snapshot.factual_output = ['invented accepted fact']; }
  ]) {
    const changed = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
    changed.sourceCore = input.sourceCore; mutate(changed);
    await assert.rejects(verifyCapacityRecovery(changed));
  }
  const forged = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
  forged.sourceCore = input.sourceCore;
  const prefixRecord = forged.modelRuns.find(row => row.request?.sequence_index === 0);
  prefixRecord.response.parameters.recipe.current_prefix_digest = 'resealed-forged-recipe';
  forged.modelRuns[forged.modelRuns.indexOf(prefixRecord)] = engine.createCompletedModelRunRecord(prefixRecord);
  await assert.rejects(verifyCapacityRecovery(forged), /RECONSTRUCTION_FAILED/);
  for (const field of ['source_unit_digest', 'prompt_template_digest', 'extraction_profile_version']) {
    const changed = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
    changed.sourceCore = input.sourceCore;
    changed.modelRuns[0][field] = 'forged-metadata';
    changed.modelRuns[0] = engine.createCompletedModelRunRecord(changed.modelRuns[0]);
    await assert.rejects(verifyCapacityRecovery(changed), /CAPACITY_VERIFICATION_MODEL_(?:SOURCE|PROMPT|PROFILE)/);
  }
  const resealedSnapshot = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
  resealedSnapshot.sourceCore = input.sourceCore;
  resealedSnapshot.snapshot.factual_output = ['invented accepted fact'];
  const { analysis_snapshot_id: ignored, ...body } = resealedSnapshot.snapshot;
  resealedSnapshot.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  resealedSnapshot.run.analysis_snapshot_id = resealedSnapshot.snapshot.analysis_snapshot_id;
  await assert.rejects(verifyCapacityRecovery(resealedSnapshot), /COMPLETE_RUN_CHANGED/);
  const changedSource = { ...input.sourceCore, async getAdmissionSet(id) {
    const admission = await input.sourceCore.getAdmissionSet(id);
    admission.source_units[0].text += ' Changed source.';
    return admission;
  } };
  await assert.rejects(verifyCapacityRecovery({ ...input, sourceCore: changedSource }));
  const changed = structuredClone(Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'sourceCore')));
  changed.sourceCore = input.sourceCore;
  const record = changed.modelRuns.find(row => row.purpose === 'source-unit-extraction' && row.request.sequence_index === 1);
  record.response.provider = 'REPLAY_DERIVED';
  const resealed = engine.createCompletedModelRunRecord(record);
  changed.modelRuns[changed.modelRuns.indexOf(record)] = resealed;
  await assert.rejects(verifyCapacityRecovery(changed), /REPLAY_AFTER_BOUNDARY/);
});
