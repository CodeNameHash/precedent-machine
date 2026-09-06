const test = require('node:test');
const assert = require('node:assert/strict');
const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider, createRecordedReplayProvider } = require('../lib/storylines/phase1a-model-provider');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture,
  createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

const passages = [
  'On June 1, 2025, the Target Board met with Adviser present.',
  'On June 2, 2025, Adviser advised the Target Board to continue diligence, following that meeting.',
  'On June 3, 2025, Target and Party Alpha signed the Merger Agreement.'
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
  fixture.orderedSection.structural_segments = fixture.source_units.slice(0, -1).map(unit => ({
    kind: 'separator', start_byte: unit.end_byte, end_byte: unit.end_byte + 1,
    text_sha256: sha256(Buffer.from('\n'))
  }));
  return fixture;
}

function proposal(conceptId, value, quotation, support = {}) {
  return { concept_id: conceptId, value, quotation,
    field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
      support[field] ? { origin: 'PRIOR_CONTEXT', evidence_span_ids: [support[field]] }
        : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
}

function injectedProvider({ reverse = false } = {}) {
  return createModelProvider({ provider: 'offline-phase2', model: 'injected-fixture',
    parameters: { live_call: false }, complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      assert.equal(request.extraction_profile.process_contract_version,
        PHASE2_PROCESS_PROFILE.process_contract_version);
      const quotation = request.source_unit.text;
      assert.equal(JSON.stringify(request.section_context).includes(passages[2]), false);
      let candidates;
      if (request.sequence_index === 0) {
        candidates = [
          proposal('meeting.occurrence', { meeting_date: '2025-06-01', meeting_label: 'Target Board' }, quotation),
          proposal('meeting.attendance', { meeting_reference: { kind: 'SOURCE_ANCHOR',
            concept_id: 'meeting.occurrence', quotation }, attendee_name: 'Adviser', attendee_role: null }, quotation)
        ];
      } else if (request.sequence_index === 1) {
        const meeting = request.section_context.candidates.find(row => row.concept_id === 'meeting.occurrence');
        assert(meeting);
        candidates = [proposal('adviser.advice', { advice_date: '2025-06-02',
          relative_time: 'following that meeting', adviser: 'Adviser', recipient: 'Target Board',
          subject: 'diligence', disclosed_substance: 'continue diligence',
          meeting_reference: { kind: 'PRIOR_CONTEXT', concept_id: 'meeting.occurrence',
            candidate_id: meeting.candidate_id, evidence_span_id: meeting.evidence_span_id } },
        quotation, { meeting_reference: meeting.evidence_span_id })];
      } else {
        candidates = [proposal('process.signing', { signing_date: '2025-06-03',
          relative_time: null, parties: ['Target', 'Party Alpha'], agreement_name: 'Merger Agreement',
          conditions: [], related_event_references: [] }, quotation)];
      }
      return { candidates: reverse ? candidates.reverse() : candidates,
        unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
          concept_ids: [...new Set(candidates.map(row => row.concept_id))].sort() } };
    } });
}

async function run(provider, profile = PHASE2_PROCESS_PROFILE) {
  const fixture = sourceFixture();
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    store, provider, extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'phase2-mixed-source-order', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'ready', JSON.stringify(snapshot?.trust_envelope));
  return { snapshot, store, runId: started.analysis_run_id };
}

test('Phase 2 reads in source order and links old and new fact groups through exact evidence', async () => {
  const { snapshot } = await run(injectedProvider());
  assert.equal(snapshot.occurrence_identity_version, '4.0.0');
  assert.deepEqual(snapshot.candidates.map(row => row.concept_id).sort(), [
    'meeting.occurrence', 'meeting.attendance', 'adviser.advice', 'process.signing'
  ].sort());
  assert.equal(snapshot.unresolved_references.length, 0);
  assert.deepEqual(snapshot.factual_output, []);
  const review = createReviewWorkflow({ store: createMemoryPhase1BStore({ analysisSnapshots: [snapshot] }) });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.draft_items.length, 4);
  for (const concept of ['meeting.attendance', 'adviser.advice']) {
    const item = workspace.draft_items.find(row => row.proposal.concept_id === concept);
    assert.equal(item.checked_references.length, 1);
    assert.equal(item.checked_references[0].concept_id, 'meeting.occurrence');
  }
  assert.deepEqual(workspace.accepted_items, []);
  assert.deepEqual(workspace.releases, []);
  assert(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));
});

test('Phase 2 occurrence IDs survive proposal order changes and saved replay makes no live calls', async () => {
  const first = await run(injectedProvider());
  const reversed = await run(injectedProvider({ reverse: true }));
  assert.deepEqual(first.snapshot.occurrences.map(row => row.occurrence_id).sort(),
    reversed.snapshot.occurrences.map(row => row.occurrence_id).sort());
  const replay = createRecordedReplayProvider(first.store.listModelRuns(first.runId));
  const repeated = await run(replay);
  assert.deepEqual(repeated.snapshot, first.snapshot);
  assert.equal(replay.liveCallCount, 0);
});

test('an unknown process contract is refused before any provider call', async () => {
  const provider = injectedProvider();
  await assert.rejects(run(provider, { ...structuredClone(PHASE2_PROCESS_PROFILE),
    process_contract_version: 'storylines-process-extraction/99.0.0' }), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(provider.callCount, 0);
});

test('Phase 2 refuses changed context execution semantics before a provider call', async () => {
  for (const field of ['context_selector_version', 'bounded_input']) {
    const provider = injectedProvider();
    await assert.rejects(run(provider, { ...structuredClone(PHASE2_PROCESS_PROFILE),
      [field]: 'changed' }), /PROCESS_PROFILE_UNSUPPORTED/);
    assert.equal(provider.callCount, 0);
  }
});
