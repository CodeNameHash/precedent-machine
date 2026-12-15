const test = require('node:test');
const assert = require('node:assert/strict');

const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture,
  createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

const PASSAGES = [
  'On June 1, 2025, Party Alpha, also identified as Alpha Acquisition, offered to acquire Target for $100 in cash.',
  'On June 10, 2025, Target and Party Alpha entered an exclusivity agreement linked to that offer, scheduled to end on June 15, 2025.',
  'On June 20, 2025, the parties stated that the exclusivity agreement actually expired and terminated on that date.',
  'On June 14, 2025, Target and Party Alpha extended the exclusivity agreement from its June 15 scheduled end to June 20, 2025.'
];

function lifecycleFixture() {
  const fixture = createOrderedSectionFixture({ paragraphCount: PASSAGES.length });
  fixture.paragraphs = [...PASSAGES];
  fixture.bytes = Buffer.from(PASSAGES.join('\n'), 'utf8');
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = PASSAGES.map((text, index) => {
    const start_byte = offset;
    offset += Buffer.byteLength(text, 'utf8');
    const unit = { source_unit_id: `synthetic-lifecycle-unit:${index + 1}`,
      document_id: fixture.document.document_id, ordinal: index + 1, start_byte,
      end_byte: offset, text, text_sha256: sha256(Buffer.from(text)) };
    offset += 1;
    return unit;
  });
  fixture.orderedSection = {
    section_id: 'synthetic-section:lifecycle', document_id: fixture.document.document_id,
    start_byte: 0, end_byte: fixture.bytes.length,
    source_unit_ids: fixture.source_units.map(unit => unit.source_unit_id),
    structural_segments: fixture.source_units.slice(0, -1).map(unit => ({ kind: 'separator',
      start_byte: unit.end_byte, end_byte: unit.end_byte + 1,
      text_sha256: sha256(Buffer.from('\n')) }))
  };
  return fixture;
}

function sourceAnchor(conceptId, candidate, documentId, sourceUnitId) {
  return { kind: 'SOURCE_ANCHOR', concept_id: conceptId,
    document_id: documentId, source_unit_id: sourceUnitId,
    evidence_span_id: candidate.evidence_span_id };
}

function fieldEvidence(value, referencedEvidenceId = null) {
  return Object.fromEntries(Object.keys(value).map(field => [field, field.endsWith('_reference')
    ? { origin: 'PRIOR_CONTEXT', evidence_span_ids: [referencedEvidenceId] }
    : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
}

test('synthetic typed exclusivity lifecycle remains source-linked and proposed through analysis and review', async () => {
  const fixture = lifecycleFixture();
  const extractionRequests = [];
  const provider = createModelProvider({ provider: 'synthetic-recorded-provider',
    model: 'synthetic-lifecycle-model', parameters: { live_call: false },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }),
    complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        const clarifications = request.work_items.map(item => {
          const owner = request.evidence_index.find(row => row.candidate_id === item.related_candidate_id);
          assert(owner);
          const field = owner.concept_id === 'exclusivity.entered'
            ? 'related_bid_reference' : 'agreement_reference';
          const targetConcept = owner.concept_id === 'exclusivity.entered'
            ? 'bid.proposal' : 'exclusivity.entered';
          const target = request.evidence_index.find(row => row.concept_id === targetConcept);
          assert(target);
          const revisedValue = { ...owner.value, [field]: { kind: 'PRIOR_CONTEXT',
            candidate_id: target.candidate_id, concept_id: target.concept_id,
            evidence_span_id: target.evidence_span_id } };
          return { unresolved_reference_id: item.unresolved_reference_id,
            candidate_id: owner.candidate_id, revised_value: revisedValue,
            field_evidence: Object.fromEntries(Object.keys(revisedValue).map(key => [key,
              key === field ? { origin: 'PRIOR_CONTEXT', evidence_span_ids: [target.evidence_span_id] }
                : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
        });
        return { resolved_reference_ids: clarifications.map(row => row.unresolved_reference_id),
          clarifications, links: [] };
      }
      extractionRequests.push(structuredClone(request));
      const sequence = request.sequence_index;
      const prior = request.section_context.candidates;
      if (sequence === 0) {
        const bid = { bidder: 'Party Alpha', target: 'Target', proposal_date: '2025-06-01',
          consideration: '$100 in cash', proposal_label: null };
        const alias = { entity_name: 'Party Alpha', alias: 'Alpha Acquisition' };
        return { candidates: [
          { concept_id: 'bid.proposal', value: bid, quotation: PASSAGES[0],
            field_evidence: fieldEvidence(bid) },
          { concept_id: 'entity.alias', value: alias, quotation: PASSAGES[0],
            field_evidence: fieldEvidence(alias) }
        ], unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
          concept_ids: ['bid.proposal', 'entity.alias'] } };
      }
      const bid = prior.find(row => row.concept_id === 'bid.proposal');
      const entered = prior.find(row => row.concept_id === 'exclusivity.entered');
      if (sequence === 1) {
        assert(bid);
        const value = { entered_date: '2025-06-10', parties: ['Target', 'Party Alpha'],
          related_bid_reference: sourceAnchor('bid.proposal', bid, fixture.document.document_id,
            fixture.source_units[0].source_unit_id), scheduled_end_at: '2025-06-15' };
        return { candidates: [{ concept_id: 'exclusivity.entered', value, quotation: PASSAGES[1],
          field_evidence: fieldEvidence(value, bid.evidence_span_id) }], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['exclusivity.entered'] } };
      }
      assert(entered);
      if (sequence === 2) {
        const value = { termination_date: '2025-06-20', parties: ['Target', 'Party Alpha'],
          agreement_reference: sourceAnchor('exclusivity.entered', entered, fixture.document.document_id,
            fixture.source_units[1].source_unit_id),
          prior_scheduled_end_at: null, actual_end_at: '2025-06-20' };
        return { candidates: [{ concept_id: 'exclusivity.termination', value, quotation: PASSAGES[2],
          field_evidence: fieldEvidence(value, entered.evidence_span_id) }], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['exclusivity.termination'] } };
      }
      const value = { extension_date: '2025-06-14', parties: ['Target', 'Party Alpha'],
        agreement_reference: sourceAnchor('exclusivity.entered', entered, fixture.document.document_id,
          fixture.source_units[1].source_unit_id),
        prior_scheduled_end_at: '2025-06-15', scheduled_end_at: '2025-06-20' };
      return { candidates: [{ concept_id: 'exclusivity.extension', value, quotation: PASSAGES[3],
        field_evidence: fieldEvidence(value, entered.evidence_span_id) }], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['exclusivity.extension'] } };
    } });
  const profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'synthetic-lifecycle', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'ready', JSON.stringify(snapshot.trust_envelope));
  assert.deepEqual(snapshot.candidates.map(row => row.concept_id), [
    'bid.proposal', 'entity.alias', 'exclusivity.entered',
    'exclusivity.termination', 'exclusivity.extension'
  ]);
  assert.equal(snapshot.candidates.find(row => row.concept_id === 'exclusivity.entered')
    .value.scheduled_end_at, '2025-06-15');
  assert.equal(snapshot.candidates.filter(row => row.concept_id === 'exclusivity.termination').length, 1);
  assert.equal(snapshot.candidates.find(row => row.concept_id === 'exclusivity.termination')
    .source_unit_id, fixture.source_units[2].source_unit_id);
  assert.equal(snapshot.candidates.find(row => row.concept_id === 'exclusivity.termination')
    .value.prior_scheduled_end_at, null);
  assert.equal(snapshot.candidates.find(row => row.concept_id === 'exclusivity.extension')
    .value.extension_date, '2025-06-14');
  const terminationRequest = extractionRequests.find(request => request.sequence_index === 2);
  assert(terminationRequest);
  assert.equal(JSON.stringify(terminationRequest.section_context).includes(PASSAGES[3]), false);
  assert.equal(terminationRequest.section_context.candidates.some(row =>
    row.concept_id === 'exclusivity.extension'
      || row.value?.scheduled_end_at === '2025-06-20'), false);
  assert.deepEqual(snapshot.factual_output, []);

  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.ok(workspace.draft_items.every(item => item.current_review_state === 'PROPOSED'));
  assert.deepEqual([...new Set(workspace.draft_items.map(item => item.exact_paragraph))], PASSAGES);
  assert.deepEqual(workspace.accepted_items, []);
  assert.deepEqual(workspace.releases, []);
  for (const conceptId of ['exclusivity.entered', 'exclusivity.termination', 'exclusivity.extension']) {
    const item = workspace.draft_items.find(row => row.proposal.concept_id === conceptId);
    assert.equal(item.checked_references.length, 1);
    assert.ok(item.evidence_items.some(evidence => evidence.evidence_span_id
      === item.checked_references[0].evidence_span_id));
    assert.ok(item.evidence_items.some(evidence => evidence.quotation === item.exact_paragraph));
  }
  assert.ok(workspace.publication_summary.blockers.includes('PROCESS_DRAFT_PUBLICATION_DISABLED'));
  await assert.rejects(review.publishReviewedVersion({ analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: 'publication:synthetic-lifecycle', expected_store_version: 0,
    expected_overlay_head_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-fixture' }),
  /PROCESS_DRAFT_PUBLICATION_DISABLED/);
});
