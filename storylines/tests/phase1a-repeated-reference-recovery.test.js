const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryPhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

function fixtureWithParagraphs(paragraphs) {
  const fixture = createOrderedSectionFixture({ paragraphCount: paragraphs.length });
  fixture.paragraphs = paragraphs;
  fixture.bytes = Buffer.from(paragraphs.join('\n'), 'utf8');
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = paragraphs.map((text, index) => {
    const start_byte = offset;
    offset += Buffer.byteLength(text, 'utf8');
    const unit = { source_unit_id: `recovery-unit:${index + 1}`, document_id: fixture.document.document_id,
      ordinal: index + 1, start_byte, end_byte: offset, text, text_sha256: sha256(Buffer.from(text, 'utf8')) };
    offset += 1;
    return unit;
  });
  fixture.orderedSection = { section_id: 'synthetic-section:recovery', document_id: fixture.document.document_id,
    start_byte: 0, end_byte: fixture.bytes.length,
    source_unit_ids: fixture.source_units.map(unit => unit.source_unit_id),
    structural_segments: fixture.source_units.slice(0, -1).map(unit => ({ kind: 'separator',
      start_byte: unit.end_byte, end_byte: unit.end_byte + 1, text_sha256: sha256(Buffer.from('\n')) })) };
  return fixture;
}

async function run({ paragraphs, complete, profile = PROCESS_EXTRACTION_PROFILE, key }) {
  const fixture = fixtureWithParagraphs(paragraphs);
  let providerCalls = 0;
  const provider = createModelProvider({ provider: 'offline-test', model: key, parameters: { live_call: false },
    complete: async request => { providerCalls += 1; return complete(request); },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: structuredClone(profile) });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: key, ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, fixture, providerCalls, result,
    snapshot: analysis.store.getSnapshot(result.analysis_snapshot_id) };
}

function emptyOutput(unresolved_references = []) {
  return { candidates: [], unresolved_references,
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
}

async function runOpenWorldClarification({ key, revisedValue, fieldEvidence }) {
  const text = 'Original candidate. Independent support. same phrase, same phrase';
  return run({ paragraphs: [text], key, complete: async request => {
    if (request.purpose === 'section-reconciliation') {
      const reference = request.work_items[0];
      const candidate = request.evidence_index.find(item => item.concept_id === 'process.subject');
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
        revised_value: revisedValue,
        field_evidence: fieldEvidence(request.evidence_index.find(item => item.concept_id === 'process.corroboration'))
      }], links: [] };
    }
    return { candidates: [
      { concept_id: 'process.subject', value: { label: 'original', detail: 'retained' },
        quotation: 'Original candidate.', field_evidence: {
          label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          detail: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } },
      { concept_id: 'process.corroboration', value: { support: 'independent' },
        quotation: 'Independent support.', field_evidence: {
          support: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } }
    ], unresolved_references: [{ reference_text: 'same', quotation: 'same phrase' }],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.subject', 'process.corroboration'] } };
  } });
}

test('repeated Unicode unresolved quotations widen to explicit whole-unit context without mutating raw output', async () => {
  const text = 'Pfizer’s offer returned. Pfizer’s offer returned. Metsera’s plan changed. Metsera’s plan changed.';
  const raw = emptyOutput([
    { reference_text: 'repeated deal term', quotation: 'Pfizer’s offer' },
    { reference_text: 'repeated deal term', quotation: 'Metsera’s plan' }
  ]);
  const before = structuredClone(raw);
  const result = await run({ paragraphs: [text], key: 'repeated-unicode', complete: async request => (
    request.purpose === 'section-reconciliation'
      ? { resolved_reference_ids: [], clarifications: [], links: [] } : raw
  ) });
  assert.deepEqual(raw, before);
  assert.equal(result.result.status, 'ready');
  assert.equal(result.snapshot.unresolved_references.length, 2);
  assert.equal(new Set(result.snapshot.unresolved_references.map(row => row.unresolved_reference_id)).size, 2);
  for (const reference of result.snapshot.unresolved_references) {
    assert.equal(reference.reported_quotation_match_count, 2);
    assert.equal(reference.reported_quotation_sha256,
      sha256(Buffer.from(reference.reported_quotation, 'utf8')));
    assert.equal(reference.evidence_normalization, 'AMBIGUOUS_QUOTATION_WIDENED_TO_SOURCE_UNIT');
    assert.equal(reference.evidence_normalization_version, '1.0.0');
    assert.equal(reference.evidence_role, 'CONTEXT_ONLY');
    assert.equal(reference.evidence.quotation, text);
    assert.equal(reference.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  }
});

test('absent quotations and empty reference text still fail closed', async () => {
  const absent = await run({ paragraphs: ['Only saved source text.'], key: 'absent-reference',
    complete: async () => emptyOutput([{ reference_text: 'missing', quotation: 'not present' }]) });
  assert.equal(absent.result.status, 'partial');
  assert.equal(absent.analysis.store.getRun(absent.result.analysis_run_id).failure.message,
    'UNRESOLVED_REFERENCE_EVIDENCE_INVALID');
  const empty = await run({ paragraphs: ['Only saved source text.'], key: 'empty-reference',
    complete: async () => emptyOutput([{ reference_text: '', quotation: 'saved source' }]) });
  assert.equal(empty.result.status, 'partial');
  assert.equal(empty.analysis.store.getRun(empty.result.analysis_run_id).failure.message,
    'UNRESOLVED_REFERENCE_INVALID');
});

test('legacy unresolved references and candidate quotation rules do not change', async () => {
  const text = 'same phrase, same phrase';
  const fixture = createOrderedSectionFixture({ paragraphCount: 1 });
  const legacy = await run({ paragraphs: [text], profile: fixture.profile, key: 'legacy-ambiguous',
    complete: async () => emptyOutput([{ reference_text: 'same', quotation: 'same phrase' }]) });
  assert.equal(legacy.result.status, 'partial');
  assert.equal(legacy.analysis.store.getRun(legacy.result.analysis_run_id).failure.message,
    'UNRESOLVED_REFERENCE_EVIDENCE_INVALID');

  const process = await run({ paragraphs: [text], key: 'candidate-ambiguous', complete: async request => (
    request.purpose === 'section-reconciliation'
      ? { resolved_reference_ids: [], clarifications: [], links: [] }
      : { candidates: [{ concept_id: 'process.other', value: { label: 'same' }, quotation: 'same phrase',
        field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.other'] } }
  ) });
  assert.equal(process.result.status, 'ready');
  assert.equal(process.snapshot.candidates[0].evidence.verification_state, 'AMBIGUOUS_MATCH');
  assert.equal(process.snapshot.candidates[0].disposition, 'review_queue');
});

test('fatal partial snapshots retain accumulated unresolved records and matching IDs', async () => {
  const result = await run({ paragraphs: ['A unique earlier reference.', 'A later unit fails.'],
    key: 'partial-unresolved-records', complete: async request => {
      if (request.sequence_index === 1) throw new Error('SYNTHETIC_STOP');
      return emptyOutput([{ reference_text: 'earlier', quotation: 'unique earlier reference' }]);
    } });
  assert.equal(result.result.status, 'partial');
  assert.equal(result.snapshot.unresolved_references.length, 1);
  assert.deepEqual(result.snapshot.reference_resolution.unresolved_reference_ids,
    result.snapshot.unresolved_references.map(row => row.unresolved_reference_id));
});

test('whole-unit context alone cannot resolve a normalised unresolved reference', async () => {
  const text = 'Candidate fact. same phrase, same phrase';
  const result = await run({ paragraphs: [text], key: 'context-only-resolution', complete: async request => {
    if (request.purpose === 'section-reconciliation') {
      const reference = request.work_items[0];
      const candidate = request.evidence_index[0];
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
        revised_value: { label: 'changed' },
        field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }
      }], links: [] };
    }
    return { candidates: [{ concept_id: 'process.other', value: { label: 'original' }, quotation: 'Candidate fact.',
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [{ reference_text: 'same', quotation: 'same phrase' }],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.other'] } };
  } });
  assert.equal(result.result.status, 'partial');
  assert.equal(result.analysis.store.getRun(result.result.analysis_run_id).failure.message,
    'NORMALIZED_REFERENCE_CONTEXT_ONLY');
  assert.equal(result.snapshot.unresolved_references[0].state, 'UNRESOLVED');
});

test('a candidate cannot relabel its own primary evidence as corroboration', async () => {
  const text = 'Candidate fact. same phrase, same phrase';
  const result = await run({ paragraphs: [text], key: 'self-corroborated-normalized-resolution', complete: async request => {
    if (request.purpose === 'section-reconciliation') {
      const reference = request.work_items[0];
      const candidate = request.evidence_index[0];
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
        revised_value: { label: 'changed' },
        field_evidence: { label: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [candidate.evidence_span_id] } }
      }], links: [] };
    }
    return { candidates: [{ concept_id: 'process.other', value: { label: 'original' }, quotation: 'Candidate fact.',
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [{ reference_text: 'same', quotation: 'same phrase' }],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.other'] } };
  } });
  assert.equal(result.result.status, 'partial');
  assert.equal(result.analysis.store.getRun(result.result.analysis_run_id).failure.message,
    'NORMALIZED_REFERENCE_CONTEXT_ONLY');
});

test('a typed meeting date can use a second exact span to corroborate normalised context', async () => {
  const text = 'Board meeting occurred. Dated September 14, 2025. September meeting was discussed. September meeting remained relevant.';
  const result = await run({ paragraphs: [text], key: 'corroborated-normalized-resolution', complete: async request => {
    if (request.purpose === 'section-reconciliation') {
      const reference = request.work_items[0];
      const meeting = request.evidence_index.find(item => item.concept_id === 'meeting.occurrence');
      const dated = request.evidence_index.find(item => item.concept_id === 'process.other');
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: meeting.candidate_id,
        revised_value: { meeting_date: '2025-09-14', meeting_label: 'Board meeting' },
        field_evidence: {
          meeting_date: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [dated.evidence_span_id] },
          meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        }
      }], links: [] };
    }
    return { candidates: [
      { concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: 'Board meeting' },
        quotation: 'Board meeting occurred.', field_evidence: {
          meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } },
      { concept_id: 'process.other', value: { date_text: 'September 14, 2025' },
        quotation: 'Dated September 14, 2025.', field_evidence: {
          date_text: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } }
    ], unresolved_references: [{ reference_text: 'September meeting', quotation: 'September meeting' }],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence', 'process.other'] } };
  } });
  assert.equal(result.result.status, 'ready');
  assert.equal(result.snapshot.unresolved_references[0].state, 'RESOLVED');
  const clarification = result.snapshot.revisions.find(revision => revision.prior_revision_id);
  assert.equal(clarification.proposed_value.meeting_date, '2025-09-14');
  assert.equal(clarification.unresolved_reference_evidence_role, 'CONTEXT_ONLY');
  assert.equal(clarification.unresolved_reference_evidence_normalization,
    'AMBIGUOUS_QUOTATION_WIDENED_TO_SOURCE_UNIT');
});

test('identical revised values cannot mark normalised context resolved', async () => {
  const result = await runOpenWorldClarification({ key: 'identical-normalized-resolution',
    revisedValue: { label: 'original', detail: 'retained' },
    fieldEvidence: support => ({
      label: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [support.evidence_span_id] },
      detail: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
    }) });
  assert.equal(result.result.status, 'partial');
  assert.equal(result.analysis.store.getRun(result.result.analysis_run_id).failure.message,
    'NORMALIZED_REFERENCE_CONTEXT_ONLY');
});

test('omitting an original open-world field cannot hide an unsupported deletion', async () => {
  const result = await runOpenWorldClarification({ key: 'deleted-field-normalized-resolution',
    revisedValue: { label: 'original' },
    fieldEvidence: support => ({
      label: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [support.evidence_span_id] }
    }) });
  assert.equal(result.result.status, 'partial');
  assert.equal(result.analysis.store.getRun(result.result.analysis_run_id).failure.message,
    'NORMALIZED_REFERENCE_CONTEXT_ONLY');
});
