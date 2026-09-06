const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createFilePhase1AStore, createMemoryPhase1AStore, createPhase1AAnalysis }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');

function rangeFixture() {
  const fixture = createOrderedSectionFixture();
  const [first, omitted, last] = fixture.source_units;
  const outside = 'Outside selected structural scope';
  fixture.bytes = Buffer.concat([fixture.bytes, Buffer.from(`\n${outside}`, 'utf8')]);
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  const exclusion = {
    document_id: fixture.document.document_id,
    start_byte: omitted.start_byte,
    end_byte: last.start_byte,
    text_sha256: sha256(fixture.bytes.subarray(omitted.start_byte, last.start_byte)),
    classification: 'SUBSTANTIVE_NOT_SELECTED',
    opening_heading: omitted.text
  };
  exclusion.exclusion_id = contentId('structural-range-exclusion', exclusion);
  const makeRange = (rangeKey, role, unit, endByte, endHeading) => {
    const boundary = (kind, label, startByte) => ({
      boundary_kind: kind,
      label,
      canonical_start_byte: startByte,
      canonical_end_byte: startByte + Buffer.byteLength(label, 'utf8'),
      raw_start_byte: startByte + 100,
      raw_end_byte: startByte + 200,
      tag_name: 'p',
      structural_signature: '{"tag_name":"p"}',
      named_anchor: null
    });
    const body = {
      document_id: fixture.document.document_id,
      range_key: rangeKey,
      scope_role: role,
      start_byte: unit.start_byte,
      end_byte: endByte,
      text_sha256: sha256(fixture.bytes.subarray(unit.start_byte, endByte)),
      start_heading: unit.text,
      source_unit_ids: [unit.source_unit_id],
      structural_segments: [{ kind: 'separator', start_byte: unit.end_byte, end_byte: endByte,
        text_sha256: sha256(fixture.bytes.subarray(unit.end_byte, endByte)) }],
      structural_provenance: {
        locator_version: 'pinned-structural-range/1.1.0',
        start_boundary: boundary('HEADING', unit.text, unit.start_byte),
        end_boundary: boundary('HEADING', endHeading, endByte)
      }
    };
    return { range_id: contentId('structural-range', body), ...body };
  };
  const ranges = [
    makeRange('BACKGROUND', 'BACKGROUND', first, omitted.start_byte, omitted.text),
    makeRange('DISCLOSED_INTEREST_INTRODUCTION', 'DISCLOSED_INTEREST_INTRODUCTION',
      last, last.end_byte + 1, outside)
  ];
  fixture.source_units = [first, last];
  const sectionBody = {
    collection_version: 'storylines-ordered-structural-range-collection/1.0.0',
    selection_profile_id: 'synthetic-range-selection',
    selection_profile_version: '1.0.0',
    selection_profile_digest: contentId('synthetic-range-profile', ranges),
    document_id: fixture.document.document_id,
    start_byte: first.start_byte,
    end_byte: last.end_byte + 1,
    ranges,
    exclusions: [exclusion],
    source_unit_ids: [first.source_unit_id, last.source_unit_id],
    unit_provenance: [first, last].map((unit, index) => ({
      source_unit_id: unit.source_unit_id,
      paragraph_ref: {
        paragraph_id: `synthetic-paragraph:${index}`,
        start_byte: unit.start_byte,
        end_byte: unit.end_byte,
        fragment_index: 0,
        fragment_count: 1,
        text_kind: 'paragraph'
      },
      range_ref: {
        range_id: ranges[index].range_id,
        range_key: ranges[index].range_key,
        scope_role: ranges[index].scope_role,
        structural_heading: {
          label: unit.text,
          start_byte: unit.start_byte,
          end_byte: unit.end_byte,
          text_sha256: unit.text_sha256
        },
        noncontiguous_with_prior_selected_range: index === 1,
        preceding_exclusion_ids: index === 1 ? [exclusion.exclusion_id] : []
      }
    }))
  };
  fixture.orderedSection = {
    section_id: contentId('ordered-structural-range-collection', sectionBody),
    ...sectionBody
  };
  return fixture;
}

function provider({ failOnceOnSequence = null } = {}) {
  const requests = [];
  let failed = false;
  const model = createModelProvider({
    provider: 'synthetic-recorded-provider',
    model: 'range-aware-test',
    parameters: { live_call: false },
    complete: async (request) => {
      requests.push(structuredClone(request));
      if (request.sequence_index === failOnceOnSequence && !failed) {
        failed = true;
        throw new Error('SYNTHETIC_RANGE_INTERRUPTION');
      }
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      const first = request.sequence_index === 0;
      const prior = request.section_context?.candidates?.[0];
      return {
        candidates: first ? [{
          concept_id: 'section.fact',
          value: { label: 'initial approach' },
          field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } },
          quotation: request.source_unit.text
        }] : [{
          concept_id: 'section.fact',
          value: { label: 'initial approach' },
          field_evidence: { label: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [prior.evidence_span_id] } },
          quotation: request.source_unit.text
        }],
        unresolved_references: first ? [] : [{
          reference_text: 'relative cue after an excluded passage',
          quotation: 'later response'
        }],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['section.fact'] }
      };
    },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 })
  });
  model.requests = requests;
  return model;
}

async function start(fixture, model = provider(), store = createMemoryPhase1AStore()) {
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider: model, store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'synthetic-range-run', ordered_section: fixture.orderedSection });
  return { analysis, model, started };
}

test('range collection binds selected and excluded scope into requests, snapshot and trust', async () => {
  const fixture = rangeFixture();
  const run = await start(fixture);
  const result = await run.analysis.resumeStorylineAnalysis(run.started.analysis_run_id);
  assert.equal(result.status, 'ready');
  const extraction = run.model.requests.filter((request) => request.purpose === 'source-unit-extraction');
  assert.equal(extraction.length, 2);
  assert.equal(extraction[0].prompt_template.template_id, 'storylines-ordered-structural-range-source-unit');
  assert.equal(extraction[1].source_unit.range_ref.noncontiguous_with_prior_selected_range, true);
  assert.equal(extraction[1].source_unit.range_ref.structural_heading.label,
    fixture.paragraphs[2]);
  assert.deepEqual(extraction[1].source_unit.range_ref.preceding_exclusion_ids,
    [fixture.orderedSection.exclusions[0].exclusion_id]);
  assert.equal(extraction[1].section_context.candidates[0].context_scope,
    'NONCONTIGUOUS_PRIOR_RANGE_CONTEXT');
  assert.deepEqual(extraction[1].section_context.candidates[0].crossed_exclusion_ids,
    [fixture.orderedSection.exclusions[0].exclusion_id]);
  const extractionScope = extraction[1].section_context.evidence_scope_index;
  assert.equal(extractionScope.length, 1);
  assert.equal(extractionScope[0].range_ref.range_key, 'BACKGROUND');
  assert.equal(extractionScope[0].anchor_scopes[0].selected_range_relation, 'CROSS_RANGE');
  assert.deepEqual(extractionScope[0].anchor_scopes[0].crossed_exclusion_ids,
    [fixture.orderedSection.exclusions[0].exclusion_id]);
  assert.equal(JSON.stringify(extraction).includes(fixture.paragraphs[1]), false);
  assert.equal(JSON.stringify(extraction[0]).includes(fixture.paragraphs[2]), false);
  assert.ok(extraction.every((request) => Buffer.byteLength(JSON.stringify(request), 'utf8')
    <= fixture.profile.limits.max_extraction_request_bytes));
  const reconciliation = run.model.requests.find((request) => request.purpose === 'section-reconciliation');
  assert.equal(reconciliation.prompt_template.template_id,
    'storylines-ordered-structural-range-reconciliation');
  assert.equal(reconciliation.structural_exclusions[0].classification, 'SUBSTANTIVE_NOT_SELECTED');
  assert.equal(reconciliation.work_items[0].range_ref.noncontiguous_with_prior_selected_range, true);
  assert.ok(reconciliation.evidence_index.some((item) => item.range_ref.range_key === 'BACKGROUND'));
  const laterCandidate = reconciliation.evidence_index.find((item) =>
    item.range_ref.range_key === 'DISCLOSED_INTEREST_INTRODUCTION');
  const supportId = laterCandidate.supporting_evidence[0].evidence_span_id;
  const primaryScope = reconciliation.evidence_scope_index.find((item) =>
    item.evidence_span_id === laterCandidate.evidence_span_id);
  const supportScope = reconciliation.evidence_scope_index.find((item) => item.evidence_span_id === supportId);
  assert.equal(primaryScope.anchor_scopes[0].selected_range_relation, 'SAME_RANGE');
  assert.deepEqual(primaryScope.anchor_scopes[0].crossed_exclusion_ids, []);
  assert.equal(supportScope.anchor_scopes[0].selected_range_relation, 'CROSS_RANGE');
  assert.deepEqual(supportScope.anchor_scopes[0].crossed_exclusion_ids,
    [fixture.orderedSection.exclusions[0].exclusion_id]);
  assert.equal(JSON.stringify(reconciliation.evidence_scope_index).includes(fixture.paragraphs[1]), false);

  const snapshot = run.analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.source_scope.state, 'PARTIAL');
  assert.equal(snapshot.source_scope.basis, 'SELECTED_STRUCTURAL_RANGES');
  assert.equal(snapshot.source_scope.whole_filing_complete, false);
  assert.deepEqual(snapshot.source_scope, snapshot.trust_envelope.source_scope);
  assert.equal(snapshot.source_scope.selected_ranges.length, 2);
  assert.equal(snapshot.source_scope.excluded_ranges[0].classification, 'SUBSTANTIVE_NOT_SELECTED');
  assert.equal(snapshot.unresolved_references[0].state, 'UNRESOLVED');
  assert.equal(snapshot.execution_coverage.status, 'COMPLETE');
  assert.equal(snapshot.trust_envelope.coverage_state, 'PARTIAL');
});

test('legacy ordered sections retain the old prompt and omit range scope fields', async () => {
  const fixture = createOrderedSectionFixture();
  const model = createModelProvider({ provider: 'synthetic-recorded-provider', model: 'legacy-prompt-test',
    complete: async () => ({ candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }),
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider: model,
    store: createMemoryPhase1AStore(), extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'legacy-range-control', ordered_section: fixture.orderedSection });
  await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const requests = analysis.store.listModelRuns(started.analysis_run_id);
  assert.ok(requests.every((record) => record.request.prompt_template.template_id
    === 'storylines-ordered-section-source-unit'));
  const snapshot = analysis.store.getSnapshot(analysis.store.getRun(started.analysis_run_id).analysis_snapshot_id);
  assert.equal(Object.hasOwn(snapshot, 'source_scope'), false);
  assert.equal(Object.hasOwn(snapshot.trust_envelope, 'source_scope'), false);
});

test('range context keeps every immediately preceding paragraph item ahead of older unresolved backlog', () => {
  const fixture = createOrderedSectionFixture();
  const rangeRef = {
    range_id: 'range:one', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
    structural_heading: { label: 'Background', start_byte: 0, end_byte: 10, text_sha256: 'a'.repeat(64) },
    noncontiguous_with_prior_selected_range: false, preceding_exclusion_ids: []
  };
  const manifest = {
    section_manifest_id: 'manifest:priority',
    collection_version: 'storylines-ordered-structural-range-collection/1.0.0',
    units: fixture.source_units.map((unit, sequenceIndex) => ({ ...unit, sequence_index: sequenceIndex })),
    unit_provenance: fixture.source_units.map((unit, index) => ({
      source_unit_id: unit.source_unit_id,
      paragraph_ref: { paragraph_id: `html-paragraph:${index}`, start_byte: unit.start_byte,
        end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' },
      range_ref: rangeRef
    })),
    ranges: [], exclusions: [], source_scope: { state: 'SELECTED_RANGES_ONLY' }
  };
  const oldEvidence = { evidence_span_id: 'evidence:old', source_unit_id: fixture.source_units[0].source_unit_id,
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const recentEvidence = { evidence_span_id: 'evidence:recent', source_unit_id: fixture.source_units[1].source_unit_id,
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const unitResults = {
    [fixture.source_units[0].source_unit_id]: { candidates: [], unresolved_references: [{
      unresolved_reference_id: 'reference:old', source_unit_id: fixture.source_units[0].source_unit_id,
      state: 'UNRESOLVED', evidence_span_id: oldEvidence.evidence_span_id, evidence: oldEvidence
    }] },
    [fixture.source_units[1].source_unit_id]: { candidates: [{
      candidate_id: 'candidate:recent', concept_id: 'section.fact', value: { label: 'recent paragraph' },
      source_unit_id: fixture.source_units[1].source_unit_id, evidence_span_id: recentEvidence.evidence_span_id,
      evidence: recentEvidence, supporting_evidence: []
    }], unresolved_references: [] }
  };
  const limits = { max_context_items: 1, max_context_bytes: 16 * 1024 };
  const rangeContext = reconstructSectionContext({ manifest, unitResults, nextSequenceIndex: 2, limits,
    currentUnit: fixture.source_units[2], selectorVersion: 'ordered-structural-range-context/1.0.0' });
  assert.deepEqual(rangeContext.packet.candidates.map((item) => item.candidate_id), ['candidate:recent']);
  assert.equal(rangeContext.packet.unresolved_references.length, 0);
  assert.equal(rangeContext.packet.delivery_summary.mandatory_items_omitted, 1);
  assert.notEqual(rangeContext.packet.delivery_summary.omitted_item_digest,
    contentId('ordered-context-omissions', []));

  const legacyContext = reconstructSectionContext({ manifest, unitResults, nextSequenceIndex: 2, limits,
    currentUnit: fixture.source_units[2], selectorVersion: 'ordered-section-context/2.0.0' });
  assert.deepEqual(legacyContext.packet.unresolved_references.map((item) => item.unresolved_reference_id),
    ['reference:old']);
  assert.equal(Object.hasOwn(legacyContext.packet, 'evidence_scope_index'), false);
});

test('tampered substantive exclusions fail before a model call', async () => {
  for (const mutate of [
    (section) => { section.exclusions[0].classification = 'furniture'; },
    (section) => { section.exclusions[0].end_byte -= 1; },
    (section) => { section.exclusions[0].text_sha256 = '0'.repeat(64); }
  ]) {
    const fixture = rangeFixture();
    mutate(fixture.orderedSection);
    const model = provider();
    await assert.rejects(start(fixture, model), /ORDERED_SECTION_(EXCLUSION_INVALID|RANGE_COLLECTION_GAP)/);
    assert.equal(model.callCount, 0);
  }
});

test('range collection cold resume repeats the exact next new request without using a legacy response', async (t) => {
  const fixture = rangeFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-resume-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const interrupted = provider({ failOnceOnSequence: 1 });
  const first = await start(fixture, interrupted, createFilePhase1AStore({ directory }));
  const partial = await first.analysis.resumeStorylineAnalysis(first.started.analysis_run_id);
  assert.equal(partial.status, 'partial');

  const resumedProvider = provider();
  const resumed = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider: resumedProvider, store: createFilePhase1AStore({ directory }), extractionProfile: fixture.profile });
  const completed = await resumed.resumeStorylineAnalysis(first.started.analysis_run_id);
  const uninterrupted = await start(fixture, provider());
  const uninterruptedResult = await uninterrupted.analysis.resumeStorylineAnalysis(uninterrupted.started.analysis_run_id);
  const resumedRequest = resumedProvider.requests.find((request) => request.sequence_index === 1);
  const uninterruptedRequest = uninterrupted.model.requests.find((request) => request.sequence_index === 1);
  assert.deepEqual(resumedRequest, uninterruptedRequest);
  assert.equal(resumedRequest.prompt_template.template_id,
    'storylines-ordered-structural-range-source-unit');
  assert.equal(completed.analysis_snapshot_id, uninterruptedResult.analysis_snapshot_id);
});
