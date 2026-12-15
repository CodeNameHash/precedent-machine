const test = require('node:test');
const assert = require('node:assert/strict');

const { createPhase1AAnalysis, createMemoryPhase1AStore, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');

const passages = [
  'On September 10, 2024, representatives of the Company granted representatives of each of Thoma Bravo/\u200bSophos, Party A, Party B and Party C and their respective counsel, advisors and representatives (including,',
  "with respect to Party A, the Additional Financing Sources) access, through the Data Room, to due diligence materials responsive to requests submitted by the potential counterparties."
];

function sourceFixture() {
  const fixture = createOrderedSectionFixture();
  fixture.bytes = Buffer.from(passages.join('\n'));
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = passages.map((text, index) => {
    const start = offset;
    offset += Buffer.byteLength(text);
    const unit = { ...fixture.source_units[index], text, start_byte: start, end_byte: offset,
      text_sha256: sha256(Buffer.from(text)) };
    offset += 1;
    return unit;
  });
  fixture.orderedSection.end_byte = fixture.bytes.length;
  fixture.orderedSection.source_unit_ids = fixture.source_units.map(unit => unit.source_unit_id);
  fixture.orderedSection.structural_segments = [{ kind: 'separator',
    start_byte: fixture.source_units[0].end_byte,
    end_byte: fixture.source_units[0].end_byte + 1,
    text_sha256: sha256(Buffer.from('\n')) }];
  return fixture;
}

function continuationOutput(supportId) {
  return { candidates: [{ concept_id: 'process.material_event', value: {
    event_date: '2024-09-10', relative_time: null,
    actors: ['representatives of the Company',
      'representatives of Thoma Bravo/Sophos, Party A, Party B and Party C and their respective counsel, advisors and representatives',
      'Additional Financing Sources with respect to Party A'],
    subject: 'Access to due diligence materials through the Data Room',
    description: "Representatives of the Company granted the named counterparties and their counsel, advisors and representatives, including the Additional Financing Sources with respect to Party A, access through the Data Room to due diligence materials responsive to the potential counterparties' requests.",
    conditions: [], related_event_references: []
  }, quotation: passages[1], field_evidence: {
    event_date: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [supportId] },
    relative_time: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
    actors: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [supportId] },
    subject: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
    description: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [supportId] },
    conditions: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
    related_event_references: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
  } }], unresolved_references: [],
  proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.material_event'] } };
}

function continuationProvider({ supportId = null, priorQuotation = passages[0], failSecond = false } = {}) {
  return createModelProvider({ provider: 'offline-continuation', model: 'recorded-secureworks-shape',
    parameters: { live_call: false }, complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      if (request.sequence_index === 0) {
        return { candidates: [], unresolved_references: [{
          reference_text: 'The sentence continues in the next source unit.', quotation: priorQuotation
        }], proposed_coverage: { state: 'PARTIAL', concept_ids: ['process.material_event'] } };
      }
      if (failSecond) throw new Error('STOP_AFTER_PRIOR_UNIT');
      const supplied = request.section_context.unresolved_references[0];
      return continuationOutput(supportId || supplied.evidence_span_id);
    } });
}

async function run(provider, profile = PHASE2_PROCESS_PROFILE, store = createMemoryPhase1AStore()) {
  const fixture = sourceFixture();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    store, provider, extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: `secureworks-split-sentence:${provider.model}`,
    ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, fixture, result, started, store };
}

test('a continued sentence may use exact evidence from a supplied unresolved reference', async () => {
  let priorEvidenceId;
  const provider = createModelProvider({ provider: 'offline-continuation', model: 'recorded-secureworks-shape',
    parameters: { live_call: false }, complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      if (request.sequence_index === 0) {
        return { candidates: [], unresolved_references: [{
          reference_text: 'The sentence continues in the next source unit.', quotation: passages[0]
        }], proposed_coverage: { state: 'PARTIAL', concept_ids: ['process.material_event'] } };
      }
      const prior = request.section_context.unresolved_references[0];
      assert.equal(prior.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
      priorEvidenceId = prior.evidence_span_id;
      return continuationOutput(priorEvidenceId);
    } });
  const fixture = sourceFixture();
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    store, provider, extractionProfile: PHASE2_PROCESS_PROFILE });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    idempotency_key: 'secureworks-split-sentence-regression',
    ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'ready', snapshot.trust_envelope.failure?.message);
  const candidate = snapshot.candidates.find(row => row.source_unit_id === fixture.source_units[1].source_unit_id);
  assert.deepEqual(candidate.context_field_support, {
    actors: [priorEvidenceId], description: [priorEvidenceId], event_date: [priorEvidenceId]
  });
  assert.deepEqual(candidate.supporting_evidence_span_ids, [priorEvidenceId]);
  assert.equal(candidate.supporting_evidence[0].verification_state, 'EXACT_UNIQUE_MATCH');
  assert.equal(candidate.supporting_evidence[0].quotation, passages[0]);
  assert.equal(candidate.review_state, 'PROPOSED');
});

test('unknown or future evidence cannot support a continued sentence', async () => {
  const provider = continuationProvider({ supportId: `evidence-span:${'f'.repeat(64)}` });
  const { result, store } = await run(provider);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'partial');
  assert.equal(snapshot.trust_envelope.failure.message, 'CONTEXT_FIELD_SUPPORT_INVALID');
});

test('an exact earlier span cannot support a continuation when it was omitted from the delivered packet', async () => {
  const fixture = sourceFixture();
  const priorEvidenceId = verifyQuotation(fixture.source_units[0], passages[0]).evidence_span_id;
  const profile = structuredClone(PHASE2_PROCESS_PROFILE);
  profile.limits.max_context_items = 0;
  const provider = continuationProvider({ supportId: priorEvidenceId });
  const { result, store } = await run(provider, profile);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'partial');
  assert.equal(snapshot.trust_envelope.failure.message, 'CONTEXT_FIELD_SUPPORT_INVALID');
});

test('unverified unresolved evidence fails before it can support a continuation', async () => {
  const provider = continuationProvider({ priorQuotation: 'not present in the source unit' });
  const { result, store } = await run(provider);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'partial');
  assert.equal(snapshot.trust_envelope.failure.message, 'UNRESOLVED_REFERENCE_EVIDENCE_INVALID');
  assert.equal(provider.callCount, 1);
});

test('a mismatched unresolved evidence identity changes the checkpoint and fails before another call', async () => {
  const store = createMemoryPhase1AStore();
  const interrupted = await run(continuationProvider({ failSecond: true }), PHASE2_PROCESS_PROFILE, store);
  assert.equal(interrupted.result.status, 'partial');
  const saved = store.getRun(interrupted.started.analysis_run_id);
  const priorResult = saved.unit_results[interrupted.fixture.source_units[0].source_unit_id];
  priorResult.unresolved_references[0].document_id = 'mismatched-document';
  store.updateRun(saved.analysis_run_id, 'partial', { unit_results: saved.unit_results });
  const provider = continuationProvider();
  const reopened = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(interrupted.fixture),
    store, provider, extractionProfile: PHASE2_PROCESS_PROFILE });
  await assert.rejects(reopened.resumeStorylineAnalysis(saved.analysis_run_id),
    /ORDERED_SECTION_CONTEXT_CHECKPOINT_CHANGED/);
  assert.equal(provider.callCount, 0);
});
