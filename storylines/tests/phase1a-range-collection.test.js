const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createFilePhase1AStore, createMemoryPhase1AStore, createPhase1AAnalysis }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest, reconstructSectionContext }
  = require('../lib/storylines/phase1a-section-context');
const { createStructuralGroupId } = require('../lib/storylines/background-section-source');
const { STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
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

function refreshRangeCollectionId(section) {
  const body = Object.fromEntries(Object.entries(section)
    .filter(([key]) => key !== 'section_id'));
  section.section_id = contentId('ordered-structural-range-collection', body);
}

function v2RangeFixture() {
  const fixture = rangeFixture();
  const section = structuredClone(fixture.orderedSection);
  const groups = fixture.source_units.map((unit, index) => {
    const paragraph = section.unit_provenance[index].paragraph_ref;
    const body = { schema: 'storylines-source-unit-structural-group/1.0.0',
      document_id: fixture.document.document_id, group_kind: 'BLOCK', group_tag_name: 'p',
      group_raw_start_byte: 1000 + index * 100, group_raw_end_byte: 1050 + index * 100,
      group_structural_signature: '{"tag_name":"p"}', members: [{ source_unit_id: unit.source_unit_id,
        start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256,
        paragraph_id: paragraph.paragraph_id, paragraph_fragment_index: paragraph.fragment_index,
        paragraph_fragment_count: paragraph.fragment_count, group_member_index: 0,
        group_member_count: 1 }] };
    return { structural_group_id: createStructuralGroupId(body), ...body };
  });
  section.collection_version = STRUCTURAL_RANGE_COLLECTION_VERSION_V2;
  section.structural_groups = groups;
  section.ranges.forEach((range, index) => {
    range.structural_group_ids = [groups[index].structural_group_id];
    const body = Object.fromEntries(Object.entries(range).filter(([key]) => key !== 'range_id'));
    range.range_id = contentId('structural-range', body);
    section.unit_provenance[index].range_ref.range_id = range.range_id;
    section.unit_provenance[index].structural_group_ref = {
      structural_group_id: groups[index].structural_group_id, group_member_index: 0,
      group_member_count: 1
    };
  });
  refreshRangeCollectionId(section);
  fixture.orderedSection = section;
  return fixture;
}

test('V2 manifest refuses one group crossing two selected ranges after all IDs are recomputed', () => {
  const fixture = v2RangeFixture();
  const build = orderedSection => buildOrderedSectionManifest({ admission: {
    documents: [fixture.document], documentBytes: new Map([[fixture.document.document_id, fixture.bytes]]),
    sourceUnits: fixture.source_units }, admissionSetId: fixture.admissionSetId, orderedSection });
  assert.doesNotThrow(() => build(fixture.orderedSection));

  const altered = structuredClone(fixture.orderedSection);
  const members = altered.structural_groups.flatMap(group => group.members)
    .map((member, index, rows) => ({ ...member, group_member_index: index,
      group_member_count: rows.length }));
  const groupBody = { ...Object.fromEntries(Object.entries(altered.structural_groups[0])
    .filter(([key]) => key !== 'structural_group_id')), members };
  const crossed = { structural_group_id: createStructuralGroupId(groupBody), ...groupBody };
  altered.structural_groups = [crossed];
  altered.ranges.forEach(range => {
    range.structural_group_ids = [crossed.structural_group_id];
    const body = Object.fromEntries(Object.entries(range).filter(([key]) => key !== 'range_id'));
    range.range_id = contentId('structural-range', body);
  });
  altered.unit_provenance.forEach((row, index) => {
    row.range_ref.range_id = altered.ranges[index].range_id;
    row.structural_group_ref = { structural_group_id: crossed.structural_group_id,
      group_member_index: index, group_member_count: members.length };
  });
  refreshRangeCollectionId(altered);
  assert.throws(() => build(altered), /ORDERED_SECTION_SELECTED_RANGE_GROUPS_INVALID/);
});

function oversizedNextUnitFixture() {
  const fixture = createOrderedSectionFixture();
  const paragraphs = [fixture.paragraphs[0], 'y'.repeat(20 * 1024), fixture.paragraphs[2]];
  fixture.paragraphs = paragraphs;
  fixture.bytes = Buffer.from(paragraphs.join('\n'), 'utf8');
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = paragraphs.map((text, index) => {
    const startByte = offset;
    const endByte = startByte + Buffer.byteLength(text, 'utf8');
    offset = endByte + 1;
    return { source_unit_id: `synthetic-large-unit:${index + 1}`,
      document_id: fixture.document.document_id, ordinal: index + 1,
      start_byte: startByte, end_byte: endByte, text, text_sha256: sha256(Buffer.from(text, 'utf8')) };
  });
  fixture.orderedSection = {
    section_id: 'synthetic-section:large-middle-unit',
    document_id: fixture.document.document_id,
    start_byte: 0,
    end_byte: fixture.bytes.length,
    source_unit_ids: fixture.source_units.map(unit => unit.source_unit_id),
    structural_segments: fixture.source_units.slice(0, -1).map(unit => ({
      kind: 'separator', start_byte: unit.end_byte, end_byte: unit.end_byte + 1,
      text_sha256: sha256(Buffer.from('\n'))
    }))
  };
  fixture.profile.limits.max_source_unit_bytes = 24 * 1024;
  fixture.profile.limits.max_extraction_request_bytes = 12 * 1024;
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

function oversizedContextProvider({ failOnSecond = false } = {}) {
  const requests = [];
  const model = createModelProvider({
    provider: 'synthetic-recorded-provider',
    model: 'full-request-budget-test',
    parameters: { live_call: false },
    complete: async (request) => {
      requests.push(structuredClone(request));
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      if (request.sequence_index === 1 && failOnSecond) throw new Error('SECOND_REQUEST_INTERRUPTED');
      return {
        candidates: request.sequence_index === 0 ? [{
          concept_id: 'section.fact',
          value: { label: 'x'.repeat(20 * 1024) },
          field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } },
          quotation: request.source_unit.text
        }] : [],
        unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: request.sequence_index === 0
          ? ['section.fact'] : [] }
      };
    },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 })
  });
  model.requests = requests;
  return model;
}

async function legacyOversizedCheckpointState() {
  const fixture = rangeFixture();
  fixture.profile.limits.max_extraction_request_bytes = 12 * 1024;
  const interruptedProvider = oversizedContextProvider({ failOnSecond: true });
  const interrupted = await start(fixture, interruptedProvider);
  await interrupted.analysis.resumeStorylineAnalysis(interrupted.started.analysis_run_id);
  const saved = interrupted.analysis.store.getRun(interrupted.started.analysis_run_id);
  const legacy = reconstructSectionContext({
    manifest: saved.section_manifest,
    unitResults: saved.unit_results,
    nextSequenceIndex: 1,
    limits: saved.extraction_profile.limits,
    currentUnit: fixture.source_units[1],
    selectorVersion: 'ordered-structural-range-context/1.0.0'
  });
  saved.status = 'partial';
  saved.completed_source_unit_ids = [fixture.source_units[0].source_unit_id];
  saved.failed_source_unit_ids = [fixture.source_units[1].source_unit_id];
  saved.unit_results = { [fixture.source_units[0].source_unit_id]: saved.unit_results[fixture.source_units[0].source_unit_id] };
  saved.context_checkpoints = { 0: saved.context_checkpoints[0], 1: legacy.checkpoint };
  saved.failure = { stage: 'source-unit-extraction', source_unit_id: fixture.source_units[1].source_unit_id,
    message: 'ORDERED_EXTRACTION_REQUEST_BOUND_EXCEEDED' };
  saved.analysis_snapshot_id = null;
  const completedFirst = interrupted.analysis.store.listModelRuns(saved.analysis_run_id)
    .find(record => record.status === 'COMPLETED' && record.request.sequence_index === 0);
  const store = createMemoryPhase1AStore();
  store.putRun(saved);
  store.putModelRun(completedFirst);
  return { fixture, store, saved, legacy, completedFirst };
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

test('structural heading key order does not change manifest, request or prompt identity', async () => {
  const baselineFixture = rangeFixture();
  const baseline = await start(baselineFixture, provider());
  const baselineResult = await baseline.analysis.resumeStorylineAnalysis(
    baseline.started.analysis_run_id);
  assert.equal(baselineResult.status, 'ready');

  const reorderedFixture = rangeFixture();
  for (const row of reorderedFixture.orderedSection.unit_provenance) {
    const heading = row.range_ref.structural_heading;
    row.range_ref.structural_heading = {
      text_sha256: heading.text_sha256,
      end_byte: heading.end_byte,
      label: heading.label,
      start_byte: heading.start_byte
    };
  }
  assert.notEqual(
    JSON.stringify(reorderedFixture.orderedSection.unit_provenance[0].range_ref.structural_heading),
    JSON.stringify(baselineFixture.orderedSection.unit_provenance[0].range_ref.structural_heading));
  const reordered = await start(reorderedFixture, provider());
  const reorderedResult = await reordered.analysis.resumeStorylineAnalysis(
    reordered.started.analysis_run_id);
  assert.equal(reorderedResult.status, 'ready');

  const baselineRun = baseline.analysis.store.getRun(baseline.started.analysis_run_id);
  const reorderedRun = reordered.analysis.store.getRun(reordered.started.analysis_run_id);
  assert.equal(reorderedRun.section_manifest.section_manifest_id,
    baselineRun.section_manifest.section_manifest_id);
  const baselineRecords = baseline.analysis.store.listModelRuns(baseline.started.analysis_run_id);
  const reorderedRecords = reordered.analysis.store.listModelRuns(reordered.started.analysis_run_id);
  assert.deepEqual(reorderedRecords.map(record => record.request_digest),
    baselineRecords.map(record => record.request_digest));
  assert.deepEqual(reorderedRecords.map(record => record.prompt_template_digest),
    baselineRecords.map(record => record.prompt_template_digest));
  assert.deepEqual(reorderedRecords.map(record => record.request.prompt_template.template_id),
    baselineRecords.map(record => record.request.prompt_template.template_id));
});

test('structural heading shape and exclusion lists remain exact', async t => {
  for (const [name, mutate] of [
    ['extra heading field', heading => { heading.unexpected = true; }],
    ['missing heading field', heading => { delete heading.text_sha256; }],
    ['wrong heading field type', heading => { heading.start_byte = String(heading.start_byte); }]
  ]) {
    await t.test(name, async () => {
      const fixture = rangeFixture();
      mutate(fixture.orderedSection.unit_provenance[0].range_ref.structural_heading);
      refreshRangeCollectionId(fixture.orderedSection);
      const model = provider();
      await assert.rejects(start(fixture, model), /ORDERED_SECTION_RANGE_PROVENANCE_INVALID/);
      assert.equal(model.callCount, 0);
    });
  }

  await t.test('changed exclusion array contents', async () => {
    const fixture = rangeFixture();
    const rangeRef = fixture.orderedSection.unit_provenance[1].range_ref;
    rangeRef.preceding_exclusion_ids = [
      `structural-range-exclusion:${'f'.repeat(64)}`,
      ...rangeRef.preceding_exclusion_ids
    ];
    refreshRangeCollectionId(fixture.orderedSection);
    const model = provider();
    await assert.rejects(start(fixture, model), /ORDERED_SECTION_RANGE_PROVENANCE_INVALID/);
    assert.equal(model.callCount, 0);
  });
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

test('range extraction budgets the complete rendered request and exposes mandatory context omission', async () => {
  const fixture = rangeFixture();
  fixture.profile.limits.max_extraction_request_bytes = 12 * 1024;
  const model = oversizedContextProvider();
  const run = await start(fixture, model);
  const result = await run.analysis.resumeStorylineAnalysis(run.started.analysis_run_id);
  assert.equal(result.status, 'ready');
  const extraction = model.requests.filter(request => request.purpose === 'source-unit-extraction');
  assert.equal(extraction.length, 2);
  assert.ok(extraction.every(request => Buffer.byteLength(JSON.stringify(request), 'utf8')
    <= fixture.profile.limits.max_extraction_request_bytes));
  assert.equal(extraction[1].section_context.candidates.length, 0);
  assert.equal(extraction[1].section_context.delivery_summary.state, 'DEGRADED');
  assert.equal(extraction[1].section_context.delivery_summary.mandatory_items_omitted, 1);
  const snapshot = run.analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.context_delivery.state, 'DEGRADED');
});

test('an oversized fixed next-unit envelope preserves the completed current unit before refusal', async () => {
  const fixture = oversizedNextUnitFixture();
  const model = oversizedContextProvider();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider: model, store: createMemoryPhase1AStore(), extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'fixed-next-envelope', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'partial');
  const run = analysis.store.getRun(started.analysis_run_id);
  assert.deepEqual(run.completed_source_unit_ids, [fixture.source_units[0].source_unit_id]);
  assert.deepEqual(run.failed_source_unit_ids, [fixture.source_units[1].source_unit_id]);
  assert.equal(run.failure.message, 'ORDERED_EXTRACTION_REQUEST_BOUND_EXCEEDED');
  assert.equal(model.callCount, 1);
});

test('an unused oversized speculative checkpoint is replaced without changing prior request identity', async () => {
  const state = await legacyOversizedCheckpointState();
  const beforeFirstCheckpoint = structuredClone(state.saved.context_checkpoints[0]);
  const beforeFirstModelRun = structuredClone(state.completedFirst);
  const interruptedModel = oversizedContextProvider({ failOnSecond: true });
  const interrupted = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(state.fixture),
    provider: interruptedModel, store: state.store, extractionProfile: state.fixture.profile });
  const partial = await interrupted.resumeStorylineAnalysis(state.saved.analysis_run_id);
  assert.equal(partial.status, 'partial');
  assert.equal(state.store.getRun(state.saved.analysis_run_id).context_checkpoint_recoveries.length, 1);
  const model = oversizedContextProvider();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(state.fixture),
    provider: model, store: state.store, extractionProfile: state.fixture.profile });
  const result = await analysis.resumeStorylineAnalysis(state.saved.analysis_run_id);
  assert.equal(result.status, 'ready');
  const finalRun = state.store.getRun(state.saved.analysis_run_id);
  assert.deepEqual(finalRun.context_checkpoints[0], beforeFirstCheckpoint);
  assert.deepEqual(state.store.listModelRuns(state.saved.analysis_run_id)
    .find(record => record.model_run_id === beforeFirstModelRun.model_run_id), beforeFirstModelRun);
  assert.notEqual(finalRun.context_checkpoints[1].context_checkpoint_id,
    state.legacy.checkpoint.context_checkpoint_id);
  assert.equal(finalRun.context_checkpoint_recoveries.length, 1);
  const recovery = finalRun.context_checkpoint_recoveries[0];
  assert.equal(recovery.schema, 'storylines-context-checkpoint-recovery/1.0.0');
  assert.equal(recovery.recovery_algorithm_version, 'storylines-context-checkpoint-recovery/1.0.0');
  assert.equal(recovery.previous_context_checkpoint_id,
    state.legacy.checkpoint.context_checkpoint_id);
  assert.ok(recovery.previous_request_bytes > state.fixture.profile.limits.max_extraction_request_bytes);
  assert.ok(recovery.replacement_request_bytes <= state.fixture.profile.limits.max_extraction_request_bytes);
  const secondRequest = model.requests.find(request => request.sequence_index === 1);
  assert.equal(secondRequest.preceding_context_checkpoint.context_checkpoint_id,
    finalRun.context_checkpoints[1].context_checkpoint_id);
  assert.ok(Buffer.byteLength(JSON.stringify(secondRequest), 'utf8')
    <= state.fixture.profile.limits.max_extraction_request_bytes);
});

test('a missing or changed current checkpoint cannot use speculative recovery', async () => {
  for (const replacement of [null, { context_checkpoint_id: `section-context-checkpoint:${'f'.repeat(64)}` }]) {
    const state = await legacyOversizedCheckpointState();
    const run = state.store.getRun(state.saved.analysis_run_id);
    if (replacement) run.context_checkpoints[1] = replacement;
    else delete run.context_checkpoints[1];
    state.store.updateRun(run.analysis_run_id, 'partial', { context_checkpoints: run.context_checkpoints });
    const model = oversizedContextProvider();
    const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(state.fixture),
      provider: model, store: state.store, extractionProfile: state.fixture.profile });
    await assert.rejects(analysis.resumeStorylineAnalysis(state.saved.analysis_run_id),
      replacement ? /ORDERED_SECTION_CONTEXT_CHECKPOINT_CHANGED/
        : /ORDERED_SECTION_CONTEXT_CHECKPOINT_MISSING/);
    assert.equal(model.callCount, 0);
  }
});

test('an oversized checkpoint already bound to a model record cannot be replaced', async () => {
  for (const status of ['FAILED', 'COMPLETED']) {
    const state = await legacyOversizedCheckpointState();
    const request = {
      purpose: 'source-unit-extraction',
      sequence_index: 1,
      preceding_context_checkpoint: state.legacy.checkpoint
    };
    state.store.putModelRun({
      model_run_id: contentId('model-run', { analysis_run_id: state.saved.analysis_run_id, request, status }),
      analysis_run_id: state.saved.analysis_run_id,
      purpose: 'source-unit-extraction',
      status,
      request_digest: contentId('model-request', request),
      request
    });
    const model = oversizedContextProvider();
    const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(state.fixture),
      provider: model, store: state.store, extractionProfile: state.fixture.profile });
    await assert.rejects(analysis.resumeStorylineAnalysis(state.saved.analysis_run_id),
      /ORDERED_SECTION_CONTEXT_CHECKPOINT_CHANGED/);
    assert.equal(model.callCount, 0);
  }
});
