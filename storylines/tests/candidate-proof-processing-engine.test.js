'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const { createHash } = require('node:crypto');
const engineApi = require('../lib/storylines/phase1a-analysis');
const { REPORTED_OCCURRENCE_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-reported-occurrence-profile');
const option = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const sha = value => createHash('sha256').update(value).digest('hex');
test('two-step diagnostic controls forbid retry, third source, selector drift and legacy activation', () => {
  const { assertDiagnosticControls } = require('../scripts/experiments/run-qts-sequential-profile210.cjs');
  const freeze = { schema: 'qts-sequential-source-diagnostic-freeze/2', candidate_proof_processing: option,
    maximum_calls: 2, retries: 0, sequence_indices: [40, 41] };
  assertDiagnosticControls(freeze, { candidate_proof_processing: option });
  for (const mutate of [x => { x.maximum_calls = 3; }, x => { x.retries = 1; },
    x => { x.sequence_indices.push(42); }, x => { x.candidate_proof_processing.version = 'changed'; },
    x => { x.schema = 'qts-sequential-source-diagnostic-freeze/1'; }]) {
    const changed = structuredClone(freeze); mutate(changed);
    assert.throws(() => assertDiagnosticControls(changed, { candidate_proof_processing: option }));
  }
  assert.throws(() => assertDiagnosticControls(freeze, {}));
});
const sentence = 'Buyer offered $75 per share, representing a 22% premium to closing price and a 20.5% premium to VWAP and included a dividend.';
const first = 'Buyer offered $75 per share, representing a 22% premium to closing price';
function output() {
  const bid = { concept_id: 'bid.proposal', value: { bidder: 'Buyer', target: 'Target', proposal_date: 'May 12, 2021',
    consideration: '$75 per share', source_binding_characterisation: null }, quotation: sentence };
  const premium = invalid => ({ concept_id: 'process.consideration_calculation', quotation: sentence,
    value: { calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
      result_amount: invalid ? '20.5' : '22', result_unit: 'PERCENT', result_currency: null, result_basis: null,
      conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
      related_event_references: [{ kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: sentence }],
      reported_result_text: sentence, reported_result_clause: invalid ? 'a 20.5% premium to VWAP' : first,
      reported_comparison_text: invalid ? 'VWAP' : 'closing price' } });
  const candidates = [bid, premium(false), premium(true)];
  for (const candidate of candidates) candidate.field_evidence = Object.fromEntries(Object.keys(candidate.value)
    .map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
  return { candidates, unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
    concept_ids: ['bid.proposal', 'process.consideration_calculation'] } };
}
function fixture() {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const f = createOrderedSectionFixture(), texts = ['Earlier background.', sentence, 'The Board considered the offer.'];
  f.bytes = Buffer.from(texts.join('\n')); let offset = 0;
  f.source_units = f.source_units.map((unit, i) => { const next = { ...unit, text: texts[i], start_byte: offset,
    end_byte: offset + Buffer.byteLength(texts[i]), text_sha256: sha(texts[i]) }; offset = next.end_byte + 1; return next; });
  f.document.canonical_sha256 = sha(f.bytes); f.document.canonical_byte_derivation.canonical_byte_length = f.bytes.length;
  f.orderedSection.end_byte = f.bytes.length;
  f.orderedSection.structural_segments = f.source_units.slice(0, -1).map(unit => ({ kind: 'separator',
    start_byte: unit.end_byte, end_byte: unit.end_byte + 1, text_sha256: sha('\n') }));
  return { f, sourceCore: createOrderedSectionSourceCore(f) };
}
async function run(selected = true, reconciliation = false, providerIdentity = {}) {
  const { f, sourceCore } = fixture(), requests = [], store = engineApi.createMemoryPhase1AStore();
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({ provider: 'synthetic-offline',
    model: 'proof-processing-test', ...providerIdentity, complete: async request => {
      requests.push(structuredClone(request));
      if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
      return request.sequence_index === 1 ? output() : { candidates: [],
        unresolved_references: reconciliation && request.sequence_index === 0
          ? [{ reference_text: 'Earlier background', quotation: request.source_unit.text }] : [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const engine = engineApi.createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: profile });
  const input = { transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    extraction_profile_id: profile.profile_id, idempotency_key: 'proof-processing-test',
    ordered_section: f.orderedSection, extraction_prompt_version: '1.4.0',
    ...(selected ? { candidate_proof_processing: option } : {}) };
  const started = await engine.startStorylineAnalysis(input), result = await engine.resumeStorylineAnalysis(started.analysis_run_id);
  return { f, sourceCore, store, engine, input, requests, started, result };
}
function replayArgs(record, f) {
  return { request: record.request, response: record.response, model_run_id: record.model_run_id,
    original_candidates: [], source_units: f.source_units, reported_calculation_source: { canonical_bytes: f.bytes,
      expected_source: { document_id: f.document.document_id, source_unit_id: record.request.source_unit.source_unit_id,
        canonical_sha256: sha(f.bytes), selected_background: { start_byte: 0, end_byte: f.bytes.length,
          units: f.source_units.map(({ source_unit_id, start_byte, end_byte, text_sha256 }) => ({ source_unit_id, start_byte, end_byte, text_sha256 })) } } } };
}
test('ordinary proof verification refuses self-consistent replay records without original-response verification', async () => {
  const { verifyCandidateProofProcessing } = require('../lib/storylines/candidate-proof-processing-verification');
  for (const identity of [
    { provider: 'REPLAY_DERIVED', model: 'recorded-source-prefix',
      parameters: { schema: 'source-capacity-recovery/2', original_model_run_id: 'unverified-original', new_model_calls: 0 } },
    { parameters: { schema: 'source-capacity-recovery/2' } },
    { parameters: { schema: 'source-prefix-replay/1' } },
    { parameters: { kind: 'REPLAY_DERIVED' } }
  ]) {
    const x = await run(true, false, identity), saved = x.store.getRun(x.started.analysis_run_id);
    assert.equal(saved.status, 'ready');
    const models = x.store.listModelRuns(saved.analysis_run_id);
    for (const record of models) assert.deepEqual(engineApi.createCompletedModelRunRecord(record), record);
    assert.throws(() => verifyCandidateProofProcessing({ run: saved,
      snapshot: x.store.getSnapshot(x.result.analysis_snapshot_id), modelRuns: models,
      sourceUnits: x.f.source_units, canonicalBytes: x.f.bytes, documents: [x.f.document], sourceGaps: [] }),
    /CANDIDATE_PROOF_REPLAY_VERIFICATION_REQUIRED/);
  }
});
test('saved proof verification replays original requests, raw output and every decision without provider calls', async () => {
  const x = await run(), saved = x.store.getRun(x.started.analysis_run_id);
  const snapshot = x.store.getSnapshot(x.result.analysis_snapshot_id);
  const { verifyCandidateProofProcessing } = require('../lib/storylines/candidate-proof-processing-verification');
  const input = { run: saved, snapshot, modelRuns: x.store.listModelRuns(saved.analysis_run_id),
    sourceUnits: x.f.source_units, canonicalBytes: x.f.bytes, documents: [x.f.document], sourceGaps: [] };
  const checked = verifyCandidateProofProcessing(input);
  assert.equal(checked.decisions.length, 2); assert.equal(checked.holds.length, 1);
  assert.equal(checked.holds[0].state, 'UNRESOLVED');
  assert.deepEqual(verifyCandidateProofProcessing({ ...input, modelRuns: [...input.modelRuns,
    { analysis_run_id: saved.analysis_run_id, status: 'FAILED', purpose: 'source-unit-extraction',
      model_run_id: 'failed-retained-attempt', failure: 'SYNTHETIC_TIMEOUT' }] }), checked);
  for (const mutate of [v => { v.modelRuns = []; },
    v => { v.modelRuns.push(structuredClone(v.modelRuns.find(row => row.purpose === 'source-unit-extraction'))); },
    v => { const extra = structuredClone(v.modelRuns.find(row => row.purpose === 'source-unit-extraction'));
      extra.request.source_unit.source_unit_id = 'unselected-unit'; delete extra.request.request_digest;
      v.modelRuns.push(engineApi.createCompletedModelRunRecord(extra)); },
    v => { v.run.unit_results[x.f.source_units[1].source_unit_id].candidate_proof_decisions.pop(); },
    v => { v.snapshot.candidate_proof_decisions.pop(); },
    v => { v.modelRuns.find(row => row.request?.sequence_index === 2).request.section_context.candidates = []; },
    v => { v.run.unit_results[x.f.source_units[1].source_unit_id].candidates[2].disposition = 'resolved'; }]) {
    const changed = structuredClone(input); changed.canonicalBytes = Buffer.from(x.f.bytes); mutate(changed);
    assert.throws(() => verifyCandidateProofProcessing(changed));
  }
  const resealed = structuredClone(input); resealed.canonicalBytes = Buffer.from(x.f.bytes);
  const old = resealed.modelRuns.find(row => row.request?.sequence_index === 2);
  old.request.section_context.candidates = [];
  delete old.request.request_digest;
  old.request.request_digest = require('../lib/storylines/phase1a-model-provider').modelRequestDigest(old.request);
  const forged = engineApi.createCompletedModelRunRecord(old);
  resealed.modelRuns[resealed.modelRuns.indexOf(old)] = forged;
  resealed.run.unit_results[x.f.source_units[2].source_unit_id].coverage_record.model_run_id = forged.model_run_id;
  const modelProjection = resealed.snapshot.model_runs.find(row => row.model_run_id === old.model_run_id);
  modelProjection.model_run_id = forged.model_run_id; modelProjection.request_digest = forged.request_digest;
  const { analysis_snapshot_id: ignoredSnapshot, ...forgedSnapshotBody } = resealed.snapshot;
  resealed.snapshot.analysis_snapshot_id = require('../lib/storylines/phase0-analysis').contentId('analysis-snapshot', forgedSnapshotBody);
  resealed.run.analysis_snapshot_id = resealed.snapshot.analysis_snapshot_id;
  assert.throws(() => verifyCandidateProofProcessing(resealed), /REQUEST_CONTEXT_CHANGED/);
  for (const mutate of [v => { v.snapshot.candidate_proof_decisions.pop(); },
    v => { v.snapshot.transaction_id = 'foreign-transaction'; },
    v => { v.snapshot.admission_set_id = 'foreign-admission'; },
    v => { v.snapshot.trust_envelope.legal_meaning_state = 'SUPPORTED'; },
    v => { v.snapshot.factual_output = [{ assertion: 'Invented accepted fact' }]; },
    v => { v.snapshot.documents[0].requested_sec_url = 'https://foreign.example'; },
    v => { v.snapshot.unexpected_assertion = 'SUPPORTED'; },
    v => { v.run.context_checkpoints['0'].included_item_count += 1;
      v.snapshot.context_checkpoints = structuredClone(v.run.context_checkpoints); },
    v => { v.snapshot.candidates[2].disposition = 'resolved'; },
    v => { const { revision_id: ignored, ...body } = v.snapshot.revisions[2];
      body.prior_revision_id = ignored; body.disposition = 'resolved'; body.proposed_value = { ...body.proposed_value, result_amount: '21' };
      v.snapshot.revisions.push({ revision_id: require('../lib/storylines/phase0-analysis').contentId('revision', body), ...body }); },
    v => { v.snapshot.revisions[2].disposition = 'resolved'; }]) {
    const changed = structuredClone(input); changed.canonicalBytes = Buffer.from(x.f.bytes); mutate(changed);
    const { analysis_snapshot_id: ignored, ...body } = changed.snapshot;
    changed.snapshot.analysis_snapshot_id = require('../lib/storylines/phase0-analysis').contentId('analysis-snapshot', body);
    changed.run.analysis_snapshot_id = changed.snapshot.analysis_snapshot_id;
    assert.throws(() => verifyCandidateProofProcessing(changed), /CANDIDATE_PROOF_/);
  }
  assert.throws(() => verifyCandidateProofProcessing({ ...input, documents: undefined }), /ADMITTED_DOCUMENTS_REQUIRED/);
  assert.throws(() => verifyCandidateProofProcessing({ ...input, sourceGaps: undefined }), /COMPLETE_SOURCE_REQUIRED/);
  assert.throws(() => verifyCandidateProofProcessing({ ...input, sourceGaps: [{ source_unit_id: 'missing' }] }), /COMPLETE_SOURCE_REQUIRED/);
});
test('proof verification replays a real reconciliation batch and refuses added revisions or changed saved result', async () => {
  const x = await run(true, true), saved = x.store.getRun(x.started.analysis_run_id);
  assert.equal(x.result.status, 'ready', JSON.stringify(saved.failure));
  const snapshot = x.store.getSnapshot(x.result.analysis_snapshot_id);
  const input = { run: saved, snapshot, modelRuns: x.store.listModelRuns(saved.analysis_run_id),
    sourceUnits: x.f.source_units, canonicalBytes: x.f.bytes, documents: [x.f.document], sourceGaps: [] };
  assert.equal(saved.reconciliation_batches.length, 1);
  const verify = require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing;
  assert.equal(verify(input).holds.length, 1);
  const changed = structuredClone(input); changed.canonicalBytes = Buffer.from(x.f.bytes);
  changed.run.reconciliation_results[saved.reconciliation_batches[0].reconciliation_batch_id].clarification_revisions.push({
    candidate_id: snapshot.candidates[2].candidate_id, disposition: 'resolved' });
  assert.throws(() => verify(changed));
  const projectionChanged = structuredClone(input); projectionChanged.canonicalBytes = Buffer.from(x.f.bytes);
  projectionChanged.snapshot.model_runs.find(row => row.purpose === 'section-reconciliation').provider = 'FORGED';
  const { analysis_snapshot_id: oldSnapshot, ...body } = projectionChanged.snapshot;
  projectionChanged.snapshot.analysis_snapshot_id = require('../lib/storylines/phase0-analysis').contentId('analysis-snapshot', body);
  projectionChanged.run.analysis_snapshot_id = projectionChanged.snapshot.analysis_snapshot_id;
  assert.throws(() => verify(projectionChanged), /SNAPSHOT_MODEL_CHANGED/);
});
test('audit and read scope require the original proof context and keep its hold separate', async t => {
  const x = await run(), saved = x.store.getRun(x.started.analysis_run_id);
  const snapshot = x.store.getSnapshot(x.result.analysis_snapshot_id);
  const context = { run: saved, snapshot, modelRuns: x.store.listModelRuns(saved.analysis_run_id),
    sourceUnits: x.f.source_units, canonicalBytes: x.f.bytes, documents: [x.f.document], sourceGaps: [] };
  const auditApi = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const store = require('../lib/storylines/phase1c-candidate-source-audit-store').createMemoryCandidateSourceAuditStore();
  const args = { analysis_snapshot: snapshot, store, idempotency_key: 'proof-hold-audit', max_model_calls: 0,
    profile: require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE,
    provider: { complete() { throw new Error('NO_PROVIDER_CALL'); } } };
  await assert.rejects(auditApi.runCandidateSourceAudit(args), /PROOF_CONTEXT_REQUIRED/);
  await auditApi.runCandidateSourceAudit({ ...args, candidate_proof_context: context });
  const result = auditApi.readCandidateSourceAuditResult({ ...args, candidate_proof_context: context });
  assert.equal(result.candidate_proof_holds.length, 1);
  assert.equal(result.candidate_proof_holds[0].state, 'UNRESOLVED');
  assert.equal(result.candidate_proof_holds[0].independent_of_semantic_audit, true);
  assert.throws(() => auditApi.readCandidateSourceAuditResult(args), /PROOF_CONTEXT_REQUIRED/);
  const createReader = require('../lib/storylines/read-scope').createStorylineReadScopeReader;
  const readerArgs = { analysisStore: x.store, reviewStore: { readByStorylineReleaseId() {} },
    loadCanonicalSource() { return x.f.bytes; } };
  const scope = { analysis_run_id: saved.analysis_run_id };
  const unbound = createReader(readerArgs);
  await assert.rejects(unbound.read(scope), /PROOF_CONTEXT_REQUIRED/);
  const reader = createReader({ ...readerArgs, loadCandidateProofContext: () => context });
  const projection = await reader.read(scope);
  assert.equal(projection.proposals.find(row => row.value.result_amount === '20.5').disposition, 'review_queue');
  const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
  const auditSchema = require('../lib/storylines/phase1c-candidate-source-audit');
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({
    provider: 'offline-test', model: 'synthetic-supported-audit', parameters: {
      output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: auditSchema.candidateSourceAuditValuePointers(candidate.value).map(pointer => ({
          json_pointer: pointer, origin: 'CANDIDATE_QUOTATION', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
        source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'Synthetic adversarial support assertion.',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] }) });
  await auditApi.runCandidateSourceAudit({ ...args, max_model_calls: 10, provider, candidate_proof_context: context });
  const supported = auditApi.readCandidateSourceAuditResult({ ...args, candidate_proof_context: context });
  assert.equal(supported.status, 'ready');
  assert.deepEqual(supported.candidate_proof_holds, result.candidate_proof_holds);
  const diagnostics = require('../lib/storylines/ordinary-draft-diagnostics').projectOrdinaryDraftDiagnostics({
    snapshot, audit: supported.audit, draft: projection, sourceAuditProfile: args.profile,
    assessmentPartition: 'DEVELOPMENT', developmentProfileVersion: '2.10.0',
    roleSourceSelection: { version: 'ordinary-role-source-selection/2',
      selection_id: `role-source-retrieval:${'a'.repeat(64)}`, persistent_source_evidence: null } });
  assert(diagnostics.items.find(row => row.candidate_id === result.candidate_proof_holds[0].candidate_id)
    .reason_codes.includes('ORIGINAL_EXTRACTION_FINDING'));
  const path = require('node:path'), os = require('node:os');
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'proof-audit-recovery-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const journalFactory = require('../lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal;
  const cli = (journal, transport) => require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
    journal, binaryPath: process.execPath, model: 'offline-proof-recovery', reasoningEffort: 'medium', transport,
    nativeFinalReader: async (_file, _max, response) => response.exitCode == null
      ? { state: 'MISSING', text: null } : { state: 'PRESENT', text: JSON.parse(response.stdout.split('\n')[2]).item.text } });
  const recoveryArgs = { ...args, store: require('../lib/storylines/phase1c-candidate-source-audit-store')
    .createMemoryCandidateSourceAuditStore(), idempotency_key: 'proof-timeout-recovery', max_model_calls: 10,
    candidate_proof_context: context };
  const before = structuredClone(context.modelRuns);
  const failed = await auditApi.runCandidateSourceAudit({ ...recoveryArgs,
    provider: cli(journalFactory({ directory }), async () => { throw Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
      transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' } }); }) });
  assert.equal(failed.status, 'failed');
  const attempt = JSON.parse(fs.readFileSync(path.join(directory, fs.readdirSync(directory)[0]), 'utf8'));
  const journal = journalFactory({ directory, retryFailedAttemptId: attempt.attempt_id });
  let auditTransports = 0;
  const recovered = await auditApi.runCandidateSourceAudit({ ...recoveryArgs,
    recovery: { journal, failed_attempt_id: attempt.attempt_id }, provider: cli(journal, async request => {
      auditTransports += 1;
      const actual = JSON.parse(request.stdin.slice(request.stdin.lastIndexOf('REQUEST_JSON:') + 13));
      const response = await provider.complete(actual);
      const lines = [{ type: 'thread.started', thread_id: 'offline-proof-recovery' }, { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(response.output) } },
        { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0,
          cache_write_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } }];
      return { exitCode: 0, exitSignal: null, stderr: '', stdout: lines.map(JSON.stringify).join('\n') };
    }) });
  assert.equal(recovered.status, 'ready'); assert.equal(auditTransports, 1);
  assert.deepEqual(context.modelRuns, before);
  assert.deepEqual(auditApi.readCandidateSourceAuditResult(recoveryArgs).candidate_proof_holds, result.candidate_proof_holds);
});
test('explicit processing retains valid candidates, derives references and delivers next request without granting support', async () => {
  const x = await run(), saved = x.store.getRun(x.started.analysis_run_id);
  assert.equal(x.result.status, 'ready', JSON.stringify(saved.failure));
  const snapshot = x.store.getSnapshot(x.result.analysis_snapshot_id), rows = snapshot.candidates;
  assert.equal(rows.length, 3);
  const held = rows.find(row => row.value.result_amount === '20.5');
  assert.equal(held.disposition, 'review_queue'); assert(!Object.hasOwn(held, 'reported_result_proof'));
  assert.equal(snapshot.candidate_proof_decisions.length, 2);
  const receipt = snapshot.candidate_proof_decisions.find(row => row.decision.failure);
  assert.deepEqual(receipt.raw_proposal, output().candidates[2]);
  assert.notDeepEqual(receipt.normalised_proposal.value.related_event_references, receipt.raw_proposal.value.related_event_references);
  const next = x.requests.find(row => row.purpose === 'source-unit-extraction' && row.sequence_index === 2);
  assert(next.section_context.candidates.some(row => row.candidate_id === rows.find(row => row.concept_id === 'bid.proposal').candidate_id));
  assert(!next.section_context.candidates.some(row => row.candidate_id === held.candidate_id));
  assert(next.section_context.candidates.some(row => row.candidate_id === rows.find(row => row.value.result_amount === '22').candidate_id));
  const record = x.store.listModelRuns(saved.analysis_run_id).find(row => row.request?.sequence_index === 1);
  const args = replayArgs(record, x.f), replay = engineApi.validateRecordedExtractionOutput({ ...args, candidate_proof_processing: option });
  assert.deepEqual(replay, saved.unit_results[x.f.source_units[1].source_unit_id]);
  const hold = require('../lib/storylines/reported-occurrence-candidate-disposition').reportedOccurrenceDispositionHold({
    ...option, candidate: receipt.decision.original_candidate, raw_proposal: receipt.normalised_proposal,
    source_unit: record.request.source_unit, ...args.reported_calculation_source,
    context_packet: record.request.section_context, decision: receipt.decision,
    semantic_audit: { field_support: 'SUPPORTED', concept: 'SUPPORTED' } });
  assert.equal(hold.state, 'UNRESOLVED');
  const malformed = structuredClone(record.response);
  malformed.output.candidates[0].field_evidence.bidder.origin = 'INVENTED';
  assert.throws(() => engineApi.validateRecordedExtractionOutput({ ...args, response: malformed,
    candidate_proof_processing: option }), /FIELD_EVIDENCE_INVALID/);
  const malformedValue = structuredClone(record.response);
  malformedValue.output.candidates[0].value.bidder = { invented: true };
  assert.throws(() => engineApi.validateRecordedExtractionOutput({ ...args, response: malformedValue,
    candidate_proof_processing: option }), /STRUCTURAL_SHAPE/);
  const partitioned = structuredClone(record.response);
  const opinionValue = Object.fromEntries(Object.entries(profile.concepts['adviser.opinion'].value_schema)
    .map(([field, definition]) => [field, ['string_array', 'reference_array', 'money_component_array', 'conversion_input_array']
      .includes(definition.type) ? [] : null]));
  opinionValue.delivery_state = 'EXPRESSLY_NOT_DELIVERED';
  opinionValue.relative_time = 'during negotiations';
  const excluded = { concept_id: 'adviser.opinion', value: opinionValue, quotation: sentence,
    field_evidence: Object.fromEntries(Object.keys(opinionValue).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  partitioned.output.candidates.unshift(excluded);
  const partitionBefore = structuredClone(partitioned);
  const partitionResult = engineApi.validateRecordedExtractionOutput({ ...args, response: partitioned,
    candidate_proof_processing: option });
  assert.equal(partitionResult.candidate_exclusions[0].output_candidate_index, 0);
  const heldReceipt = partitionResult.candidate_proof_decisions.find(row => row.decision.failure);
  assert.equal(heldReceipt.output_candidate_index, 3);
  assert.deepEqual(heldReceipt.raw_proposal, partitionBefore.output.candidates[3]);
  assert.deepEqual(partitioned, partitionBefore);
  assert.throws(() => engineApi.validateRecordedExtractionOutput(args), /NEXT_CLAUSE/);
  const control = structuredClone(record.response); control.output.candidates.pop();
  const strict = engineApi.validateRecordedExtractionOutput({ ...args, response: control });
  for (const candidate of strict.candidates) assert.deepEqual(replay.candidates.find(row => row.candidate_id === candidate.candidate_id), candidate);
});
test('selector binds run identity and idempotency, cold replay and tampering', async () => {
  const x = await run(), legacy = await run(false);
  assert.equal(legacy.result.status, 'partial');
  assert.match(legacy.store.getRun(legacy.started.analysis_run_id).failure.message, /NEXT_CLAUSE/);
  assert.notEqual(x.started.analysis_run_id, legacy.started.analysis_run_id);
  const { candidate_proof_processing, ...without } = x.input;
  await assert.rejects(x.engine.startStorylineAnalysis(without), /IDEMPOTENCY_KEY_CONFLICT/);
  for (const changed of [{ ...option, mode: 'PRODUCTION' }, { ...option, version: 'unknown' }, null]) {
    await assert.rejects(x.engine.startStorylineAnalysis({ ...x.input, idempotency_key: 'other', candidate_proof_processing: changed }), /PROCESSING_INVALID/);
  }
  await assert.rejects(x.engine.startStorylineAnalysis({ ...x.input, extraction_prompt_version: '1.3.0' }), /PROCESSING_INVALID/);
  const records = x.store.listModelRuns(x.started.analysis_run_id);
  const cold = engineApi.createPhase1AAnalysis({ sourceCore: x.sourceCore, store: x.store, extractionProfile: profile,
    provider: { complete: async () => { throw Error('NO_CALL'); } } });
  assert.equal((await cold.resumeStorylineAnalysis(x.started.analysis_run_id)).analysis_snapshot_id, x.result.analysis_snapshot_id);
  assert.deepEqual(x.store.listModelRuns(x.started.analysis_run_id), records);
  const originalRun = x.store.getRun(x.started.analysis_run_id);
  const startWithout = structuredClone(originalRun.extraction_prompt_start_input); delete startWithout.candidate_proof_processing;
  x.store.updateRun(x.started.analysis_run_id, 'ready', { candidate_proof_processing: undefined, extraction_prompt_start_input: startWithout });
  await assert.rejects(cold.resumeStorylineAnalysis(x.started.analysis_run_id), /EXTRACTION_PROMPT_BINDING_INVALID/);
  x.store.updateRun(x.started.analysis_run_id, 'ready', { candidate_proof_processing: { ...option, version: 'changed' },
    extraction_prompt_start_input: { ...originalRun.extraction_prompt_start_input, candidate_proof_processing: { ...option, version: 'changed' } } });
  await assert.rejects(cold.resumeStorylineAnalysis(x.started.analysis_run_id), /PROCESSING_INVALID/);
  x.store.updateRun(x.started.analysis_run_id, 'ready', { candidate_proof_processing: option,
    extraction_prompt_start_input: originalRun.extraction_prompt_start_input });
  x.store.updateRun(x.started.analysis_run_id, 'ready', { candidate_proof_processing: undefined });
  await assert.rejects(cold.resumeStorylineAnalysis(x.started.analysis_run_id), /PROCESSING_BINDING_INVALID/);
});
const savedDirectory = '.extract-runs/qts-sequential-profile210-prompt14-preparation-20261019-v2';
test('actual retained source40 derives separately without editing failed run or output', { skip: !fs.existsSync(`${savedDirectory}/40-response.json`) }, () => {
  const requestBytes = fs.readFileSync(`${savedDirectory}/40-request.json`), responseBytes = fs.readFileSync(`${savedDirectory}/40-response.json`);
  const request = JSON.parse(requestBytes), response = JSON.parse(responseBytes);
  const bundle = JSON.parse(fs.readFileSync(`${savedDirectory}/source/local-source-bundle.json`));
  const store = engineApi.createFilePhase1AStore({ directory: require('node:path').resolve(`${savedDirectory}/diagnostic-analysis`), readOnly: true });
  const result = JSON.parse(fs.readFileSync(`${savedDirectory}/result.json`));
  const model = store.listModelRuns(result.analysis_run_id).find(row => row.request_digest === request.request_digest && row.status === 'COMPLETED');
  assert(model); assert.deepEqual(model.response, response);
  const args = replayArgs(model, { document: { document_id: bundle.package_document.document_id },
    bytes: fs.readFileSync(`${savedDirectory}/canonical.bin`), source_units: bundle.source_units });
  args.reported_calculation_source.expected_source.selected_background.start_byte = Math.min(...bundle.source_units.map(unit => unit.start_byte));
  args.reported_calculation_source.expected_source.selected_background.end_byte = Math.max(...bundle.source_units.map(unit => unit.end_byte));
  assert.throws(() => engineApi.validateRecordedExtractionOutput(args), /NEXT_CLAUSE/);
  const derived = engineApi.validateRecordedExtractionOutput({ ...args, candidate_proof_processing: option });
  assert.equal(derived.candidates.length, 5);
  assert.equal(derived.candidates.find(row => row.value.result_amount === '20.5').disposition, 'review_queue');
  assert(derived.candidates.find(row => row.value.result_amount === '22').reported_result_proof);
  assert.deepEqual(fs.readFileSync(`${savedDirectory}/40-request.json`), requestBytes);
  assert.deepEqual(fs.readFileSync(`${savedDirectory}/40-response.json`), responseBytes);
});
