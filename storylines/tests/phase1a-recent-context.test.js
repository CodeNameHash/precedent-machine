const test = require('node:test');
const assert = require('node:assert/strict');
const { reconstructSectionContext, rankReconciliationEvidence } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

const selectorVersion = 'ordered-section-context/2.0.0';

function contextFixture() {
  const text = 'The Board discussed the August 11 Proposals again.';
  const units = Array.from({ length: 35 }, (_, sequence_index) => ({ source_unit_id: `unit:${sequence_index}`,
    sequence_index, text_sha256: sha256(Buffer.from(text)) }));
  const unitResults = Object.fromEntries(units.slice(0, -1).map(unit => [unit.source_unit_id, {
    candidates: [{ candidate_id: `candidate:${unit.sequence_index}`, source_unit_id: unit.source_unit_id,
      value: { proposal_label: unit.sequence_index === 0 ? 'August 11 Proposals' : `Unrelated proposal ${unit.sequence_index}` },
      evidence: { verification_state: 'EXACT_UNIQUE_MATCH', evidence_span_id: `evidence:${unit.sequence_index}`,
        quotation: `Exact earlier source ${unit.sequence_index}` } }], unresolved_references: []
  }]));
  return { manifest: { section_manifest_id: 'manifest:test', units }, unitResults, nextSequenceIndex: 34,
    currentUnit: { ...units[34], text }, selectorVersion,
    limits: { max_context_items: 3, max_context_bytes: 4096 } };
}

test('recent selector retains an older exact label match and recent evidence, not the earliest fixed items', () => {
  const fixture = contextFixture();
  const context = reconstructSectionContext(fixture);
  assert.deepEqual(context.packet.candidates.map(row => row.candidate_id), ['candidate:0', 'candidate:33', 'candidate:32']);
  assert.equal(context.checkpoint.context_delivery.state, 'BOUNDED');
  assert.equal(context.checkpoint.context_delivery.omitted_item_count, 31);
  assert.deepEqual(context.overflow, []);
  assert.ok(Buffer.byteLength(JSON.stringify(context.packet)) <= fixture.limits.max_context_bytes);
  assert.deepEqual(reconstructSectionContext(fixture), context);
  fixture.unitResults['unit:10'].candidates[0].value.proposal_label = 'Changed earlier value';
  assert.notEqual(reconstructSectionContext(fixture).checkpoint.context_checkpoint_id, context.checkpoint.context_checkpoint_id);
});

test('mandatory unresolved context omissions are separately visible without inventing reconciliation work', () => {
  const fixture = contextFixture();
  fixture.unitResults['unit:2'].unresolved_references.push({ unresolved_reference_id: 'reference:2',
    source_unit_id: 'unit:2', reference_text: 'earlier proposal', state: 'UNRESOLVED' });
  fixture.limits.max_context_items = 0;
  const context = reconstructSectionContext(fixture);
  assert.equal(context.checkpoint.context_delivery.state, 'DEGRADED');
  assert.equal(context.checkpoint.context_delivery.mandatory_items_omitted, 1);
  assert.deepEqual(context.overflow, []);
});

test('recent selector refuses changed current text and never reads future candidate results', () => {
  const fixture = contextFixture();
  fixture.unitResults['unit:34'] = { candidates: [{ candidate_id: 'future' }] };
  assert.ok(!JSON.stringify(reconstructSectionContext(fixture)).includes('future'));
  fixture.currentUnit.text = 'Changed source';
  assert.throws(() => reconstructSectionContext(fixture), /CURRENT_UNIT_MISMATCH/);
});

test('current paragraph fragments precede old label matches and report required omissions', () => {
  const fixture = contextFixture();
  fixture.manifest.unit_provenance = [32, 33, 34].map(index => ({
    source_unit_id: `unit:${index}`, paragraph_ref: { paragraph_id: 'paragraph:current' }
  }));
  fixture.limits.max_context_items = 1;
  const context = reconstructSectionContext(fixture);
  assert.deepEqual(context.packet.candidates.map(row => row.candidate_id), ['candidate:33']);
  assert.equal(context.checkpoint.context_delivery.state, 'DEGRADED');
  assert.equal(context.checkpoint.context_delivery.mandatory_items_omitted, 1);
});

test('reconciliation retrieval gives each reference its named candidate before distant unrelated evidence', () => {
  const evidence = Array.from({ length: 12 }, (_, index) => ({ candidate_id: `candidate:${index}`,
    evidence_span_id: `evidence:${index}`, source_unit_id: `unit:${index}`, value: {} }));
  const references = [9, 10, 11].map(index => ({ related_candidate_id: `candidate:${index}`,
    source_unit_id: `unit:${index}`, reference_text: 'that proposal' }));
  const ranked = rankReconciliationEvidence(evidence, references,
    new Map(evidence.map((row, index) => [row.source_unit_id, index])));
  assert.deepEqual(ranked.slice(0, 3).map(row => row.candidate_id), ['candidate:9', 'candidate:10', 'candidate:11']);
  assert.equal(new Set(ranked.map(row => row.evidence_span_id)).size, evidence.length);
});

test('reconciliation retains distinct candidates that share one exact quotation', () => {
  const evidence = ['a', 'b'].map(id => ({ candidate_id: `candidate:${id}`,
    evidence_span_id: 'evidence:shared', source_unit_id: 'unit:1', value: {} }));
  const references = evidence.map(row => ({ related_candidate_id: row.candidate_id,
    source_unit_id: 'unit:1', reference_text: 'that proposal' }));
  const ranked = rankReconciliationEvidence(evidence, references, new Map([['unit:1', 1]]));
  assert.deepEqual(ranked.map(row => row.candidate_id), ['candidate:a', 'candidate:b']);
});

async function readSection({ paragraphCount = 100, unresolved = false } = {}) {
  const fixture = createOrderedSectionFixture({ paragraphCount });
  fixture.profile.context_selector_version = selectorVersion;
  fixture.profile.limits.max_context_items = 3;
  const requests = [];
  const provider = createModelProvider({ provider: 'offline-test', model: 'fixture', complete: async request => {
    requests.push(request);
    if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
    return { candidates: [{ concept_id: 'section.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: unresolved && request.sequence_index === 0
      ? [{ reference_text: 'timing not stated', quotation: request.source_unit.text }] : [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['section.fact'] } };
  } });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'recent-context-test', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { result, requests, snapshot: analysis.store.getSnapshot(result.analysis_snapshot_id) };
}

test('full reading with bounded context does not create repeated overflow reconciliation calls', async () => {
  const { result, requests, snapshot } = await readSection();
  assert.equal(result.status, 'ready');
  assert.equal(snapshot.execution_coverage.status, 'COMPLETE');
  assert.equal(snapshot.execution_coverage.processed_source_unit_ids.length, 100);
  assert.equal(snapshot.context_delivery.state, 'BOUNDED');
  assert.equal(snapshot.trust_envelope.coverage_state, 'PARTIAL');
  assert.equal(snapshot.trust_envelope.legal_meaning_state, 'PROPOSED');
  assert.equal(requests.length, 100);
  assert.deepEqual(snapshot.context_overflow_records, []);
  assert.deepEqual(snapshot.reconciliation_batches, []);
});

test('a real unresolved reference remains visible separately from completed source reading', async () => {
  const { result, requests, snapshot } = await readSection({ paragraphCount: 6, unresolved: true });
  assert.equal(result.status, 'ready');
  assert.equal(snapshot.execution_coverage.status, 'COMPLETE');
  assert.equal(snapshot.reference_resolution.state, 'UNRESOLVED');
  assert.equal(snapshot.reference_resolution.unresolved_reference_ids.length, 1);
  assert.equal(requests.filter(row => row.purpose === 'section-reconciliation').length, 1);
  assert.equal(snapshot.trust_envelope.coverage_state, 'PARTIAL');
});
