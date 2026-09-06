const test = require('node:test');
const assert = require('node:assert/strict');
const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider, createRecordedReplayProvider } = require('../lib/storylines/phase1a-model-provider');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { SAME_UNIT_SOURCE_ANCHOR_VERSION }
  = require('../lib/storylines/process-same-unit-source-anchor');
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

function sourceFixture(selectedPassages = passages) {
  const fixture = createOrderedSectionFixture();
  fixture.bytes = Buffer.from(selectedPassages.join('\n'));
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = selectedPassages.map((text, index) => {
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

function injectedProvider({ reverse = false, containedAnchor = false, ambiguousAnchor = false,
  containingAmbiguity = false, mixedReferenceArray = false, retargetAmbiguous = false,
  invalidAnchor = false, forgedIssue = false } = {}) {
  return createModelProvider({ provider: 'offline-phase2', model: 'injected-fixture',
    parameters: { live_call: false }, complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        if (retargetAmbiguous) {
          const reference = request.work_items.find(item => item.kind === 'unresolved_reference');
          const target = request.evidence_index.find(item => item.concept_id === 'meeting.occurrence');
          return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
            unresolved_reference_id: reference.unresolved_reference_id,
            candidate_id: target.candidate_id,
            revised_value: target.value,
            field_evidence: target.field_evidence
          }], links: [] };
        }
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      assert.equal(request.extraction_profile.process_contract_version,
        PHASE2_PROCESS_PROFILE.process_contract_version);
      const quotation = request.source_unit.text;
      assert.equal(JSON.stringify(request.section_context).includes(passages[2]), false);
      let candidates;
      if (request.sequence_index === 0) {
        candidates = [
          proposal('meeting.occurrence', { meeting_date: '2025-06-01', meeting_label: 'Target Board' },
            containingAmbiguity ? 'Target Board met' : quotation),
          ...(containingAmbiguity ? [proposal('meeting.occurrence', {
            meeting_date: '2025-06-01', meeting_label: 'Full disclosed meeting' }, quotation)] : []),
          ...(ambiguousAnchor ? [proposal('meeting.occurrence', {
            meeting_date: '2025-06-01', meeting_label: 'Other meeting label' }, quotation)] : []),
          proposal('meeting.attendance', { meeting_reference: { kind: 'SOURCE_ANCHOR',
            concept_id: 'meeting.occurrence', quotation: containedAnchor || ambiguousAnchor
              || containingAmbiguity
              ? 'Target Board met' : quotation }, attendee_name: 'Adviser', attendee_role: null }, quotation),
          ...(mixedReferenceArray ? [proposal('process.important_event', {
            event_date: '2025-06-01', relative_time: null, actors: ['Target Board'],
            subject: 'meeting', description: 'The Target Board met with Adviser present.',
            importance_reason: 'The source describes the meeting.', conditions: [],
            related_event_references: [{ kind: 'PRIOR_CONTEXT', concept_id: 'meeting.occurrence',
              candidate_id: 'candidate:missing', evidence_span_id: 'evidence-span:missing' },
            { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence', quotation: 'Target Board met',
              ...(invalidAnchor ? { extra_key: true } : {}) }]
          }, quotation)] : [])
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
        unresolved_references: forgedIssue && request.sequence_index === 0
          ? [{ reference_text: 'Model-supplied note', quotation,
            source_anchor_issue: { field: 'forged', reference_index: 99 } }] : [],
        proposed_coverage: { state: 'COMPLETE',
          concept_ids: [...new Set(candidates.map(row => row.concept_id))].sort() } };
    } });
}

async function run(provider, profile = PHASE2_PROCESS_PROFILE, expectedStatus = 'ready') {
  const fixture = sourceFixture();
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    store, provider, extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'phase2-mixed-source-order', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, expectedStatus, JSON.stringify(snapshot?.trust_envelope));
  return { snapshot, store, runId: started.analysis_run_id };
}

test('Phase 2 reads in source order and links old and new fact groups through exact evidence', async () => {
  const { snapshot } = await run(injectedProvider());
  assert.equal(Object.hasOwn(PHASE2_PROCESS_PROFILE, 'same_unit_source_anchor_version'), false);
  assert.equal(snapshot.candidates.some(row => Object.hasOwn(row,
    'same_unit_source_anchor_derivations')), false);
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

test('same anchored bid changes and price points share occurrences but retain distinct revisions', async () => {
  const selectedPassages = [
    'Thoma Bravo/Sophos and Party A did not increase their respective offer price as compared to their Initial IOIs.',
    'Thoma Bravo/Sophos increased its offer price from $8.25 per share to $8.35 per share.',
    'No further proposal was described.'
  ];
  async function analyse(reverse) {
    const fixture = sourceFixture(selectedPassages);
    const provider = createModelProvider({ provider: 'offline-phase2', model: 'shared-occurrence-fixture',
      complete: async request => {
        let candidates = [];
        if (request.sequence_index === 0) candidates = [
          proposal('bid.change', { change_date: null, prior_bid_reference: null,
            revised_bid_reference: null, change_type: 'SAME_CONSIDERATION',
            description: 'Party A did not increase its offer price compared with its Initial IOI.' },
          request.source_unit.text),
          proposal('bid.change', { change_date: null, prior_bid_reference: null,
            revised_bid_reference: null, change_type: 'SAME_CONSIDERATION',
            description: 'Thoma Bravo/Sophos did not increase its offer price compared with its Initial IOI.' },
          request.source_unit.text)
        ];
        if (request.sequence_index === 1) candidates = [
          proposal('bid.proposal', { bidder: 'Thoma Bravo/Sophos', target: 'the Company',
            proposal_date: null, consideration: '$8.25 per share', proposal_label: null }, request.source_unit.text),
          proposal('bid.proposal', { bidder: 'Thoma Bravo/Sophos', target: 'the Company',
            proposal_date: null, consideration: '$8.35 per share', proposal_label: null }, request.source_unit.text)
        ];
        if (reverse) candidates.reverse();
        return { candidates, unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
          concept_ids: [...new Set(candidates.map(row => row.concept_id))] } };
      } });
    const store = createMemoryPhase1AStore();
    const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
      store, provider, extractionProfile: PHASE2_PROCESS_PROFILE });
    const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
      admission_set_id: fixture.admissionSetId, extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
      idempotency_key: 'shared-occurrences', ordered_section: fixture.orderedSection });
    const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    assert.equal(result.status, 'ready');
    return store.getSnapshot(result.analysis_snapshot_id);
  }
  const first = await analyse(false);
  const reversed = await analyse(true);
  assert.equal(first.candidates.length, 4);
  assert.equal(first.occurrences.length, 2);
  assert.equal(first.revisions.length, 4);
  for (const occurrence of first.occurrences) {
    const revisions = first.revisions.filter(row => row.occurrence_id === occurrence.occurrence_id);
    assert.equal(revisions.length, 2);
    assert.equal(new Set(revisions.map(row => row.candidate_id)).size, 2);
  }
  assert.deepEqual(first.candidates.map(row => row.value), first.revisions.map(row => row.proposed_value));
  assert.deepEqual(reversed.candidates.map(row => row.value), reversed.revisions.map(row => row.proposed_value));
  assert.deepEqual(first.occurrences.map(row => row.occurrence_id).sort(),
    reversed.occurrences.map(row => row.occurrence_id).sort());
});

test('an unknown process contract is refused before any provider call', async () => {
  const provider = injectedProvider();
  await assert.rejects(run(provider, { ...structuredClone(PHASE2_PROCESS_PROFILE),
    process_contract_version: 'storylines-process-extraction/99.0.0' }), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(provider.callCount, 0);
});

test('opt-in same-unit anchors resolve contained bytes and cold replay without changing raw output', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const first = await run(injectedProvider({ containedAnchor: true }), profile);
  const attendance = first.snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
  const meeting = first.snapshot.candidates.find(row => row.concept_id === 'meeting.occurrence');
  assert.equal(attendance.value.meeting_reference.evidence_span_id, meeting.evidence.evidence_span_id);
  assert.equal(attendance.same_unit_source_anchor_derivations[0].original_anchor.quotation,
    'Target Board met');
  const raw = first.store.listModelRuns(first.runId)
    .find(row => row.request.sequence_index === 0).response.output;
  assert.equal(raw.candidates.find(row => row.concept_id === 'meeting.attendance')
    .value.meeting_reference.quotation, 'Target Board met');
  const replay = createRecordedReplayProvider(first.store.listModelRuns(first.runId));
  const repeated = await run(replay, profile);
  assert.deepEqual(repeated.snapshot, first.snapshot);
  assert.equal(replay.liveCallCount, 0);
});

test('unknown same-unit anchor version is refused before provider use', async () => {
  const provider = injectedProvider();
  await assert.rejects(run(provider, { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: 'storylines-process-same-unit-source-anchor/99.0.0' }),
  /PROCESS_SAME_UNIT_SOURCE_ANCHOR_VERSION_UNSUPPORTED/);
  assert.equal(provider.callCount, 0);
});

test('opt-in same-unit anchors keep competing targets ambiguous and owner-bound', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const { snapshot } = await run(injectedProvider({ ambiguousAnchor: true }), profile);
  const attendance = snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
  const reference = snapshot.unresolved_references.find(row =>
    row.related_candidate_id === attendance.candidate_id);
  assert.equal(attendance.value.meeting_reference, null);
  assert.match(reference.reference_text, /AMBIGUOUS_REFERENCE/);
  assert.equal(reference.state, 'UNRESOLVED');
});

test('contained ambiguity suppresses the exact failed reference and preserves array issue identity', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const { snapshot, store, runId } = await run(injectedProvider({ containingAmbiguity: true,
    mixedReferenceArray: true }), profile);
  const attendance = snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
  assert.equal(attendance.value.meeting_reference, null);
  const important = snapshot.candidates.find(row => row.concept_id === 'process.important_event');
  assert.deepEqual(important.value.related_event_references, []);
  const references = snapshot.unresolved_references.filter(row =>
    row.related_candidate_id === important.candidate_id);
  assert.equal(references.length, 2);
  assert.ok(references.some(row => row.reference_text.includes(
    'UNAVAILABLE_REFERENCE:meeting.occurrence:candidate:missing')));
  assert.ok(references.some(row => row.reference_text.includes(
    'AMBIGUOUS_REFERENCE:meeting.occurrence:Target Board met')));
  const ambiguous = references.find(row => row.reference_text.includes('AMBIGUOUS_REFERENCE'));
  assert.deepEqual(ambiguous.source_anchor_issue, {
    field: 'related_event_references', reference_index: 1,
    original_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
      quotation: 'Target Board met' }, version: SAME_UNIT_SOURCE_ANCHOR_VERSION
  });
  const raw = store.listModelRuns(runId).find(row => row.request.sequence_index === 0).response.output;
  assert.equal(raw.candidates.find(row => row.concept_id === 'meeting.attendance')
    .value.meeting_reference.quotation, 'Target Board met');
  assert.equal(raw.candidates.find(row => row.concept_id === 'process.important_event')
    .value.related_event_references.length, 2);
  const replay = createRecordedReplayProvider(store.listModelRuns(runId));
  const repeated = await run(replay, profile);
  assert.deepEqual(repeated.snapshot, snapshot);
  assert.equal(replay.liveCallCount, 0);
});

test('reconciliation cannot retarget an opt-in ambiguous anchor away from its owner', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const { snapshot } = await run(injectedProvider({ ambiguousAnchor: true,
    retargetAmbiguous: true }), profile, 'partial');
  assert.match(snapshot.trust_envelope.failure.message, /RECONCILIATION_CLARIFICATION_INVALID/);
  assert.equal(snapshot.unresolved_references[0].state, 'UNRESOLVED');
  assert.equal(snapshot.clarification_queue.length, 0);
});

test('Phase 2 refuses changed context execution semantics before a provider call', async () => {
  for (const field of ['context_selector_version', 'bounded_input']) {
    const provider = injectedProvider();
    await assert.rejects(run(provider, { ...structuredClone(PHASE2_PROCESS_PROFILE),
      [field]: 'changed' }), /PROCESS_PROFILE_UNSUPPORTED/);
    assert.equal(provider.callCount, 0);
  }
});

test('normalisation cannot discard an invalid reference shape before strict validation', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const { snapshot, store, runId } = await run(injectedProvider({ containingAmbiguity: true,
    mixedReferenceArray: true, invalidAnchor: true }), profile, 'partial');
  assert.match(snapshot.trust_envelope.failure.message, /PROCESS_VALUE_INVALID/);
  assert.equal(snapshot.candidates.length, 0);
  assert.equal(store.listModelRuns(runId)[0].response.output.candidates
    .find(row => row.concept_id === 'process.important_event')
    .value.related_event_references[1].extra_key, true);
});

test('model-supplied metadata cannot claim internally derived source-anchor provenance', async () => {
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const { snapshot } = await run(injectedProvider({ forgedIssue: true }), profile);
  const reference = snapshot.unresolved_references.find(row => row.reference_text === 'Model-supplied note');
  assert(reference);
  assert.equal(Object.hasOwn(reference, 'source_anchor_issue'), false);
});
