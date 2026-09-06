'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createPhase1AAnalysis, createMemoryPhase1AStore }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { SAME_UNIT_SOURCE_ANCHOR_VERSION }
  = require('../lib/storylines/process-same-unit-source-anchor');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');

const passages = [
  'On June 1, the Prior Board met.',
  'On June 2, the Current Board met and recorded a material event.',
  'No later event was disclosed.'
];

function fixture() {
  const result = createOrderedSectionFixture();
  result.bytes = Buffer.from(passages.join('\n'));
  result.document.canonical_sha256 = sha256(result.bytes);
  result.document.canonical_byte_derivation.canonical_byte_length = result.bytes.length;
  let offset = 0;
  result.source_units = passages.map((text, index) => {
    const start_byte = offset;
    const end_byte = start_byte + Buffer.byteLength(text);
    offset = end_byte + (index < passages.length - 1 ? 1 : 0);
    return { ...result.source_units[index], start_byte, end_byte, text,
      text_sha256: sha256(Buffer.from(text)) };
  });
  result.orderedSection = { ...result.orderedSection, end_byte: result.bytes.length,
    source_unit_ids: result.source_units.map(row => row.source_unit_id),
    structural_segments: result.source_units.slice(0, -1).map(row => ({ kind: 'separator',
      start_byte: row.end_byte, end_byte: row.end_byte + 1,
      text_sha256: sha256(Buffer.from('\n')) })) };
  return result;
}

function proposal(conceptId, value, quotation, support = {}) {
  return { concept_id: conceptId, value, quotation,
    field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
      support[field] ? { origin: 'PRIOR_CONTEXT', evidence_span_ids: support[field] }
        : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
}

test('a mixed reference field keeps exact declared prior support when one raw reference is unresolved', async () => {
  let exactSecondOutput;
  const provider = createModelProvider({ provider: 'offline-mixed-reference', model: 'fixture',
    complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      if (request.sequence_index === 0) {
        return { candidates: [proposal('meeting.occurrence', {
          meeting_date: '2025-06-01', meeting_label: 'Prior Board'
        }, request.source_unit.text)], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence'] } };
      }
      if (request.sequence_index === 1) {
        const prior = request.section_context.candidates.find(row =>
          row.concept_id === 'meeting.occurrence');
        assert(prior);
        const currentMeeting = proposal('meeting.occurrence', {
          meeting_date: '2025-06-02', meeting_label: 'Current Board'
        }, 'the Current Board met');
        const importantValue = { event_date: '2025-06-02', relative_time: null,
          actors: ['Current Board'], subject: 'material event',
          description: 'The Current Board recorded a material event.', conditions: [],
          importance_reason: 'The source describes a material event.',
          related_event_references: [
            { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
              quotation: 'the Current Board met' },
            { kind: 'PRIOR_CONTEXT', concept_id: 'meeting.occurrence',
              candidate_id: 'candidate:unavailable', evidence_span_id: prior.evidence_span_id }
          ] };
        const important = proposal('process.important_event', importantValue,
          request.source_unit.text, { related_event_references: [prior.evidence_span_id] });
        exactSecondOutput = { candidates: [currentMeeting, important], unresolved_references: [],
          proposed_coverage: { state: 'COMPLETE',
            concept_ids: ['meeting.occurrence', 'process.important_event'] } };
        return structuredClone(exactSecondOutput);
      }
      return { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const source = fixture();
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(source),
    store, provider, extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: source.transactionId,
    admission_set_id: source.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'mixed-reference-provenance', ordered_section: source.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'ready', JSON.stringify(snapshot.trust_envelope));
  const prior = snapshot.candidates.find(row => row.value.meeting_label === 'Prior Board');
  const current = snapshot.candidates.find(row => row.value.meeting_label === 'Current Board');
  const important = snapshot.candidates.find(row => row.concept_id === 'process.important_event');
  assert(prior && current && important);
  assert.deepEqual(important.value.related_event_references, [{ kind: 'SOURCE_ANCHOR',
    concept_id: 'meeting.occurrence', document_id: current.document_id,
    source_unit_id: current.source_unit_id, evidence_span_id: current.evidence.evidence_span_id }]);
  assert.deepEqual(important.field_evidence.related_event_references,
    { origin: 'PRIOR_CONTEXT', evidence_span_ids: [prior.evidence.evidence_span_id] });
  assert.deepEqual(important.context_field_support.related_event_references,
    [prior.evidence.evidence_span_id]);
  assert(important.supporting_evidence_span_ids.includes(prior.evidence.evidence_span_id));
  assert(important.supporting_evidence_span_ids.includes(current.evidence.evidence_span_id));
  const unresolved = snapshot.unresolved_references.find(row =>
    row.related_candidate_id === important.candidate_id
      && row.reference_text.includes('candidate:unavailable'));
  assert(unresolved);
  assert.equal(unresolved.state, 'UNRESOLVED');
  const raw = store.listModelRuns(started.analysis_run_id)
    .find(row => row.request.sequence_index === 1).response.output;
  assert.deepEqual(raw, exactSecondOutput);
});

test('unrelated prior evidence cannot support a field that contained only a current source anchor', async () => {
  const provider = createModelProvider({ provider: 'offline-unrelated-prior', model: 'fixture',
    complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      if (request.sequence_index === 0) {
        return { candidates: [proposal('meeting.occurrence', {
          meeting_date: '2025-06-01', meeting_label: 'Prior Board'
        }, request.source_unit.text)], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence'] } };
      }
      if (request.sequence_index === 1) {
        const prior = request.section_context.candidates.find(row =>
          row.concept_id === 'meeting.occurrence');
        const currentMeeting = proposal('meeting.occurrence', {
          meeting_date: '2025-06-02', meeting_label: 'Current Board'
        }, 'the Current Board met');
        const value = { event_date: '2025-06-02', relative_time: null,
          actors: ['Current Board'], subject: 'material event',
          description: 'The Current Board recorded a material event.',
          importance_reason: 'The source describes a material event.', conditions: [],
          related_event_references: [{ kind: 'SOURCE_ANCHOR',
            concept_id: 'meeting.occurrence', quotation: 'the Current Board met' }] };
        return { candidates: [currentMeeting, proposal('process.important_event', value,
          request.source_unit.text, { related_event_references: [prior.evidence_span_id] })],
        unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
          concept_ids: ['meeting.occurrence', 'process.important_event'] } };
      }
      return { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
  const source = fixture();
  const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(source),
    store, provider, extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: source.transactionId,
    admission_set_id: source.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'unrelated-reference-provenance', ordered_section: source.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'partial');
  assert.equal(snapshot.trust_envelope.failure.message, 'PROCESS_REFERENCE_EVIDENCE_INVALID');
});
