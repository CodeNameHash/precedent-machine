const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFilePhase1AStore, createMemoryPhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createRecordedReplayProvider } = require('../lib/storylines/phase1a-model-provider');
const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionProvider, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

async function run(fixture, provider, store = createMemoryPhase1AStore()) {
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider, store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: `synthetic-ordered:${provider.model}`, ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, started, result, provider };
}

function rankedContext({ currentText, candidates }) {
  const priorUnit = { source_unit_id: 'context-unit:1', sequence_index: 0,
    text_sha256: sha256(Buffer.from('Prior context', 'utf8')) };
  const currentUnit = { source_unit_id: 'context-unit:2', sequence_index: 1,
    text: currentText, text_sha256: sha256(Buffer.from(currentText, 'utf8')) };
  const manifest = { section_manifest_id: 'context-manifest:test', units: [priorUnit, currentUnit] };
  const unitResults = { [priorUnit.source_unit_id]: { candidates: candidates.map((candidate) => ({
    candidate_id: candidate.candidate_id,
    concept_id: 'section.fact',
    value: { label: candidate.label },
    source_unit_id: priorUnit.source_unit_id,
    evidence: { evidence_span_id: `evidence:${candidate.candidate_id}`,
      source_unit_id: priorUnit.source_unit_id, quotation: 'Prior context',
      verification_state: 'EXACT_UNIQUE_MATCH' }
  })) } };
  return reconstructSectionContext({ manifest, unitResults, nextSequenceIndex: 1,
    currentUnit, selectorVersion: 'ordered-section-context/2.0.0',
    limits: { max_context_items: 1, max_context_bytes: 128 * 1024 } });
}

test('recent context does not compile a candidate value longer than the current text', () => {
  const context = rankedContext({ currentText: 'Short current paragraph.',
    candidates: [{ candidate_id: 'candidate:large', label: 'x'.repeat(20 * 1024) }] });
  assert.equal(context.packet.candidates[0].candidate_id, 'candidate:large');
});

test('recent context keeps Unicode case folding and letter boundaries', () => {
  const candidates = [
    { candidate_id: 'candidate:a-fallback', label: 'not present' },
    { candidate_id: 'candidate:z-cafe', label: 'café' }
  ];
  const matched = rankedContext({ currentText: 'The CAFÉ proposal remains under review.', candidates });
  assert.equal(matched.packet.candidates[0].candidate_id, 'candidate:z-cafe');
  const embedded = rankedContext({ currentText: 'The decaféteria proposal remains under review.', candidates });
  assert.equal(embedded.packet.candidates[0].candidate_id, 'candidate:a-fallback');
});

test('ordered section binds a complete manifest before calls and bounds paragraph context', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createOrderedSectionProvider();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'synthetic-ordered:manifest-first', ordered_section: fixture.orderedSection });
  assert.equal(provider.callCount, 0);
  const storedBeforeCalls = analysis.store.getRun(started.analysis_run_id);
  assert.equal(storedBeforeCalls.section_manifest.units.length, 3);
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'ready');
  assert.deepEqual(provider.requests.slice(0, 3).map((request) => request.source_unit.source_unit_id), ['synthetic-unit:1', 'synthetic-unit:2', 'synthetic-unit:3']);
  const second = provider.requests.find((request) => request.source_unit?.source_unit_id === 'synthetic-unit:2');
  assert.ok(second);
  assert.match(JSON.stringify(second), /Paragraph one/);
  assert.doesNotMatch(JSON.stringify(second), /Paragraph three/);
  assert.doesNotMatch(JSON.stringify(second), /synthetic-unit:3/);
  assert.deepEqual(storedBeforeCalls.section_manifest.units.map((unit) => unit.sequence_index), [0, 1, 2]);
  for (const request of provider.requests.filter((row) => row.purpose === 'source-unit-extraction')) {
    assert.ok(Buffer.byteLength(JSON.stringify(request.section_context), 'utf8')
      <= fixture.profile.limits.max_context_bytes);
  }
});

test('ordered section refuses unaccounted bytes before any model call', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.orderedSection.structural_segments = [];
  const provider = createOrderedSectionProvider();
  await assert.rejects(run(fixture, provider), /ORDERED_SECTION_BYTES_UNACCOUNTED/);
  assert.equal(provider.callCount, 0);
});

test('ordered candidates require evidence origin for every value field', async () => {
  const fixture = createOrderedSectionFixture();
  const { analysis, result } = await run(fixture,
    createOrderedSectionProvider({ omitFieldEvidenceOn: 'synthetic-unit:2' }));
  assert.equal(result.status, 'partial');
  assert.match(analysis.store.getSnapshot(result.analysis_snapshot_id).trust_envelope.failure.message,
    /FIELD_EVIDENCE_INCOMPLETE/);
});

test('a deterministic context-bound failure does not strand the run as running', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.profile.limits.max_context_bytes = 1;
  const provider = createOrderedSectionProvider();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'synthetic-ordered:deterministic-failure', ordered_section: fixture.orderedSection });
  await assert.rejects(analysis.resumeStorylineAnalysis(started.analysis_run_id),
    /CONTEXT_PACKET_ENVELOPE_EXCEEDS_BOUND/);
  assert.equal(analysis.store.getRun(started.analysis_run_id).status, 'failed');
  assert.equal(provider.callCount, 0);
});

test('one paragraph may return multiple concepts and prior fields map to exact earlier support', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createOrderedSectionProvider();
  const { analysis, result } = await run(fixture, provider);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  const firstUnitCandidates = snapshot.candidates.filter((candidate) => candidate.source_unit_id === 'synthetic-unit:1');
  assert.equal(firstUnitCandidates.length, 2);
  assert.deepEqual(new Set(firstUnitCandidates.map((candidate) => candidate.concept_id)),
    new Set(['section.fact', 'section.clarification']));
  const second = snapshot.candidates.find((candidate) => candidate.source_unit_id === 'synthetic-unit:2');
  assert.equal(second.value.linked_approach, 'initial approach');
  assert.deepEqual(Object.keys(second.context_field_support), ['linked_approach']);
  assert.deepEqual(second.context_field_support.linked_approach, second.supporting_evidence_span_ids);
  assert.equal(second.supporting_evidence[0].verification_state, 'EXACT_UNIQUE_MATCH');
  assert.equal(second.supporting_evidence[0].evidence_span_id, second.supporting_evidence_span_ids[0]);
  assert.equal(snapshot.candidates.some((candidate) => candidate.review_state !== 'PROPOSED'), false);
  assert.equal(second.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
});

test('overflow is persisted and visible, and cannot claim COMPLETE coverage', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.profile.limits.max_context_items = 0;
  const provider = createOrderedSectionProvider();
  const { analysis, result } = await run(fixture, provider);
  assert.equal(result.status, 'ready');
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.ok(snapshot.context_overflow_records.length > 0);
  assert.ok(snapshot.context_overflow_records.every((row) => row.state === 'UNRESOLVED'));
  assert.equal(snapshot.execution_coverage.status, 'PARTIAL');
  assert.notEqual(snapshot.trust_envelope.coverage_state, 'COMPLETE');
});

test('managed interruption and cold reopen have identical next request and output identities', async (t) => {
  const fixture = createOrderedSectionFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phase1a-ordered-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const interruptedProvider = createOrderedSectionProvider({ failOnceOn: 'synthetic-unit:2' });
  const interrupted = await run(fixture, interruptedProvider, createFilePhase1AStore({ directory }));
  assert.equal(interrupted.result.status, 'partial');
  const reopenedProvider = createOrderedSectionProvider();
  const reopenedAnalysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider: reopenedProvider, store: createFilePhase1AStore({ directory }), extractionProfile: fixture.profile });
  const resumed = await reopenedAnalysis.resumeStorylineAnalysis(interrupted.started.analysis_run_id);
  const uninterruptedProvider = createOrderedSectionProvider();
  const uninterrupted = await run(fixture, uninterruptedProvider);
  assert.deepEqual(reopenedProvider.requests.find((request) => request.source_unit?.source_unit_id === 'synthetic-unit:2'),
    uninterruptedProvider.requests.find((request) => request.source_unit?.source_unit_id === 'synthetic-unit:2'));
  assert.deepEqual(reopenedAnalysis.store.getSnapshot(resumed.analysis_snapshot_id).candidates.map((candidate) => candidate.candidate_id),
    uninterrupted.analysis.store.getSnapshot(uninterrupted.result.analysis_snapshot_id).candidates.map((candidate) => candidate.candidate_id));
});

test('reconciliation appends a proposed clarification and preserves both exact supports', async () => {
  const fixture = createOrderedSectionFixture();
  const { analysis, result } = await run(fixture, createOrderedSectionProvider());
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  const clarified = snapshot.revisions.find((revision) => revision.disposition_reason === 'LATER_CONTEXT_CLARIFICATION_PROPOSED');
  assert.ok(clarified);
  assert.equal(clarified.review_state, 'PROPOSED');
  assert.ok(snapshot.revisions.some((revision) => revision.revision_id === clarified.prior_revision_id));
  assert.ok(clarified.evidence_span_ids.includes(snapshot.unresolved_references[0].evidence.evidence_span_id));
  assert.equal(clarified.unresolved_reference_id, snapshot.unresolved_references[0].unresolved_reference_id);
  assert.equal(clarified.unresolved_reference_evidence_span_id,
    snapshot.unresolved_references[0].evidence.evidence_span_id);
  assert.equal(snapshot.unresolved_references[0].state, 'RESOLVED');
  assert.deepEqual(snapshot.clarification_queue, [{
    clarification_revision_id: clarified.revision_id,
    candidate_id: clarified.candidate_id,
    prior_revision_id: clarified.prior_revision_id,
    unresolved_reference_id: clarified.unresolved_reference_id,
    unresolved_reference_evidence_span_id: clarified.unresolved_reference_evidence_span_id,
    review_state: 'PROPOSED',
    disposition: 'review_queue'
  }]);
});

test('reconciliation refuses to retarget a reference bound to a different candidate', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createOrderedSectionProvider({ retargetBoundReference: true });
  const { analysis, result } = await run(fixture, provider);
  assert.equal(result.status, 'partial');
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.match(snapshot.trust_envelope.failure.message, /RECONCILIATION_CLARIFICATION_INVALID/);
  assert.equal(snapshot.unresolved_references[0].state, 'UNRESOLVED');
  assert.ok(snapshot.candidates.some(candidate => candidate.candidate_id
    === snapshot.unresolved_references[0].related_candidate_id));
  assert.equal(snapshot.clarification_queue.length, 0);
});

test('post-read reconciliation may use later evidence that the initial paragraph could not see', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createOrderedSectionProvider({ forwardReference: true });
  const { analysis, result } = await run(fixture, provider);
  const firstRequest = provider.requests.find((row) => row.source_unit?.source_unit_id === 'synthetic-unit:1');
  assert.doesNotMatch(JSON.stringify(firstRequest), /Paragraph three/);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  const initial = snapshot.candidates.find((candidate) => candidate.source_unit_id === 'synthetic-unit:1'
    && candidate.value.label === 'initial approach');
  const later = snapshot.candidates.find((candidate) => candidate.source_unit_id === 'synthetic-unit:3');
  const clarification = snapshot.revisions.find((revision) => revision.prior_revision_id
    && revision.candidate_id === initial.candidate_id);
  assert.deepEqual(clarification.context_field_support.timing, [later.evidence.evidence_span_id]);
  assert.equal(clarification.review_state, 'PROPOSED');
});

test('ordered mode has no whole-section candidate ceiling', async () => {
  const fixture = createOrderedSectionFixture({ paragraphCount: 130 });
  fixture.profile.limits.max_context_items = 256;
  fixture.profile.limits.max_context_bytes = 1024 * 1024;
  fixture.profile.limits.max_extraction_request_bytes = 2 * 1024 * 1024;
  const { analysis, result } = await run(fixture, createOrderedSectionProvider());
  assert.equal(result.status, 'ready');
  assert.equal(analysis.store.getSnapshot(result.analysis_snapshot_id).candidates.length, 131);
});

test('reconciliation evidence is batch-bound and omitted evidence remains visible', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.profile.limits.max_reconciliation_evidence_items = 1;
  const provider = createOrderedSectionProvider();
  const { analysis, result } = await run(fixture, provider);
  assert.equal(result.status, 'ready');
  const request = provider.requests.find((row) => row.purpose === 'section-reconciliation');
  assert.equal(request.evidence_index.length, 1);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.execution_coverage.status, 'PARTIAL');
  assert.ok(snapshot.context_overflow_records.some((row) => row.reason === 'RECONCILIATION_EVIDENCE_LIMIT'));
  assert.equal(snapshot.unresolved_references[0].state, 'UNRESOLVED');
});

test('recorded ordered-section replay is byte-identical and makes no live calls', async () => {
  const fixture = createOrderedSectionFixture();
  const original = await run(fixture, createOrderedSectionProvider());
  const originalSnapshot = original.analysis.store.getSnapshot(original.result.analysis_snapshot_id);
  const recorded = original.analysis.store.listModelRuns(original.started.analysis_run_id)
    .filter((row) => row.status === 'COMPLETED');
  const replayProvider = createRecordedReplayProvider(recorded);
  replayProvider.model = original.provider.model;
  const replay = await run(fixture, replayProvider);
  assert.equal(replayProvider.liveCallCount, 0);
  assert.equal(replay.result.analysis_snapshot_id, original.result.analysis_snapshot_id);
  assert.deepEqual(replay.analysis.store.getSnapshot(replay.result.analysis_snapshot_id), originalSnapshot);
});
